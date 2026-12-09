import { expect, test } from '@playwright/test'
import { createBackup } from '../../src/data/backup'
import { plan } from '../training-fixtures'
import { template } from '../session-fixtures'
import { expectWorkoutSaved, openCompletedEditor } from './assistant-actions'

test('формирует расписание, запускает с главной, восстанавливает заминку и показывает следующее занятие', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.clock.setFixedTime(new Date(2026, 10, 27, 12))
  const cycle = { ...plan, id: 'prometheus', name: 'Прометей', overrides: {}, start: '2026-11-27', end: '2026-12-10' }
  const cardio = { ...template, id: 'cardio', name: 'Ходьба', items: [],
    stages: { warmup: [], cardio: { name: 'Дорожка', seconds: 120 },
      cooldown: [{ id: 'stretch', name: 'Растяжка', kind: 'check' as const }] } }
  const mobility = { ...template, id: 'mobility', name: 'Мобильность', items: [],
    stages: { warmup: [{ id: 'shoulder', name: 'Плечи', kind: 'check' as const }] } }

  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({ name: 'atlas.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(createBackup({ settings: { theme: 'dark' }, cycles: [cycle], templates: [cardio, mobility] }))),
  })
  await page.getByRole('dialog', { name: 'Заменить данные?' }).getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await page.goto('/calendar')
  await page.getByText('Настроить расписание', { exact: true }).click()
  await page.getByLabel('Программа в последовательности').selectOption('cardio')
  await page.getByRole('button', { name: 'Добавить в последовательность' }).click()
  await page.getByLabel('Программа в последовательности').selectOption('mobility')
  await page.getByRole('button', { name: 'Добавить в последовательность' }).click()
  const preview = page.getByRole('region', { name: 'Предварительное расписание' })
  await expect(preview.getByText(/29 нояб.*Мобильность/)).toBeVisible()
  const schedule = page.locator('details.atlas-schedule')
  const frequency = schedule.getByLabel('Тренировок в неделю', { exact: true })
  await frequency.fill('2')
  await expect(preview.getByText(/30 нояб.*Мобильность/)).toBeVisible()
  await schedule.getByText('Дополнительные параметры', { exact: true }).click()
  const mode = schedule.getByLabel('Распределение')
  await mode.selectOption('weekdays')
  await schedule.getByLabel('Ср', { exact: true }).check()
  await mode.selectOption('automatic')
  await mode.selectOption('weekdays')
  await expect(schedule.getByLabel('Ср', { exact: true })).toBeChecked()
  await mode.selectOption('automatic')
  await frequency.fill('3')
  await page.getByRole('button', { name: 'Предварительное расписание' }).click()
  await expect(page.getByRole('region', { name: 'Предварительное расписание' }).getByText(/29 нояб.*Мобильность/)).toBeVisible()
  await page.getByRole('button', { name: 'Подтвердить расписание' }).click()
  await expect(page.getByText('Расписание сохранено.')).toBeVisible()

  await page.goto('/')
  const today = page.getByRole('region', { name: 'Сегодняшняя тренировка' })
  await expect(today.getByRole('heading', { name: 'Ходьба' })).toBeVisible()
  await today.getByRole('button', { name: 'Начать тренировку' }).click()
  const guide = page.getByRole('region', { name: 'Тренировочный ассистент' })
  await guide.getByRole('button', { name: 'Начать кардио' }).click()
  await guide.getByRole('button', { name: 'Закончить кардио' }).click()
  await guide.getByRole('button', { name: 'Растяжка' }).click()
  await expectWorkoutSaved(guide)
  await page.reload()
  await expect(guide.getByRole('button', { name: 'Растяжка' })).toHaveAttribute('aria-pressed', 'true')
  await guide.getByRole('button', { name: 'Завершить тренировку' }).click()
  await expect(page.getByRole('heading', { name: 'Итоги тренировки', exact: true })).toBeVisible()
  await openCompletedEditor(page)
  await page.getByRole('region', { name: 'План следующего занятия' }).getByRole('button', { name: /Запланировать занятие|Изменить занятие/ }).click()
  const next = page.getByRole('region', { name: 'Следующая тренировка' })
  await expect(next.getByLabel('Тренировочная программа')).toHaveValue('mobility')
  await expect(next.getByLabel('Дата следующего занятия')).toHaveValue('2026-11-29')
  await next.getByRole('button', { name: 'Подтвердить тренировку' }).click()
  await expect(next).toHaveCount(0)

  await page.goto('/calendar?date=2026-11-27')
  await expect(page.getByRole('button', { name: /2026-11-27, Выполнена/ })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Посмотреть результаты' })).toBeVisible()
  await page.getByRole('button', { name: /2026-11-29, Запланирована/ }).click()
  await expect(page.getByRole('heading', { name: 'Мобильность' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Начать тренировку' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)

  await page.clock.setFixedTime(new Date(2026, 10, 29, 12))
  await page.goto('/calendar?date=2026-11-29')
  await page.getByRole('button', { name: 'Начать тренировку' }).click()
  await expect(guide.getByRole('heading', { name: 'Разминка' })).toBeVisible()
  await guide.getByRole('button', { name: 'Закончить разминку' }).click()
  await page.getByRole('button', { name: /^Изменить дату ·/ }).click()
  await page.getByLabel('Дата проведения').fill('2026-11-28')
  await page.getByRole('button', { name: 'Сохранить дату тренировки' }).click()
  await expect(page.getByRole('button', { name: 'Изменить дату · 28 нояб.' })).toBeEnabled()
  await page.goto('/calendar?date=2026-11-28')
  await expect(page.getByRole('button', { name: /2026-11-28, Выполнена/ })).toBeVisible()
})
