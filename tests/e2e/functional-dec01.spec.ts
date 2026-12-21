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
  await expect(previous).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Подобрать программу' })).toBeVisible()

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
  await expect(previous).toHaveCount(0)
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
  await expect(page.getByText('Шаблон сохранён.', { exact: true })).toBeVisible()
  await page.reload()
  await card.getByRole('button', { name: 'Указать стартовые веса' }).click()
  const weight = card.getByRole('spinbutton', { name: /Жим гантелей/ })
  await expect(weight).toHaveValue('')
  await weight.fill('0')
  await card.getByRole('button', { name: 'Сохранить стартовые веса' }).click()
  await expect(page.getByText('Стартовые веса сохранены.', { exact: true })).toBeVisible()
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
  await current.getByRole('button', { name: 'Состав тренировки' }).click()
  await expect(current.locator('.atlas-plan-preview').getByText(builtin.name, { exact: true })).toBeVisible()
  await current.getByRole('button', { name: 'Начать тренировку' }).click()
  await page.getByText('Порядок занятия', { exact: true }).click()
  await expect(page.locator('.training-order').getByText(builtin.name, { exact: true })).toBeVisible()
})

test('F01: редактирует нужное занятие и запускает сохранённый план офлайн', async ({ page, context }) => {
  await page.clock.setFixedTime(date)
  const tomorrow = '2026-12-02'
  const extra = { ...plank, id: 'my-plank', name: 'Моя боковая планка' }
  const builtin = catalogById.get('atlas-catalog-pushup')!
  await importFixture(page, { settings: {}, exercises: [press, plank, extra], templates: [template],
    planned: [...planned, { ...planned[0]!, id: 'tomorrow', date: tomorrow }] })
  await expect(page.getByText('Готов к работе без интернета', { exact: true })).toBeVisible()
  await page.goto('/')
  const navigation = page.getByRole('group', { name: 'Выбор тренировки' })
  await navigation.getByRole('button', { name: 'Следующая' }).click()
  const next = page.getByRole('region', { name: 'Следующая тренировка' })
  await next.getByLabel('Действия с тренировкой').click()
  await next.getByRole('button', { name: 'Изменить занятие' }).click()
  const composition = page.getByText('Состав этого занятия', { exact: true })
  await composition.click()
  const plannedExercise = page.getByRole('checkbox', { name: plank.name, exact: true })
  await plannedExercise.uncheck()
  const closeEditor = page.getByRole('button', { name: 'Отмена', exact: true })
  const confirmExit = page.getByRole('dialog', { name: 'Уйти без сохранения?' })
  await closeEditor.click()
  await expect(confirmExit).toBeVisible()
  await confirmExit.getByRole('button', { name: 'Остаться (Отмена)', exact: true }).click()
  await expect(plannedExercise).not.toBeChecked()
  await closeEditor.click()
  await confirmExit.getByRole('button', { name: 'Уйти без сохранения', exact: true }).click()
  await expect(composition).toHaveCount(0)

  await page.goto('/')
  const current = page.getByRole('region', { name: 'Сегодняшняя тренировка' })
  await current.getByLabel('Действия с тренировкой').click()
  await current.getByRole('button', { name: 'Изменить занятие' }).click()
  await composition.click()
  await page.getByRole('checkbox', { name: plank.name, exact: true }).uncheck()
  for (const id of [builtin.id, extra.id]) {
    await page.getByLabel('Дополнительное упражнение').selectOption(id)
    await page.getByRole('button', { name: 'Добавить к занятию' }).click()
  }
  await page.locator('.workout-stage').filter({ hasText: builtin.name }).getByRole('button', { name: 'Выше' }).click()
  await page.getByRole('button', { name: 'Параметры · ' + press.name, exact: true }).click()
  await page.getByLabel('Рабочие подходы', { exact: true }).filter({ visible: true }).fill('5')
  const targets = page.getByRole('dialog',{name:press.name}).locator('.round-editor')
  await targets.locator('summary').click()
  for (const [i,n] of [9,10,11,10,9].entries()) {
    await targets.getByLabel('Повторы · подход '+(i+1),{exact:true}).fill(String(n))
  }
  await page.getByRole('dialog', { name: press.name }).getByRole('button', { name: 'Применить к занятию' }).click()
  await page.getByText('Разминка, кардио и заминка', { exact: true }).click()
  await page.getByRole('button', { name: 'Добавить в разминку' }).click()
  await page.getByLabel('Пункт разминки 1').fill('Подготовка суставов')
  await page.getByRole('combobox', { name: 'Выполнение', exact: true }).selectOption('timer')
  await page.getByLabel('Время, с', { exact: true }).fill('120')
  await page.getByRole('button', { name: 'Добавить кардио' }).click()
  await page.getByLabel('Активность', { exact: true }).fill('Дорожка')
  await page.getByLabel('Время кардио, мин').fill('8')
  await page.getByRole('button', { name: 'Предпросмотр', exact: true }).click()
  const preview = page.getByRole('region', { name: 'Предварительный просмотр занятия' })
  await expect(preview.locator('strong')).toHaveText([builtin.name, press.name, extra.name])
  const workingSets = preview.locator('.plan-position-tile').filter({ hasText: press.name })
    .locator('.plan-position-metrics > span').filter({ hasText: 'Подходы' })
  await expect(workingSets).toHaveText('Подходы5')
  await expect(preview).toContainText('9/10/11/10/9 повт.')
  await expect(preview).toContainText('Подготовка суставов · 120 с')
  await expect(preview).toContainText('Кардио · Дорожка')
  await page.getByRole('button', { name: 'Сохранить занятие' }).click()
  await expect(page.getByText('Занятие сохранено.')).toBeVisible()

  await context.setOffline(true)
  await page.goto('/calendar?date=' + today)
  const selected = page.getByRole('region', { name: 'Тренировки на выбранную дату' })
  await selected.getByLabel('Действия с тренировкой').click()
  await selected.getByRole('button', { name: 'Изменить занятие' }).click()
  await page.getByRole('button', { name: 'Предпросмотр', exact: true }).click()
  await expect(preview.locator('strong')).toHaveText([builtin.name, press.name, extra.name])
  await page.getByRole('button', { name: 'Отмена', exact: true }).click()
  await selected.getByRole('button', { name: 'Начать тренировку' }).click()
  await expect(page.getByRole('button', { name: 'Закончить разминку' })).toBeVisible()
  await expect(page.getByText('Подготовка суставов', { exact: true }).first()).toBeVisible()
})
