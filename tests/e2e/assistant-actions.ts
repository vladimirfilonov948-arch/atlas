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
  await option.press('Space')
  await expect(option).toBeChecked()
  await expect(option).toBeEnabled()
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
  await expect(card.getByRole('button')).toHaveCount(0)
  const [first, second] = expected.split(' · ')
  const load = first!.split(' ')[0]!
  const amounts = load.split('/')
  if (amounts.length > 1 && (first!.includes('кг') || first!.endsWith(' с'))) {
    const rows = card.getByRole('table').getByRole('row')
    const unit = first!.endsWith(' с') ? 'с' : 'кг'
    await expect(rows).toHaveCount(amounts.length + 1)
    for (const [index, amount] of amounts.entries()) {
      const cells = rows.nth(index + 1).getByRole('cell')
      await expect(cells.first()).toContainText(`${amount} ${unit}`)
      if (second) await expect(cells.last()).toHaveText(second.split(' ')[0]!.split('/')[index]!)
    }
    return
  }
  if (first!.includes('кг')) await expect(card.locator(':scope > strong')).toContainText(`${load} кг`)
  const reps = second ?? (first!.endsWith(' повт.') ? first : undefined)
  if (reps) {
    const values = reps.split(' ')[0]!.split('/')
    const shown = new Set(values).size === 1 ? values[0] : values.join('/')
    await expect(card.locator(first!.includes('кг') ? '.guide-forecast-subvalue' : ':scope > strong')).toContainText(`${shown} повт.`)
  } else if (first!.endsWith(' с')) await expect(card.locator(':scope > strong')).toHaveText(first!)
}
