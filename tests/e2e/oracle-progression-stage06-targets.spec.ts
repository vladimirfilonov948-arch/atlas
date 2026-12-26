import { exerciseResult, expectExerciseGoal, manualAssistant, readyReps, workingWeight } from './assistant-actions'
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { createSession } from '../../src/domain/sessions'
import { createBackup } from '../../src/data/backup'
import { press, template } from '../session-fixtures'

const today = '2026-12-03'
const tomorrow = '2026-12-04'
const prescription = {
  kind: 'external', unit: 'kg', weightBasis: 'total',
  baseWeight: 50, weightStep: 2.5, minReps: 8, maxReps: 12, workSets: 3, warmupSets: 0,
  restSeconds: 30, progression: 'double', rir: 2, secondsPerRep: 3,
} as const
const exercise = { ...press, name: 'Жим ногами', equipment: 'barbell' as const, prescription }
const program = { ...template, items: [{ id: 'oracle-o04-position', exerciseId: exercise.id, prescription }] }

async function startWorkout(page: Page, existingGoals: number[]) {
  await page.setViewportSize({ width: 390, height: 900 })
  const at = Date.parse(today + 'T12:00:00')
  await page.clock.setFixedTime(at)
  let id = 0
  const historical = createSession(program, [exercise], [], at, () => 'stage06-legacy-' + ++id, [], true, today)
  historical.exercises[0]!.sets.forEach((set, index) => {
    const goalReps = existingGoals[index]
    if (goalReps !== undefined) set.target = { ...set.target, goalReps }
  })
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'oracle-o04.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(createBackup({
      settings: {}, wellness: manualAssistant, exercises: [exercise], templates: [program], sessions: [historical],
      planned: [{ id: 'oracle-o04-next', templateId: program.id, date: tomorrow, manual: true, source: 'manual', status: 'planned' }],
    }))),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await page.goto('/workouts/session/' + historical.id)
  return page.getByRole('region', { name: 'Тренировочный ассистент' })
}

async function confirmSet(guide: Locator, reps: number) {
  await guide.getByRole('button', { name: 'Начать подход', exact: true }).click()
  await guide.getByRole('button', { name: 'Закончить подход', exact: true }).click()
  await guide.getByRole('button', { name: 'Другое', exact: true }).click()
  await guide.getByLabel('Фактические повторения', { exact: true }).fill(String(reps))
  await guide.getByRole('button', { name: 'Сохранить повторения' }).click()
}

test('O04/O05 · изменённый план, исправление, подтверждение и следующее занятие', async ({ page }, info) => {
  test.setTimeout(75_000)
  const guide = await startWorkout(page, [10, 10, 10])
  const goal = readyReps(guide)
  const forecast = exerciseResult(guide)
  const proposed = (reps: string) => expectExerciseGoal(forecast, '50 кг · ' + reps + ' повт.')

  await expect(goal).toHaveText('10 повторений')
  await guide.getByRole('button', { name: 'Изменить план · Жим ногами' }).click()
  const editor = page.getByRole('dialog', { name: 'Жим ногами', exact: true })
  await expect(editor.locator('legend')).toHaveText('Повторения по подходам · 8–12')
  await expect(editor.getByLabel('Цель подхода 1, повт.')).toHaveAttribute('min', '8')
  await expect(editor.getByLabel('Цель подхода 1, повт.')).toHaveAttribute('max', '12')
  await expect(editor.getByLabel('Цель подхода 1, повт.')).toBeEditable()
  await editor.getByRole('button', { name: 'Сохранить план упражнения' }).click()
  for (const [index, reps] of [10, 11, 12].entries()) {
    await expect(goal).toHaveText('10 повторений')
    await confirmSet(guide, reps)
    if (index < 2) await guide.getByRole('button', { name: 'Пропустить отдых' }).click()
  }
  await expect(guide.getByRole('region', { name: 'Результат упражнения', exact: true })).toBeVisible()
  await proposed('11/12/12')
  await expect(forecast.locator('.guide-forecast-change')).toContainText('+9 повт.')
  await forecast.evaluate(panel => panel.scrollIntoView({ block: 'center' }))
  await forecast.screenshot({ path: info.outputPath('o04-updated-plan.png') })

  const correct = async (reps: number) => {
    await forecast.getByRole('button', { name: /^Сделано/ }).click()
    await forecast.getByRole('button', { name: /^Подход 2/ }).click()
    const correction = guide.getByRole('region', { name: 'Исправление подхода' })
    await correction.getByLabel('Фактические повторения').fill(String(reps))
    await correction.getByRole('button', { name: 'Сохранить результат' }).click()
    await forecast.getByRole('button', { name: /^Сделано/ }).click()
  }
  await correct(9)
  await proposed('11/10/12')
  await correct(11)
  await page.reload()
  await proposed('11/12/12')
  await guide.getByRole('button', { name: 'Завершить тренировку', exact: true }).click()
  const recommendation = page.locator('.result-goal')
  await expect(recommendation.locator('summary').first()).toContainText('50 кг · 11/12/12 повт.')
  await page.locator('.control-method > summary').click()
  await recommendation.locator('summary').first().click()
  await recommendation.getByRole('button', { name: 'Принять', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Подтвердить', exact: true }).click()
  await expect(recommendation.locator('summary').first()).toContainText('применена')

  await page.goto('/workouts')
  const templateCard = page.getByRole('article', { name: program.name, exact: true })
  await templateCard.getByRole('button', { name: 'Копировать', exact: true }).click()
  const copy = page.getByRole('dialog', { name: 'Копировать программу' })
  await copy.getByText(/^Память упражнения/).click()
  await copy.getByLabel('Решение MEMORY').selectOption({ label: 'Продолжить прогрессию' })
  const proposal = copy.locator('.analytics-next-goal')
  await expect(proposal.locator('strong')).toHaveText('50 кг · 11/12/12 повт. · 3 подх.')
  await proposal.getByLabel('Заменить параметры этой позиции').check()
  await proposal.screenshot({ path: info.outputPath('o05-confirmed-memory.png') })
  await proposal.getByRole('button', { name: 'Включить в сохранение' }).click()
  await copy.getByRole('button', { name: 'Сохранить копию' }).click()
  await expect(page.getByRole('article', { name: program.name + ' (копия)', exact: true })).toBeVisible()

  await page.clock.setFixedTime(new Date(tomorrow + 'T12:00:00'))
  await page.goto('/')
  const planned = page.getByRole('region', { name: 'Сегодняшняя тренировка' })
  await planned.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
  for (const [index, reps] of [11, 12, 12].entries()) {
    await expect(goal).toHaveText(reps + ' повторений')
    if (index === 2) break
    await confirmSet(guide, reps)
    await guide.getByRole('button', { name: 'Пропустить отдых' }).click()
  }
  await expect(workingWeight(guide)).toContainText('50 кг')
})

test('O05 · правка веса и четырёх подходов сохраняет точную цель первого подхода', async ({ page }, info) => {
  test.setTimeout(75_000)
  const guide = await startWorkout(page, [11])
  const goal = readyReps(guide)
  await expect(goal).toHaveText('11 повторений')
  await guide.getByRole('button', { name: 'Изменить план · Жим ногами' }).click()
  const editor = page.getByRole('dialog', { name: 'Жим ногами', exact: true })
  await editor.getByLabel('Рабочих подходов').fill('4')
  await editor.getByLabel(/Плановый вес/).fill('52.5')
  await editor.getByRole('button', { name: 'Сохранить план упражнения' }).click()
  await expect(goal).toHaveText('11 повторений')

  for (const [index, reps] of [10, 9, 8, 8].entries()) {
    await expect(goal).toHaveText((index === 0 ? 11 : 8) + ' повторений')
    await confirmSet(guide, reps)
    if (index < 3) await guide.getByRole('button', { name: 'Пропустить отдых' }).click()
  }
  const forecast = exerciseResult(guide)
  await expect(forecast.getByRole('button', { name: /^Сделано/ })).toContainText('4 подх.')
  await expect(forecast.getByRole('button', { name: /^Сделано/ })).toContainText('35 повт.')
  await expectExerciseGoal(forecast, '52,5 кг · 11/10/9/9 повт.')
  await forecast.evaluate(panel => panel.scrollIntoView({ block: 'center' }))
  await forecast.screenshot({ path: info.outputPath('o05-volume-and-weight.png') })
})
