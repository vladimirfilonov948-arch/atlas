import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createBackup } from '../../src/data/backup'
import type { AtlasData } from '../../src/data/model'
import { fieldData, fieldTime } from '../field-regression-fixture'
import { plan } from '../training-fixtures'

async function importFixture(page: Page, data: AtlasData) {
  await page.clock.setFixedTime(fieldTime)
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'synthetic.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(createBackup(data))),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
}

test('D01 · Ассистент видит историю шести упражнений при смене веса и числа подходов', async ({ page }) => {
  const data = fieldData()
  await importFixture(page, data)
  await page.goto('/workouts/session/' + data.sessions[1]!.id)
  await expect(page.getByRole('heading', { name: 'Итоги тренировки', exact: true })).toBeVisible()
  const results = page.getByRole('region', { name: 'Результаты по упражнениям' })
  for (const exercise of data.exercises) {
    const row = results.locator('details').filter({ hasText: exercise.name })
    await row.locator('summary').click()
    await expect(row.getByText(/Прошлый результат/)).toContainText('34')
  }
  await expect(page.getByText('Личные рекорды', { exact: true })).toHaveCount(0)
})

test('D02 · восстановленный результат переносит локальные цели в ближайшее занятие', async ({ page }) => {
  const data = fieldData()
  await importFixture(page, data)
  const path = '/workouts/session/' + data.sessions[1]!.id
  await page.goto(path)
  await expect(page.getByRole('heading', { name: 'Цели следующих тренировок', exact: true })).toBeVisible()
  await page.goto(path + '?edit=1')
  const changes = page.getByRole('region', { name: 'Изменения в тренировке' })
  await changes.getByText('Выбрать цели для переноса', { exact: true }).click()
  await changes.getByRole('checkbox', { name: /Проверочное упражнение 5/ }).check()
  await changes.getByRole('button', { name: 'На ближайшее занятие', exact: true }).click()
  await expect(changes.getByRole('status')).toHaveText('Цели сохранены для ближайшего занятия.')
})

test('D04 · детали упражнения из Ассистента открывают только его редактор', async ({ page }) => {
  const data = fieldData()
  const latest = data.sessions[1]!
  await importFixture(page, data)
  await page.goto('/workouts/session/' + latest.id + '?exercise=' + latest.exercises[0]!.id)
  await page.getByRole('link', { name: 'Детали упражнения' }).click()
  await expect(page.getByRole('heading', { name: 'Детали упражнения', exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Итоговый экран ассистента' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: data.exercises[0]!.name, exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'К итогам тренировки' }).click()
  await expect(page.getByRole('heading', { name: 'Итоги тренировки', exact: true })).toBeVisible()
})

for (const theme of ['light', 'dark'] as const) test(`D03 · замеры в ${theme}`, async ({ page }, info) => {
  const labels = ['Пользовательский замер с длинным названием', 'Точный замер', 'Трёхзначное значение']
  const metrics = labels.map((name, index) => ({ id: 'custom-' + index, name, unit: 'см', hidden: false }))
  await importFixture(page, {
    settings: { theme }, cycles: [{ ...plan, id: 'field-cycle', start: '2026-10-01', end: '2026-10-30', overrides: {} }],
    measurementMetrics: metrics,
    measurements: [92, 48.375, 123.45].map((value, index) => ({ id: 'value-' + index, metric: metrics[index]!.id,
      date: '2026-10-20', value, createdAt: fieldTime, notes: '' })),
  })
  for (const width of [320, 375, 390, 430]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/measurements')
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await expect(page.getByRole('heading', { name: 'Изменения за цикл' })).toBeVisible()
    const card = page.getByRole('region', { name: 'Обхваты тела' })
    await expect(card.getByRole('term').filter({ hasText: labels[0]! })).toBeVisible()
    await card.scrollIntoViewIfNeeded()
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: info.outputPath(`D03-замеры-${width}-${theme}.png`), animations: 'disabled' })
    for (const label of labels) {
      const row = card.locator('dl > div').filter({ hasText: label })
      await expect(row.locator('dd')).toHaveCSS('white-space', 'nowrap')
      await expect(row.locator('small')).toHaveCount(0)
      const [name, value] = await row.locator('dt,dd').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()))
      expect(name.right).toBeLessThanOrEqual(value.left)
      expect(value.height).toBeLessThan(25)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  }
})
