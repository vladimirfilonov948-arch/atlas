import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createBackup } from '../../src/data/backup'
import { template } from '../session-fixtures'

const routine = { ...template, name: 'Автономная тренировка', items: [],
  stages: { warmup: [{ id: 'clock', name: 'Разминка с таймером', kind: 'timer' as const, amount: 15 }] } }

async function importRoutine(page: Page, base = '') {
  await page.goto(base + '/settings')
  await expect(page.getByText('Готов к работе без интернета', { exact: true })).toBeVisible()
  const buffer = Buffer.from(JSON.stringify(createBackup({ settings: { theme: 'dark' }, templates: [routine] })))
  await page.getByLabel('Файл резервной копии').setInputFiles({ name: 'atlas.json', mimeType: 'application/json', buffer })
  await page.getByRole('button', { name: 'Заменить данные', exact: true }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
}

async function startRoutine(page: Page, base = '') {
  await page.goto(base + '/workouts')
  await page.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Тренировочный ассистент' })).toBeVisible()
}

test('ставит приложение офлайн, впервые открывает разделы, восстанавливает тренировку и экспортирует данные', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const start = Date.UTC(2026, 10, 27, 11)
  await page.clock.setFixedTime(start)
  await importRoutine(page)
  const buildInfo = page.locator('.app-data-status')
  const hash = buildInfo.locator('code')
  const buildTime = buildInfo.locator('time')
  await expect(hash).toHaveText(/^[0-9a-f]{7}$/)
  await expect(hash).toHaveAttribute('title', /^[0-9a-f]{40}$/)
  await expect(buildTime).toHaveAttribute('datetime', /^\d{4}-\d{2}-\d{2}T/)
  const identity = await hash.getAttribute('title')
  const builtAt = await buildTime.getAttribute('datetime')
  const updateStatus = buildInfo.locator('div').filter({ hasText: 'Статус обновления' }).locator('dd')
  await expect(updateStatus).toHaveText('Новых обновлений нет')
  const stats = await page.evaluate(async () => {
    const manifest = await fetch('/manifest.webmanifest').then((response) => response.json()) as { display: string; lang: string }
    const names = await caches.keys()
    const cache = await caches.open(names.find((name) => name.startsWith('atlas-assets:'))!)
    return { manifest: { display: manifest.display, lang: manifest.lang }, files: (await cache.keys()).map(({ url }) => url) }
  })
  expect(stats.manifest).toEqual({ display: 'standalone', lang: 'ru' })
  expect(stats.files.some((url) => url.includes('AnalyticsPage-'))).toBe(true)
  expect(stats.files.some((url) => url.includes('SessionPage-'))).toBe(true)
  expect(stats.files.some((url) => url.includes('manrope-cyrillic'))).toBe(true)
  await context.setOffline(true)

  for (const [path, title] of [['/calendar', 'Календарь'], ['/nutrition', 'Питание'], ['/measurements', 'Замеры'], ['/analytics', 'Аналитика']] as const) {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
  }

  await startRoutine(page)
  const guide = page.getByRole('region', { name: 'Тренировочный ассистент' })
  await guide.getByRole('button', { name: /Разминка с таймером/ }).click()
  await expect(guide.getByRole('button', { name: 'Закончить разминку', exact: true })).toBeEnabled()
  const workoutURL = page.url()
  const base = new URL(workoutURL).origin
  await page.close()
  const resumed = await context.newPage()
  await resumed.clock.setFixedTime(start + 20_000)
  await resumed.goto(workoutURL)
  const restored = resumed.getByRole('region', { name: 'Тренировочный ассистент' })
  await expect(restored.getByRole('button', { name: /Разминка с таймером/ })).toContainText('Отметить')
  await restored.getByRole('button', { name: 'Закончить разминку' }).click()
  await expect(resumed.getByRole('heading', { name: 'Итоги тренировки' })).toBeVisible()

  await resumed.goto(base + '/settings')
  await expect(resumed.getByText('Готов к работе без интернета', { exact: true })).toBeVisible()
  const cachedBuildInfo = resumed.locator('.app-data-status')
  await expect(cachedBuildInfo.locator('code')).toHaveAttribute('title', identity!)
  await expect(cachedBuildInfo.locator('time')).toHaveAttribute('datetime', builtAt!)
  await expect(cachedBuildInfo.locator('div').filter({ hasText: 'Статус обновления' }).locator('dd'))
    .toHaveText('Проверка без сети недоступна')
  const [download] = await Promise.all([resumed.waitForEvent('download'), resumed.getByRole('button', { name: 'Экспорт', exact: true }).click()])
  const bytes = await readFile(await download.path())
  const backup = JSON.parse(bytes.toString())
  expect(backup.data.sessions).toMatchObject([{ name: routine.name, endedAt: expect.any(Number) }])
  await expect(resumed.getByText('Копия ещё не создана')).toHaveCount(0)
  await resumed.getByLabel('Файл резервной копии').setInputFiles({ name: 'atlas.json', mimeType: 'application/json', buffer: bytes })
  await resumed.getByRole('button', { name: 'Заменить данные', exact: true }).click()
  await expect(resumed.getByText(/Данные импортированы/)).toBeVisible()
  await resumed.reload()
  await expect(resumed.getByText('Готов к работе без интернета', { exact: true })).toBeVisible()
  await expect(resumed.getByText('Копия ещё не создана')).toHaveCount(0)
})

const mime: Record<string, string> = { html: 'text/html', js: 'text/javascript', css: 'text/css',
  webmanifest: 'application/manifest+json', png: 'image/png', svg: 'image/svg+xml', woff: 'font/woff', woff2: 'font/woff2' }

async function serveTwoReleases({ missingAsset = false } = {}) {
  const first = await readFile('dist/index.html')
  const second = first.toString().replace('<title>', '<meta name="test-release" content="next"><title>')
  const [metadata, ...worker] = (await readFile('dist/sw.js', 'utf8')).split('\n')
  const original = metadata!.replace('const BUILD = ', '')
  const build = JSON.parse(original) as { release: string; entries: [string, string][] }
  build.release += '-next'
  const integrity = 'sha256-' + createHash('sha256').update(second).digest('base64')
  build.entries = build.entries.map(([file, digest]) => [file, file === 'index.html' ? integrity : digest])
  const nextWorker = ['const BUILD = ' + JSON.stringify(build), ...worker].join('\n')
  let deployed = false
  let broken = false
  let invalidAsset = missingAsset
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname
    const file = path.includes('.') ? path.slice(1) : 'index.html'
    if (invalidAsset && file.startsWith('assets/AnalyticsPage-')) {
      response.writeHead(200, { 'Content-Type': 'text/javascript' })
      response.end('/* wrong deployment bytes */')
      return
    }
    if (deployed && broken && file === 'index.html') {
      response.writeHead(200, { 'Content-Type': 'text/html' }).end('<title>Неполное обновление</title>')
      return
    }
    const resource = deployed && file === 'sw.js' ? nextWorker : deployed && file === 'index.html' ? second : undefined
    void Promise.resolve(resource ?? readFile(resolve('dist', file))).then((content) => {
      response.writeHead(200, { 'Content-Type': mime[file.split('.').at(-1)!] ?? 'application/octet-stream', 'Cache-Control': 'no-store' })
      response.end(content)
    }, () => { response.writeHead(404); response.end() })
  })
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done) })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Тестовый хост не запустился')
  return {
    base: 'http://127.0.0.1:' + address.port,
    repair: () => { invalidAsset = false },
    deploy: (fail = false) => { deployed = true; broken = fail },
    close: () => new Promise<void>((done) => { server.close(() => done()); server.closeAllConnections() }),
  }
}

test('ждёт согласия и завершения тренировки, не переключает другие вкладки, сохраняет IndexedDB при обновлении', async ({ page, context }) => {
  const host = await serveTwoReleases()
  try {
    await importRoutine(page, host.base)
    await page.evaluate(async () => { await caches.open('other-product-cache') })
    await startRoutine(page, host.base)
    const workoutURL = page.url()
    await page.goto(host.base + '/settings')
    host.deploy()
    await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update() })
    const apply = page.getByRole('button', { name: 'Обновить приложение' })
    await expect(apply).toBeVisible()
    await expect(page.getByText('Обновление готово к установке', { exact: true })).toBeVisible()
    await expect(page.getByText(/^Версия \d+\.\d+\.\d+$/)).toBeVisible()
    await page.getByRole('button', { name: 'Отложить', exact: true }).click()
    await expect(page.getByText('Установка отложена', { exact: true })).toBeVisible()
    await expect(page.locator('meta[name="test-release"]')).toHaveCount(0)
    await apply.click()
    await expect(page.getByText('Сначала закончи текущую тренировку.')).toBeVisible()
    await page.goto(workoutURL)
    await page.getByRole('button', { name: 'Закончить разминку' }).click()
    await expect(page.getByRole('heading', { name: 'Итоги тренировки' })).toBeVisible()
    await page.goto(host.base + '/settings')
    const other = await context.newPage()
    await other.goto(host.base + '/analytics')
    await apply.click()
    await expect(page.getByText(/Закрой остальные вкладки/)).toBeVisible()
    await other.close()
    await apply.click()
    await expect(page.locator('meta[name="test-release"]')).toHaveAttribute('content', 'next')
    await expect(page.getByText('Обновление завершено', { exact: true })).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect(page.getByText('Готов к работе без интернета', { exact: true })).toBeVisible()
    const names = await page.evaluate(() => caches.keys())
    expect(names).toContain('other-product-cache')
    expect(names.filter((key) => key.startsWith('atlas-assets:'))).toEqual([expect.stringMatching(/-next$/)])
    await context.setOffline(true)
    await page.goto(workoutURL)
    await expect(page.getByRole('heading', { name: 'Итоги тренировки' })).toBeVisible()
  } finally {
    await host.close()
  }
})

test('не показывает готовность к офлайну, если сервер отдаёт чужое содержимое для ресурса сборки', async ({ page }) => {
  const host = await serveTwoReleases({ missingAsset: true })
  try {
    await page.goto(host.base + '/settings')
    await expect(page.getByText('Автономные ресурсы пока недоступны', { exact: true })).toBeVisible()
    await expect(page.getByText('Готов к работе без интернета', { exact: true })).toHaveCount(0)
    expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(false)
    host.repair()
    await page.getByRole('button', { name: 'Повторить подготовку' }).click()
    await expect(page.getByText('Готов к работе без интернета', { exact: true })).toBeVisible()
  } finally {
    await host.close()
  }
})


test('при сорванной загрузке новой версии остаётся доступен прежний автономный комплект', async ({ page, context }) => {
  const host = await serveTwoReleases()
  try {
    await importRoutine(page, host.base)
    host.deploy(true)
    await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update() })
    await expect(page.getByText('Ошибка обновления', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Обновить приложение' })).toHaveCount(0)
    await expect(page.getByText('Готов к работе без интернета', { exact: true })).toBeVisible()
    await context.setOffline(true)
    await expect(page.getByText('Автономный режим. Все изменения сохраняются на устройстве.', { exact: true })).toBeVisible()
    await page.goto(host.base + '/analytics')
    await expect(page.getByRole('heading', { level: 1, name: 'Аналитика' })).toBeVisible()
    await expect(page.locator('meta[name="test-release"]')).toHaveCount(0)
    host.deploy()
    await context.setOffline(false)
    await page.goto(host.base + '/settings')
    await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update() })
    await expect(page.getByRole('button', { name: 'Обновить приложение' })).toBeVisible()
  } finally {
    await host.close()
  }
})
