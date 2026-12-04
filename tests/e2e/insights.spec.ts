import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createBackup } from '../../src/data/backup'
import { dayNumber, dayString } from '../../src/domain/dates'
import { createSession, finishSession } from '../../src/domain/sessions'
import { plan, profile } from '../training-fixtures'
import { press, plank, template } from '../session-fixtures'

const today = '2026-11-27'
const cycle = { ...plan, id: 'insight-cycle', name: 'Прометей', start: '2026-11-01', end: '2027-02-01', startWeight: 80, targetWeight: 82, overrides: {} }

async function seed(page: Page) {
  await page.clock.setFixedTime(new Date(2026, 10, 27, 12))
  await page.goto('/settings')
  const now = new Date(2026, 10, 26, 12).getTime()
  let id = 0
  const draft = createSession(template, [press, plank], [cycle], now, () => 'stat-' + ++id, [], true, '2026-11-26')
  const set = draft.exercises[0]!.sets.find(({ kind }) => kind === 'work')!
  Object.assign(set, { status: 'done', actual: { weight: 20, reps: 10, pain: false, notes: '' }, endedAt: now + 1000 })
  const backup = createBackup({ settings: { theme: 'dark' }, profile, cycles: [cycle], exercises: [press, plank], templates: [template],
    sessions: [finishSession(draft, now + 60000)], measurements: Array.from({ length: 14 }, (_, index) => ({
      id: 'weight-' + index, date: dayString(dayNumber(today) - 13 + index), createdAt: 100 + index, value: 80, metric: 'weight', notes: '',
    })) })
  await page.getByLabel('Файл резервной копии').setInputFiles({ name: 'atlas.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) })
  await page.getByRole('dialog', { name: 'Заменить данные?' }).getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
}

test.describe('Значения графика по дате', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })

  test('совпадающие точки доступны касанием и клавиатурой', async ({ page }) => {
    await seed(page)
    await page.goto('/measurements')
    const plot = page.getByRole('group', { name: 'График массы тела' })
    const chart = page.locator('.insight-chart').filter({ has: plot })
    const marker = plot.getByRole('button', { name: /^24 нояб/ })
    await expect(marker).toHaveCount(1)
    await expect(marker).toHaveAccessibleName(/Взвешивания: 80 кг.*Средняя за 7 дней: 80 кг/)
    const dot = plot.locator('g[data-tone="fact"] .insight-dot').nth(10)
    await dot.scrollIntoViewIfNeeded()
    const box = (await dot.boundingBox())!
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
    const readings = chart.getByRole('status')
    await expect(readings).toHaveText(/24 нояб.*Взвешивания: 80 кг.*Средняя за 7 дней: 80 кг/)
    await expect(marker).toHaveCSS('outline-style', 'none')

    const next = plot.getByRole('button', { name: /^25 нояб/ })
    await marker.press('Tab')
    await expect(next).toBeFocused()
    await expect(next).toHaveCSS('stroke-dasharray', /4px,\s*3px/)
    await next.press('Space')
    await expect(readings).toContainText('25 нояб')
    const date = chart.getByRole('combobox', { name: 'Дата на графике' })
    await date.press('ArrowDown')
    await expect(readings).toContainText('24 нояб')
    await date.selectOption('2026-11-14')
    await expect(readings).toContainText('Взвешивания: 80 кг')
    await expect(readings).not.toContainText('Средняя за 7 дней')
  })
})

test('записывает, редактирует и удаляет вес, использует последнюю запись в питании', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await seed(page)
  await page.goto('/dashboard')
  const home = page.getByRole('region', { name: 'Актуальный вес' })
  await expect(home.getByText('80 кг', { exact: true })).toBeVisible()
  await home.getByRole('link', { name: 'Записать вес' }).click()
  const mass = page.getByRole('region', { name: 'Масса тела' })
  await expect(mass.getByLabel('Вес, кг')).toHaveValue('80')
  await mass.getByLabel('Вес, кг').fill('81.25')
  await mass.getByLabel('Заметка').fill('Утренний замер')
  await mass.getByRole('button', { name: 'Сохранить замер' }).click()
  await expect(mass.getByText('81,25 кг', { exact: true })).toBeVisible()
  await page.getByText('История замеров', { exact: true }).click()
  const first = page.getByRole('listitem').filter({ hasText: 'Утренний замер' })
  await first.getByRole('button', { name: 'Изменить' }).click()
  await mass.getByLabel('Вес, кг').fill('82.4')
  await mass.getByRole('button', { name: 'Сохранить замер' }).click()
  await expect(mass.getByText('82,4 кг', { exact: true })).toBeVisible()
  await page.goto('/nutrition')
  await page.getByText('Как это рассчитано', { exact: true }).click()
  await expect(page.getByText(/82,4 кг по замеру/)).toBeVisible()
  await page.goto('/measurements')
  await expect(page.locator('.insight-history')).toHaveAttribute('open', '')
  await first.getByRole('button', { name: 'Удалить' }).click()
  await page.getByRole('dialog', { name: 'Удалить замер?' }).getByRole('button', { name: 'Удалить замер' }).click()
  await expect(mass.getByText('80 кг', { exact: true })).toHaveCount(2)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
})

test('показывает подтверждённый подход и согласует поправку питания с завтрашнего дня', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await seed(page)
  await page.goto('/analytics')
  const stat = page.getByRole('region', { name: 'Тренировочная статистика' })
  await expect(stat.getByText('Грудь', { exact: true })).toBeVisible()
  await page.getByRole('region', { name: 'Выполненные упражнения' }).getByRole('link', { name: press.name }).click()
  const detail = page.getByRole('region', { name: 'Паспорт упражнения' })
  await expect(detail.getByText('20 кг на гантель', { exact: true })).toBeVisible()
  await page.goto('/nutrition')
  const adapt = page.getByRole('region', { name: 'Адаптация питания' })
  await expect(adapt.getByText('Фактический темп', { exact: true })).toBeVisible()
  await adapt.getByLabel(/придерживался рекомендованной калорийности/).selectOption('uncertain')
  await expect(adapt.getByText(/Фактическая калорийность неизвестна/)).toBeVisible()
  await expect(adapt.getByRole('button', { name: 'Применить корректировку' })).toHaveCount(0)
  await adapt.getByLabel(/придерживался рекомендованной калорийности/).selectOption('yes')
  await adapt.getByRole('button', { name: 'Изменить вручную' }).click()
  await adapt.getByLabel('Шаг корректировки, ккал').fill('50')
  await adapt.getByRole('button', { name: 'Применить корректировку' }).click()
  await expect(adapt.getByText('Корректировка сохранена и вступит в силу завтра.')).toBeVisible()
  await expect(adapt.getByText(/Решение уже сохранено/)).toBeVisible()
  await adapt.getByText('История корректировок', { exact: true }).click()
  await expect(adapt.getByText(/28 нояб.*ккал/)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1440)
})
