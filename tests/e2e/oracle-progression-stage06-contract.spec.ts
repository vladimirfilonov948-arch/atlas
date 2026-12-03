import { expect, test } from '@playwright/test'
import { createBackup } from '../../src/data/backup'
import { createSession } from '../../src/domain/sessions'
import { press, template } from '../session-fixtures'

test('O02 · Chromium показывает измеренный блок и подтверждает его вместо среднего веса', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 900 })
  const at = Date.parse('2026-12-03T11:00:00Z')
  await page.clock.setFixedTime(new Date(at + 100_000))
  const prescription = { kind: 'external', baseWeight: 25, weightStep: 2.5, unit: 'kg', weightBasis: 'total',
    progression: 'double', minReps: 10, maxReps: 12, workSets: 4, warmupSets: 0, restSeconds: 30, secondsPerRep: 3, rir: 2 } as const
  const lift = { ...press, name: 'Румынская тяга', equipment: 'barbell' as const, prescription }
  const program = { ...template, items: [{ id: 'oracle-o02-position', exerciseId: lift.id, prescription }] }
  let id = 0
  const active = createSession(program, [lift], [], at, () => 'oracle-o02-' + ++id, [], true, '2026-12-03')
  active.exercises[0]!.sets.forEach((set, index) => {
    set.status = 'done'
    set.endedAt = at + 1000 * (index + 1)
    set.target = { ...set.target, goalReps: [11, 11, 10, 10][index]! }
    set.actual = { reps: [12, 12, 12, 10][index]!, weight: [20, 30, 30, 30][index]!, pain: false, notes: '' }
  })
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'o02.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(createBackup({
      settings: {}, exercises: [lift], templates: [program], sessions: [active],
    }))),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await page.goto('/workouts/session/' + active.id)
  const guide = page.getByRole('region', { name: 'Тренировочный ассистент' })
  const forecast = guide.getByRole('region', { name: 'Прогноз следующей цели' })
  await guide.getByRole('button', { name: 'Завершить упражнение', exact: true }).click()
  await expect(forecast.getByRole('button', { name: /^Сделано/ })).toContainText('46 повт.')
  await expect(forecast.locator('.guide-forecast-change')).toContainText('46/42 повт.')
  await expect(forecast.locator('.guide-forecast-change')).toContainText('+9,5%')
  await forecast.getByRole('button', { name: /^Следующая цель/ }).click()
  await expect(forecast.getByText('30 кг · 10/10/10/10 повт.', { exact: true })).toBeVisible()
  await expect(forecast.getByText(/На 30 кг выполнено 3 из 4/)).toBeVisible()
  await expect(forecast.getByText(/Средний вес.*27,39/)).toBeVisible()
  await forecast.evaluate(panel => panel.scrollIntoView({ block: 'center' }))
  await forecast.screenshot({ path: info.outputPath('o02-stable-block.png') })

  await guide.getByRole('button', { name: 'Завершить тренировку', exact: true }).click()
  const recommendation = page.locator('.result-goal')
  await recommendation.locator('summary').first().click()
  await recommendation.getByRole('button', { name: 'Принять', exact: true }).click()
  const confirmation = page.getByRole('dialog')
  await expect(confirmation).toContainText('30 кг · 10/10/10/10 повт. · 4 подх.')
  await confirmation.getByRole('button', { name: 'Подтвердить', exact: true }).click()
  await expect(recommendation.getByText('Принято.', { exact: true })).toBeVisible()
})
