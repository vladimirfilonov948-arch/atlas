import { expect, type Locator, type Page } from '@playwright/test'
import { wellnessDefaults } from '../../src/domain/wellness'

export const manualAssistant = { ...wellnessDefaults, assistantManualGoals: true, assistantDetails: true }

export const workingWeight = (guide: Locator) => guide.getByRole('button', { name: 'Изменить рабочий вес', exact: true })
export const readyReps = (guide: Locator) => guide.locator('.ready-rep-goal > strong')
export const exerciseResult = (guide: Locator) => guide.getByRole('region', { name: 'Результат упражнения', exact: true })
export const restTimer = (guide: Locator) => guide.getByRole('region', { name: 'Таймер отдыха', exact: true })
export const showComposition = (card: Locator) => card.getByRole('button', { name: 'Состав тренировки', exact: true }).click()

export async function expectWorkoutSaved(guide: Locator) {
  await expect(guide).toHaveAttribute('aria-busy', 'false')
  await expect(guide.getByRole('button', { name: 'Повторить сохранение' })).toHaveCount(0)
}

export async function enableManualGoals(page: Page) {
  await page.goto('/settings')
  const option = page.getByRole('checkbox', { name: 'Подтверждать следующие цели вручную' })
  await expect(page.getByText('Показывать детали плана и подсказки')).toBeVisible()
  await expect(option).toHaveCount(0)
}

export async function openActiveEditor(page: Page) {
  await page.goto('/workouts')
  await page.getByRole('link', { name: 'Редактор занятия', exact: true }).click()
}

export async function openCompletedEditor(page: Page) {
  await expect(page.getByRole('heading', { name: 'Итоги тренировки', exact: true })).toBeVisible()
  const editor = new URL(page.url())
  editor.search = 'edit=1'
  await page.goto('/workouts?view=history')
  await page.getByRole('link', { name: 'Редактировать результат', exact: true })
    .and(page.locator(`[href="${editor.pathname}${editor.search}"]`)).click()
  await expect(page).toHaveURL(editor.href)
}

export async function enterRepetitions(guide: Locator, reps: number) {
  await guide.getByRole('button', { name: 'Другое', exact: true }).click()
  await guide.getByLabel('Фактические повторения', { exact: true }).fill(String(reps))
  await guide.getByRole('button', { name: 'Сохранить повторения', exact: true }).click()
}

export async function expectExerciseGoal(result: Locator, expected: string) {
  const card = result.locator('.guide-forecast-next')
  await expect(card).toBeVisible()
  await expect(card).toHaveAccessibleName(/^Изменить следующую цель/)
  const [first, second] = expected.split(' · ')
  const [load, ...unit] = first!.split(' ')
  const amounts = load!.split('/')
  const reps = second?.split(' ')[0]!.split('/')
  const values = card.locator('.goal-numbers > span')
  if (reps && amounts.length > 1) {
    await expect(values).toHaveCount(amounts.length)
    for (const [index, amount] of amounts.entries()) {
      await expect(values.nth(index)).toHaveText(amount + ' ' + unit.join(' ') + ' × ' + reps[index])
    }
  } else {
    await expect(values).toHaveCount(1)
    if (reps) {
      await expect(values).toContainText(first!)
      await expect(values).toContainText('× ' + reps.join('/'))
    } else await expect(values).toHaveText(first!)
  }
}
