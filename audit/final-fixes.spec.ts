import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { appendFileSync, mkdirSync } from 'node:fs'
import { createBackup } from '../src/data/backup'
import { fixture, at, longExercise } from './fixture'

const output = process.env.ATLAS_AUDIT_EVIDENCE ?? 'audit-results/evidence'
mkdirSync(output, { recursive: true })
const report = (entry: object) => appendFileSync(`${output}/final-fixes.jsonl`, JSON.stringify(entry) + '\n')

async function install(page: Page, backup: ReturnType<typeof fixture>) {
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'extreme-final.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
}

async function openPosition(page: Page) {
  const session = page.getByRole('region', { name: 'Сегодняшняя тренировка' })
  await session.getByLabel('Действия с тренировкой').click()
  await session.getByRole('button', { name: 'Изменить занятие' }).click()
  await page.getByText('Состав этого занятия', { exact: true }).click()
  await page.getByRole('button', { name: 'Параметры · ' + longExercise, exact: true }).click()
  return page.getByRole('dialog', { name: longExercise, exact: true })
}

for (const theme of ['light', 'dark'] as const) {
  test(`черновик позиции, проверка и сохранение при выходе · ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.clock.setFixedTime(at)
    await page.goto('/settings')
    await install(page, fixture(4, theme, 1))
    await page.getByRole('link', { name: 'Ассистент', exact: true }).click()
    const position = await openPosition(page)
    const weight = position.getByLabel('Базовый рабочий вес', { exact: true })
    // 37.125 × 75% = 27.84375, nearest available load at a 0.375 kg step is 27.75.
    await expect(weight).toHaveValue('27.75')
    await weight.fill('44.375')
    await page.goBack()
    const confirm = page.getByRole('dialog', { name: 'Уйти без сохранения?' })
    await expect(confirm).toBeVisible()
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: width < 500 ? 844 : 960 })
      const geometry = await confirm.evaluate(node => {
        const box = node.getBoundingClientRect()
        const buttons = [...node.querySelectorAll('button')].map(button => button.getBoundingClientRect())
        return {
          width: box.width, height: box.height,
          topDifference: Math.max(...buttons.map(button => button.top)) - Math.min(...buttons.map(button => button.top)),
          minTarget: Math.min(...buttons.map(button => Math.min(button.width, button.height))),
          centerDifference: Math.abs((buttons[0]!.left + buttons.at(-1)!.right - box.left - box.right) / 2),
        }
      })
      expect(geometry.width).toBeLessThanOrEqual(248)
      expect(geometry.minTarget).toBeGreaterThanOrEqual(44)
      expect(geometry.topDifference).toBeLessThanOrEqual(1)
      expect(geometry.centerDifference).toBeLessThanOrEqual(1)
      await page.screenshot({ path: `${output}/back-${width}-${theme}.png`, animations: 'disabled' })
      report({ id: 'XT-01-dialog', theme, viewportWidth: width, ...geometry })
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await confirm.getByRole('button', { name: 'Остаться (Отмена)', exact: true }).click()
    await expect(confirm).toBeHidden()
    await expect(weight).toHaveValue('44.375')
    await weight.focus()
    await page.keyboard.press('Escape')
    const local = page.getByRole('dialog', { name: 'Отменить правку позиции?' })
    await expect(local).toBeVisible()
    await local.getByRole('button', { name: 'Отмена', exact: true }).click()
    await expect(weight).toHaveValue('44.375')

    await weight.fill('-1')
    await page.goBack()
    await confirm.getByRole('button', { name: 'Сохранить и уйти', exact: true }).click()
    await expect(confirm.getByRole('alert')).toContainText('Сохранить не удалось')
    await expect(page).toHaveURL(/\/$/)
    await confirm.getByRole('button', { name: 'Остаться (Отмена)', exact: true }).click()
    await expect(weight).toHaveValue('-1')
    await weight.fill('44.375')
    await position.getByText('Цели отдельных подходов', { exact: true }).click()
    await position.getByLabel('Повторы · подход 1', { exact: true }).fill('7')
    await position.getByLabel('Повторы · подход 2', { exact: true }).fill('6')
    await page.screenshot({ path: `${output}/phone-draft-${theme}.png`, animations: 'disabled' })
    await page.goBack()
    await confirm.getByRole('button', { name: 'Сохранить и уйти', exact: true }).click()
    await expect(page).toHaveURL(/\/settings$/)
    await page.getByRole('link', { name: 'Ассистент', exact: true }).click()
    const restored = (await openPosition(page)).getByLabel('Базовый рабочий вес', { exact: true })
    await expect(restored).toHaveValue('44.375')
    await position.getByText('Цели отдельных подходов', { exact: true }).click()
    await expect(position.getByLabel('Повторы · подход 1', { exact: true })).toHaveValue('7')
    await expect(position.getByLabel('Повторы · подход 2', { exact: true })).toHaveValue('6')
    await restored.fill('50')
    await page.goBack()
    await confirm.getByRole('button', { name: 'Уйти без сохранения', exact: true }).click()
    await expect(page).toHaveURL(/\/settings$/)
    await page.getByRole('link', { name: 'Ассистент', exact: true }).click()
    await expect((await openPosition(page)).getByLabel('Базовый рабочий вес', { exact: true })).toHaveValue('44.375')
    report({ id: 'XT-01', theme, width: 390, cancel: 44.375, invalid: 'blocked', saved: 44.375, discarded: 50 })
  })

  test(`замеры, переключение формы и сохранение · ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.clock.setFixedTime(at)
    await page.goto('/settings')
    await install(page, fixture(4, theme, 1))
    await page.goto('/measurements?record=weight')
    const weight = page.locator('form.insight-form input[name=weight]')
    await expect(weight).toHaveValue('69.425')
    await weight.fill('79.625')
    await page.getByRole('button', { name: 'Добавить замеры тела', exact: true }).click()
    const confirm = page.getByRole('dialog', { name: 'Уйти без сохранения?' })
    await confirm.getByRole('button', { name: 'Остаться (Отмена)', exact: true }).click()
    await expect(weight).toHaveValue('79.625')
    await page.getByRole('button', { name: 'Добавить замеры тела', exact: true }).click()
    await page.screenshot({ path: `${output}/phone-measurements-${theme}.png`, animations: 'disabled' })
    await confirm.getByRole('button', { name: 'Сохранить и уйти', exact: true }).click()
    await expect(page.getByText('Новые замеры тела', { exact: true })).toBeVisible()
    await expect(page.getByText('Замер сохранён.', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Записать вес', exact: true }).click()
    await expect(weight).toHaveValue('79.625')
    report({ id: 'XT-02', theme, width: 390, cancel: 79.625, saved: 79.625 })
  })

  test(`геометрия истории, аналитики, календаря и сохранённой композиции · ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 960 })
    await page.clock.setFixedTime(at)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/settings')
    await install(page, fixture(4, theme, 1))
    const verticalGap = (selector: string, next: string) => page.evaluate(([selector, next]) => {
      const first = document.querySelector(selector!)!.getBoundingClientRect()
      const second = document.querySelector(next!)!.getBoundingClientRect()
      return second.top - first.bottom
    }, [selector, next])
    const horizontalGap = (selector: string, next: string) => page.evaluate(([selector, next]) => {
      const first = document.querySelector(selector!)!.getBoundingClientRect()
      const second = document.querySelector(next!)!.getBoundingClientRect()
      return second.left - first.right
    }, [selector, next])

    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 960 })
      await page.goto('/workouts?view=history')
      await expect(page.locator('.workout-cards article').nth(1)).toBeVisible()
      const gap = await verticalGap('.workout-cards article:first-child', '.workout-cards article:nth-child(2)')
      expect(gap).toBeCloseTo(8, 0)
      await page.screenshot({ path: `${output}/history-${width}-${theme}.png`, animations: 'disabled' })
      report({ id: 'XT-G02', theme, width, gap })
    }

    await page.goto('/calendar')
    await expect(page.locator('.calendar-cards [data-widget=cycles]')).toBeVisible()
    const calendarGap = await horizontalGap('.calendar-cards [data-widget=month]', '.calendar-cards [data-widget=cycles]')
    expect(calendarGap).toBeCloseTo(8, 0)
    report({ id: 'XT-G01-calendar', theme, width: 1280, gap: calendarGap })

    await page.goto('/analytics')
    await expect(page.locator('[data-widget=strength]')).toBeVisible()
    await page.evaluate(async () => { await document.fonts.ready })
    for (const width of [1024, 1280, 1440, 1920]) {
      await page.setViewportSize({ width, height: 960 })
      await expect.poll(() => verticalGap('[data-widget=training]', '[data-widget=strength]')).toBeCloseTo(8, 0)
      await page.locator('[data-widget=training]').scrollIntoViewIfNeeded()
      await page.screenshot({ path: `${output}/analytics-${width}-${theme}.png`, animations: 'disabled' })
      report({ id: 'XT-G03', theme, width, gap: await verticalGap('[data-widget=training]', '[data-widget=strength]') })
    }

    const { data } = fixture(4, theme, 1)
    await page.goto('/settings')
    await install(page, createBackup({ ...data, settings: { ...data.settings, cardLayouts: { nutrition: { desktop: [
      { id: 'week', rank: 0, size: 'S', column: 1 }, { id: 'water', rank: 1, column: 2 }, { id: 'intake', rank: 2, column: 1 },
    ] } } } }))
    for (const width of [1024, 1920]) {
      await page.setViewportSize({ width, height: 960 })
      await page.goto('/nutrition')
      const compact = page.locator('[data-widget=week]')
      await expect(compact).toHaveAttribute('data-size', 'S')
      await expect(compact).toHaveAttribute('data-column', '1')
      await expect(page.locator('[data-widget=water]')).toHaveAttribute('data-column', '2')
      await expect.poll(() => horizontalGap('[data-widget=week]', '[data-widget=water]')).toBeCloseTo(8, 0)
      const axis = await compact.evaluate(element => element.getBoundingClientRect().top -
        document.querySelector('[data-widget=water]')!.getBoundingClientRect().top)
      expect(Math.abs(axis)).toBeLessThanOrEqual(1)
      await page.screenshot({ path: `${output}/nutrition-${width}-${theme}.png`, animations: 'disabled' })
      report({ id: 'XT-G04', theme, width, gap: await horizontalGap('[data-widget=week]', '[data-widget=water]'), axis })
    }
  })
}

test('перезагрузка запрашивает системное подтверждение и оставляет черновик при отмене', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.clock.setFixedTime(at)
  await page.goto('/settings')
  await install(page, fixture(4, 'light', 1))
  await page.goto('/')
  const position = await openPosition(page)
  const weight = position.getByLabel('Базовый рабочий вес', { exact: true })
  await weight.fill('44.375')
  const dialog = page.waitForEvent('dialog')
  await page.evaluate(() => { setTimeout(() => location.reload(), 0) })
  const warning = await dialog
  expect(warning.type()).toBe('beforeunload')
  await warning.dismiss()
  await expect(weight).toHaveValue('44.375')
  report({ id: 'XT-01', navigation: 'reload', browserWarning: true, cancel: 44.375 })
})
