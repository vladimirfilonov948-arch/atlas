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
  await forecast.getByText('Почему такая цель', { exact: true }).click()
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

const singleRepCases = [
  { title: 'двойная, один повтор ниже цели', progression: 'double', minReps: 8, maxReps: 12, nextWeight: '50' },
  { title: 'двойная, цель в один повтор достигнута', progression: 'double', minReps: 1, maxReps: 1, nextWeight: '52,5' },
  { title: 'линейная, цель в один повтор достигнута', progression: 'linear', minReps: 1, maxReps: 12, nextWeight: '52,5' },
] as const

for (const scenario of singleRepCases) {
  test(scenario.title, async ({ page }, info) => {
    await page.setViewportSize({ width: 390, height: 900 })
    await page.clock.setFixedTime(new Date('2026-12-03T12:00:00'))
    const { progression, minReps, maxReps, nextWeight } = scenario
    const prescription = { kind: 'external', baseWeight: 50, weightStep: 2.5, unit: 'kg', weightBasis: 'total',
      progression, minReps, maxReps, workSets: 1, warmupSets: 0, restSeconds: 0, secondsPerRep: 3, rir: 2 } as const
    const lift = { ...press, prescription }
    const program = { ...template, items: [{ id: 'oracle-one-rep-position', exerciseId: lift.id, prescription }] }
    await page.goto('/settings')
    await page.getByLabel('Файл резервной копии').setInputFiles({
      name: 'one-rep.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(createBackup({
        settings: {}, exercises: [lift], templates: [program],
        planned: [{ id: 'one-rep-next', templateId: program.id, date: '2026-12-04', manual: true, source: 'manual', status: 'planned' }],
      }))),
    })
    await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
    await expect(page.getByText(/Данные импортированы/)).toBeVisible()
    await page.goto('/workouts')
    await page.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
    const guide = page.getByRole('region', { name: 'Тренировочный ассистент' })
    const goal = guide.getByRole('group', { name: 'Цель по повторениям' })
    await expect(goal.locator('b')).toHaveText(`${minReps} повт.`)
    await expect(goal.getByRole('button')).toHaveCount(0)
    await guide.getByRole('button', { name: 'Начать подход', exact: true }).click()
    await guide.getByRole('button', { name: 'Закончить подход', exact: true }).click()
    await guide.getByRole('button', { name: 'Другое', exact: true }).click()
    await guide.getByLabel('Фактические повторения', { exact: true }).fill('1')
    await guide.getByRole('button', { name: 'Сохранить повторения' }).click()
    const forecast = guide.getByRole('region', { name: 'Прогноз следующей цели' })
    await expect(forecast.getByRole('button', { name: /^Сделано/ })).toContainText('1 повт.')
    await forecast.getByRole('button', { name: /^Следующая цель/ }).click()
    await expect(forecast.getByText(`${nextWeight} кг · ${minReps} повт.`, { exact: true })).toBeVisible()
    await forecast.screenshot({ path: info.outputPath('single-rep-forecast.png') })
    await guide.getByRole('button', { name: 'Завершить упражнение', exact: true }).click()
    await guide.getByRole('button', { name: 'Завершить тренировку', exact: true }).click()
    const result = page.locator('.result-goal')
    await expect(result.locator('summary').first()).toContainText(`${nextWeight} кг · ${minReps} повт.`)
    if (nextWeight !== '50') {
      await result.locator('summary').first().click()
      await result.getByRole('button', { name: 'Принять', exact: true }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Подтвердить', exact: true }).click()
      await expect(result.getByText('Принято.', { exact: true })).toBeVisible()
    }
    await page.clock.setFixedTime(new Date('2026-12-04T12:00:00'))
    await page.goto('/')
    await page.getByRole('region', { name: 'Сегодняшняя тренировка' }).getByRole('button', { name: 'Начать тренировку', exact: true }).click()
    await expect(goal.locator('b')).toHaveText(`${minReps} повт.`)
    await expect(guide.getByRole('button', { name: 'Изменить фактический вес' })).toContainText(`${nextWeight} кг`)
  })
}
