import { expect, test } from '@playwright/test'
import { createBackup } from '../../src/data/backup'
import { press, plank, template } from '../session-fixtures'
import { expectWorkoutSaved, readyReps, workingWeight } from './assistant-actions'

const date = '2026-12-21'
const planned = [date, '2026-12-23'].map(day => ({
  id: day, date: day, templateId: template.id, source: 'manual' as const, status: 'planned' as const, manual: true,
}))
const lift = { ...press, prescription: { ...press.prescription, warmupSets: 0,
  workGoals: [{ weight: 20, reps: 10 }, { weight: 22, reps: 9 }, { weight: 22, reps: 8 }] } }
const timed = { ...plank, prescription: { ...plank.prescription, workGoals: [{ seconds: 30 }, { seconds: 45 }] } }

test('Цели Ассистента сохраняются на выбранную дату после перезапуска и при старте', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.clock.setFixedTime(new Date(date + 'T12:00:00'))
  const items = [lift, timed].map(item => ({ id: item.id, exerciseId: item.id, prescription: item.prescription }))
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'plan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(createBackup({
      settings: {}, exercises: [lift, timed], templates: [{ ...template, items }], planned,
    }))),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await expect(page.getByText('Готов к работе без интернета', { exact: true })).toBeVisible()
  await page.goto('/')
  const dialog = page.getByRole('dialog')
  const save = dialog.getByRole('button', { name: /^Сохранить/ })
  const weight = page.getByRole('button', { name: /^Нагрузка · Жим/ })
  await page.getByRole('button', { name: press.name, exact: true }).click()
  await dialog.getByLabel('Базовый рабочий вес', { exact: true }).fill('24')
  await save.click()
  await expect(weight).toContainText('24 кг')
  await weight.click()
  await dialog.locator('.day-input input').fill('25,5')
  await save.click()
  await expect(weight).toContainText('25,5 кг')
  await expect(weight).toBeFocused()
  await page.getByRole('button', { name: /^Повторы · Жим/ }).click()
  await dialog.locator('.day-input input').first().fill('11')
  await save.click()
  await expect(page.getByText('11/9/8 повт.')).toBeVisible()
  await page.getByRole('button', { name: /^Время · Планка/ }).click()
  await dialog.getByRole('button', { name: 'Для всех' }).click()
  await dialog.locator('.day-input input').fill('55')
  await save.click()
  await expect(page.getByText('55 с', { exact: true })).toBeVisible()
  await weight.click()
  await dialog.locator('.day-input input').fill('-1')
  await save.click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Следующая', exact: true }).click()
  await expect(weight).toContainText('20 кг')
  await context.setOffline(true)
  await page.reload()
  await expect(weight).toContainText('25,5 кг')
  await expect(page.getByText('11/9/8 повт.')).toBeVisible()
  await expect(page.getByText('55 с', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Начать тренировку' }).click()
  const guide = page.locator('.guide')
  await expect(workingWeight(guide)).toContainText('25,5')
  await expect(readyReps(guide)).toHaveText('11 повторений')
  await readyReps(guide).click()
  await dialog.getByLabel('Цель подхода 1, повт.').fill('12')
  await dialog.getByRole('button', { name: 'Сохранить план упражнения' }).click()
  await expect(readyReps(guide)).toHaveText('12 повторений')
  await expectWorkoutSaved(guide)
  await page.reload()
  await expect(readyReps(guide)).toHaveText('12 повторений')
  await guide.getByRole('button', { name: 'Начать подход', exact: true }).click()
  await guide.getByRole('button', { name: 'Закончить подход', exact: true }).click()
  await guide.getByRole('button', { name: '12 повторений', exact: true }).click()
  await guide.getByRole('button', { name: 'Изменить повторы после отдыха' }).click()
  await expect(dialog.getByLabel('Цель подхода 1, повт.')).toHaveCount(0)
  await dialog.getByLabel('Цель подхода 2, повт.').fill('10')
  await dialog.getByRole('button', { name: 'Сохранить план упражнения' }).click()
  await guide.getByRole('button', { name: 'Пропустить отдых' }).click()
  await expect(readyReps(guide)).toHaveText('10 повторений')
})

test('Цели Ассистента сохраняют повторы при смене числа подходов в обоих редакторах', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 })
  await page.clock.setFixedTime(new Date(date + 'T12:00:00'))
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'plan.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(createBackup({
      settings: {}, exercises: [press, plank], templates: [template], planned,
    }))),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await page.goto('/')
  const dialog = page.getByRole('dialog')
  const edit = page.getByRole('button', { name: press.name, exact: true })
  const save = dialog.getByRole('button', { name: /^Сохранить/ })
  await page.getByRole('button', { name: /^Повторы · Жим/ }).click()
  await dialog.getByRole('button', { name: 'По подходам' }).click()
  await dialog.locator('.day-input input').first().fill('11')
  await save.click()
  await expect(page.getByText('11/8/8 повт.')).toBeVisible()
  await edit.click()
  await expect(dialog.locator('input[name=workGoalReps]')).toHaveCount(0)
  await dialog.locator('input[name=workSets]').fill('4')
  await save.click()
  await expect(page.getByText('11/8/8/8 повт.')).toBeVisible()
  await page.getByRole('button', { name: /^Подходы · Жим/ }).click()
  await dialog.getByRole('button', { name: /^Уменьшить/ }).click()
  await save.click()
  await expect(page.getByText('11/8/8 повт.')).toBeVisible()
  await page.reload()
  await edit.click()
  await expect(dialog.getByLabel('Цели повторений по подходам')).toHaveValue('11/8/8')
})

test('Панели Ассистента сохраняют детали, время и порядок после перезагрузки', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.clock.setFixedTime(new Date(date + 'T12:00:00'))
  const items = [lift, timed].map(item => ({ id: item.id, exerciseId: item.id, prescription: item.prescription }))
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'workout.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(createBackup({
      settings: {}, exercises: [lift, timed], templates: [{ ...template, items }], planned,
    }))),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await page.goto('/')
  await page.getByRole('button', { name: 'Начать тренировку' }).click()
  const guide = page.locator('.guide')
  const open = (title: string) => guide.getByText(title, { exact: true }).click()
  await open('Детали подхода')
  const details = guide.locator('.set-quality')
  await details.getByRole('button', { name: '2', exact: true }).click()
  const technique = details.getByRole('button', { name: 'Хорошая' })
  await technique.click()
  await details.getByLabel('Заметки').fill('Контроль темпа')
  await expectWorkoutSaved(guide)
  await open('Настроить занятие')
  await expect(details).toBeHidden()
  const cardio = guide.getByLabel('Кардио, с', { exact: true })
  await cardio.fill('300')
  await cardio.blur()
  await expectWorkoutSaved(guide)
  for (const width of [320, 375, 390, 430, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    const centers = await guide.locator('.tool-time input').evaluateAll(inputs => inputs.map(input => {
      const box = input.getBoundingClientRect()
      return box.x + box.width / 2
    }))
    expect(centers.length).toBeGreaterThan(1)
    expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  }
  await open('Порядок занятия')
  await guide.getByRole('button', { name: 'Переместить · ' + timed.name }).press('Enter')
  await guide.getByRole('button', { name: timed.name + ' раньше' }).click()
  await expectWorkoutSaved(guide)
  await page.reload()
  await open('Порядок занятия')
  await expect(guide.locator('.exercise-route b').first()).toHaveText(timed.name)
  await open('Настроить занятие')
  await expect(cardio).toHaveValue('300')
  await open('Детали подхода')
  await expect(technique).toHaveAttribute('aria-pressed', 'true')
  await expect(details.getByRole('button', { name: '2', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(details.getByLabel('Заметки')).toHaveValue('Контроль темпа')
})
