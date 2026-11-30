import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'

test('на 320 px редактирует профиль, цикл и неделю, затем удаляет цикл', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await page.clock.setFixedTime(new Date(2026, 10, 27, 12))
  await page.goto('/settings')
  const profile = page.getByRole('region', { name: 'Профиль спортсмена' })
  await profile.getByLabel('Имя', { exact: true }).fill('Иван')
  await profile.getByLabel('Возраст, лет').fill('30')
  await profile.getByLabel('Пол для расчётов').selectOption('male')
  await profile.getByLabel('Рост, см').fill('183')
  await profile.getByLabel('Текущий вес, кг').fill('80')
  await profile.getByLabel('Тренировочный стаж, лет').fill('0')
  await profile.getByRole('button', { name: 'Сохранить профиль' }).click()
  await expect(profile.getByText('Профиль сохранён.')).toBeVisible()
  await page.reload()
  await expect(profile.getByLabel('Имя', { exact: true })).toHaveValue('Иван')

  await page.goto('/calendar')
  await page.getByRole('button', { name: 'Новый цикл' }).click()
  const form = page.getByRole('region', { name: 'Новый тренировочный цикл' })
  await form.getByLabel('Название').fill('Зимний цикл')
  await form.getByLabel('Дата начала').fill('2026-11-25')
  await form.getByLabel('Дата окончания').fill('2026-12-15')
  await form.getByLabel('Стартовый вес, кг').fill('80')
  await form.getByLabel('Целевой вес, кг').fill('82')
  await form.getByLabel('Физическая активность').selectOption('moderate')
  await form.getByLabel('Заметки').fill('Проверить технику')
  await expect(form).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  await form.getByRole('button', { name: 'Сохранить цикл' }).click()

  await expect(page.getByRole('button', { name: 'Зимний цикл', exact: true })).toBeVisible()
  await page.getByText('Параметры тренировочной недели', { exact: true }).click()
  const week = page.getByRole('region', { name: 'Параметры недели' })
  await expect(week).toContainText('Неделя 1')
  await week.getByLabel('Тип недели').selectOption('light')
  await week.getByRole('button', { name: 'Сохранить неделю' }).click()
  await expect(week).toContainText('Лёгкая · Вручную')
  await expect(week).toContainText('RIR 4')

  const details = page.getByRole('region', { name: 'Параметры цикла' })
  await details.getByRole('button', { name: 'Редактировать' }).click()
  const editor = page.getByRole('region', { name: 'Редактирование цикла' })
  await editor.getByLabel('Дата окончания').fill('2026-12-20')
  await editor.getByRole('combobox', { name: 'Шаг 1', exact: true }).selectOption('medium')
  await editor.getByLabel('Лёгкая: целевой RIR', { exact: true }).fill('5')
  await editor.getByRole('button', { name: 'Сохранить цикл' }).click()
  await expect(week).toContainText('Лёгкая · Вручную')
  await expect(week).toContainText('RIR 5')

  await page.getByRole('button', { name: 'Следующий месяц' }).click()
  await expect(page.getByRole('heading', { name: /декабрь 2026/i })).toBeVisible()
  await expect(page.getByRole('button', { name: /2026-12-20.*Конец цикла/ })).toBeVisible()
  await page.getByText('Переход по годам', { exact: true }).click()
  await page.getByRole('button', { name: 'Следующий год' }).click()
  await expect(page.getByRole('heading', { name: /декабрь 2027/i })).toBeVisible()
  await page.getByRole('button', { name: 'Сегодня', exact: true }).click()
  await expect(page.locator('[aria-current=date]')).toHaveAttribute('aria-label', /2026-11-27/)
  await expect(page.locator('.atlas-calendar-week')).toHaveAttribute('open', '')
  await expect(week).toContainText('Лёгкая · Вручную')

  await page.goto('/dashboard')
  await expect(page.getByRole('heading', { name: 'Зимний цикл' })).toBeVisible()

  await page.goto('/settings')
  const [backup] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Экспорт', exact: true }).click(),
  ])
  const backupBytes = await readFile(await backup.path())
  expect(JSON.parse(backupBytes.toString())).toMatchObject({
    version: 14,
    data: {
      settings: { cardLayouts: { calendar: { mobile: [{ id: 'week', open: true }] } } },
      profile: { name: 'Иван' },
      cycles: [{ name: 'Зимний цикл', weeks: expect.arrayContaining([
        expect.objectContaining({ number: 1, type: 'light', manual: true }),
      ]) }],
    },
  })

  await page.goto('/calendar')
  await details.getByRole('button', { name: 'Удалить цикл' }).click()
  const dialog = page.getByRole('dialog', { name: 'Удалить тренировочный цикл?' })
  await dialog.getByRole('button', { name: 'Отмена' }).click()
  await expect(details.getByRole('heading', { name: 'Зимний цикл' })).toBeVisible()
  await details.getByRole('button', { name: 'Удалить цикл' }).click()
  await dialog.getByRole('button', { name: 'Удалить цикл' }).click()
  await expect(page.getByText('Циклов пока нет.')).toBeVisible()

  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'atlas.json', mimeType: 'application/json', buffer: backupBytes,
  })
  await page.getByRole('dialog', { name: 'Заменить данные?' })
    .getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await expect(profile.getByLabel('Имя', { exact: true })).toHaveValue('Иван')
  await page.goto('/calendar')
  await expect(page.locator('.atlas-calendar-week')).toHaveAttribute('open', '')
  await expect(week).toContainText('Лёгкая · Вручную')
  await expect(week).toContainText('RIR 5')
})
