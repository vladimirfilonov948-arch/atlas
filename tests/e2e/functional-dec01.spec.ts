import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createBackup } from '../../src/data/backup'
import { catalogById } from '../../src/domain/exerciseCatalog'
import { createSession, finishSession } from '../../src/domain/sessions'
import { plank, press, template } from '../session-fixtures'

const today = '2026-12-01'
const date = new Date(today + 'T12:00:00')
const planned = [{ id: 'existing', templateId: template.id, date: today, source: 'manual' as const, status: 'planned' as const, manual: true }]

async function importFixture(page: Page, data: Parameters<typeof createBackup>[0]) {
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({ name: 'atlas.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(createBackup(data))) })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
}

test('B05: ассистент объясняет пустую историю и открывает реальное предыдущее занятие', async ({ page }) => {
  await page.clock.setFixedTime(date)
  await page.goto('/')
  const nav = page.getByRole('group', { name: 'Выбор тренировки' })
  const previous = nav.getByRole('button', { name: 'Предыдущая' })
  const empty = page.getByText('У вас не было тренировок раньше', { exact: true })
  await expect(previous).toBeDisabled()
  await expect(empty).toBeVisible()

  let id = 0
  const started = date.getTime() - 86400000
  const historical = finishSession(createSession({ ...template, name: 'Вчерашняя тренировка' }, [press, plank], [],
    started, () => 'history-' + id++, [], true, '2026-11-30'), started + 60000)
  await importFixture(page, { settings: {}, exercises: [press, plank], templates: [template], planned, sessions: [historical] })
  await page.goto('/')
  await expect(empty).toHaveCount(0)
  await previous.click()
  const historyView = page.getByRole('region', { name: 'Предыдущая тренировка' })
  await expect(historyView.getByRole('heading', { name: historical.name })).toBeVisible()
  await expect(historyView.getByRole('link', { name: 'Посмотреть результаты' })).toBeVisible()
  await expect(previous).toBeDisabled()
  await nav.getByRole('button', { name: 'Следующая' }).click()
  await expect(page.getByRole('region', { name: 'Сегодняшняя тренировка' }).getByRole('heading', { name: template.name })).toBeVisible()
  await previous.click()
  await nav.getByRole('button', { name: 'Текущая' }).click()
  await expect(historyView).toHaveCount(0)
})

test('B06: незаданный стартовый вес своего упражнения можно заполнить в общей таблице', async ({ page }) => {
  await importFixture(page, { settings: {}, exercises: [press, plank], templates: [template] })
  await page.goto('/workouts')
  const card = page.getByRole('article', { name: template.name, exact: true })
  const edit = card.getByRole('button', { name: 'Редактировать', exact: true })
  await edit.click()
  const editor = page.getByRole('region', { name: 'Редактировать шаблон' })
  const row = editor.getByRole('listitem').filter({ hasText: press.name })
  await row.getByRole('button', { name: 'Параметры' }).click()
  await page.getByLabel('Базовый рабочий вес', { exact: true }).fill('')
  await page.getByRole('button', { name: 'Применить параметры' }).click()
  await expect(row.getByText('Стартовый вес не задан')).toBeVisible()
  await expect(editor.getByRole('status')).toHaveText('Сохранено')
  await editor.getByRole('button', { name: 'Сохранить шаблон' }).click()
  await page.reload()
  await card.getByRole('button', { name: 'Указать стартовые веса' }).click()
  const weight = card.getByRole('spinbutton', { name: /Жим гантелей/ })
  await expect(weight).toHaveValue('')
  await weight.fill('0')
  await card.getByRole('button', { name: 'Сохранить стартовые веса' }).click()
  await expect(card.getByRole('button', { name: 'Указать стартовые веса' })).toHaveCount(0)
  await page.reload()
  await edit.click()
  await expect(row).toContainText('0 кг')
})

test('B09: из ассистента встроенное упражнение сохраняется в занятии и доступно при запуске', async ({ page }) => {
  await page.clock.setFixedTime(date)
  const source = Array.from(catalogById.values()).find(row => row.stage === 'strength' && row.kind === 'external')!
  const builtin = { ...press, id: source.id, name: source.name }
  await importFixture(page, { settings: {}, exercises: [press, plank, builtin], templates: [template], planned })
  await page.goto('/')
  const current = page.getByRole('region', { name: 'Сегодняшняя тренировка' })
  await current.getByLabel('Действия с тренировкой').click()
  await current.getByRole('button', { name: 'Изменить занятие' }).click()
  await page.getByText('Состав этого занятия', { exact: true }).click()
  const select = page.getByRole('combobox', { name: 'Дополнительное упражнение' })
  await select.selectOption(builtin.id)
  await page.getByRole('button', { name: 'Добавить к занятию' }).click()
  await page.getByRole('button', { name: 'Сохранить занятие' }).click()
  await expect(page.getByText('Занятие сохранено.')).toBeVisible()
  await page.goto('/')
  await expect(current.locator('.atlas-plan-preview').getByText(builtin.name, { exact: true })).toBeVisible()
  await current.getByRole('button', { name: 'Начать тренировку' }).click()
  await expect(page.locator('.training-side').getByText(builtin.name, { exact: true })).toBeVisible()
})
