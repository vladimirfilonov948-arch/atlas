import { writeFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createBackup } from '../../src/data/backup'
import type { AtlasData } from '../../src/data/model'
import { fieldData, fieldTime } from '../field-regression-fixture'
import { plan } from '../training-fixtures'
import { defaultMetrics } from '../../src/domain/measurements'
import { measurementBounds } from './measurement-bounds'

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

for (const theme of ['light', 'dark'] as const) test(`D03 · замеры в ${theme}`, async ({ page, browserName }, info) => {
  const metrics = [...defaultMetrics,
    { id: 'biceps', name: 'Бицепс', unit: 'см', hidden: false },
    { id: 'custom-long', name: 'Пользовательский замер с длинным названием', unit: 'см', hidden: false },
    { id: 'custom-precision', name: 'Точный замер', unit: 'условных ед.', hidden: false },
  ]
  const values = [40, 109, 129, 36, 30, 90, 100.5, 59, 37.5, 35, 92, 48.38]
  await importFixture(page, {
    settings: { theme }, cycles: [{ ...plan, id: 'field-cycle', start: '2026-10-01', end: '2026-10-30', overrides: {} }],
    measurementMetrics: metrics,
    measurements: metrics.flatMap(({ id }, index) => [{ id: id + '-first', metric: id, date: '2026-10-03',
      value: values[index]! - 2, createdAt: fieldTime - 17 * 86_400_000, notes: '' },
    { id: id + '-current', metric: id, date: '2026-10-20', value: values[index]!, createdAt: fieldTime, notes: '' }]),
  })
  for (const width of [320, 375, 390, 430]) {
    await page.setViewportSize({ width, height: 1600 })
    await page.goto('/measurements')
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    const card = page.getByRole('region', { name: 'Обхваты тела' })
    await expect(card.getByRole('heading', { name: 'Изменения за цикл' })).toBeVisible()
    await expect(card.locator('dd')).toHaveText(values.map((value, i) => `${String(value).replace('.', ',')} ${metrics[i]!.unit}`))
    await page.evaluate(() => document.fonts.ready)
    await card.evaluate(panel => panel.scrollIntoView({ block: 'center' }))
    const filename = `D03-${browserName}-${width}-${theme}`
    const geometry = await card.evaluate(measurementBounds)
    await card.screenshot({ path: info.outputPath(filename + '.png'), animations: 'disabled' })
    await writeFile(info.outputPath(filename + '.json'), JSON.stringify(geometry, null, 2))
    const { card: panel, list, rows, documentWidth } = geometry
    const left = panel.rect.left + panel.borderLeft + 12
    const right = panel.rect.right - panel.borderRight - 12
    expect.soft([panel.paddingLeft, panel.paddingRight], filename).toEqual([12, 12])
    expect.soft(Math.abs(list.rect.left - left), filename).toBeLessThanOrEqual(1)
    expect.soft(Math.abs(list.rect.right - right), filename).toBeLessThanOrEqual(1)
    expect.soft(documentWidth, filename).toBe(width)
    const rightEdges = rows.flatMap(row => row.valueRects.map(rect => rect.right))
    expect.soft(Math.max(...rightEdges) - Math.min(...rightEdges), filename).toBeLessThanOrEqual(1)
    for (const [index, row] of rows.entries()) {
      const context = `${filename} · ${row.name}`
      expect.soft(row.delta, context).toBe('+2 за цикл · +2 к прошлому')
      expect.soft(row.valueRects, context).toHaveLength(1)
      const value = row.valueRects[0]!
      expect.soft(Math.abs(value.right - right), context).toBeLessThanOrEqual(1)
      expect.soft(value.left, context).toBeGreaterThanOrEqual(left - 1)
      expect.soft(row.words.every(lines => lines === 1), context).toBe(true)
      for (const rect of row.nameRects) {
        expect.soft(rect.left, context).toBeGreaterThanOrEqual(left - 1)
        expect.soft(rect.right, context).toBeLessThanOrEqual(value.left)
      }
      for (const rect of row.deltaRects) {
        expect.soft(rect.left, context).toBeGreaterThanOrEqual(left - 1)
        expect.soft(rect.right, context).toBeLessThanOrEqual(right + 1)
      }
      if (index > 0) expect.soft(row.rect.top - rows[index - 1]!.rect.bottom, context).toBeCloseTo(8, 0)
    }
  }
})
