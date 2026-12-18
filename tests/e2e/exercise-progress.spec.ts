import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createBackup } from '../../src/data/backup'
import { createSession, finishSession } from '../../src/domain/sessions'
import { press, template } from '../session-fixtures'

let sequence = 0
const program = { ...template, items: template.items.slice(0, 1) }
function workout(day: number, hour: number, weight: number, equipment: 'barbell' | 'machine' = 'barbell') {
  const date = '2026-12-' + day
  const at = new Date(2026, 11, day, hour).getTime()
  const draft = createSession(program, [{ ...press, equipment }], [], at, () => 'progress-' + ++sequence, [], true, date)
  for (const [index, set] of draft.exercises[0]!.sets.entries()) {
    set.status = 'done'
    set.endedAt = at + 1000
    set.actual = { weight: index ? weight : 5, reps: index ? 12 - index : 12, notes: '', pain: false }
  }
  return finishSession(draft, at + 60_000)
}

async function open(page: Page, sessions: ReturnType<typeof workout>[]) {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.clock.setFixedTime(new Date(2026, 11, 18, 12))
  await page.goto('/settings')
  const data = createBackup({ settings: {}, exercises: [press], templates: [program], sessions })
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'progress.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await page.goto('/analytics')
  await page.getByRole('button', { name: 'Упражнения', exact: true }).click()
  const recent = page.getByRole('dialog', { name: 'Недавние упражнения' })
  await recent.getByRole('searchbox').fill('жим')
  await recent.getByRole('link', { name: /Жим гантелей/ }).click()
  await expect(page.locator('.progress-plot')).toBeInViewport()
}

test('Прогресс · выбор сессии, смена показателя и правка в истории', async ({ page }) => {
  test.setTimeout(60_000)
  const earlier = workout(17, 8, 20)
  await open(page, [earlier, workout(17, 18, 25)])
  const graph = page.getByRole('group', { name: 'Фактические результаты упражнения' })
  const markers = graph.getByRole('button')
  await expect(markers).toHaveCount(2)
  await expect(page.locator('.progress-change')).toContainText('+25%')
  await expect(page.locator('.progress-difference')).toContainText('+5 кг')
  await markers.first().click()
  const selected = page.locator('.progress-date b')
  await expect(selected).toContainText('08:00')
  const firstSet = page.locator('.progress-sets tbody tr:not([data-warmup])').first()
  await expect(firstSet.locator('td')).toHaveText(['20', '11'])
  await page.getByRole('button', { name: 'Объём', exact: true }).click()
  await expect(markers.first()).toHaveAttribute('aria-pressed', 'true')
  await expect(markers.first()).toHaveAccessibleName(/600 кг/)
  await page.getByRole('button', { name: 'К последней тренировке' }).click()
  await expect(selected).toContainText('18:00')
  await markers.last().press('ArrowLeft')
  await expect(markers.first()).toBeFocused()
  await page.getByRole('link', { name: 'Открыть тренировку' }).click()
  await expect(page).toHaveURL(new RegExp(earlier.id + '$'))
  const exercise = page.locator('.assistant-result-exercise').first()
  await exercise.locator('summary').click()
  const set = exercise.getByRole('button', { name: /^Подход 1\b/ })
  await expect(set).toContainText('20 кг')
  await expect(set).toContainText('11 повт.')
  await set.click()
  await exercise.getByLabel('Фактические повторения').fill('10')
  await exercise.getByRole('button', { name: 'Сохранить результат' }).click()
  await expect(set).toContainText('10 повт.')
  await page.getByRole('link', { name: 'Вернуться в паспорт' }).click()
  await page.reload()
  await expect(selected).toContainText('08:00')
  await expect(markers.first()).toHaveAccessibleName(/580 кг/)
  await expect(firstSet.locator('td')).toHaveText(['20', '10'])
  await page.getByRole('link', { name: 'Открыть тренировку' }).click()
  await exercise.locator('summary').click()
  await exercise.getByRole('link', { name: 'Детали упражнения' }).click()
  await page.getByRole('link', { name: 'Паспорт упражнения' }).click()
  await expect(selected).toContainText('08:00')
})

test('Прогресс · одна запись, нулевой вес и возврат из пустого периода', async ({ page }) => {
  await open(page, [workout(12, 9, 0)])
  await expect(page.locator('.progress-hit')).toHaveCount(1)
  await expect(page.locator('.progress-plot polyline')).toHaveCount(0)
  await expect(page.locator('.progress-date b')).toContainText('12 дек. 2026')
  await expect(page.locator('.progress-metrics button').first()).toContainText('0 кг')
  await expect(page.locator('.progress-difference')).toHaveText('Первый результат за период')
  await page.getByRole('button', { name: 'Всё время' }).click()
  await page.getByLabel('С даты').fill('2026-12-14')
  await page.getByRole('button', { name: 'Готово' }).click()
  await expect(page.locator('.progress-hit')).toHaveCount(0)
  await page.getByRole('button', { name: 'Показать всю историю' }).click()
  await expect(page.locator('.progress-hit')).toHaveCount(1)
})

test('Прогресс · возвращение к первому оборудованию, выбор вручную и геометрия', async ({ page }) => {
  await open(page, [workout(11, 8, 20), workout(13, 9, 80, 'machine'), workout(15, 9, 22)])
  const series = page.getByLabel('Серия нагрузки')
  await expect(series.locator('option:checked')).toContainText('Штанга')
  await expect(page.locator('.progress-difference')).toContainText('+2 кг')
  await expect(page.locator('.progress-hit')).toHaveCount(2)
  await series.selectOption({ index: 1 })
  await page.reload()
  await expect(page.locator('.progress-hit')).toHaveCount(1)
  await expect(page.locator('.progress-overview dd').last()).toHaveText('0')
  await expect(page.locator('.progress-metrics')).toContainText('80 кг')
  for (const width of [320, 390, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.evaluate(() => document.fonts.ready)
    const metrics = await page.evaluate(() => {
      const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect()
      const a = box('.progress-chart')
      const b = box('.progress-session')
      return { overflow: document.documentElement.scrollWidth - innerWidth,
        gap: innerWidth >= 1024 ? b.left - a.right : b.top - a.bottom,
        controls: [...document.querySelectorAll('.progress-chart button, .progress-date, .progress-select')].map(e => {
          const r = e.getBoundingClientRect()
          return Math.min(r.width, r.height)
        }) }
    })
    expect(metrics.overflow).toBe(0)
    expect(Math.abs(metrics.gap - 8)).toBeLessThanOrEqual(1)
    expect(Math.min(...metrics.controls)).toBeGreaterThanOrEqual(44)
  }
})

test('Аналитика · поиск с клавиатуры, показатели и компактная справка', async ({ page }) => {
  const session = { ...workout(15, 8, 24), manualDurationSeconds: 2700 }
  await open(page, [session])
  await page.getByRole('link', { name: 'Назад к источнику' }).click()
  const analytics = page.getByRole('region', { name: 'Тренировочная статистика' })
  await expect(analytics.locator('dt').filter({ hasText: 'В среднем' }).locator('..')).toContainText('45 мин')
  const help = page.locator('.context-help:not(.context-intro)')
  await expect(help.locator('summary').first()).toBeVisible()
  expect((await help.boundingBox())!.height).toBeLessThanOrEqual(46)
  expect((await help.locator('summary').first().boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await help.locator('summary').first().click()
  await expect(help.getByRole('link', { name: 'Открыть руководство' })).toBeVisible()
  const index = page.getByRole('region', { name: 'Выполненные упражнения' })
  const input = index.getByRole('searchbox')
  await input.click()
  await expect(index.getByRole('button', { name: 'Свернуть список упражнений' })).toHaveAttribute('aria-expanded', 'true')
  await input.fill('гантел')
  await input.press('ArrowDown')
  await expect(index.getByRole('link', { name: press.name })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(index.getByRole('button', { name: 'Раскрыть список упражнений' })).toHaveAttribute('aria-expanded', 'false')
  await input.click()
  await input.press('Enter')
  await expect(page.getByRole('heading', { name: press.name })).toBeVisible()
})
