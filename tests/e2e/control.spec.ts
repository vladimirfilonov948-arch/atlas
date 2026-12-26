import { expect, test, type Page } from '@playwright/test'
import { createBackup } from '../../src/data/backup'
import { createSession } from '../../src/domain/sessions'
import { press, template } from '../session-fixtures'
import { enterRepetitions, manualAssistant, readyReps, workingWeight } from './assistant-actions'
import { catalogById } from '../../src/domain/exerciseCatalog'

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'dark', reducedMotion: 'reduce' })
const start = new Date('2026-12-09T12:00:00')
const following = new Date('2026-12-16T12:00:00')
const prescription = { kind: 'external', baseWeight: 18.25, weightStep: 2.5, unit: 'kg', weightBasis: 'total',
  progression: 'double', minReps: 12, maxReps: 15, workSets: 3, warmupSets: 0, restSeconds: 30, secondsPerRep: 3, rir: 2 } as const
const guideOf = (page: Page) => page.getByRole('region', { name: 'Тренировочный ассистент' })
const editGoal = (page: Page) => page.getByRole('button', { name: /^Изменить следующую цель/ })
const openGoal = (page: Page) => editGoal(page).locator('.goal-numbers').click()

async function load(page: Page, count: number) {
  const exercises = Array.from({ length: count }, (_, i) => ({ ...press, id: 'fly-' + i, equipment: 'machine' as const,
    name: i === 0 ? 'Обратная бабочка в тренажёре' : 'Жим ' + i, prescription }))
  const program = { ...template, items: exercises.map((lift, i) => ({ id: 'control-' + i, exerciseId: lift.id, prescription })) }
  let id = 0
  const active = createSession(program, exercises, [], start.valueOf() - 60000, () => 'control-test-' + ++id, [], true, '2026-12-09')
  for (const exercise of active.exercises) exercise.sets.forEach((set, i) => {
    set.status = 'done'
    set.endedAt = active.startedAt + (i + 1) * 1000
    set.actual = { reps: [11, 15, 15][i]!, weight: 22.5, pain: false, notes: '' }
  })
  await page.clock.setFixedTime(start)
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'control.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(createBackup({
      settings: { theme: 'dark' }, wellness: manualAssistant, exercises, templates: [program], sessions: [active],
      planned: [{ id: 'control-next', templateId: program.id, date: '2026-12-16', manual: true, source: 'manual', status: 'planned' }],
    }))),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await page.goto('/workouts/session/' + active.id)
  await expect(editGoal(page)).toBeVisible()
}

test('CONTROL · нажатие на цифры, правка в итогах и рестарт без сети через неделю', async ({ page, context }, info) => {
  test.setTimeout(60_000)
  await load(page, 1)
  await openGoal(page)
  const editor = page.getByRole('dialog', { name: 'Следующая цель' })
  await editor.getByRole('button', { name: 'Повторить факт' }).click()
  await editor.getByLabel('Вес · подход 1').fill('22,5')
  await editor.getByLabel('Повторы · подход 1').fill('15')
  await editor.getByRole('button', { name: 'Применить ко всем' }).click()
  await expect(editor.getByLabel('Повторы · подход 3')).toHaveValue('15')
  await editor.getByRole('button', { name: 'Сохранить цель' }).click()
  await expect(editGoal(page)).toContainText('22,5 кг × 15/15/15')
  await guideOf(page).getByRole('button', { name: 'Завершить тренировку', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Итоги тренировки' })).toBeVisible()
  await openGoal(page)
  await editor.getByRole('button', { name: 'По подходам', exact: true }).click()
  await editor.getByLabel('Повторы · подход 1').fill('12')
  await editor.getByLabel('Вес · подход 1').fill('22.5')
  await editor.getByRole('button', { name: 'Сохранить цель' }).click()
  await expect(editGoal(page)).toContainText('22,5 кг × 12/15/15')
  await expect(page.locator('.goal-pair > .goal-numbers')).toHaveText('22,5 кг × 11/15/15')
  await page.reload()
  await expect(editGoal(page)).toContainText('22,5 кг × 12/15/15')
  await page.screenshot({path: info.outputPath('manual-goal.png')})
  await page.close()
  await context.setOffline(true)
  const next = await context.newPage()
  await next.clock.setFixedTime(following)
  await next.goto('/')
  await next.getByRole('button', { name: 'Состав тренировки' }).click()
  await expect(next.getByText('12/15/15 повт.', { exact:true })).toBeVisible()
  await next.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
  await expect(workingWeight(guideOf(next))).toContainText('22,5 кг')
  await expect(readyReps(guideOf(next))).toHaveText('12 повторений')
  await next.screenshot({path: info.outputPath('manual-start.png')})
})

async function openPicker(page: Page) {
  const order = guideOf(page).locator('.training-order')
  await expect(order.locator('summary')).toBeVisible()
  if (!await order.locator('summary').evaluate(node => (node.parentElement as HTMLDetailsElement).open)) await order.locator('summary').click()
  await order.getByRole('button', { name: 'Добавить упражнение', exact: true }).click()
  return page.getByRole('dialog', { name: 'Добавить упражнение' })
}

async function startFree(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: 'Свободная тренировка', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Начать тренировку', exact: true }).click()
}

async function choose(page: Page, name: string) {
  const picker = await openPicker(page)
  await picker.getByRole('searchbox').fill(name)
  await picker.locator('.picker-result').filter({ hasText: name }).first().click()
  await picker.getByRole('button', { name: /Настроить выбранные/ }).click()
  return page.getByRole('dialog', { name, exact: true })
}

for (const mode of ['шестое из каталога', 'шестое своё', 'свободная тренировка'] as const) {
  test('CONTROL · ' + mode + ' · три подхода, сохранение, повторное добавление через неделю', async ({ page, context }, info) => {
    test.setTimeout(90000)
    const free = mode === 'свободная тренировка'
    const catalog = mode === 'шестое из каталога'
    const name = catalog ? [...catalogById.values()].find(item => item.stage === 'strength' && item.kind === 'bodyweight')!.name : 'Тяга с тросом'
    if (free) {
      await page.clock.setFixedTime(start)
      await startFree(page)
    } else await load(page, 5)
    if (catalog) {
      const editor = await choose(page, name)
      await editor.getByLabel('Рабочие подходы', { exact: true }).fill('3')
      await editor.getByRole('button', { name: /Применить/ }).click()
    } else {
      const picker = await openPicker(page)
      await picker.getByRole('button', { name: 'Создать своё упражнение' }).click()
      await picker.getByLabel('Название упражнения').fill(name)
      const muscles = picker.getByText('Основные группы мышц', { exact: true })
      await muscles.click()
      await picker.locator('input[name=primary][value=lats]').check()
      await muscles.click()
      await picker.getByLabel('Базовый рабочий вес', { exact: true }).fill('22,5')
      await picker.getByLabel('Рабочие подходы', { exact: true }).fill('3')
      await page.screenshot({path: info.outputPath('custom-form.png')})
      await picker.getByRole('button', { name: 'Сохранить упражнение' }).click()
    }
    const guide = guideOf(page)
    for (const [i,reps] of [10,11,12].entries()) {
      await guide.getByRole('button', { name: 'Начать подход', exact:true }).click()
      await page.clock.setFixedTime(new Date(start.getTime() + (i + 1) * 5000))
      await guide.getByRole('button', { name: 'Закончить подход', exact:true }).click()
      await enterRepetitions(guide, reps)
      if (i !== 2) await guide.getByRole('button', { name: 'Пропустить отдых' }).click()
    }
    await openGoal(page)
    const editor = page.getByRole('dialog', { name: 'Следующая цель' })
    await editor.getByRole('button', { name: 'Повторить факт' }).click()
    await editor.getByLabel('Повторы · подход 1').fill('13')
    await editor.getByRole('button', { name: 'Сохранить цель' }).click()
    await expect(editGoal(page)).toContainText('13/11/12')
    await guide.getByRole('button', { name: 'Завершить тренировку', exact:true }).click()
    await expect(page.getByRole('heading', { name: 'Итоги тренировки' })).toBeVisible()
    await expect(page.locator('.control-row')).toHaveCount(free ? 1 : 6)
    await page.close()
    const next = await context.newPage()
    await next.clock.setFixedTime(following)
    if (free) await startFree(next)
    else {
      await next.goto('/')
      await next.getByRole('button', { name: 'Начать тренировку', exact:true }).click()
    }
    const again = await choose(next, name)
    await expect(again).toContainText('Прошлый результат')
    await expect(again).toContainText('10/11/12')
    await expect(again).toContainText('13/11/12')
    await next.screenshot({path: info.outputPath('add-again.png')})
    await again.getByRole('button', { name: /Добавить с сохранённой целью/ }).click()
    await expect(readyReps(guideOf(next))).toHaveText('13 повторений')
    if (!catalog) await expect(workingWeight(guideOf(next))).toContainText('22,5 кг')
  })
}
