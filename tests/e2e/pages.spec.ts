import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, test, type Page } from '@playwright/test'
import { createBackup } from '../../src/data/backup'
import { createSession, finishSession } from '../../src/domain/sessions'
import { template } from '../session-fixtures'

const run = promisify(execFile)
const mime: Record<string, string> = {
  html: 'text/html', js: 'text/javascript', css: 'text/css', webmanifest: 'application/manifest+json',
  png: 'image/png', svg: 'image/svg+xml', ico: 'image/x-icon', webp: 'image/webp', woff: 'font/woff', woff2: 'font/woff2',
}

async function servePages(base: string, initial: string, previousRelease = false) {
  let directory = initial
  let pages = !previousRelease
  const server = createServer(async (request, response) => {
    const pathname = new URL(request.url ?? '/', 'http://localhost').pathname
    if (!pathname.startsWith(base)) {
      response.writeHead(404).end()
      return
    }
    const file = pathname.slice(base.length) || 'index.html'
    const content = await readFile(join(directory, file)).catch(() => undefined)
    if (content) {
      response.writeHead(200, { 'Content-Type': mime[file.split('.').at(-1)!] ?? 'application/octet-stream',
        'Cache-Control': 'no-cache' }).end(content)
      return
    }
    // Pages returns the custom error document with HTTP 404 and keeps the requested URL.
    const fallback = await readFile(join(directory, pages ? '404.html' : 'index.html')).catch(() => undefined)
    response.writeHead(pages || !fallback ? 404 : 200, { 'Content-Type': 'text/html' }).end(fallback)
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Тестовый сервер не запустился')
  return {
    url: 'http://127.0.0.1:' + address.port + base,
    deploy(directoryPath: string) { directory = directoryPath; pages = true },
    close: () => new Promise<void>((done) => { server.close(() => done()); server.closeAllConnections() }),
  }
}

async function readPwaId(page: Page, baseURL: string) {
  const cdp = await page.context().newCDPSession(page)
  // Headless Shell leaves Page.getAppId empty but exposes Chromium's resolved manifest ID.
  const { errors, url, manifest } = await cdp.send('Page.getAppManifest')
  expect(errors).toEqual([])
  expect(url).toBe(baseURL + 'manifest.webmanifest')
  return manifest.id
}

for (const base of ['/', '/atlas/']) {
  test(`GitHub Pages ${base}: прямые ссылки, ресурсы и автономный запуск`, async ({ page, context }) => {
    const directory = base === '/' ? 'dist' : await mkdtemp(join(tmpdir(), 'atlas-pages-'))
    try {
      if (base !== '/') {
        await run(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', directory], {
          env: { ...process.env, ATLAS_BASE_PATH: base },
        })
        await run(process.execPath, ['scripts/build-worker.mjs', directory])
      }
      expect(await readFile(join(directory, '.nojekyll'), 'utf8')).toBe('')
      const host = await servePages(base, directory)
      try {
        const deepLink = host.url + 'calendar?source=bookmark#main-content'
        const first = await page.goto(deepLink)
        expect(first?.status()).toBe(404)
        await expect(page).toHaveURL(deepLink)
        await expect(page.getByRole('heading', { level: 1, name: 'Календарь' })).toBeVisible()
        await expect(page.getByRole('link', { name: 'Дашборд', exact: true })).toHaveAttribute('href', base + 'dashboard')
        const reloaded = await page.reload()
        expect([200, 404]).toContain(reloaded?.status())
        await expect(page.getByRole('heading', { level: 1, name: 'Календарь' })).toBeVisible()

        const root = await page.goto(host.url)
        expect(root?.status()).toBe(200)
        await expect(page.getByRole('heading', { level: 1, name: 'Ассистент' })).toBeVisible()

        await page.getByRole('link', { name: 'Дашборд', exact: true }).click()
        const fonts = await page.evaluate(async () => (await Promise.all([
          document.fonts.load('16px "Manrope Variable"', 'Атлас'),
          document.fonts.load('16px Prata', 'Атлас'),
        ])).map((faces) => faces.some(({ status }) => status === 'loaded')))
        expect(fonts).toEqual([true, true])
        await expect.poll(() => page.evaluate(() => performance.getEntriesByType('resource')
          .some(({ name }) => name.includes('/assets/atlas-hero-') && name.endsWith('.webp')))).toBe(true)

        expect(await readPwaId(page, host.url)).toBe(host.url)
        const footprint = await page.evaluate(async () => {
          const registration = await navigator.serviceWorker.ready
          const manifestURL = document.querySelector<HTMLLinkElement>('link[rel=manifest]')!.href
          const manifest = await fetch(manifestURL).then((result) => result.json())
          const links = [...document.querySelectorAll<HTMLLinkElement>('link[rel=icon], link[rel=apple-touch-icon]')]
          const images = [...links.map(({ href }) => href), ...manifest.icons.map(({ src }: { src: string }) => new URL(src, manifestURL).href)]
          const icons = await Promise.all(images.map(async (url) => {
            const response = await fetch(url)
            return { url, ok: response.ok, type: response.headers.get('content-type') }
          }))
          return { scope: registration.scope, worker: registration.active?.scriptURL, manifestScope: new URL(manifest.scope, manifestURL).href,
            start: new URL(manifest.start_url, manifestURL).href, icons }
        })
        expect(footprint).toMatchObject({ scope: host.url, worker: host.url + 'sw.js', manifestScope: host.url, start: host.url })
        for (const icon of footprint.icons) {
          expect(icon.url.startsWith(host.url)).toBe(true)
          expect(icon.ok).toBe(true)
          expect(icon.type).toMatch(/^image\//)
        }
        expect(await page.evaluate(() => caches.keys())).toEqual([expect.stringContaining('atlas-assets:' + host.url + ':')])

        await page.goto(host.url + 'settings')
        await expect(page.getByText('Готов к работе без интернета', { exact: true })).toBeVisible()
        await page.close()
        await context.setOffline(true)
        const offline = await context.newPage()
        expect((await offline.goto(host.url + 'analytics'))?.fromServiceWorker()).toBe(true)
        await expect(offline.getByRole('heading', { level: 1, name: 'Аналитика' })).toBeVisible()
        await offline.reload()
        await expect(offline.getByRole('heading', { level: 1, name: 'Аналитика' })).toBeVisible()
        await offline.goto(host.url)
        await expect(offline.getByRole('heading', { level: 1, name: 'Ассистент' })).toBeVisible()
      } finally {
        await host.close()
      }
    } finally {
      if (base !== '/') await rm(directory, { recursive: true, force: true })
    }
  })
}

function readDatabase(page: Page) {
  return page.evaluate(async () => {
    const { name, version } = (await indexedDB.databases()).find(({ name }) => name === 'atlas')!
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name!)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      const stores = [...db.objectStoreNames]
      const transaction = db.transaction(stores, 'readonly')
      const rows = await Promise.all(stores.map((store) => new Promise<[string, unknown[]]>((resolve, reject) => {
        const request = transaction.objectStore(store).getAll()
        request.onsuccess = () => resolve([store, request.result])
        request.onerror = () => reject(request.error)
      })))
      return { version, data: Object.fromEntries(rows) }
    } finally {
      db.close()
    }
  })
}

const previousDist = process.env.ATLAS_PREVIOUS_DIST
if (previousDist) {
  test('GitHub Pages: обновляет установленную 1.4.1 с заполненной IndexedDB', async ({ page, context }) => {
    const host = await servePages('/', previousDist, true)
    try {
      const routine = { ...template, items: [], stages: {
        warmup: [{ id: 'clock', name: 'Разминка с таймером', kind: 'timer' as const, amount: 15 }],
      } }
      const now = Date.now()
      let id = 0
      const newSession = (start: number) => createSession(routine, [], [], start, () => 'session-' + ++id, [], true)
      const history = finishSession(newSession(now - 120000), now - 60000)
      const active = newSession(now)
      await page.goto(host.url + 'settings')
      const ready = page.getByText('Готов к работе без интернета', { exact: true })
      await expect(ready).toBeVisible()
      const previousAppId = await readPwaId(page, host.url)
      const previousModule = await page.locator('script[type=module]').getAttribute('src')
      expect(previousAppId).toBe(host.url)
      await page.getByLabel('Файл резервной копии').setInputFiles({
        name: 'atlas.json', mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(createBackup({
          settings: { theme: 'dark' }, templates: [routine], sessions: [history, active],
        }))),
      })
      await page.getByRole('button', { name: 'Заменить данные', exact: true }).click()
      await expect(page.getByText(/Данные импортированы/)).toBeVisible()
      const before = await readDatabase(page)
      expect(before.data.sessions).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: history.id, endedAt: history.endedAt }),
        expect.objectContaining({ id: active.id, activeKey: 'current', endedAt: null }),
      ]))

      host.deploy('dist')
      const installing = context.waitForEvent('serviceworker')
      await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update() })
      const worker = await installing
      const apply = page.getByRole('button', { name: 'Обновить приложение' })
      await apply.click()
      await expect(page.getByText('Сначала закончи текущую тренировку.')).toBeVisible()
      // The browser activates the waiting worker once the last old client closes.
      await page.close()
      await expect.poll(() => worker.evaluate<boolean>(
        'self.registration.waiting === null && self.registration.active?.state === "activated"',
      )).toBe(true)
      await context.setOffline(true)
      const reopened = await context.newPage()
      await reopened.goto(host.url + 'workouts/session/' + active.id)
      await expect(reopened.getByRole('button', { name: 'Закончить разминку' })).toBeVisible()
      await expect(reopened.locator('script[type=module]')).not.toHaveAttribute('src', previousModule!)
      await expect(reopened.locator('html')).toHaveAttribute('data-theme', 'dark')
      expect(await readPwaId(reopened, host.url)).toBe(previousAppId)
      expect(await readDatabase(reopened)).toEqual(before)
      await reopened.goto(host.url + 'workouts/session/' + history.id)
      await expect(reopened.getByRole('heading', { name: 'Тренировка завершена' })).toBeVisible()
    } finally {
      await host.close()
    }
  })
}
