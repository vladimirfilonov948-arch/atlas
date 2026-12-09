import { exerciseResult, manualAssistant, openCompletedEditor, readyReps, showComposition, workingWeight } from './assistant-actions'
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { createBackup } from '../../src/data/backup'
import { exerciseCatalog } from '../../src/domain/exerciseCatalog'
import { createSession, finishSession } from '../../src/domain/sessions'
import type { Exercise } from '../../src/domain/workouts'
import { plank, press, template } from '../session-fixtures'

const today = '2026-12-01'
const nextDay = '2026-12-02'
const thirdDay = '2026-12-03'
const name = 'Моя тяга к поясу'
const baseExercise = { ...press, prescription: { ...press.prescription, workSets: 1, warmupSets: 0 } }
const program = { ...template, items: [{ id: 'template-press', exerciseId: press.id, prescription: baseExercise.prescription }] }
const nextProgram = { ...program, id: 'second-program', name: 'Верх Б' }
const planned = [nextDay, thirdDay].map((date) => ({
  id: 'plan-' + date, templateId: nextProgram.id, date, manual: true, source: 'manual' as const, status: 'planned' as const,
}))

async function seed(page: Page, theme: 'light' | 'dark') {
  await page.setViewportSize({ width: 390, height: 840 })
  await page.clock.setFixedTime(new Date(today + 'T12:00:00'))
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'atlas.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(createBackup({
      settings: { theme }, wellness: manualAssistant, exercises: [baseExercise], templates: [program, nextProgram], planned,
    }))),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await expect(page.getByText('Готов к работе без интернета', { exact: true })).toBeVisible()
  await page.goto('/workouts')
  await page.getByRole('article', { name: program.name, exact: true })
    .getByRole('button', { name: 'Начать тренировку', exact: true }).click()
}

async function record(guide: Locator, reps: number) {
  await guide.getByRole('button', { name: 'Начать подход', exact: true }).click()
  await guide.getByRole('button', { name: 'Закончить подход', exact: true }).click()
  await guide.getByRole('button', { name: 'Другое', exact: true }).click()
  await guide.getByLabel('Фактические повторения', { exact: true }).fill(String(reps))
  await guide.getByRole('button', { name: 'Сохранить повторения' }).click()
}

async function selectLatestMemoryGoal(editor: Locator) {
  const menu = editor.getByLabel('Решение MEMORY')
  const latest = menu.locator('option').filter({ hasText: /^Адаптировать нагрузку(?: · Верх Б · .+)?$/ })
  await expect(latest).toHaveCount(1)
  await menu.selectOption({ value: (await latest.getAttribute('value'))! })
}

async function openLibrary(page: Page, guide: Locator) {
  const disclosure = guide.locator('.training-order')
  if (await disclosure.getAttribute('open') === null) await disclosure.locator('summary').first().click()
  await guide.getByRole('button', { name: 'Добавить упражнение' }).click()
  return page.getByRole('dialog', { name: 'Добавить упражнение' })
}

async function transfer(page: Page, exercise: string, scope: 'next' | 'program' | 'history',
  evidence?: { path: string; cells: string[][] }) {
  const card = page.locator('.result-goal').filter({ has: page.getByText(exercise, { exact: true }) })
  if (await card.getAttribute('open') === null) await card.locator('summary').first().click()
  await card.getByRole('button', { name: 'Перенести цель' }).click()
  const dialog = page.getByRole('dialog', { name: exercise, exact: true })
  await dialog.getByLabel('Назначение цели').selectOption(scope)
  await expect(dialog.getByRole('button', { name: 'Отмена', exact: true })).toBeVisible()
  expect((await dialog.boundingBox())!.height).toBeLessThan(560)
  const gaps = await dialog.evaluate((element) => {
    const box = (selector: string) => element.querySelector(selector)!.getBoundingClientRect()
    const fields = [...element.querySelectorAll('.atlas-field')].map((field) => field.getBoundingClientRect())
    return {
      scopeToGoal: box('.analytics-next-goal').top - box('.exercise-dialog-scope').bottom,
      goalToFields: fields[0]!.top - box('.analytics-next-goal').bottom,
      fieldSpacing: fields.length > 1 ? fields[1]!.top - fields[0]!.bottom : undefined,
      fieldsToActions: box('.data-actions').top - fields.at(-1)!.bottom,
    }
  })
  expect(gaps.scopeToGoal).toBeGreaterThanOrEqual(16)
  expect(gaps.goalToFields).toBeGreaterThanOrEqual(16)
  if (gaps.fieldSpacing !== undefined) expect(gaps.fieldSpacing).toBeGreaterThanOrEqual(16)
  expect(gaps.fieldsToActions).toBeGreaterThanOrEqual(16)
  if (evidence) {
    const table = dialog.getByRole('table', { name: 'Цели по рабочим подходам' })
    const rows = table.locator('tbody tr')
    await expect(rows).toHaveCount(evidence.cells.length)
    for (const [index, cells] of evidence.cells.entries()) {
      await expect(rows.nth(index).getByRole('rowheader')).toHaveText(String(index + 1))
      await expect(rows.nth(index).getByRole('cell')).toHaveText(cells)
    }
    const gap = await rows.first().evaluate((row) =>
      row.children[1]!.getBoundingClientRect().left - row.children[0]!.getBoundingClientRect().right)
    expect(gap).toBeGreaterThanOrEqual(4)
    await dialog.screenshot({ path: evidence.path })
  }
  await dialog.getByRole('button', { name: 'Подтвердить', exact: true }).click()
  await expect(dialog).toHaveCount(0)
}

test('U10 · своё упражнение от создания до повторного добавления офлайн', async ({ page, context }, info) => {
  test.setTimeout(90_000)
  await seed(page, 'light')
  const guide = page.getByRole('region', { name: 'Тренировочный ассистент' })
  const position = guide.getByRole('button', { name: 'Изменить план · ' + name })
  await expect(page.getByRole('region', { name: 'План следующего занятия' })).toHaveCount(0)
  const picker = await openLibrary(page, guide)
  await picker.getByRole('button', { name: 'Создать своё упражнение' }).click()
  await picker.getByLabel('Название упражнения').fill(name)
  await picker.getByText('Основные группы мышц', { exact: true }).click()
  await picker.locator('input[name=primary][value=lats]').check()
  await picker.getByLabel('Базовый рабочий вес', { exact: true }).fill('20')
  await picker.getByLabel('Рабочие подходы', { exact: true }).fill('1')
  await picker.getByRole('button', { name: 'Сохранить упражнение' }).click()

  await position.click()
  const editor = page.getByRole('dialog', { name, exact: true })
  await editor.getByLabel('Отдых, с', { exact: true }).fill('25')
  await editor.getByRole('button', { name: 'Сохранить план упражнения' }).click()
  await guide.getByRole('button', { name: 'Количество подходов' }).click()
  await guide.getByRole('button', { name: 'Добавить: Рабочие' }).click()
  await expect(guide.getByRole('list', { name: 'Подходы' }).locator('li')).toHaveCount(2)
  await guide.getByRole('button', { name: 'Уменьшить: Рабочие' }).click()
  await expect(guide.getByRole('list', { name: 'Подходы' }).locator('li')).toHaveCount(1)
  await guide.getByRole('button', { name: 'Добавить: Рабочие' }).click()
  await guide.getByRole('button', { name: 'Количество подходов', exact: true }).click()
  const weight = workingWeight(guide)
  await weight.click()
  await guide.getByLabel(/Рабочий вес ·/).fill('22')
  await guide.getByRole('button', { name: 'Сохранить вес' }).click()
  await record(guide, 9)

  const preview = exerciseResult(guide)
  const fact = preview.getByRole('button', { name: /^Сделано/ })
  const goal = preview.locator('.guide-forecast-next')
  await expect(fact).toContainText('9 повт.')
  await expect(goal).toContainText('22 кг')
  await guide.getByRole('button', { name: 'Управление подходом 1', exact: true }).click()
  const correction = guide.getByRole('region', { name: 'Исправление подхода' })
  await correction.getByLabel('Фактические повторения').fill('10')
  await correction.getByRole('button', { name: 'Сохранить результат' }).click()
  await expect(fact).toContainText('10 повт.')
  const settings = guide.locator('.live-more')
  await settings.locator('summary').first().click()
  const duration = settings.getByLabel('Длительность всей тренировки, мин')
  await expect(duration).toBeHidden()
  await settings.getByText('Ориентир по длительности', { exact: true }).click()
  await duration.fill('45')
  await expect(settings.getByText(/Ориентир по длительности · 45/)).toBeVisible()
  await settings.getByText(/Ориентир по длительности · 45/).click()
  await expect(duration).toBeHidden()
  const settingsGap = await settings.evaluate(element => element.nextElementSibling!.getBoundingClientRect().top - element.getBoundingClientRect().bottom)
  expect(settingsGap).toBeGreaterThanOrEqual(0)
  expect(settingsGap).toBeLessThanOrEqual(9)
  await preview.evaluate((panel) => panel.scrollIntoView({ block: 'center' }))
  await page.screenshot({ path: info.outputPath('ux10-1-active-forecast.png') })
  await context.setOffline(true)
  await page.reload()
  await expect(fact).toContainText('10 повт.')
  await settings.locator('summary').first().click()
  await expect(settings.getByText(/Ориентир по длительности · 45/)).toBeVisible()
  await guide.getByRole('button', { name: 'Пропустить отдых' }).click()
  await record(guide, 11)
  await expect(guide.getByRole('region', { name: 'Результат упражнения', exact: true })).toBeVisible()
  await guide.getByRole('button', { name: 'Следующее упражнение · ' + baseExercise.name }).click()
  await record(guide, 8)
  await expect(guide.getByRole('region', { name: 'Результат упражнения', exact: true })).toBeVisible()
  await guide.getByRole('button', { name: 'Завершить тренировку' }).click()

  await openCompletedEditor(page)
  const firstResultUrl = page.url()
  const results = page.getByRole('region', { name: 'Итоговый экран ассистента' })
  const row = results.locator('.result-exercise').filter({ hasText: name })
  await row.locator('summary').click()
  await expect(row.getByRole('region', { name: 'Текущий результат' })).toContainText('21 повт.')
  await expect(row).toContainText('Нет данных о сопоставимой тренировке.')
  await row.getByRole('button', { name: 'Следующая цель ORACLE' }).click()
  const activeGoal = page.locator('.result-goal[open]').getByRole('table', { name: 'Цели по рабочим подходам' })
  await expect(activeGoal.getByRole('cell')).toHaveText(['22 кг', '11', '22 кг', '12'])
  await transfer(page, name, 'history')
  await expect(page.getByText('Результат сохранён в истории.', { exact: true })).toBeVisible()
  await transfer(page, name, 'next', { path: info.outputPath('ux10-2-transfer.png'), cells: [['22 кг', '11'], ['22 кг', '12']] })
  await expect(page.getByText('Цель добавлена в следующее занятие.', { exact: true })).toBeVisible()

  await page.goto('/calendar?date=' + thirdDay)
  const calendar = page.getByRole('region', { name: 'Тренировки на выбранную дату' })
  await calendar.getByLabel('Действия с тренировкой').click()
  await calendar.getByRole('button', { name: 'Посмотреть программу' }).click()
  await expect(calendar.locator('.atlas-plan-preview')).not.toContainText(name)
  await page.clock.setFixedTime(new Date(nextDay + 'T12:00:00'))
  await page.goto('/')
  const upcoming = page.getByRole('region', { name: 'Сегодняшняя тренировка' })
  await showComposition(upcoming)
  await expect(upcoming.locator('.atlas-plan-preview')).toContainText(name)
  const nextMatrix = upcoming.locator('.atlas-plan-preview').getByRole('button', { name, exact: true })
  await expect(nextMatrix.locator('.plan-position-metrics > span')).toContainText(['Подходы2', 'Нагрузка22 кг', 'Повторы11/12 повт.'])
  await upcoming.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
  await record(guide, 8)
  await expect(guide.getByRole('region', { name: 'Результат упражнения', exact: true })).toBeVisible()
  await guide.getByRole('button', { name: 'Следующее упражнение · ' + name }).click()
  await expect(position).toBeVisible()
  const nextReps = readyReps(guide)
  await expect(weight).toContainText('22 кг')
  await expect(nextReps).toHaveText('11 повторений')
  const activeUrl = page.url()
  await page.goto(firstResultUrl)
  await row.locator('summary').click()
  await row.getByRole('button', { name: 'Следующая цель ORACLE' }).click()
  await expect(activeGoal.getByRole('cell')).toHaveText(['22 кг', '11', '22 кг', '12'])
  await expect(page.getByRole('button', { name: 'Перенести цель', exact: true })).toHaveCount(0)
  await page.goto(activeUrl)
  await record(guide, 11)
  await guide.getByRole('button', { name: 'Пропустить отдых' }).click()
  await expect(nextReps).toHaveText('12 повторений')
  await record(guide, 12)
  await expect(guide.getByRole('region', { name: 'Результат упражнения', exact: true })).toBeVisible()
  await guide.getByRole('button', { name: 'Завершить тренировку' }).click()
  await openCompletedEditor(page)
  await row.locator('summary').click()
  await expect(row.getByRole('region', { name: 'Предыдущий результат' })).toContainText('21 повт.')
  await expect(row.getByRole('region', { name: 'Текущий результат' })).toContainText('23 повт.')
  await expect(row.locator('.result-change')).toContainText('+9,52')
  await row.evaluate((element) => element.scrollIntoView({ block: 'center' }))
  await row.screenshot({ path: info.outputPath('ux10-3-comparison.png') })
  await transfer(page, name, 'next')
  await expect(page.getByText('Цель добавлена в следующее занятие.', { exact: true })).toBeVisible()

  await page.goto('/calendar?date=' + thirdDay)
  await calendar.getByLabel('Действия с тренировкой').click()
  await calendar.getByRole('button', { name: 'Изменить занятие' }).click()
  await page.getByText('Состав этого занятия', { exact: true }).click()
  await page.locator('.workout-stage').filter({ hasText: name }).getByRole('button', { name: 'Убрать дополнительное' }).click()
  await page.getByRole('button', { name: 'Сохранить занятие' }).click()
  await expect(page.getByText('Занятие сохранено.', { exact: true })).toBeVisible()
  await page.reload()
  await calendar.getByLabel('Действия с тренировкой').click()
  await calendar.getByRole('button', { name: 'Посмотреть программу' }).click()
  await expect(calendar.locator('.atlas-plan-preview')).not.toContainText(name)

  await page.reload()
  await calendar.getByLabel('Действия с тренировкой').click()
  await calendar.getByRole('button', { name: 'Изменить занятие' }).click()
  await page.getByText('Состав этого занятия', { exact: true }).click()
  await page.getByLabel('Дополнительное упражнение').selectOption({ label: name })
  await page.getByRole('button', { name: 'Добавить к занятию' }).click()
  await page.getByRole('button', { name: 'Параметры · ' + name }).click()
  await editor.getByText('Память упражнения', { exact: true }).click()
  await selectLatestMemoryGoal(editor)
  await editor.getByLabel('Оборудование и вариант упражнения совпадают').check()
  await expect(editor).toContainText('22 кг · 12/12 повт. · 2 подх.')
  await editor.getByRole('button', { name: 'Применить цель' }).click()
  await page.getByRole('button', { name: 'Сохранить занятие' }).click()
  await expect(page.getByText('Занятие сохранено.', { exact: true })).toBeVisible()

  await page.goto('/analytics')
  await page.getByRole('region', { name: 'Выполненные упражнения' }).getByRole('link', { name, exact: true }).click()
  await expect(page.locator('.passport-plan-line')).toContainText('+2 повт.')
  await page.getByText('График и рекорды', { exact: true }).click()
  await expect(page.getByRole('group', { name: 'Фактические результаты упражнения' })).toBeVisible()
  await page.getByText('Цели ORACLE и прогноз', { exact: true }).click()
  await page.getByText('Изменения цели', { exact: true }).click()
  const goalChanges = page.locator('.insight-goal-entry')
  const transfers = goalChanges.filter({ hasText: 'Цель перенесена в следующее занятие.' })
  await expect(transfers).toHaveCount(2)
  for (const change of await transfers.all()) {
    await expect(change.locator('dt')).toHaveText(['Было', 'Стало'])
    await change.getByText('Подробнее', { exact: true }).press('Enter')
    await expect(change.getByText('Цель перенесена в следующее занятие.', { exact: false })).toBeVisible()
  }
  await page.clock.setFixedTime(new Date(thirdDay + 'T12:00:00'))
  await page.goto('/')
  await upcoming.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
  await record(guide, 8)
  await expect(guide.getByRole('region', { name: 'Результат упражнения', exact: true })).toBeVisible()
  await guide.getByRole('button', { name: 'Следующее упражнение · ' + name }).click()
  await expect(nextReps).toHaveText('12 повторений')
  const tools = guide.locator('.live-more')
  await tools.locator('summary').first().click()
  await tools.getByRole('button', { name: 'Убрать упражнение из занятия', exact: true }).click()
  await page.getByRole('dialog', { name: 'Убрать упражнение?' }).getByRole('button', { name: 'Убрать', exact: true }).click()
  const reopened = await openLibrary(page, guide)
  await reopened.getByRole('button', { name: 'Мои упражнения' }).click()
  await reopened.getByRole('button', { name, exact: true }).click()
  await reopened.getByRole('button', { name: 'Настроить выбранные (1)' }).click()
  await editor.getByText('Память упражнения', { exact: true }).click()
  await selectLatestMemoryGoal(editor)
  await editor.getByLabel('Оборудование и вариант упражнения совпадают').check()
  await expect(editor).toContainText('22 кг · 12/12 повт. · 2 подх.')
  await editor.screenshot({ path: info.outputPath('ux10-4-last-goal.png') })
  await editor.getByRole('button', { name: 'Применить цель' }).click()
  await expect(position).toBeVisible()
  await expect(weight).toContainText('22 кг')
  await expect(nextReps).toHaveText('12 повторений')
})

test('U10 · встроенное упражнение из каталога добавляется в выбранную программу', async ({ page }, info) => {
  test.setTimeout(60_000)
  await seed(page, 'dark')
  const builtin = exerciseCatalog.find(({ stage, kind }) => stage === 'strength' && kind === 'external')!
  const guide = page.getByRole('region', { name: 'Тренировочный ассистент' })
  const picker = await openLibrary(page, guide)
  await picker.getByRole('searchbox').fill(builtin.name)
  await picker.locator('.picker-result').filter({ has: page.getByText(builtin.name, { exact: true }) }).click()
  await picker.getByRole('button', { name: 'Настроить выбранные (1)' }).click()
  const editor = page.getByRole('dialog', { name: builtin.name, exact: true })
  await editor.getByLabel('Базовый рабочий вес', { exact: true }).fill('20')
  await editor.getByLabel('Рабочие подходы', { exact: true }).fill('1')
  await editor.getByRole('button', { name: /^Применить/ }).click()
  await expect(guide.getByRole('button', { name: 'Изменить план · ' + builtin.name })).toBeVisible()
  await record(guide, 12)
  await expect(guide.getByRole('region', { name: 'Результат упражнения', exact: true })).toBeVisible()
  await guide.getByRole('button', { name: 'Следующее упражнение · ' + baseExercise.name }).click()
  await record(guide, 8)
  await expect(guide.getByRole('region', { name: 'Результат упражнения', exact: true })).toBeVisible()
  await guide.getByRole('button', { name: 'Завершить тренировку' }).click()
  await openCompletedEditor(page)
  await transfer(page, builtin.name, 'program', { path: info.outputPath('ux10-5-program-dark.png'), cells: [['22,5 кг', '8']] })
  await expect(page.getByText('Упражнение с целью добавлено в программу.', { exact: true })).toBeVisible()
  await page.goto('/workouts')
  const templateCard = page.getByRole('article', { name: program.name, exact: true })
  await expect(templateCard).toContainText(builtin.name)
  await expect(page.getByRole('article', { name: nextProgram.name, exact: true })).not.toContainText(builtin.name)
  await templateCard.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
  await record(guide, 8)
  await expect(guide.getByRole('region', { name: 'Результат упражнения', exact: true })).toBeVisible()
  await guide.getByRole('button', { name: 'Следующее упражнение · ' + builtin.name }).click()
  await expect(workingWeight(guide)).toContainText('22,5 кг')
  await expect(readyReps(guide)).toHaveText('8 повторений')
})

test('U10 · матрица цели для времени, собственного веса и противовеса', async ({ page }, info) => {
  const variants = [
    { file: 'timed', exercise: { ...plank, name: 'Планка на предплечьях' }, values: [30, 31], cells: [['35 с'], ['36 с']] },
    { file: 'bodyweight', exercise: { ...press, id: 'body', name: 'Отжимания', prescription: {
      ...baseExercise.prescription, kind: 'bodyweight', progression: 'double', workSets: 3,
      minReps: 8, maxReps: 12, rir: 2, secondsPerRep: 3,
    } }, values: [9, 10, 9], cells: [['10'], ['11'], ['10']] },
    { file: 'assisted', exercise: { ...press, id: 'assisted', name: 'Подтягивания с противовесом', prescription: {
      ...baseExercise.prescription, kind: 'assisted', progression: 'double', workSets: 2, minReps: 8, maxReps: 12,
      unit: 'kg', weightBasis: 'total', baseWeight: 10, weightStep: 2, rir: 2, secondsPerRep: 3,
    } }, values: [12, 12], cells: [['8 кг противовеса', '8'], ['8 кг противовеса', '8']] },
  ] satisfies { file: string; exercise: Exercise; values: number[]; cells: string[][] }[]
  const exercises = variants.map(({ exercise }) => exercise)
  const workout = { ...program, items: exercises.map((exercise) => ({
    id: 'slot-' + exercise.id, exerciseId: exercise.id, prescription: exercise.prescription,
  })) }
  const at = new Date(today + 'T09:00:00').getTime()
  let id = 0
  const source = createSession(workout, exercises, [], at, () => 'matrix-' + ++id, [], true, today)
  source.exercises.forEach((exercise, exerciseIndex) => {
    delete exercise.origin
    exercise.sets.forEach((set, index) => {
      const amount = variants[exerciseIndex]!.values[index]!
      set.status = 'done'
      set.actual = { pain: false, notes: '', ...(exercise.base.kind === 'timed' ? { seconds: amount } : { reps: amount }),
        ...(set.target.weight === undefined ? {} : { weight: set.target.weight }) }
      set.endedAt = at + 1000
    })
  })
  const completed = finishSession(source, at + 2000)
  await page.setViewportSize({ width: 390, height: 840 })
  await page.clock.setFixedTime(new Date(today + 'T12:00:00'))
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'atlas.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(createBackup({
      settings: { theme: 'dark' }, exercises: [...exercises, baseExercise], templates: [workout, nextProgram],
      sessions: [completed], planned: [planned[0]!],
    }))),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await page.goto('/workouts/session/' + completed.id)
  await openCompletedEditor(page)
  for (const { file, exercise, cells } of variants) {
    await transfer(page, exercise.name, file === 'bodyweight' ? 'next' : 'history', {
      path: info.outputPath('ux10-6-matrix-' + file + '.png'), cells,
    })
  }
  await page.goto('/calendar?date=' + nextDay)
  const calendar = page.getByRole('region', { name: 'Тренировки на выбранную дату' })
  await calendar.getByLabel('Действия с тренировкой').click()
  await calendar.getByRole('button', { name: 'Посмотреть программу' }).click()
  const matrix = calendar.locator('.atlas-plan-preview .plan-position-metrics').filter({ hasText: '10/11/10 повт.' })
  await expect(matrix.locator(':scope > span').filter({ hasText: 'Подходы' })).toHaveText('Подходы3')
  await expect(matrix.locator(':scope > span').filter({ hasText: 'Повторы' })).toHaveText('Повторы10/11/10 повт.')
})
