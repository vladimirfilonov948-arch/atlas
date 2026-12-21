import { expect, test } from '@playwright/test'
import { catalogById } from '../../src/domain/exerciseCatalog'
import { createBackup } from '../../src/data/backup'
import { plank, press, template } from '../session-fixtures'
import { openCompletedEditor } from './assistant-actions'

test('разделяет карточки ассистента в компактном мобильном интерфейсе', async ({ page }) => {
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme })
    for (const width of [320, 375, 390, 430, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/')
      const offer = page.getByRole('region', { name: 'Персональный старт' })
      const current = page.getByRole('button', { name: 'Свободная тренировка', exact: true })
      await expect(offer).toBeVisible()
      await expect(current).toBeVisible()
      const [top, bottom] = await Promise.all([offer.boundingBox(), current.boundingBox()])
      expect(Math.round(bottom!.y - top!.y - top!.height)).toBe(8)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    }
  }
})

test('редактирует и сохраняет состав без стартового веса и переводит минуты в секунды', async ({ page }) => {
  if (!('baseWeight' in press.prescription)) throw new Error('Для проверки нужна позиция с отягощением')
  const { baseWeight: _weight, ...pending } = press.prescription
  const catalog = [...catalogById.values()].find(row => row.stage === 'strength' && row.name.includes('Жим гантелей') && row.kind === pending.kind)
  if (!catalog) throw new Error('Нет подходящего упражнения в каталоге')
  await page.goto('/settings')
  const staged = { ...template, items: [template.items[1]!],
    pendingWeights: [{ id: 'pending', exerciseId: catalog.id, order: 1, prescription: pending }] }
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'atlas.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(createBackup({ settings: {}, exercises: [press, plank], templates: [staged] }))),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await page.goto('/workouts')
  const card = page.getByRole('article', { name: template.name, exact: true })
  await card.getByRole('button', { name: 'Редактировать', exact: true }).click()
  const editor = page.getByRole('region', { name: 'Редактировать шаблон' })
  await expect(editor.getByText('Стартовый вес не задан')).toBeVisible()
  await editor.locator('.position-more').nth(1).click()
  await editor.getByRole('button', { name: 'Переместить вверх: 2' }).click()
  await expect(editor.getByText('Сохранено', { exact: true })).toBeVisible()
  await expect(editor.getByText('1. ' + catalog.name, { exact: true })).toBeVisible()
  await editor.getByRole('button', { name: 'Добавить кардио' }).click()
  await editor.getByLabel('Активность', { exact: true }).fill('Дорожка')
  await editor.getByLabel('Время кардио, мин', { exact: true }).fill('15')
  await editor.getByLabel('Время кардио · единица').selectOption('seconds')
  await expect(editor.getByLabel('Время кардио, с', { exact: true })).toHaveValue('900')
  await editor.getByLabel('Время кардио · единица').selectOption('minutes')
  await expect(editor.getByLabel('Время кардио, мин', { exact: true })).toHaveValue('15')
  await editor.getByRole('button', { name: 'Сохранить шаблон' }).click()
  await expect(editor).toHaveCount(0)
  await page.reload()
  await card.getByRole('button', { name: 'Редактировать', exact: true }).click()
  await expect(editor.getByText('1. ' + catalog.name, { exact: true })).toBeVisible()
  await expect(editor.getByLabel('Время кардио, мин', { exact: true })).toHaveValue('15')
})

test('учитывает выбранную внеплановую тренировку в календаре только после подтверждения', async ({ page }) => {
  const date = '2026-11-27'
  await page.clock.setFixedTime(new Date(2026, 10, 27, 12))
  const routine = { ...template, items: [],
    stages: { warmup: [{ id: 'w', name: 'Разминка', kind: 'check' as const }] } }
  const slot = { id: 'manual-slot', templateId: routine.id, date, status: 'planned' as const, source: 'manual' as const, manual: true }
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'atlas.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(createBackup({ settings: {}, templates: [routine], planned: [slot] }))),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await page.goto('/')
  await page.getByRole('button', { name: 'Свободная тренировка', exact: true }).click()
  const launch = page.getByRole('dialog', { name: 'Свободная тренировка' })
  await launch.getByRole('combobox', { name: 'Тренировочная программа' }).selectOption(routine.id)
  await launch.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
  await page.getByRole('button', { name: 'Закончить разминку', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Итоги тренировки' })).toBeVisible()
  await openCompletedEditor(page)
  await page.getByText('Связать с расписанием', { exact: true }).click()
  await page.getByRole('combobox', { name: 'Запланированная тренировка', exact: true }).selectOption(slot.id)
  await page.getByRole('button', { name: 'Учесть в расписании' }).click()
  await expect(page.getByText('Тренировка учтена в расписании.')).toBeVisible()
  await page.reload()
  await expect(page.getByText('Связать с расписанием', { exact: true })).toHaveCount(0)
  await page.goto('/calendar?date=' + date)
  await expect(page.getByRole('button', { name: /2026-11-27, Выполнена/ })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Посмотреть результаты' })).toBeVisible()
})

test('перелистывает расписание ассистента в обе стороны и учитывает его границы', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 10, 27, 12))
  const templates = ['Первая', 'Вторая', 'Третья'].map((name, index) => ({ ...template, id: 'program-' + index, name }))
  const planned = templates.map(({ id }, index) => ({
    id: 'slot-' + index, templateId: id, date: '2026-11-' + (27 + index),
    status: 'planned' as const, source: 'manual' as const, manual: true,
  }))
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'atlas.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(createBackup({ settings: {}, exercises: [press, plank], templates, planned }))),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await page.goto('/')
  const navigation = page.getByRole('group', { name: 'Выбор тренировки' })
  const card = page.locator('.assistant-day')
  const previous = navigation.getByRole('button', { name: 'Предыдущая' })
  const next = navigation.getByRole('button', { name: 'Следующая' })
  await expect(previous).toHaveCount(0)
  await expect(card.getByRole('heading', { name: 'Первая' })).toBeVisible()
  await next.click()
  await expect(card.getByRole('heading', { name: 'Вторая' })).toBeVisible()
  await next.click()
  await expect(card.getByRole('heading', { name: 'Третья' })).toBeVisible()
  await expect(next).toHaveCount(0)
  await previous.click()
  await expect(card.getByRole('heading', { name: 'Вторая' })).toBeVisible()
  await navigation.getByRole('button', { name: 'Текущая' }).click()
  await expect(card.getByRole('heading', { name: 'Первая' })).toBeVisible()
})

test('BUG-001 защищает черновик занятия при переходах по календарю и между разделами', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 10, 27, 12))
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'atlas.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(createBackup({ settings: {}, exercises: [press, plank], templates: [template] }))),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await page.goto('/calendar')
  const calendar = page.locator('.atlas-calendar')
  const original = calendar.getByRole('button', { name: '2026-11-27', exact: true })
  const nextDay = calendar.getByRole('button', { name: '2026-11-28', exact: true })
  const nextMonth = calendar.getByRole('button', { name: 'Следующий месяц' })
  const add = page.getByRole('button', { name: 'Добавить тренировку' })
  const program = page.getByRole('combobox', { name: 'Тренировочная программа', exact: true })
  const confirm = page.getByRole('dialog', { name: 'Уйти без сохранения?' })
  const cancel = confirm.getByRole('button', { name: 'Отмена' })
  const discard = confirm.getByRole('button', { name: 'Уйти без сохранения' })
  await add.click()
  await program.selectOption(template.id)
  await page.getByText('Состав этого занятия', { exact: true }).click()
  await page.getByRole('checkbox', { name: plank.name }).uncheck()
  for (const destination of [nextDay, nextMonth, page.getByRole('link', { name: 'Питание', exact: true }).first()]) {
    await destination.click()
    await expect(confirm).toBeVisible()
    await cancel.click()
    await expect(original).toHaveAttribute('aria-pressed', 'true')
    await expect(program).toHaveValue(template.id)
    await expect(page.getByRole('checkbox', { name: plank.name })).not.toBeChecked()
  }
  await nextMonth.click()
  await discard.click()
  await expect(calendar.getByRole('button', { name: /^2026-12-01/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(confirm).toHaveCount(0)
  await expect(program).toHaveCount(0)
  await calendar.getByRole('button', { name: 'Сегодня', exact: true }).click()
  await expect(original).toHaveAttribute('aria-pressed', 'true')
  await add.click()
  await program.selectOption(template.id)
  await page.getByRole('button', { name: 'Сохранить занятие' }).click()
  await expect(program).toHaveCount(0)
  await nextDay.click()
  await expect(nextDay).toHaveAttribute('aria-pressed', 'true')
  await expect(confirm).toHaveCount(0)
})
