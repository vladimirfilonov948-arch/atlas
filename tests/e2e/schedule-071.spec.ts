import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createBackup } from '../../src/data/backup'
import { plan } from '../training-fixtures'
import { template } from '../session-fixtures'
import { openCompletedEditor } from './assistant-actions'

const cycle = { ...plan, id: 'atlas-test-cycle', name: 'Прометей', overrides: {}, start: '2026-11-27', end: '2026-12-20' }
const upper = { ...template, id: 'upper', name: 'Верх тела', items: [],
  stages: { warmup: [{ id: 'prep', name: 'Плечи', kind: 'check' as const }] } }

async function seed(page: Page, options: { rotation?: boolean; future?: boolean } = {}) {
  await page.clock.setFixedTime(new Date(2026, 10, 27, 12))
  await page.goto('/settings')
  const data = createBackup({
    settings: { theme: 'dark' }, templates: [upper],
    cycles: [options.rotation ? { ...cycle, schedule: { first: cycle.start, rotation: 'upper-lower', mode: 'automatic', templates: [] } } : cycle],
    ...(options.future ? { planned: [{ id: 'future', templateId: upper.id, date: '2026-11-29', cycleId: cycle.id,
      status: 'planned', source: 'automatic', manual: false }] } : {}),
  })
  await page.getByLabel('Файл резервной копии').setInputFiles({ name: 'atlas.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(data)) })
  await page.getByRole('dialog', { name: 'Заменить данные?' }).getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
}

async function finish(page: Page) {
  await page.getByRole('button', { name: 'Закончить разминку' }).click()
  await expect(page.getByRole('heading', { name: 'Итоги тренировки' })).toBeVisible()
}

test('начинает будущее занятие сегодня и отдельно проводит вторую тренировку', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await seed(page, { future: true })
  await page.goto('/')
  await page.getByRole('button', { name: 'Следующая', exact: true }).click()
  const upcoming = page.getByRole('region', { name: 'Следующая тренировка' })
  await upcoming.getByLabel('Действия с тренировкой').click()
  await upcoming.getByRole('link', { name: 'Перенести занятие', exact: true }).click()
  await page.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Дата запуска тренировки' })
  await expect(dialog.getByLabel('Провести тренировку сегодня')).toBeChecked()
  await dialog.getByRole('button', { name: 'Начать тренировку' }).click()
  await finish(page)
  await openCompletedEditor(page)
  await page.getByRole('region', { name: 'План следующего занятия' }).getByRole('button', { name: /Запланировать занятие|Изменить занятие/ }).click()
  await expect(page.getByRole('region', { name: 'Следующая тренировка' }).getByLabel('Дата следующего занятия')).toHaveValue('2026-11-29')
  await page.getByRole('button', { name: 'Пропустить предложение' }).click()
  await page.goto('/dashboard')
  await expect(page.getByRole('progressbar', { name: 'Тренировочный план' })).toHaveAttribute('value', '100')
  await page.goto('/')
  await page.getByRole('button', { name: 'Свободная тренировка' }).click()
  const independent = page.getByRole('dialog', { name: 'Свободная тренировка' })
  await independent.getByLabel('Тренировочная программа').selectOption('upper')
  await independent.getByRole('button', { name: 'Начать тренировку' }).click()
  await finish(page)
  await openCompletedEditor(page)
  await expect(page.getByRole('region', { name: 'План следующего занятия' })).toBeVisible()
  await page.goto('/calendar?date=2026-11-29')
  await expect(page.getByRole('button', { name: '2026-11-29, Тяжёлая' })).toBeVisible()
  await page.getByRole('button', { name: /2026-11-27, Выполнена, Тренировок: 2/ }).click()
  await expect(page.getByRole('link', { name: 'Посмотреть результаты' })).toHaveCount(2)
  await expect(page.locator('.calendar-day[aria-pressed=true] .atlas-day-bar')).toHaveAttribute('data-multiple', 'true')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
})

test('после запуска из шаблона предлагает отсутствующую программу и сохраняет дату через редактор', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await seed(page, { rotation: true })
  await page.goto('/workouts')
  await page.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
  await finish(page)
  await openCompletedEditor(page)
  await page.getByRole('region', { name: 'План следующего занятия' }).getByRole('button', { name: /Запланировать занятие|Изменить занятие/ }).click()
  const next = page.getByRole('region', { name: 'Следующая тренировка' })
  await expect(next.getByText(/Низ тела. У тебя пока нет такой программы/)).toBeVisible()
  await next.getByLabel('Дата следующего занятия').fill('2026-11-30')
  await next.getByRole('button', { name: 'Создать собственный шаблон' }).click()
  await expect(next.getByLabel('Название шаблона')).toHaveValue('Низ тела')
  await next.getByRole('button', { name: 'Отмена', exact: true }).first().click()
  await next.getByRole('button', { name: 'Использовать заготовку' }).click()
  await expect(next.getByText('1. Приседания с собственным весом', { exact: true })).toBeVisible()
  await next.getByRole('button', { name: 'Сохранить шаблон' }).click()
  await expect(next.getByLabel('Дата следующего занятия')).toHaveValue('2026-11-30')
  await expect(next.getByLabel('Тренировочная программа').locator('option:checked')).toHaveText('Низ тела')
  await next.getByRole('button', { name: 'Подтвердить тренировку' }).click()
  await expect(next).toHaveCount(0)
  await page.goto('/calendar?date=2026-11-30')
  await expect(page.getByRole('heading', { name: 'Низ тела' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1440)
})

test('переносит тренировку из календаря на выбранную будущую дату и запускает её позже', async ({ page }) => {
  await seed(page, { future: true })
  await page.goto('/calendar?date=2026-11-29')
  await page.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Дата запуска тренировки' })
  await dialog.getByLabel('Выбрать другую дату').check()
  await dialog.getByLabel('Дата тренировки', { exact: true }).fill('2026-12-02')
  await dialog.getByRole('button', { name: 'Перенести занятие' }).click()
  await expect(page.getByText('Занятие перенесено.')).toBeVisible()
  await expect(page.getByRole('button', { name: /2026-12-02, Запланирована/ })).toHaveAttribute('aria-pressed', 'true')
  await page.goto('/calendar?date=2026-11-29')
  await expect(page.getByRole('button', { name: /2026-11-29, Запланирована/ })).toHaveCount(0)
  await page.clock.setFixedTime(new Date(2026, 11, 2, 12))
  await page.goto('/calendar?date=2026-12-02')
  await page.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
  await finish(page)
  await openCompletedEditor(page)
  await page.getByRole('region', { name: 'План следующего занятия' }).getByRole('button', { name: /Запланировать занятие|Изменить занятие/ }).click()
  await expect(page.getByRole('region', { name: 'Следующая тренировка' }).getByLabel('Дата следующего занятия')).toHaveValue('2026-12-04')
})
