import { expect, test } from '@playwright/test'
import { createBackup } from '../../src/data/backup'
import { plank, press, template } from '../session-fixtures'
import { manualAssistant, openActiveEditor } from './assistant-actions'

test.use({ isMobile: true, hasTouch: true, viewport: { width: 320, height: 740 } })

test('рассчитывает две рекомендации, атомарно применяет их и отмечает исправленный факт', async ({ page }) => {
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'atlas.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(createBackup({ settings: {}, wellness: manualAssistant, exercises: [press, plank], templates: [template] }))),
  })
  await page.getByRole('dialog', { name: 'Заменить данные?' }).getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await page.goto('/workouts')
  await page.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Тренировочный ассистент' })).toBeVisible()
  await openActiveEditor(page)
  const workout = page.getByRole('region', { name: 'Жим гантелей', exact: true })
  for (let index = 1; index <= 3; index += 1) {
    const set = workout.getByRole('article', { name: `Рабочий подход ${index}`, exact: true })
    await set.getByRole('button', { name: 'Ввести результат' }).click()
    await set.getByLabel(/Фактический вес/).fill('20')
    await set.getByLabel('Фактические повторения').fill('12')
    await set.getByLabel('Фактический RIR').fill('2')
    await set.getByRole('button', { name: 'Техника, самочувствие, заметки' }).click()
    await set.getByRole('combobox', { name: 'Техника' }).selectOption('good')
    await set.getByRole('button', { name: 'Подтвердить подход' }).click()
  }
  await workout.getByRole('article', { name: 'Разминочный подход 1' }).getByRole('button', { name: 'Пропустить' }).click()
  await page.getByRole('button', { name: '2. Планка', exact: true }).click()
  const hold = page.getByRole('region', { name: 'Планка', exact: true })
  for (let index = 1; index <= 2; index += 1) {
    const set = hold.getByRole('article', { name: `Рабочий подход ${index}`, exact: true })
    await set.getByRole('button', { name: 'Ввести результат' }).click()
    await set.getByLabel('Фактическое время, с').fill('30')
    await set.getByRole('button', { name: 'Техника, самочувствие, заметки' }).click()
    await set.getByRole('combobox', { name: 'Техника' }).selectOption('good')
    await set.getByRole('button', { name: 'Подтвердить подход' }).click()
  }
  await page.getByRole('button', { name: 'Завершить тренировку' }).click()
  await page.getByRole('dialog', { name: 'Завершить тренировку?' }).getByRole('button', { name: 'Завершить', exact: true }).click()
  const recommendations = page.getByRole('region', { name: 'Цели следующих тренировок', exact: true })
  const pressCard = recommendations.getByRole('article', { name: 'Жим гантелей', exact: true })
  const timeCard = recommendations.getByRole('article', { name: 'Планка', exact: true })
  for (const exercise of ['Жим гантелей', 'Планка']) {
    await recommendations.locator('.result-goal > summary').filter({ hasText: exercise }).click()
  }
  await expect(pressCard).toContainText('20,25 кг на гантель')
  await expect(timeCard).toContainText('35 с')
  await pressCard.getByRole('checkbox', { name: 'Выбрать для общего подтверждения' }).check()
  await timeCard.getByRole('checkbox', { name: 'Выбрать для общего подтверждения' }).check()
  await recommendations.getByRole('button', { name: 'Принять выбранные (2)' }).click()
  const confirm = page.getByRole('dialog', { name: 'Подтвердить изменения нагрузки?' })
  await confirm.getByRole('button', { name: 'Отмена' }).click()
  await expect(pressCard.getByRole('button', { name: 'Принять', exact: true })).toBeVisible()
  await recommendations.getByRole('button', { name: 'Принять выбранные (2)' }).click()
  await confirm.getByRole('button', { name: 'Подтвердить', exact: true }).click()
  await expect(pressCard).toContainText('Принято.')
  await expect(timeCard).toContainText('Принято.')
  await page.reload()
  await recommendations.locator('.result-goal > summary').filter({ hasText: 'Жим гантелей' }).click()
  await expect(pressCard.getByText('Принято.', { exact: true })).toBeVisible()
  await expect(pressCard.getByRole('button', { name: 'Принять', exact: true })).toHaveCount(0)

  await page.getByText('Жим гантелей · подходы и результаты', { exact: true }).click()
  const editedSet = workout.getByRole('article', { name: 'Рабочий подход 1' })
  await editedSet.getByRole('button', { name: 'Изменить результат' }).click()
  await editedSet.getByLabel('Фактические повторения').fill('11')
  await editedSet.getByRole('button', { name: 'Сохранить результат' }).click()
  await expect(pressCard).toContainText('Требуется пересмотр')
  await expect(pressCard).toContainText('Подтверждённая нагрузка сохранена')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)

  await page.goto('/workouts')
  const templateCard = page.getByRole('article', { name: 'Верх А', exact: true })
  await templateCard.getByText('Состав шаблона', { exact: true }).click()
  await expect(templateCard.getByRole('listitem').first()).toContainText('20,25 кг на гантель')
  await templateCard.getByText('Прогрессия позиций', { exact: true }).click()
  await templateCard.getByRole('link', { name: '1. Жим гантелей' }).click()
  const settings = page.getByRole('region', { name: 'Настройки прогрессии' })
  await settings.getByRole('checkbox', { name: /Учитывать среднюю неделю/ }).check()
  await settings.getByRole('button', { name: 'Сохранить настройки' }).click()
  await page.getByRole('dialog', { name: 'Сохранить параметры позиции?' }).getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(page.getByText('Настройки сохранены.')).toBeVisible()
  await page.reload()
  await expect(settings.getByRole('checkbox', { name: /Учитывать среднюю неделю/ })).toBeChecked()
  await settings.getByRole('button', { name: 'Сбросить прогрессию' }).click()
  await page.getByRole('dialog', { name: 'Сбросить состояние прогрессии?' }).getByRole('button', { name: 'Сбросить' }).click()
  await expect(page.getByText('Состояние сброшено.')).toBeVisible()
  await expect(settings.getByRole('checkbox', { name: /Учитывать среднюю неделю/ })).not.toBeChecked()
  await expect(settings.getByLabel('Вес · подход 1')).toHaveValue('20,25')
})
