import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { createBackup } from '../../src/data/backup'
import { createSession, finishSession } from '../../src/domain/sessions'
import { defaultAnswers, fullKit, programs, starterTemplates } from '../../src/domain/starterPrograms'
import type { Exercise, WorkoutTemplate } from '../../src/domain/workouts'
import { press, template } from '../session-fixtures'
import { plan as cycleFixture } from '../training-fixtures'
import { enterRepetitions, manualAssistant } from './assistant-actions'

const today = '2026-12-03'
const tomorrow = '2026-12-04'
const exercise: Exercise = { ...press, name: 'Мой жим', equipment: 'dumbbells',
  prescription: { ...press.prescription, warmupSets: 0, workSets: 2 } }
const program = { ...template, items: [{ id: 'memory-press', exerciseId: exercise.id, prescription: exercise.prescription }] }
const cycle = { ...cycleFixture, weekMode: 'start' as const, id: 'memory-cycle', name: 'Новый цикл',
  start: tomorrow, end: '2026-12-31', overrides: {} }

function completed(source: Exercise, workout: WorkoutTemplate, legacy = false) {
  let index = 0
  const at = Date.parse('2026-11-25T10:00:00Z')
  const session = createSession(workout, [source], [], at, () => 'memory-source-' + ++index, [], true, '2026-11-25')
  const row = session.exercises[0]!
  if (legacy) delete row.equipment
  const plan = source.prescription
  if (plan.kind === 'timed') throw new Error('В этом сценарии нужны повторы')
  for (const [index, set] of row.sets.entries()) {
    set.status = 'done'
    set.endedAt = at + 1000
    set.actual = { reps: Math.min(plan.minReps + index + 1, plan.maxReps), weight: 20, notes: '', pain: false }
  }
  return finishSession(session, at + 3000)
}

async function seed(page: Page, source: Exercise, workout: WorkoutTemplate, theme: 'light' | 'dark', legacy: boolean) {
  await page.clock.setFixedTime(new Date(today + 'T12:00:00'))
  await page.setViewportSize({ width: 390, height: 900 })
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'memory.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(createBackup({
      settings: { theme }, wellness: manualAssistant, exercises: [source], templates: [workout],
      sessions: [completed(source, workout, legacy)], cycles: [cycle],
    }))),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await expect(page.getByText('Готов к работе без интернета', { exact: true })).toBeVisible()
}

async function adapt(scope: Locator, legacy = false, locked = false) {
  await scope.getByText(/^Память упражнения/).click()
  await scope.getByLabel('Решение MEMORY').selectOption({ label: 'Адаптировать нагрузку' })
  if (legacy) await scope.getByLabel('Оборудование и вариант упражнения совпадают').check()
  if (locked) await scope.getByLabel('Заменить параметры этой позиции').check()
}

test('MEMORY 04 · копия, новая программа и первое занятие нового цикла', async ({ page, context }, info) => {
  test.setTimeout(150_000)
  await seed(page, exercise, program, 'light', true)
  await context.setOffline(true)
  await page.goto('/workouts')
  const original = page.getByRole('article', { name: program.name, exact: true })
  await original.getByRole('button', { name: 'Копировать', exact: true }).click()
  const copy = page.getByRole('dialog', { name: 'Копировать программу' })
  await adapt(copy, true, true)
  await expect(copy.locator('.analytics-next-goal strong').getByText(/20 кг.*9\/10 повт\./)).toBeVisible()
  await copy.screenshot({ path: info.outputPath('ux10-memory04-copy-light.png') })
  await copy.getByRole('button', { name: 'Включить в сохранение' }).click()
  await copy.getByRole('button', { name: 'Сохранить копию' }).click()
  await expect(page.getByRole('article', { name: program.name + ' (копия)', exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Новый шаблон' }).click()
  const editor = page.getByRole('region', { name: 'Новый шаблон' })
  await editor.getByLabel('Название шаблона').fill('Новая программа MEMORY')
  await editor.getByRole('button', { name: 'Добавить упражнение', exact: true }).click()
  const picker = page.getByRole('dialog', { name: 'Добавить упражнение' })
  await picker.getByRole('button', { name: 'Мои упражнения' }).click()
  await picker.locator('.picker-result').filter({ hasText: exercise.name }).click()
  await picker.getByRole('button', { name: 'Настроить выбранные (1)' }).click()
  await editor.getByRole('button', { name: 'Добавить в программу', exact: true }).click()
  await adapt(editor, true, true)
  await editor.getByRole('button', { name: 'Включить в сохранение' }).click()
  await editor.getByRole('button', { name: 'Сохранить шаблон' }).click()
  await expect(page.getByRole('article', { name: 'Новая программа MEMORY', exact: true })).toBeVisible()

  await page.clock.setFixedTime(new Date(tomorrow + 'T12:00:00'))
  await page.goto('/calendar?date=' + tomorrow)
  const schedule = page.locator('.atlas-schedule')
  if (await schedule.getAttribute('open') === null) await schedule.getByText('Настроить расписание', { exact: true }).click()
  await schedule.getByLabel('Программа в последовательности').selectOption(program.id)
  await schedule.getByRole('button', { name: 'Добавить в последовательность' }).click()
  await adapt(schedule, true)
  await schedule.getByRole('button', { name: 'Включить в сохранение' }).click()
  await schedule.getByRole('button', { name: 'Подтвердить расписание' }).click()
  const day = page.getByRole('region', { name: 'Тренировки на выбранную дату' })
  await day.getByLabel('Действия с тренировкой').click()
  await day.getByRole('button', { name: 'Посмотреть программу' }).click()
  await expect(day.locator('.atlas-plan-preview')).toContainText('9/10 повт.')
})

test('MEMORY 04 · готовая программа сохраняет выбранную цель', async ({ page }, info) => {
  const definition = programs.find(row => row.id === 'hercules')!
  const answers = { ...defaultAnswers, equipment: fullKit, basicSkill: true, venue: 'gym' as const,
    experience: 'regular' as const, frequency: definition.min, minutes: 120 }
  const starter = starterTemplates(definition.id, answers).find(row => row.pendingWeights?.length)!
  const pending = starter.pendingWeights![0]!
  const source: Exercise = { ...exercise, id: pending.exerciseId, name: 'Историческое упражнение',
    prescription: { ...pending.prescription, baseWeight: 20 } }
  const workout = { ...program, items: [{ ...program.items[0]!, exerciseId: source.id, prescription: source.prescription }] }
  await seed(page, source, workout, 'dark', true)
  await page.goto('/workouts')
  await page.getByRole('button', { name: 'Готовые программы', exact: true }).click()
  const card = page.getByRole('article', { name: definition.name, exact: true })
  await card.getByRole('button', { name: 'Посмотреть программу', exact: true }).click()
  await card.getByLabel('Освоена техника базовых упражнений').check()
  await card.getByText(/^Память упражнения/).click()
  const target = card.getByRole('region', { name: source.name, exact: true }).filter({ has: page.getByLabel('Решение MEMORY') }).first()
  await target.getByLabel('Решение MEMORY').selectOption({ label: 'Адаптировать нагрузку' })
  await target.getByLabel('Оборудование и вариант упражнения совпадают').check()
  await target.getByRole('button', { name: 'Включить в сохранение' }).click()
  await target.screenshot({ path: info.outputPath('ux10-memory04-ready-dark.png') })
  await card.getByRole('button', { name: 'Использовать', exact: true }).click()
  await expect(page.getByText('Программа доступна в разделе «Программы».')).toBeVisible()
  await page.getByRole('button', { name: 'Открыть программы', exact: true }).click()
  const copied = page.getByRole('article', { name: starter.name, exact: true })
  await copied.getByText('Состав шаблона').click()
  await expect(copied).toContainText('20 кг')
})

test('MEMORY 08 · объяснение цели ведёт к подтверждённому источнику', async ({ page }, info) => {
  await seed(page, exercise, program, 'dark', false)
  const source = completed(exercise, program)
  await page.goto('/workouts')
  const original = page.getByRole('article', { name: program.name, exact: true })
  await original.getByRole('button', { name: 'Копировать', exact: true }).click()
  const copy = page.getByRole('dialog', { name: 'Копировать программу' })
  await adapt(copy, false, true)
  await copy.getByRole('button', { name: 'Включить в сохранение' }).click()
  await copy.getByRole('button', { name: 'Сохранить копию' }).click()
  await page.getByRole('article', { name: program.name + ' (копия)', exact: true })
    .getByRole('button', { name: 'Начать тренировку', exact: true }).click()
  const guide = page.getByRole('region', { name: 'Тренировочный ассистент' })
  for (const reps of [9, 10]) {
    await guide.getByRole('button', { name: 'Начать подход', exact: true }).click()
    await guide.getByRole('button', { name: 'Закончить подход', exact: true }).click()
    await enterRepetitions(guide, reps)
    if (reps === 9) await guide.getByRole('button', { name: 'Пропустить отдых', exact: true }).click()
  }
  await guide.getByRole('button', { name: 'Завершить тренировку', exact: true }).click()
  const preview = page.locator('.result-goal')
  await page.locator('.control-method > summary').click()
  await preview.locator('summary').first().click()
  await expect(preview.getByRole('link', { name: 'Открыть исходную тренировку' })).toHaveCount(0)
  await preview.getByText('Почему такая цель', { exact: true }).click()
  const sourceLink = preview.getByRole('link', { name: 'Открыть исходную тренировку' })
  await expect(sourceLink).toHaveAttribute('href', '/workouts/session/' + source.id)
  await expect(preview.getByText(/Перенесено · 20 кг/)).toBeVisible()
  await preview.screenshot({ path: info.outputPath('ux10-memory08-explanation.png') })
  await sourceLink.click()
  await expect(page.getByRole('heading', { name: 'Итоги тренировки' })).toBeVisible()
})
