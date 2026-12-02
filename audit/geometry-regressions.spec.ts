import { test, expect } from '@playwright/test'
import { appendFileSync, mkdirSync } from 'node:fs'
import { fixture, at } from './fixture'
import { createBackup } from '../src/data/backup'

const root = process.env.ATLAS_AUDIT_EVIDENCE ?? 'audit-results/evidence'
mkdirSync(root, { recursive: true })

test.beforeEach(async ({ page }) => {
  test.setTimeout(45_000)
  await page.setViewportSize({ width: 1280, height: 960 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.setFixedTime(at)
  const data = fixture(4, 'light', 1)
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'geometry-regression.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(data)),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
})

test('XT-G02 · отступ между однотипными карточками в истории', async ({ page }) => {
  await page.goto('/workouts?view=history')
  const cards = page.locator('.workout-cards article')
  await expect(cards.nth(1)).toBeVisible()
  await page.evaluate(async () => { await document.fonts.ready })
  const geometry = await cards.evaluateAll(elements => elements.slice(0, 3).map(element => {
    const bounds = (child: Element) => {
      const { x, y, width, height, bottom } = child.getBoundingClientRect()
      return { x, y, width, height, bottom }
    }
    const card = bounds(element)
    const style = getComputedStyle(element)
    return {
      card,
      borderTop: style.borderTopWidth,
      borderBottom: style.borderBottomWidth,
      rows: ['h2', 'p:nth-of-type(1)', 'p:nth-of-type(2)', 'a'].map(selector => {
        const child = bounds(element.querySelector(selector)!)
        return { selector, x: child.x - card.x, y: child.y - card.y, width: child.width, height: child.height }
      }),
    }
  }))
  const gap = geometry[1]!.card.y - geometry[0]!.card.bottom
  appendFileSync(root + '/geometry-regressions.jsonl', JSON.stringify({ id: 'XT-G02', gap, geometry }) + '\n')
  if (gap < 7 || gap > 9) await page.screenshot({path: root + '/Карточки истории тренировок без промежутка.png', fullPage: true, animations: 'disabled', timeout: 10000})
  expect(gap).toBeGreaterThanOrEqual(7)
  expect(gap).toBeLessThanOrEqual(9)
})

test('XT-G01 · отступ в ряду карточек дашборда', async ({ page }) => {
  await page.goto('/dashboard')
  const dashboard = page.locator('.dashboard-wide-cycle')
  await expect(dashboard.locator('[data-widget=cycle]')).toHaveAttribute('data-wide', 'true')
  await page.evaluate(async () => { await document.fonts.ready })
  const boxes = await dashboard.evaluate(element => {
    const box = (id: string) => element.querySelector(`[data-widget=${id}]`)!.getBoundingClientRect().toJSON()
    return { cycle: box('cycle'), nutrition: box('nutrition'), weight: box('weight') }
  })
  const { cycle, nutrition, weight } = boxes
  const horizontalGap = weight.left - nutrition.right
  const verticalGap = nutrition.top - cycle.bottom
  appendFileSync(root + '/geometry-regressions.jsonl', JSON.stringify({ id: 'XT-G01', horizontalGap, verticalGap, boxes }) + '\n')
  await page.screenshot({ path: root + '/XT-G01.png', animations: 'disabled' })
  expect(horizontalGap).toBeGreaterThanOrEqual(7)
  expect(horizontalGap).toBeLessThanOrEqual(9)
  expect(verticalGap).toBeGreaterThanOrEqual(7)
  expect(verticalGap).toBeLessThanOrEqual(9)
  expect(Math.abs(nutrition.top - weight.top)).toBeLessThanOrEqual(1)
  expect(Math.abs(nutrition.bottom - weight.bottom)).toBeLessThanOrEqual(1)
  expect(Math.abs(cycle.left - nutrition.left)).toBeLessThanOrEqual(1)
  expect(Math.abs(cycle.right - weight.right)).toBeLessThanOrEqual(1)
})

test('XT-G03 · промежуток перед полноширинной карточкой аналитики', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 960 })
  await page.goto('/analytics')
  const plan = page.locator('[data-widget=training]')
  const strength = page.locator('[data-widget=strength]')
  await expect(plan).toBeVisible()
  await expect(strength).toBeVisible()
  await page.evaluate(async () => { await document.fonts.ready })
  const first = await plan.boundingBox()
  const second = await strength.boundingBox()
  expect(first).toBeTruthy()
  expect(second).toBeTruthy()
  const gap = second!.y - first!.y - first!.height
  appendFileSync(root + '/geometry-regressions.jsonl', JSON.stringify({ id: 'XT-G03', gap, boxes: [first, second] }) + '\n')
  expect(gap).toBeGreaterThanOrEqual(7)
  expect(gap).toBeLessThanOrEqual(9)
})

test('XT-G04 · отсутствие произвольной пустоты между S и M в питании', async ({ page }) => {
  const { data } = fixture(4, 'dark', 1)
  const backup = createBackup({
    ...data,
    settings: {
      ...data.settings,
      cardLayouts: { nutrition: { desktop: [
        { id: 'week', rank: 0, size: 'S' },
        { id: 'water', rank: 1, column: 2 },
        { id: 'intake', rank: 2, column: 1 },
      ] } },
    },
  })
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'compact-nutrition.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backup)),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await page.setViewportSize({ width: 1920, height: 960 })
  await page.goto('/nutrition')
  const compact = page.locator('[data-widget=week]')
  const water = page.locator('[data-widget=water]')
  await expect(compact).toHaveAttribute('data-size', 'S')
  await expect(water).toHaveAttribute('data-column', '2')
  await page.evaluate(async () => { await document.fonts.ready })
  await page.waitForTimeout(140)
  const [first, second] = [await compact.boundingBox(), await water.boundingBox()]
  expect(first).toBeTruthy()
  expect(second).toBeTruthy()
  const gap = second!.x - first!.x - first!.width
  appendFileSync(root + '/geometry-regressions.jsonl', JSON.stringify({ id: 'XT-G04', gap, boxes: [first, second] }) + '\n')
  if (gap > 9) await page.screenshot({
    path: root + '/Пустая ячейка между карточками питания S и M.png', fullPage: true, animations: 'disabled', timeout: 10000,
  })
  expect(gap).toBeGreaterThanOrEqual(7)
  expect(gap).toBeLessThanOrEqual(9)
})

test('XT-06 · подписи мышечных показателей не разрываются посреди слова', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 960 })
  await page.goto('/analytics')
  await page.getByRole('button', { name: 'Включить тёмную тему', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.locator('.profile-values button').filter({ hasText: 'Руки' }).click()
  const labels = page.locator('.profile-totals dt')
  await expect(labels.first()).toBeVisible()
  await page.evaluate(async () => { await document.fonts.ready })
  const brokenWords = await labels.evaluateAll(elements => elements.flatMap(element => {
    const node = element.firstChild
    const text = node?.textContent ?? ''
    if (!node) return []
    return [...text.matchAll(/\S+/g)].flatMap(match => {
      const range = document.createRange()
      range.setStart(node, match.index!)
      range.setEnd(node, match.index! + match[0].length)
      const rows = [...range.getClientRects()]
      return rows.length > 1 ? [{
        label: text, word: match[0], fragments: rows.length, width: element.getBoundingClientRect().width,
      }] : []
    })
  }))
  appendFileSync(root + '/geometry-regressions.jsonl', JSON.stringify({ id: 'XT-06', brokenWords }) + '\n')
  if (brokenWords.length) await page.screenshot({
    path: root + '/Разрыв слов в показателях тренировочного профиля.png', animations: 'disabled', timeout: 10000,
  })
  await page.screenshot({ path: root + '/XT-06.png', animations: 'disabled' })
  expect(brokenWords).toEqual([])
})
