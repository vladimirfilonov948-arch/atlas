import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createBackup } from '../../src/data/backup'
import { defaultNutrition } from '../../src/domain/nutrition'
import { wellnessDefaults } from '../../src/domain/wellness'
import { profile } from '../training-fixtures'
import { template } from '../session-fixtures'

const manual = { ...defaultNutrition, mode: 'manual' as const, manualMaintenance: 3000, dayDifference: 350 }
const warmup = { ...template, items: [], stages: { warmup: [{ id: 'prep', name: 'Плечи', kind: 'check' as const }] } }

async function seedNutrition(page: Page, intakeEnabled = false) {
  await page.clock.setFixedTime(new Date(2026, 10, 23, 11))
  await page.goto('/settings')
  const data = createBackup({ settings: { theme: 'dark' }, profile, nutrition: manual, templates: [warmup],
    ...(intakeEnabled ? { wellness: { ...wellnessDefaults, calories: true } } : {}),
    planned: ['2026-11-23', '2026-11-25', '2026-11-27'].map((date, index) => ({
      id: 'nutrition-plan-' + index, date, templateId: warmup.id, source: 'manual', status: 'planned', manual: true,
    })) })
  await page.getByLabel('Файл резервной копии').setInputFiles({ name: 'atlas.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) })
  await page.getByRole('dialog', { name: 'Заменить данные?' }).getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
}

test('показывает план и БЖУ из календаря, копирует цели, учитывает перенос и выполненное занятие', async ({ page, context }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await seedNutrition(page)
  await page.goto('/nutrition')
  await page.getByText('Ориентиры и предпросмотр дня',{exact:true}).click()
  const day = page.getByRole('region', { name: 'Рекомендации на день' })
  const week = page.getByRole('region', { name: 'План питания на неделю' })
  await expect(day.getByText('3 200', { exact: true })).toBeVisible()
  await expect(week.getByText('21 000 ккал', { exact: true })).toBeVisible()
  await week.getByRole('button', { name: /24 нояб.*День отдыха.*2.850/ }).click()
  await expect(day.getByText('2 850', { exact: true })).toBeVisible()
  await day.getByRole('button', { name: 'Тренировочный день' }).click()
  await expect(day.getByText(/Предпросмотр/)).toBeVisible()
  await day.getByRole('button', { name: 'По календарю' }).click()
  await expect(day.getByText('2 850', { exact: true })).toBeVisible()
  await day.getByRole('button', { name: 'Скопировать цели БЖУ' }).click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('Белки 144 г')

  await page.goto('/calendar?date=2026-11-25')
  await expect(page.getByRole('region', { name: 'Питание на выбранный день' }).getByText('3 200 ккал', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Начать тренировку' }).click()
  const launch = page.getByRole('dialog', { name: 'Дата запуска тренировки' })
  await launch.getByLabel('Выбрать другую дату').check()
  await launch.getByLabel('Дата тренировки', { exact: true }).fill('2026-11-26')
  await launch.getByRole('button', { name: 'Перенести занятие' }).click()
  await expect(page.getByText('Занятие перенесено.')).toBeVisible()
  await page.goto('/nutrition')
  await expect(week.getByRole('button', { name: /25 нояб.*День отдыха.*2.850/ })).toBeVisible()
  await expect(week.getByRole('button', { name: /26 нояб.*Запланирована тренировка.*3.200/ })).toBeVisible()

  await page.goto('/dashboard')
  const home = page.getByRole('region', { name: 'Питание на сегодня' })
  await expect(home.getByText('3 200 ккал', { exact: true })).toBeVisible()
  await page.goto('/')
  await page.getByRole('region', { name: 'Сегодняшняя тренировка' }).getByRole('button', { name: 'Начать тренировку' }).click()
  await page.getByRole('button', { name: 'Закончить разминку' }).click()
  await expect(page.getByRole('heading', { name: 'Тренировка завершена' })).toBeVisible()
  await page.goto('/nutrition')
  await expect(week.getByRole('button', { name: /23 нояб.*Тренировка выполнена.*3.200/ })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
})

test('настраивает питание, скрывает карточку, сбрасывает и сохраняет отключение расчёта', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await seedNutrition(page)
  await page.goto('/nutrition')
  await page.getByRole('button', { name: 'Настройки питания' }).click()
  const settings = page.getByRole('region', { name: 'Настройки питания' })
  await settings.getByLabel('Калорийность поддержания, ккал').fill('2800')
  await settings.getByLabel('Показывать питание на главной').uncheck()
  await settings.getByRole('button', { name: 'Сохранить настройки' }).click()
  await expect(settings.getByText('Настройки питания сохранены.')).toBeVisible()
  const week = page.getByRole('region', { name: 'План питания на неделю' })
  await expect(week.getByText('19 600 ккал', { exact: true })).toBeVisible()
  await page.goto('/dashboard')
  await expect(page.getByRole('region', { name: 'Питание на сегодня' })).toHaveCount(0)

  await page.goto('/nutrition')
  await page.getByRole('button', { name: 'Настройки питания' }).click()
  await settings.getByLabel('Отключить рекомендации при особых потребностях').check()
  await settings.getByRole('button', { name: 'Сохранить настройки' }).click()
  await expect(page.getByRole('heading', { name: 'Расчёт недоступен' })).toBeVisible()
  await settings.getByRole('button', { name: 'Сбросить настройки' }).click()
  await page.getByRole('dialog', { name: 'Сбросить настройки питания?' }).getByRole('button', { name: 'Сбросить настройки' }).click()
  await expect(settings.getByText('Настройки питания сброшены.')).toBeVisible()
  await expect(settings.getByLabel('Отключить рекомендации при особых потребностях')).toBeChecked()
  await expect(settings.getByLabel('Автоматический расчёт')).toBeChecked()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1440)
})

test('BUG-003 сохраняет черновик при отмене смены даты и отбрасывает его после подтверждения', async ({ page }) => {
  await seedNutrition(page, true)
  await page.goto('/nutrition?date=2026-11-22')
  const date = page.getByLabel('Дата рекомендаций')
  const edit = page.getByRole('button', { name: 'Внести итоги' })
  const kcal = page.getByLabel('Всего за день, ккал')
  const protein = page.getByRole('spinbutton', { name: 'Белки, г', exact: true })
  const complete = page.getByLabel('Учёт за день завершён')
  const confirm = page.getByRole('dialog', { name: 'Уйти без сохранения?' })
  const save = page.getByRole('button', { name: 'Записать итог' })
  await edit.click()
  await kcal.fill('1200')
  await save.click()
  await expect(edit).toHaveAttribute('aria-expanded', 'false')
  await date.fill('2026-11-23')
  await expect(date).toHaveValue('2026-11-23')
  await edit.click()
  await kcal.fill('1900')
  await protein.fill('125.5')
  await complete.check()
  const weekDay = page.getByRole('region', { name: 'План питания на неделю' }).getByRole('button', { name: /24 нояб/ })
  await page.getByText('История питьевой воды и калорий', { exact: true }).click()
  const historyDay = page.getByRole('link', { name: /^22 нояб/ })
  for (const changeDate of [() => date.fill('2026-11-24'), () => weekDay.click(), () => historyDay.click()]) {
    await changeDate()
    await expect(confirm).toBeVisible()
    await confirm.getByRole('button', { name: 'Отмена' }).click()
    await expect(date).toHaveValue('2026-11-23')
    await expect(edit).toHaveAttribute('aria-expanded', 'true')
    await expect(kcal).toHaveValue('1900')
    await expect(protein).toHaveValue('125.5')
    await expect(complete).toBeChecked()
  }
  await historyDay.click()
  await confirm.getByRole('button', { name: 'Уйти без сохранения' }).click()
  await expect(date).toHaveValue('2026-11-22')
  await expect(confirm).toHaveCount(0)
  await date.fill('2026-11-23')
  await edit.click()
  await expect(kcal).toHaveValue('')
  await expect(protein).toHaveValue('')
  await expect(complete).not.toBeChecked()
})
