import { mkdirSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createBackup } from '../../src/data/backup'
import { defaultLibraryPreferences, defaultPanels } from '../../src/domain/libraryPreferences'
import { wellnessDefaults } from '../../src/domain/wellness'
import { profile, plan } from '../training-fixtures'

const now = new Date('2026-11-29T12:00:00')
const widget = (page: Page, id: string) => page.locator(`[data-widget="${id}"]`)
const unlock = (page: Page) => page.getByRole('button', { name: 'Настроить карточки' })
const lock = (page: Page) => page.getByRole('button', { name: 'Готово', exact: true })

async function load(page: Page, backup: object) {
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'atlas.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
}
async function seed(page: Page) {
  await page.clock.setFixedTime(now)
  await load(page, createBackup({
    profile, settings: { theme: 'dark' },
    cycles: [{ ...plan, id: 'cycle', start: '2026-11-01', end: '2026-12-26', weekMode: 'start', overrides: {} }],
    libraryPreferences: { ...defaultLibraryPreferences, panels: defaultPanels.map(panel => ({ ...panel, visible: true })) },
    wellness: { ...wellnessDefaults, water: true, calories: true },
    waterLog: [{ id: 'glass', date: '2026-11-29', ml: 750, createdAt: now.getTime() }],
    measurements: [79, 79.5, 80].map((value, i) => ({
      id: 'actual-' + i, date: '2026-11-' + (25 + i * 2), metric: 'weight', value, createdAt: now.getTime(), notes: '',
    })),
  }))
}
async function shot(page: Page, name: string) {
  const directory = process.env.ATLAS_WIDGET_SHOTS
  if (!directory) return
  mkdirSync(directory, { recursive: true })
  await page.evaluate(async () => { await document.fonts.ready; window.scrollTo(0, 0) })
  await page.screenshot({ path: directory + '/' + name + '.png', fullPage: true, animations: 'disabled' })
}
async function entry(page: Page, card: string) {
  await widget(page, card).locator('[data-widget-grip]').click()
  return widget(page, card).locator('.widget-menu')
}

test('мышь, перенос между колонками, отмена и сохранение через резервную копию', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await seed(page)
  await page.goto('/dashboard')
  await expect(widget(page, 'nutrition').getByText(/ккал/, { exact: false }).first()).toBeVisible()
  await expect(page.locator('.widget-editor')).toHaveCount(0)
  await unlock(page).click()
  const cycle = widget(page, 'cycle')
  const grip = cycle.locator('[data-widget-grip]')
  await grip.hover()
  const from = (await grip.boundingBox())!
  const right = page.locator('[data-widget][style*="--card-column: 2"]:visible').first()
  const target = (await right.boundingBox())!
  await page.mouse.move(from.x + 20, from.y + 20)
  await page.mouse.down()
  await page.mouse.move(target.x + 30, target.y + 10, { steps: 12 })
  await expect(cycle).toHaveAttribute('data-dragging', 'true')
  await expect(page.locator('.widget-grid > [data-drop-target]')).toHaveCount(1)
  if (process.env.ATLAS_WIDGET_SHOTS) {
    mkdirSync(process.env.ATLAS_WIDGET_SHOTS, { recursive: true })
    await page.screenshot({ path: process.env.ATLAS_WIDGET_SHOTS + '/dashboard-drag-1440-dark.png' })
  }
  await page.mouse.up()
  await expect(cycle).toHaveAttribute('data-column', '2')
  await page.getByRole('button', { name: 'Отменить изменение' }).click()
  await expect(cycle).not.toHaveAttribute('data-column', '2')
  await grip.hover()
  const start = (await grip.boundingBox())!
  await page.mouse.move(start.x + 18, start.y + 18)
  await page.mouse.down()
  await page.mouse.move(start.x + 45, start.y + 32)
  await expect(cycle).toHaveAttribute('data-dragging', 'true')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(cycle).not.toHaveAttribute('data-dragging', 'true')
  await expect(cycle).not.toHaveAttribute('data-column', '2')
  const options = await entry(page, 'weight')
  await options.getByRole('button', { name: 'Большой размер' }).press('Enter')
  await expect(widget(page, 'weight')).toHaveAttribute('data-size', 'L')
  await expect(widget(page, 'weight').getByRole('group', { name: 'Последние взвешивания' })).toBeVisible()
  await options.getByRole('button', { name: 'Переместить выше' }).press('Enter')
  await expect(options.getByRole('button', { name: 'Переместить выше' })).toBeFocused()
  const weightSummary = widget(page, 'weight').locator('summary')
  await weightSummary.click()
  await expect(weightSummary).toHaveAttribute('aria-expanded', 'false')
  await lock(page).click()
  await page.reload()
  await expect(widget(page, 'weight')).toHaveAttribute('data-size', 'L')
  await expect(weightSummary).toHaveAttribute('aria-expanded', 'false')
  await expect(unlock(page)).toHaveAttribute('aria-pressed', 'false')
  await weightSummary.press('Enter')
  await expect(weightSummary).toHaveAttribute('aria-expanded', 'true')
  await shot(page, 'dashboard-expanded-L-1440-dark')

  await page.setViewportSize({ width: 390, height: 900 })
  await expect(widget(page, 'weight')).toHaveAttribute('data-size', 'M')
  await unlock(page).click()
  await (await entry(page, 'water')).getByRole('button', { name: 'Скрыть' }).click()
  await expect(widget(page, 'water')).toBeHidden()
  await page.getByRole('button', { name: 'Показать: Чистая вода' }).click()
  await expect(widget(page, 'water')).toBeVisible()
  await (await entry(page, 'water')).getByRole('button', { name: 'Малый размер' }).click()
  await expect(widget(page, 'water')).toHaveAttribute('data-size', 'S')
  await lock(page).click()
  await page.goto('/settings')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Экспорт', exact: true }).click()
  const path = await (await download).path()
  const { readFileSync } = await import('node:fs')
  const backup = JSON.parse(readFileSync(path, 'utf8'))
  await load(page, createBackup({ settings: {} }))
  await load(page, backup)
  await page.goto('/dashboard')
  await expect(widget(page, 'water')).toHaveAttribute('data-size', 'S')
  await page.setViewportSize({ width: 1440, height: 960 })
  await expect(widget(page, 'weight')).toHaveAttribute('data-size', 'L')
  await unlock(page).click()
  await page.getByRole('button', { name: 'Восстановить стандартную' }).click()
  await expect(widget(page, 'weight')).toHaveAttribute('data-size', 'M')
})

test('сенсорное удержание, короткое нажатие, перетаскивание и Escape', async ({ browser }) => {
  const context = await browser.newContext({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 860 } })
  const page = await context.newPage()
  await seed(page)
  await page.goto('/dashboard')
  await unlock(page).tap()
  const cycle = widget(page, 'cycle')
  const grip = cycle.locator('[data-widget-grip]')
  await cycle.locator('summary').tap()
  await expect(cycle.locator('summary')).toHaveAttribute('aria-expanded', 'false')
  const session = await context.newCDPSession(page)
  await grip.scrollIntoViewIfNeeded()
  const from = (await grip.boundingBox())!
  const nutrition = (await widget(page, 'nutrition').boundingBox())!
  const start = { x: from.x + 25, y: from.y + 18 }
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] })
  await expect(cycle.locator('.widget-menu')).toBeVisible()
  await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: start.x, y: nutrition.y + nutrition.height - 5 }] })
  await expect(cycle).toHaveAttribute('data-dragging', 'true')
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect(page.locator('.widget-grid > [data-widget]:visible').first()).toHaveAttribute('data-widget', 'nutrition')
  await (await entry(page, 'nutrition')).getByRole('button', { name: 'Малый размер' }).tap()
  await (await entry(page, 'cycle')).getByRole('button', { name: 'Малый размер' }).tap()
  await expect(cycle).toHaveAttribute('data-size', 'S')
  await cycle.locator('summary').tap()
  await expect(cycle.locator('summary')).toHaveAttribute('aria-expanded', 'true')
  await shot(page, 'dashboard-two-S-390-dark')
  await cycle.locator('[data-widget-grip]').tap()
  await page.keyboard.press('Escape')
  await expect(cycle.locator('.widget-menu')).toHaveCount(0)
  await context.close()
})

test('в семи разделах доступны настройка и фиксированные действия, черновик профиля переживает перестановку', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 })
  await seed(page)
  await page.getByLabel('Имя', { exact: true }).fill('Черновик профиля')
  await unlock(page).click()
  await (await entry(page, 'athlete')).getByRole('button', { name: 'Влево' }).click()
  await expect(widget(page, 'athlete')).toHaveAttribute('data-column', '1')
  await expect(page.getByLabel('Имя', { exact: true })).toHaveValue('Черновик профиля')
  await lock(page).click()
  await shot(page, 'settings-reordered-1440-dark')
  await page.getByRole('button', { name: 'Сохранить профиль' }).click()
  await expect(page.getByText('Профиль сохранён.')).toBeVisible()
  for (const route of ['/','/dashboard','/analytics','/nutrition','/measurements','/calendar','/settings']) {
    await page.goto(route)
    await unlock(page).click()
    await expect(lock(page)).toBeVisible()
    await shot(page, `section-${route.slice(1) || 'assistant'}-1440-dark`)
    await lock(page).click()
    await expect(page.locator('.widget-editor')).toHaveCount(0)
  }
})

for (const theme of ['light', 'dark'] as const) {
  test(`сочетания размеров и визуальная приёмка · ${theme}`, async ({ page }) => {
    await load(page, createBackup({
      profile, settings: { theme, cardLayouts: { dashboard: {
        desktop: [{ id: 'weight', rank: 0, size: 'L' }, { id: 'cycle', rank: 1, size: 'S' }, { id: 'nutrition', rank: 2, size: 'M' }],
        mobile: [{ id: 'weight', rank: 0, size: 'S' }, { id: 'cycle', rank: 1, size: 'S' }, { id: 'nutrition', rank: 2, size: 'M' }],
      } } },
      measurements: [79, 79.5, 80].map((value, i) => ({
        id: 'visual-' + i, date: '2025-11-' + (25 + i), metric: 'weight', value, createdAt: now.getTime(), notes: '',
      })),
    }))
    await page.setViewportSize({ width: 320, height: 900 })
    await page.goto('/dashboard')
    for (const width of [320, 375, 390, 430, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await expect(widget(page, 'weight')).toHaveAttribute('data-size', width >= 900 ? 'L' : 'S')
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
      await expect.poll(() => page.locator('.widget-grid').evaluate(node => {
        const rects = Array.from(node.querySelectorAll(':scope > [data-widget]:not([hidden])'), item => item.getBoundingClientRect())
        return rects.some((a, i) => rects.slice(i + 1).some(b =>
          Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1))
      })).toBe(false)
      if (width === 390 || width === 430 || width === 768) {
        await expect.poll(async () => {
          const a = (await widget(page, 'weight').boundingBox())!
          const b = (await widget(page, 'cycle').boundingBox())!
          return a.y === b.y && a.x < b.x
        }).toBe(true)
      }
      await shot(page, `dashboard-mixed-${width}-${theme}`)
    }
  })
}

test('27 сочетаний S, M и L сохраняют реальную ширину и свободные границы', async ({ page }) => {
  test.setTimeout(120000)
  await page.setViewportSize({ width: 1440, height: 960 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await seed(page)
  await page.goto('/dashboard')
  await unlock(page).click()
  const labels = { S: 'Малый размер', M: 'Средний размер', L: 'Большой размер' }
  const sizes = ['S','M','L'] as const
  async function size(id: string, to: keyof typeof labels) {
    const item = widget(page, id)
    if (await item.getAttribute('data-size') === to) return
    const grip = item.locator('[data-widget-grip]')
    if (await grip.getAttribute('aria-expanded') !== 'true') await grip.click()
    await item.getByRole('button', { name: labels[to] }).click()
    await expect(item).toHaveAttribute('data-size', to)
  }
  for (const weight of sizes) for (const cycle of sizes) for (const nutrition of sizes) {
    await size('weight', weight)
    await size('cycle', cycle)
    await size('nutrition', nutrition)
    await expect.poll(() => page.locator('.widget-grid').evaluate(grid => {
      const cards = Array.from(grid.querySelectorAll<HTMLElement>(':scope > [data-widget]:not([hidden])'))
      const width = grid.getBoundingClientRect().width
      const gap = Number.parseFloat(getComputedStyle(grid).columnGap)
      if (gap !== 8) return false
      return cards.every((card, index) => {
        const box = card.getBoundingClientRect()
        const slots = card.dataset.size === 'L' ? 1 : card.dataset.size === 'M' ? 2 : 4
        if (Math.abs(box.width * slots + (slots - 1) * gap - width) > 1) return false
        return cards.slice(index + 1).every(other => {
          const b = other.getBoundingClientRect()
          return Math.min(box.right,b.right)-Math.max(box.left,b.left)<1 ||
            Math.min(box.bottom,b.bottom)-Math.max(box.top,b.top)<1
        })
      })
    })).toBe(true)
  }
})
