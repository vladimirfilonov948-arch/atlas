import { mkdirSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createBackup } from '../../src/data/backup'
import { defaultLibraryPreferences, defaultPanels, panelNames } from '../../src/domain/libraryPreferences'
import { createSession, finishSession } from '../../src/domain/sessions'
import { wellnessDefaults } from '../../src/domain/wellness'
import { press, plank, template } from '../session-fixtures'
import { plan, profile } from '../training-fixtures'

const date = '2026-11-29'
const today = new Date(date + 'T12:00:00')
const dashboard = '.home-training-stack .widget-grid'
const visiblePanels = defaultPanels.filter(({ id }) => id !== 'today' && id !== 'next')
const widths = [320, 375, 390, 430, 768, 1024, 1440]

async function seed(page: Page, theme: 'dark' | 'light', populated: boolean) {
  await page.clock.setFixedTime(today)
  let serial = 0
  const cycle = { ...plan, id: 'cycle', start: '2026-11-16', end: '2027-01-10', weekMode: 'start' as const, overrides: {} }
  const at = new Date('2026-11-27T12:00:00').getTime()
  const session = createSession(template, [press, plank], [cycle], at, () => String(++serial), [], true, '2026-11-27')
  const set = session.exercises[0]!.sets.find(({ kind }) => kind === 'work')!
  Object.assign(set, { status: 'done', actual: { weight: 20, reps: 10, pain: false, notes: '' }, endedAt: at + 10000 })
  const backup = createBackup({
    settings: { theme },
    libraryPreferences: { ...defaultLibraryPreferences, panels: defaultPanels.map(panel => ({ ...panel, visible: true })) },
    ...(populated ? {
      profile, cycles: [cycle], exercises: [press, plank], templates: [template],
      sessions: [finishSession(session, at + 180000)],
      planned: [{ id: 'next', cycleId: cycle.id, templateId: template.id, date: '2026-11-30', status: 'planned', source: 'manual', manual: true }],
      measurements: [78, 79.2, 78.9, 80].map((value, i) => ({ id: 'weight-' + i, date: '2026-11-' + (23 + 2 * i),
        value, metric: 'weight' as const, createdAt: today.getTime(), notes: '' })),
      wellness: { ...wellnessDefaults, water: true, calories: true, electrolytes: true },
      caloriesLog: [{ date, kcal: 2300, protein: 140, fat: 72, carbs: 270, complete: true }],
      waterLog: [{ id: 'water', date, ml: 750, createdAt: today.getTime() }],
    } : {}),
  })
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'layout.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
}

async function capture(page: Page, name: string) {
  await page.evaluate(async () => { await document.fonts.ready; window.scrollTo(0, 0) })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(page.viewportSize()!.width)
  if (!process.env.ATLAS_LAYOUT_SHOTS) return
  mkdirSync(process.env.ATLAS_LAYOUT_SHOTS, { recursive: true })
  await page.screenshot({ path: `${process.env.ATLAS_LAYOUT_SHOTS}/${name}.png`, animations: 'disabled', fullPage: true })
}

async function checkGaps(page: Page, count: number) {
  const grid = page.locator(dashboard)
  await expect(grid.locator(':scope > [data-widget]:not([hidden])')).toHaveCount(count)
  await expect.poll(async () => grid.evaluate((node) => {
    const cards = Array.from(node.querySelectorAll(':scope > [data-widget]:not([hidden])'), card => card.getBoundingClientRect())
    const columns = new Map<number, DOMRect[]>()
    for (const card of cards) columns.set(card.left, [...(columns.get(card.left) ?? []), card])
    const badGaps = [...columns.values()].flatMap(column => column.slice(1)
      .map((card, i) => Math.round(card.top - column[i]!.bottom)).filter(gap => gap !== 8))
    const outOfOrder = [...columns.values()].some(column => column.some((card, i) => i > 0 && card.top < column[i - 1]!.top - 0.1))
    const surfaces = Array.from(node.querySelectorAll(':scope > [data-widget]:not([hidden]) > .widget-content > details'),
      card => card.getBoundingClientRect())
    const sameRow = surfaces.every((left, index) => {
      const right = surfaces[index + 1]
      if (columns.size < 2 || index % 2 !== 0 || !right) return true
      return Math.abs(left.top - right.top) <= 1 && Math.abs(left.bottom - right.bottom) <= 1 &&
        Math.abs(right.left - left.right - 8) <= 1
    })
    return { columns: columns.size, badGaps, outOfOrder, sameRow }
  })).toEqual({ columns: Math.min(count, page.viewportSize()!.width >= 900 ? 2 : 1), badGaps: [], outOfOrder: false, sameRow: true })
}

for (const theme of ['light', 'dark'] as const) {
  test(`дашборд с историей и настройки · ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 960 })
    await seed(page, theme, true)
    const first = page.locator('[data-widget="starter"]')
    const stack = page.locator('[data-widget="data"], [data-widget="help"], [data-widget="cycle"], [data-widget="athlete"]')
    await expect(stack).toHaveCount(4)
    await expect(stack.nth(1)).toContainText('Руководство и подсказки')
    await expect(stack.nth(2)).toContainText('Менструальный цикл')
    await expect(stack.nth(3)).toContainText('Профиль спортсмена')
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 960 })
      const reorder = page.getByRole('region', { name: 'Дашборд', exact: true })
        .getByRole('button', { name: /Текущий тренировочный цикл (выше|ниже)$/ })
      await expect(reorder).toHaveCount(2)
      const arrowSizes = await reorder.evaluateAll(buttons => buttons.map(button => {
        const { width, height } = button.getBoundingClientRect()
        return [width, height]
      }))
      expect(arrowSizes).toEqual([[44, 44], [44, 44]])
      const a = (await first.boundingBox())!
      const b = (await stack.first().boundingBox())!
      if (width === 1440) {
        expect(Math.abs(b.x - a.x - a.width - 8)).toBeLessThanOrEqual(1)
        expect(b.y).toBe(a.y)
      } else {
        expect(b.x).toBe(a.x)
        const lastLeft = (await page.locator('[data-widget="dashboard"]').boundingBox())!
        expect(Math.round(b.y - lastLeft.y - lastLeft.height)).toBe(8)
      }
      await capture(page, `settings-${width}-${theme}`)
    }

    await page.goto('/dashboard')
    await expect(page.getByRole('region', { name: 'Актуальный вес' })).toContainText('80 кг')
    const summaries = page.locator(dashboard).locator(':scope > [data-widget]:not([hidden]) > .widget-content > details > summary')
    await expect(summaries).toHaveText(visiblePanels.map(({ id }) => panelNames[id]))
    const strength = summaries.filter({ hasText: 'Силовой прогресс' })
    for (const width of widths) {
      await page.setViewportSize({ width, height: 960 })
      await checkGaps(page, visiblePanels.length)
      await capture(page, `dashboard-filled-${width}-${theme}`)
    }
    await strength.focus()
    await strength.press('Enter')
    await expect(strength).toHaveAttribute('aria-expanded', 'true')
    await expect(strength).toBeFocused()
    await checkGaps(page, visiblePanels.length)
    await capture(page, `dashboard-expanded-1440-${theme}`)
    await strength.press('Space')
    await expect(strength).toHaveAttribute('aria-expanded', 'false')
    await checkGaps(page, visiblePanels.length)

    for (const summary of await summaries.all())
      if (await summary.getAttribute('aria-expanded') === 'true') await summary.click()
    await expect(page.locator(dashboard).locator(':scope > [data-widget]:not([hidden]) > .widget-content > details[open]')).toHaveCount(0)
    await checkGaps(page, visiblePanels.length)
    await capture(page, `dashboard-collapsed-1440-${theme}`)

    await page.goto('/analytics')
    const totals = page.locator('details').filter({ has: page.getByText('Итоги за период', { exact: true }) })
    const totalsToggle = totals.locator(':scope > summary')
    await totalsToggle.press('Enter')
    await expect(totals.locator('dt')).toHaveText(['Поднято всего', 'Подходов сделано'])
    await expect(totals.locator('dd')).toHaveText(['200 кг', '1'])
    for (const width of [320, 1440]) {
      await page.setViewportSize({ width, height: 960 })
      await capture(page, `analytics-expanded-${width}-${theme}`)
      const [weight, sets] = await totals.locator('dl > div').evaluateAll(cells => cells.map(cell => cell.getBoundingClientRect().toJSON()))
      expect(Math.abs(sets.left - weight.right - 8)).toBeLessThanOrEqual(1)
      expect(Math.abs(sets.top - weight.top)).toBeLessThanOrEqual(1)
      expect(Math.abs(sets.bottom - weight.bottom)).toBeLessThanOrEqual(1)
    }
    await totalsToggle.press('Space')
    await expect(totals).not.toHaveAttribute('open', '')

    await page.setViewportSize({ width: 320, height: 960 })
    const periods = page.getByRole('group', { name: 'Период тренировочного профиля' }).getByRole('button')
    await expect(periods).toHaveCount(4)
    const periodBoxes = await periods.evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().toJSON()))
    const [a, b, c, d] = periodBoxes
    expect(periodBoxes.map(box => box.height)).toEqual([44, 44, 44, 44])
    expect(Math.abs(b.left - a.right - 8)).toBeLessThanOrEqual(1)
    expect(Math.abs(c.top - a.bottom - 8)).toBeLessThanOrEqual(1)
    expect(Math.abs(d.left - b.left)).toBeLessThanOrEqual(1)
    expect(Math.abs(d.top - c.top)).toBeLessThanOrEqual(1)
    const allTime = periods.filter({ hasText: 'Всё время' })
    await allTime.click()
    await expect(allTime).toHaveAttribute('aria-pressed', 'true')

    await page.goto('/workouts')
    const tabs = page.getByRole('group', { name: 'Разделы тренировок' }).getByRole('button')
    await expect(tabs).toHaveCount(4)
    const tabHeights = await tabs.evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().height))
    expect(tabHeights).toEqual([44, 44, 44, 44])
    await capture(page, `workouts-tabs-320-${theme}`)
  })

  test(`пустые панели, выключение и пользовательский порядок · ${theme}`, async ({ page }) => {
    await seed(page, theme, false)
    await page.goto('/dashboard')
    await expect(page.getByText('Учёт воды отключён.')).toBeVisible()
    for (const width of widths) {
      await page.setViewportSize({ width, height: 960 })
      await checkGaps(page, visiblePanels.length)
      await capture(page, `dashboard-empty-${width}-${theme}`)
    }

    await page.goto('/settings')
    const settings = page.getByRole('region', { name: 'Дашборд' })
    const preference = (id: keyof typeof panelNames) => settings.getByRole('checkbox', { name: panelNames[id], exact: true })
    const kept = visiblePanels.slice(0, 6)
    await expect(preference(kept[0]!.id)).toBeEnabled()
    for (const { id } of visiblePanels.slice(6)) {
      await expect(preference(id)).toBeChecked()
      await preference(id).uncheck()
      await expect(preference(id)).toBeEnabled()
    }
    const caption = settings.getByText(/^Включено /)
    await expect(caption).toContainText('Включено 6 из')
    await settings.getByRole('button', { name: 'Питание на сегодня выше' }).click()
    await expect(settings.getByRole('status')).toHaveText('Порядок сохранён.')
    await page.goto('/dashboard')
    await expect(page.locator(dashboard).locator('[data-widget]:not([hidden]) > .widget-content > details > summary').first()).toHaveText(panelNames.nutrition)
    await checkGaps(page, kept.length)
    await capture(page, `dashboard-half-1440-${theme}`)
    await page.goto('/settings')
    await expect(preference(kept[0]!.id)).toBeEnabled()
    for (const { id } of kept.slice(0, -1)) await preference(id).uncheck()
    await expect(caption).toContainText('Включено 1 из')
    await expect(preference(kept.at(-1)!.id)).toBeEnabled()
    await page.goto('/dashboard')
    await checkGaps(page, 1)
    await capture(page, `dashboard-single-1440-${theme}`)
    await page.goto('/settings')
    await expect(preference(kept.at(-1)!.id)).toBeChecked()
    await preference(kept.at(-1)!.id).uncheck()
    await expect(caption).toContainText('Включено 0 из')
    await expect(preference(kept.at(-1)!.id)).toBeEnabled()
    await page.goto('/dashboard')
    await checkGaps(page, 0)
    await expect(page.getByRole('link', { name: 'Настроить панели' })).toBeVisible()
    await page.getByRole('link', { name: 'Настроить панели' }).click()
    await expect(preference('starter')).toBeEnabled()
    await expect(preference('starter')).not.toBeChecked()
    await preference('starter').check()
    await expect(settings.getByRole('status')).toHaveText('Видимость сохранена.')
    await expect(preference('starter')).toBeEnabled()
    await page.goto('/dashboard')
    await checkGaps(page, 1)
    await expect(page.getByRole('link', { name: 'Открыть мастер настройки' })).toBeVisible()
  })
}

test('повторное закрытие сохраняет незаписанный черновик питания', async ({ page }) => {
  await seed(page, 'light', true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/nutrition')
  const trigger = page.getByRole('button', { name: 'Настройки питания' })
  await trigger.click()
  await page.getByLabel('Ручная калорийность поддержания').check()
  const field = page.getByLabel('Калорийность поддержания, ккал')
  await field.fill('2601')
  await trigger.click()
  await expect(field).toBeHidden()
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await trigger.press('Enter')
  await expect(field).toHaveValue('2601')
  await capture(page, 'nutrition-draft-390-light')
})
