import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { createBackup } from '../../src/data/backup'
import { createSession, finishSession } from '../../src/domain/sessions'
import { press, template } from '../session-fixtures'

async function expectButtonInset(panel: Locator, name: string) {
  const box = await panel.boundingBox()
  const button = await panel.getByRole('button', { name, exact: true }).boundingBox()
  expect(box && button && box.y + box.height - button.y - button.height).toBeGreaterThanOrEqual(12)
}

async function addPosition(page: Page, editor: Locator, query: string, name: RegExp, role: string, edit?: (editor: Locator) => Promise<void>) {
  await editor.getByRole('button', { name: 'Добавить упражнение', exact: true }).click()
  const picker = page.getByRole('dialog', { name: 'Добавить упражнение' })
  await picker.getByRole('searchbox').fill(query)
  await picker.locator('.picker-result').filter({ has: page.getByText(name) }).click()
  await picker.getByRole('button', { name: 'Настроить выбранные (1)' }).click()
  await editor.getByLabel('Роль упражнения').selectOption(role)
  await edit?.(editor)
  await editor.getByRole('button', { name: 'Добавить в программу', exact: true }).click()
}

test('05 · массовый подбор, ручное поле, сохранение и копирование', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 900 })
  await page.goto('/workouts')
  await page.getByRole('button', { name: 'Новый шаблон' }).click()
  const editor = page.getByRole('region', { name: 'Новый шаблон' })
  await editor.getByLabel('Название шаблона').fill('Силовая программа')
  await editor.getByLabel('Цель программы').selectOption('strength')
  await addPosition(page, editor, 'bench press', /^Жим штанги лёжа$/, 'main', async fields => {
    await fields.getByRole('spinbutton', { name: 'Минимум повторений' }).fill('4')
    await fields.getByText('Расширенные настройки', { exact: true }).click()
    await fields.getByLabel('Режим прогрессии').selectOption('linear')
  })
  await addPosition(page, editor, 'Отжимания', /^Отжимания$/, 'accessory')
  await editor.getByText('Предпросмотр пресетов', { exact: true }).click()
  const preview = editor.locator('.program-preset-preview')
  const bench = preview.getByRole('listitem').filter({ hasText: 'Жим штанги лёжа' }).first()
  await expect(bench).toContainText('До 5 повт.')
  await expect(bench).toContainText('Отдых 180 с')
  await expect(preview).toContainText('5–8 повт.')
  await expect(preview).toContainText('остальные поля сохранены')
  await preview.evaluate(panel => panel.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await expectButtonInset(preview, 'Применить пресеты')
  await preview.screenshot({ path: info.outputPath('ux10-stage05-bulk-light.png') })
  await editor.getByRole('button', { name: 'Применить пресеты', exact: true }).click()
  await preview.getByRole('button', { name: 'Изменить параметры — Жим штанги лёжа' }).click()
  const position = page.getByRole('dialog', { name: 'Жим штанги лёжа' })
  await expect(position.getByRole('spinbutton', { name: 'Минимум повторений', exact: true })).toHaveValue('4')
  await expect(position.getByRole('spinbutton', { name: 'Максимум повторений', exact: true })).toHaveValue('5')
  await expect(position.getByRole('spinbutton', { name: 'Базовый рабочий вес', exact: true })).toHaveValue('')
  await position.getByText('Расширенные настройки', { exact: true }).click()
  await expect(position.getByLabel('Режим прогрессии')).toHaveValue('linear')
  await position.getByRole('button', { name: 'Отмена', exact: true }).click()
  await editor.getByRole('button', { name: 'Сохранить шаблон' }).click()
  await expect(page.getByText('Шаблон сохранён.')).toBeVisible()
  await page.reload()
  const saved = page.getByRole('article', { name: 'Силовая программа', exact: true })
  await saved.getByRole('button', { name: 'Копировать', exact: true }).click()
  await page.getByRole('article', { name: 'Силовая программа (копия)', exact: true })
    .getByRole('button', { name: 'Редактировать', exact: true }).click()
  const copy = page.getByRole('region', { name: 'Редактировать шаблон' })
  await copy.getByText('Параметры программы', { exact: true }).click()
  await expect(copy.getByLabel('Цель программы')).toHaveValue('strength')
  await expect(copy.locator('.workout-order-item').first()).toContainText('Основное')
  await expect(copy.locator('.workout-order-item').last()).toContainText('Вспомогательное')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
})

test('05 · сверяет роль MEMORY и применяет только объём к планке', async ({ context, page }, info) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  const at = Date.parse('2026-12-01T10:00:00Z')
  await page.clock.setFixedTime(new Date(at + 3 * 86400_000))
  const exercise = { ...press, equipment: 'dumbbells' as const }
  const plan = { ...template, goal: 'strength' as const, items: [{ ...template.items[0]!, role: 'main' as const }] }
  let id = 0
  const logged = createSession(plan, [exercise], [], at, () => 'stage05-' + ++id, [], false, '2026-12-01')
  for (const set of logged.exercises[0]!.sets.filter(set => set.kind === 'work')) {
    set.status = 'done'
    set.endedAt = at + 1000
    set.actual = { reps: 10, weight: 20, pain: false, notes: '' }
  }
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'stage05.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(createBackup({
      settings: { theme: 'dark' }, exercises: [exercise], templates: [plan],
      sessions: [finishSession(logged, at + 2000)],
    }))),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await expect(page.getByText('Готов к работе без интернета', { exact: true })).toBeVisible()
  await context.setOffline(true)
  await page.goto('/workouts')
  const original = page.getByRole('article', { name: plan.name, exact: true })
  await original.getByRole('button', { name: 'Редактировать', exact: true }).click()
  const editor = page.getByRole('region', { name: 'Редактировать шаблон' })
  await addPosition(page, editor, 'Планка', /^Планка$/, 'isolation', async fields => {
    const duration = fields.getByRole('spinbutton', { name: 'Длительность подхода, с' })
    await expect(duration).toHaveValue('')
    await duration.fill('37')
    await fields.getByText('Пресет позиции', { exact: true }).click()
    await expect(fields.locator('.program-preset-values')).toHaveText('2 подх.Отдых 90 с')
    await fields.getByRole('button', { name: 'Подставить пресет' }).click()
    await expect(duration).toHaveValue('37')
    await expect(fields.getByRole('spinbutton', { name: 'Отдых между подходами, с' })).toHaveValue('90')
    const item = fields.locator('.workout-item-editor')
    await expectButtonInset(item, 'Добавить в программу')
    await item.screenshot({ path: info.outputPath('ux10-stage05-timed-dark.png') })
  })
  await addPosition(page, editor, 'гравитрон', /^Подтягивания с противовесом$/, 'accessory', async fields => {
    await expect(fields.getByRole('spinbutton', { name: 'Вес противовеса', exact: true })).toHaveValue('')
    await fields.getByRole('spinbutton', { name: 'Вес противовеса', exact: true }).fill('25')
  })
  await addPosition(page, editor, 'турник с весом', /^Подтягивания с отягощением$/, 'main', async fields => {
    const weight = fields.getByRole('spinbutton', { name: 'Базовый рабочий вес', exact: true })
    await expect(weight).toHaveValue('')
    await weight.fill('7.5')
  })
  await editor.getByText('Предпросмотр пресетов', { exact: true }).click()
  const preview = editor.locator('.program-preset-preview')
  await expect(preview).toContainText('5–8 повт.')
  await expect(preview).toContainText('Сохранены параметры позиции')
  await expectButtonInset(preview, 'Применить пресеты')
  await preview.screenshot({ path: info.outputPath('ux10-stage05-bulk-dark.png') })
  await editor.getByRole('button', { name: 'Применить пресеты', exact: true }).click()
  const row = editor.locator('.workout-order-item').filter({ hasText: exercise.name })
  await row.getByRole('button', { name: 'Параметры', exact: true }).click()
  const position = page.getByRole('dialog', { name: exercise.name, exact: true })
  await position.getByLabel('Роль упражнения').selectOption('accessory')
  await position.getByRole('button', { name: 'Применить параметры', exact: true }).click()
  await expect(row).toContainText('Вспомогательное')
  await editor.getByText(/^Память упражнения/).click()
  await editor.getByLabel('Решение MEMORY').selectOption({ label: 'Адаптировать нагрузку' })
  await expect(editor.getByText('Роль в исходной позиции отличается или не указана.')).toBeVisible()
  const memory = editor.locator('.analytics-next-goal')
  await expect(memory).toContainText('Основное')
  await memory.screenshot({ path: info.outputPath('ux10-stage05-memory-dark.png') })
  await memory.getByLabel('Заменить параметры этой позиции').check()
  await memory.getByRole('button', { name: 'Включить в сохранение' }).click()
  await expect(preview).toContainText('Выбрана цель MEMORY')
  await editor.getByRole('button', { name: 'Сохранить шаблон' }).click()
  await expect(page.getByText('Шаблон сохранён.')).toBeVisible()
  await page.reload()
  await original.getByRole('button', { name: 'Редактировать', exact: true }).click()
  await expect(row).toContainText('Вспомогательное')
  await expect(editor.locator('.workout-order-item').filter({ hasText: 'Подтягивания с противовесом' })).toContainText('25 кг')
  await expect(editor.locator('.workout-order-item').filter({ hasText: 'Планка' })).toContainText('37 с')
  await expect(editor.locator('.workout-order-item').filter({ hasText: 'Подтягивания с отягощением' })).toContainText('7,5 кг')
})
