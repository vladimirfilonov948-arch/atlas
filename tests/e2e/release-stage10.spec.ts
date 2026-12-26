import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { createBackup } from '../../src/data/backup'
import { createSession, finishSession } from '../../src/domain/sessions'
import { press, template } from '../session-fixtures'
import { manualAssistant, readyReps, workingWeight } from './assistant-actions'

const pressPlan = press.prescription
if (pressPlan.kind !== 'external') throw new Error('Для сценариев выпуска нужен жим с внешним отягощением')

test('R10-01 · карточка рекордов не смешивает историю штанги и тренажёра', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const at = Date.UTC(2026, 11, 4, 12)
  await page.clock.setFixedTime(new Date(at))
  let next = 0
  const fixtures = [
    { equipment: 'barbell', weight: 50, date: '2026-12-01', at: at - 3 * 86_400_000 },
    { equipment: 'machine', weight: 55, date: '2026-12-03', at: at - 86_400_000 },
  ] as const
  const sessions = fixtures.map(({ equipment, weight, date, at }) => {
    const prescription = { ...pressPlan, weightBasis: 'total' as const, baseWeight: weight, warmupSets: 0 }
    const program = { ...template, items: [{ id: 'release10-record-position', exerciseId: press.id, prescription }] }
    const session = createSession(program, [{ ...press, equipment }], [], at, () => 'release10-record-' + ++next, [], true, date)
    for (const set of session.exercises[0]!.sets) {
      set.status = 'done'
      set.endedAt = at + 1000
      set.actual = { reps: 10, weight, pain: false, notes: '' }
    }
    return finishSession(session, at + 3000)
  })
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'equipment-history.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(createBackup({
      settings: { theme: 'light', cardLayouts: { dashboard: { desktop: [{ id: 'records', rank: 0, hidden: false }] } } },
      exercises: [press], templates: [{ ...template, items: template.items.slice(0, 1) }], sessions,
    }))),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await page.goto('/dashboard')
  const card = page.locator('[data-widget=records]')
  const summary = card.getByText('Личные рекорды', { exact: true })
  await expect(summary).toBeVisible()
  if ((await card.locator('details').getAttribute('open')) === null) await summary.click()
  await expect(card).toContainText(/рекорд|результат/)
  await card.evaluate(node => node.scrollIntoView({ block: 'center' }))
  await page.screenshot({ path: info.outputPath('R10-01-личный-рекорд-после-смены-снаряда.png'), animations: 'disabled' })
  await expect(card).toContainText('Личных рекордов пока нет.')
  await expect(card.getByText('Последний личный рекорд')).toHaveCount(0)
})

test('Руководство открывает все главы, ищет и печатает офлайн', async ({ context, page }, info) => {
  await page.setViewportSize({ width: 320, height: 900 })
  await page.goto('/settings')
  await expect(page.getByText('Готов к работе без интернета', { exact: true })).toBeVisible()
  await context.setOffline(true)
  await page.goto('/settings?guide=start')
  const guide = page.getByRole('region', { name: 'Руководство пользователя' })
  const select = guide.getByRole('combobox', { name: 'Глава', exact: true })
  await expect(select).toBeVisible()
  const chapters = await select.locator('option').evaluateAll(options => options.map(node => {
    const option = node as HTMLOptionElement
    return { id: option.value, title: option.textContent! }
  }))
  expect(chapters.map(({ id }) => id)).toEqual([
    'start', 'cycle', 'schedule', 'workouts', 'load', 'session', 'oracle', 'memory', 'passport',
    'comparison', 'nutrition', 'measurements', 'personalization', 'offline', 'backup', 'update', 'словарь',
  ])
  for (const { id, title } of chapters) {
    await select.selectOption(id)
    await expect.poll(() => new URL(page.url()).searchParams.get('guide')).toBe(id)
    await expect(guide.getByRole('heading', { name: title, exact: true })).toBeVisible()
  }
  await guide.getByLabel('Поиск по руководству').fill('шаг увеличения веса')
  expect(await select.locator('option').count()).toBeGreaterThan(0)
  await expect(select.locator('option[value="load"]')).toHaveCount(1)
  await guide.getByLabel('Поиск по руководству').fill('неизвестноесловобезсовпадений')
  await expect(guide.getByRole('status')).toHaveText('Совпадений нет.')
  await guide.getByLabel('Поиск по руководству').fill('')
  await page.evaluate(() => {
    window.print = () => { document.documentElement.dataset.printRequested = 'true' }
  })
  await guide.getByRole('button', { name: 'Печать / PDF', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-print-requested', 'true')
  await page.emulateMedia({ media: 'print' })
  await expect(guide.getByRole('heading', { level: 2 })).toHaveCount(17)
  expect(await guide.getByRole('heading', { level: 2 }).evaluateAll(chapters => chapters.every(el => (el as HTMLElement).checkVisibility()))).toBe(true)
  const pdf = await page.pdf({ format: 'A4' })
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
  await info.attach('Руководство АТЛАСА', { body: pdf, contentType: 'application/pdf' })
})

test('10 · двойная прогрессия переносит 51,25 кг в новую тренировку', async ({ page }) => {
  test.setTimeout(75_000)
  const at = Date.UTC(2026, 11, 4, 12)
  await page.clock.setFixedTime(new Date(at))
  await page.setViewportSize({ width: 390, height: 900 })
  const prescription = { ...pressPlan, baseWeight: 50, weightStep: 1.25,
    weightBasis: 'total' as const, warmupSets: 0, restSeconds: 0 }
  const position = { id: 'release-double-position', exerciseId: press.id, prescription }
  const program = { ...template, items: [position] }
  await page.goto('/settings')
  const { version } = JSON.parse(await readFile('package.json', 'utf8'))
  await expect(page.getByText(version, { exact: true })).toBeVisible()
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'release-double.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(createBackup({
      settings: { theme: 'dark' }, wellness: manualAssistant, exercises: [press], templates: [program],
    }))),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  const guide = page.getByRole('region', { name: 'Тренировочный ассистент' })
  const start = async () => {
    await page.goto('/workouts')
    await page.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
    await expect(readyReps(guide)).toBeVisible()
    await expect(guide.locator('.ready-rep-goal').getByRole('button')).toHaveCount(0)
  }
  await start()
  for (let index = 0; index < 3; index++) {
    await guide.getByRole('button', { name: 'Начать подход', exact: true }).click()
    await guide.getByRole('button', { name: 'Закончить подход', exact: true }).click()
    await guide.getByRole('button', { name: 'Другое', exact: true }).click()
    await guide.getByLabel('Фактические повторения', { exact: true }).fill('12')
    await guide.getByRole('button', { name: 'Сохранить повторения', exact: true }).click()
  }
  await expect(guide.getByRole('region', { name: 'Результат упражнения', exact: true })).toBeVisible()
  await guide.getByRole('button', { name: 'Завершить тренировку', exact: true }).click()
  const decision = page.locator('.result-goal')
  await page.locator('.control-method > summary').click()
  await decision.locator('summary').first().click()
  await decision.getByRole('button', { name: 'Принять', exact: true }).click()
  const dialog = page.getByRole('dialog')
  const commit = dialog.locator('.goal-commit')
  await expect(commit.locator(':scope > small')).toHaveText('кг × повт.')
  await expect(commit.locator('.commit-series').first().locator('b')).toHaveText(['50 × 8', '50 × 8', '50 × 8'])
  await expect(commit.locator('.commit-series').last().locator('b')).toHaveText(['51,25 × 8', '51,25 × 8', '51,25 × 8'])
  await dialog.getByRole('button', { name: 'Подтвердить', exact: true }).click()
  await expect(decision.getByText('Принято.', { exact: true })).toBeVisible()
  await page.clock.setFixedTime(new Date(at + 86_400_000))
  await start()
  await expect(workingWeight(guide)).toContainText('51,25')
  await expect(readyReps(guide)).toHaveText('8 повторений')
})
