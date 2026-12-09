import { expectExerciseGoal, exerciseResult, manualAssistant, openCompletedEditor, readyReps, showComposition, workingWeight } from './assistant-actions'
import { writeFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { createBackup } from '../../src/data/backup'
import { createSession, finishSession } from '../../src/domain/sessions'
import { plank, press, template } from '../session-fixtures'

const today = '2026-12-01'
const tomorrow = '2026-12-02'
const prescription = {
  kind: 'external' as const, unit: 'kg' as const, weightBasis: 'perDumbbell' as const, progression: 'double' as const,
  baseWeight: 8, weightStep: 1, minReps: 12, maxReps: 15, workSets: 3, warmupSets: 0, restSeconds: 30, secondsPerRep: 3, rir: 2,
}
const exercise = { ...press, name: 'Махи гантелями в стороны с контролируемой амплитудой', prescription }
const program = { ...template, items: [{ id: 'oracle-position', exerciseId: exercise.id, prescription }] }
const slot = { id: 'oracle-next', templateId: program.id, date: tomorrow, manual: true, source: 'manual' as const, status: 'planned' as const }

for (const theme of ['light', 'dark'] as const) {
  test(`P01/P02/P12/P17/P21/P22: ORACLE от подхода до цели · ${theme}`, async ({ page, context }, info) => {
    test.setTimeout(60_000)
    await page.setViewportSize({ width: 390, height: 840 })
    await page.clock.setFixedTime(new Date(today + 'T12:00:00'))
    await page.goto('/settings')
    await page.getByLabel('Файл резервной копии').setInputFiles({
      name: 'atlas.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(createBackup({
        settings: { theme }, wellness: manualAssistant, exercises: [exercise], templates: [program], planned: theme === 'dark' ? [slot] : [],
      }))),
    })
    await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
    await expect(page.getByText(/Данные импортированы/)).toBeVisible()
    await expect(page.getByText('Готов к работе без интернета', { exact: true })).toBeVisible()
    await page.goto('/workouts')
    await page.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
    const guide = page.getByRole('region', { name: 'Тренировочный ассистент' })
    const preview = exerciseResult(guide)
    const factPanel = preview.getByRole('button', { name: /^Сделано/ })
    const goalPanel = preview.locator('.guide-forecast-next')
    const planning = page.getByRole('region', { name: 'План следующего занятия' })
    await expect(planning).toHaveCount(0)
    if (theme === 'dark') {
      await guide.getByRole('link', { name: 'Свернуть', exact: true }).click()
      await expect(page.getByRole('button', { name: 'Следующая', exact: true })).toHaveCount(0)
      await expect(page.getByRole('link', { name: 'Продолжить тренировку' })).toBeVisible()
      await page.getByRole('link', { name: 'Продолжить тренировку' }).click()
    }
    for (let count = 1; count <= 3; count++) {
      await guide.getByRole('button', { name: 'Начать подход', exact: true }).click()
      await guide.getByRole('button', { name: 'Закончить подход', exact: true }).click()
      await guide.getByRole('button', { name: 'Другое', exact: true }).click()
      await guide.getByLabel('Фактические повторения', { exact: true }).fill('15')
      await guide.getByRole('button', { name: 'Сохранить повторения', exact: true }).click()
      if (count < 3) {
        await expect(factPanel).toContainText(`${count} подх.`)
        await expect(factPanel).toContainText(`${count * 15} повт.`)
        await expect(preview.locator('.guide-forecast-change')).toContainText('+25%')
        await expect(goalPanel).toContainText('8 кг')
        await expect(goalPanel).toContainText(count === 1 ? '3 подх. × 15/12/12 повт.' : '3 подх. × 15/15/12 повт.')
        await expect(guide.locator('.guide-exercise-heading')).not.toContainText('повт.')
        await expect(guide.getByRole('group', { name: 'Цель по повторениям' }).locator('b')).toHaveText('12 повт.')
        await expect(guide.getByText('Упражнение завершено', { exact: true })).toHaveCount(0)
        if (count === 2) {
          await context.setOffline(true)
          await page.reload()
          await expect(factPanel).toContainText('2 подх.')
          await expect(guide.getByRole('region', { name: 'Таймер отдыха' })).toBeVisible()
          const setControls = guide.getByRole('button', { name: 'Количество подходов', exact: true })
          await expect(setControls).toHaveText('3')
          await expect(setControls).toHaveCSS('min-height', '44px')
          await page.evaluate(() => document.fonts.ready.then(() => undefined))
          const measurements = []
          for (const width of [320, 375, 390, 430, 768, 899, 900, 1440]) {
            await page.setViewportSize({ width, height: 840 })
            const documentWidth = await page.evaluate(() => document.documentElement.scrollWidth)
            expect(documentWidth).toBe(width)
            const gap = await preview.evaluate((panel) => panel.getBoundingClientRect().top -
              panel.previousElementSibling!.getBoundingClientRect().bottom)
            expect(gap).toBeGreaterThanOrEqual(7)
            expect(gap).toBeLessThanOrEqual(9)
            const [factBox, goalBox, trendBox] = await Promise.all([factPanel.boundingBox(), goalPanel.boundingBox(),
              preview.locator('.guide-forecast-change').boundingBox()])
            const touchHeight = Math.min(factBox!.height, goalBox!.height)
            const panelGap = goalBox!.x - factBox!.x - factBox!.width
            expect(touchHeight).toBeGreaterThanOrEqual(44)
            expect(panelGap).toBeGreaterThanOrEqual(7)
            expect(panelGap).toBeLessThanOrEqual(9)
            expect(Math.abs(factBox!.y - goalBox!.y)).toBeLessThanOrEqual(1)
            expect(Math.abs(trendBox!.x - factBox!.x)).toBeLessThanOrEqual(1)
            expect(Math.abs(trendBox!.x + trendBox!.width - goalBox!.x - goalBox!.width)).toBeLessThanOrEqual(1)
            measurements.push({ width, documentWidth, gap, panelGap, touchHeight })
          }
          await writeFile(info.outputPath('geometry.json'), JSON.stringify({ theme, measurements }, null, 2))
          await page.setViewportSize({ width: 390, height: 840 })
          await preview.evaluate((panel) => panel.scrollIntoView({ block: 'center' }))
          await page.screenshot({ path: info.outputPath('rest-forecast.png') })
          await factPanel.focus()
          await factPanel.press('Enter')
          await expect(factPanel).toHaveAttribute('aria-expanded', 'true')
          await expect(preview.locator('.fact-row:visible')).toHaveCount(2)
          await expectExerciseGoal(preview, '8 кг · 15/15/12 повт.')
          await factPanel.press('Enter')
          await expect(factPanel).toHaveAttribute('aria-expanded', 'false')
        }
        await guide.getByRole('button', { name: 'Пропустить отдых' }).click()
      }
    }
    await expect(guide.getByRole('region', { name: 'Результат упражнения', exact: true })).toBeVisible()
    await expect(factPanel).toContainText('45 повт.')
    await expect(preview.getByText('+25%', { exact: true })).toBeVisible()
    await factPanel.click()
    await expect(preview.locator('.fact-row:visible')).toHaveCount(3)
    await factPanel.click()
    await preview.evaluate((panel) => panel.scrollIntoView({ block: 'center' }))
    await page.screenshot({ path: info.outputPath('exercise-result.png') })
    await guide.getByRole('button', { name: 'Завершить тренировку' }).click()

    await openCompletedEditor(page)
    const detailed = page.locator('.session-history-exercise').filter({ hasText: exercise.name })
    await detailed.locator('summary').click()
    await expect(detailed.getByText(/Объём рабочих подходов · 360 кг/)).toBeVisible()
    const recommendation = page.locator('.result-goal')
    await recommendation.locator('summary').first().click()
    await expect(recommendation).toContainText('9 кг на гантель')
    await expect(recommendation).toContainText('Ожидает подтверждения.')
    if (theme === 'dark') await expect(recommendation).toContainText('Ближайшее занятие после подтверждения')
    await recommendation.getByRole('button', { name: 'Принять', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Подтвердить', exact: true }).click()
    await expect(recommendation).toContainText('Принято.')
    const resultUrl = page.url()
    await planning.getByRole('button', { name: theme === 'dark' ? 'Изменить занятие' : 'Запланировать занятие' }).click()
    const planEditor = planning.getByRole('region', { name: 'Редактор следующего занятия' })
    await expect(planEditor.getByLabel('Дата занятия')).toHaveValue(tomorrow)
    await planEditor.getByRole('button', { name: 'Предпросмотр', exact: true }).click()
    await expect(planEditor.getByRole('region', { name: 'Предварительный просмотр занятия' })).toContainText('9 кг на гантель')
    await planEditor.getByRole('button', { name: 'Сохранить занятие' }).click()
    await expect(planning.getByText('Занятие сохранено.', { exact: true })).toBeVisible()
    await expect(page).toHaveURL(resultUrl)
    await planning.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath('assist-planning.png') })
    await page.reload()
    await expect(recommendation).toContainText('применена')
    await recommendation.locator('summary').first().click()
    await expect(recommendation.getByRole('button', { name: 'Принять', exact: true })).toHaveCount(0)
    await expect(recommendation).toContainText('Ближайшая цель')
    await recommendation.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath('saved-goal.png') })

    await page.goto('/workouts/exercises/' + exercise.id)
    await page.locator('summary').filter({ hasText: /^Цель занятия/ }).click()
    await expect(page.locator('.analytics-next-goal')).toHaveText('9 кг на гантель · 12/12/12 повт. · 3 подх.')
    const passport = page.getByRole('region', { name: 'Паспорт упражнения' })
    await expect(passport.getByText('8 кг на гантель', { exact: true })).toBeVisible()
    await passport.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath('analytics-goal.png') })

    await page.clock.setFixedTime(new Date(tomorrow + 'T12:00:00'))
    await page.goto('/calendar?date=' + tomorrow)
    const calendar = page.getByRole('region', { name: 'Тренировки на выбранную дату' })
    await calendar.getByLabel('Действия с тренировкой').click()
    await calendar.getByRole('button', { name: 'Посмотреть программу' }).click()
    await expect(calendar.locator('.atlas-plan-preview')).toContainText('9 кг на гантель')
    await page.goto('/')
    const next = page.getByRole('region', { name: 'Сегодняшняя тренировка' })
    await showComposition(next)
    await expect(next.locator('.atlas-plan-preview')).toContainText('9 кг на гантель')
    await next.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
    await expect(workingWeight(guide)).toContainText('9 кг')
    await expect(readyReps(guide)).toHaveText('12 повторений')
  })
}

test('P11/P14/P15/P16: редактирует позицию и факт во время отдыха, сохраняет время и добавляет разминку', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.clock.setFixedTime(new Date(today + 'T12:00:00'))
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'atlas.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(createBackup({
      settings: {}, wellness: manualAssistant, exercises: [exercise], templates: [program],
    }))),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await page.goto('/workouts')
  await page.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
  const guide = page.getByRole('region', { name: 'Тренировочный ассистент' })
  const preview = exerciseResult(guide)
  await guide.getByRole('button', { name: 'Начать подход' }).click()
  await guide.getByRole('button', { name: 'Закончить подход' }).click()
  await guide.getByRole('button', { name: 'Другое', exact: true }).click()
  await guide.getByLabel('Фактические повторения', { exact: true }).fill('15')
  await guide.getByRole('button', { name: 'Сохранить повторения' }).click()
  await expect(preview.locator('.guide-forecast-next')).toContainText('8 кг')
  const timer = guide.locator('.guide-approach > .guide-hero strong')
  await expect(timer).toHaveText('0:30')
  await guide.getByRole('button', { name: 'Изменить план · ' + exercise.name }).click()
  const position = page.getByRole('dialog', { name: exercise.name, exact: true })
  await position.getByLabel('Отдых, с', { exact: true }).fill('55')
  await position.getByRole('button', { name: 'Сохранить план упражнения' }).click()
  await expect(timer).toHaveText('0:30')
  await guide.getByRole('button', { name: 'Управление подходом 1', exact: true }).click()
  const correction = guide.getByRole('region', { name: 'Исправление подхода' })
  await expect(correction.getByRole('heading', { name: /рабочий подход 1/i })).toBeVisible()
  await correction.getByLabel('Фактические повторения').fill('13')
  await expect(preview.getByRole('button', { name: /^Сделано/ })).toContainText('15 повт.')
  await correction.getByRole('button', { name: 'Сохранить результат' }).click()
  await expect(preview.getByRole('button', { name: /^Сделано/ })).toContainText('13 повт.')
  await expect(preview.locator('.guide-forecast-next')).toContainText('8 кг')
  await expect(timer).toHaveText('0:30')
  await guide.getByRole('button', { name: 'Количество подходов' }).click()
  await guide.getByRole('button', { name: 'Добавить: Разминочные' }).click()
  const weight = guide.getByLabel(/Фактический вес ·/)
  await expect(weight).toBeVisible()
  await weight.fill('5')
  await guide.getByRole('button', { name: 'Сохранить вес' }).click()
  await expect(timer).toHaveText('0:30')
  await expect(preview.getByRole('button', { name: /^Сделано/ })).toContainText('1 подх.')
  await guide.getByRole('button', { name: 'Управление подходом 1', exact: true }).click()
  await correction.getByRole('button', { name: 'Удалить подход' }).click()
  await page.getByRole('dialog', { name: 'Удалить записанный подход?' }).getByRole('button', { name: 'Удалить', exact: true }).click()
  await expect(preview).toHaveCount(0)
  await expect(timer).toHaveText('0:30')
})

test('P20: аналитика показывает один факт и строит график только по сопоставимым сессиям', async ({ page }) => {
  await page.clock.setFixedTime(new Date(today + 'T12:00:00'))
  let id = 0
  const workout = { ...program, items: [...program.items, { id: 'oracle-plank', exerciseId: plank.id, prescription: plank.prescription }] }
  function result(date: string, weight: number, includePlank: boolean) {
    const time = new Date(date + 'T09:00:00').getTime()
    const active = createSession(workout, [exercise, plank], [], time, () => 'graph-' + ++id, [], true, date)
    active.exercises = active.exercises.map((row) => ({
      ...row, sets: row.sets.map((set) => row.exerciseId === exercise.id || includePlank ? {
        ...set, status: 'done' as const, endedAt: time + 500,
        actual: { pain: false, notes: '', ...(row.exerciseId === exercise.id ? { weight, reps: 12 } : { seconds: 30 }) },
      } : set),
    }))
    return finishSession(active, time + 1000)
  }
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'atlas.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(createBackup({
      settings: {}, exercises: [exercise, plank], templates: [workout],
      sessions: [result('2026-11-29', 8, false), result('2026-11-30', 9, true)],
    }))),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await page.goto('/analytics')
  const index = page.getByRole('region', { name: 'Выполненные упражнения' })
  await index.getByRole('link', { name: plank.name }).click()
  const passport = page.getByRole('region', { name: 'Паспорт упражнения' })
  await expect(passport.getByText(/30 с/)).toBeVisible()
  await page.getByText('История подходов · 1', { exact: true }).click()
  const durationRow = page.locator('.passport-log > li')
  await expect(durationRow).toContainText('30 с')
  await expect(durationRow).not.toContainText('повт.')
  await page.getByRole('link', { name: 'Назад к источнику' }).click()
  await index.getByRole('link', { name: exercise.name }).click()
  await expect(passport.getByText('9 кг на гантель', { exact: true })).toBeVisible()
  await page.getByText('График и рекорды', { exact: true }).click()
  const graph = page.getByRole('group', { name: 'Фактические результаты упражнения' })
  await expect(graph.getByRole('button', { name: /Факт: 8 кг/ })).toBeVisible()
  await expect(graph.getByRole('button', { name: /Факт: 9 кг/ })).toBeVisible()
  await expect(passport.locator('.passport-plan-line')).not.toContainText('%')
  await page.getByText('История подходов · 2', { exact: true }).click()
  await expect(page.locator('.passport-log > li')).toHaveCount(2)
  await page.getByRole('link', { name: 'Назад к источнику' }).click()
  const profile = page.getByRole('region', { name: 'Тренировочный профиль' })
  await expect(profile.locator('.profile-breakdown').first().locator('li').last()).toHaveCSS('border-bottom-width', '0px')
})

test('P14/P16: первое состояние следующего упражнения отделено от прошлого факта, замена сохраняет историю', async ({ page }) => {
  const first = { ...exercise, prescription: { ...prescription, workSets: 1 } }
  const spare = { ...plank, id: 'oracle-personal-plank', name: 'Моя боковая планка' }
  const two = { ...program, items: [
    { ...program.items[0]!, prescription: first.prescription },
    { id: 'second-position', exerciseId: plank.id, prescription: plank.prescription },
  ] }
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'atlas.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(createBackup({
      settings: {}, exercises: [first, plank, spare], templates: [two],
    }))),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await page.goto('/workouts')
  await page.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
  const guide = page.getByRole('region', { name: 'Тренировочный ассистент' })
  await guide.getByRole('button', { name: 'Начать подход' }).click()
  await guide.getByRole('button', { name: 'Закончить подход' }).click()
  await guide.getByRole('button', { name: 'Другое', exact: true }).click()
  await guide.getByLabel('Фактические повторения', { exact: true }).fill('15')
  await guide.getByRole('button', { name: 'Сохранить повторения', exact: true }).click()
  await expect(guide.getByRole('region', { name: 'Результат упражнения', exact: true })).toBeVisible()
  await guide.getByRole('button', { name: 'Следующее упражнение · Планка' }).click()
  const current = guide.locator('.guide-sets [aria-current="step"]')
  await expect(current).toHaveAttribute('aria-label', 'Рабочий подход 1, запланирован')
  const order = guide.locator('.training-order')
  await order.locator('summary').click()
  await order.getByRole('button', { name: first.name, exact: true }).click()
  const previous = exerciseResult(guide)
  await previous.getByRole('button', { name: /^Сделано/ }).click()
  await previous.getByRole('button', { name: /^Подход 1/ }).click()
  const editor = guide.getByRole('region', { name: 'Исправление подхода' })
  await expect(editor.getByLabel('Фактический вес, кг на гантель', { exact: true })).toHaveValue('8')
  await expect(editor.getByLabel('Фактические повторения', { exact: true })).toHaveValue('15')
  await editor.getByRole('button', { name: 'Отмена', exact: true }).click()
  await guide.getByRole('button', { name: 'Вернуться к текущему упражнению' }).click()
  await expect(current).toHaveAttribute('aria-label', 'Рабочий подход 1, запланирован')

  await guide.getByText('Настроить занятие', { exact: true }).click()
  await guide.getByRole('button', { name: 'Заменить из библиотеки', exact: true }).click()
  const picker = page.getByRole('dialog', { name: 'Добавить упражнение' })
  await picker.getByRole('button', { name: 'Мои упражнения' }).click()
  await picker.locator('.picker-result').filter({ hasText: spare.name }).click()
  await picker.getByRole('button', { name: 'Настроить выбранные (1)' }).click()
  await page.getByRole('button', { name: 'Заменить с параметрами библиотеки', exact: true }).click()
  await expect(guide.getByRole('button', { name: 'Изменить план · ' + spare.name })).toBeVisible()
  await guide.getByRole('button', { name: 'Убрать упражнение из занятия' }).click()
  await page.getByRole('dialog', { name: 'Убрать упражнение?' }).getByRole('button', { name: 'Убрать', exact: true }).click()
  await expect(guide.getByRole('button', { name: 'Изменить план · ' + spare.name })).toHaveCount(0)
  await expect(order).toContainText(first.name)
  await expect(order).not.toContainText(spare.name)
})
