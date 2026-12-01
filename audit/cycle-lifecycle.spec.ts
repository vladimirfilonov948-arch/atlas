import { test, expect } from '@playwright/test'
import { readFile, appendFile, mkdir } from 'node:fs/promises'
import { fixture, at } from './fixture'

test('новый цикл после завершения и прерывания сохраняет записанную историю', async ({ page }) => {
  test.setTimeout(75_000)
  const root = process.env.ATLAS_AUDIT_EVIDENCE ?? 'audit-results/evidence'
  await mkdir(root, { recursive: true })
  await page.setViewportSize({ width: 1280, height: 960 })
  await page.clock.setFixedTime(at)
  const backup = fixture(4, 'light', 1)
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'cycle-lifecycle.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backup)),
  })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  const exportBackup = async () => {
    await page.goto('/settings')
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Экспорт', exact: true }).click(),
    ])
    return JSON.parse((await readFile(await download.path())).toString()) as typeof backup
  }
  const baseline = await exportBackup()
  await page.goto('/calendar')
  const active = page.getByRole('region', { name: 'Параметры цикла' })
  const editEnd = async (end: string) => {
    await active.getByRole('button', { name: 'Редактировать' }).click()
    const editor = page.getByRole('region', { name: 'Редактирование цикла' })
    await editor.getByLabel('Дата окончания').fill(end)
    await editor.getByRole('button', { name: 'Сохранить цикл' }).click()
    await expect(editor).toBeHidden()
  }
  const addCycle = async (name: string, start: string, end: string) => {
    await page.getByRole('button', { name: 'Новый цикл', exact: true }).click()
    const editor = page.getByRole('region', { name: 'Новый тренировочный цикл' })
    await editor.getByLabel('Название').fill(name)
    await editor.getByLabel('Дата начала').fill(start)
    await editor.getByLabel('Дата окончания').fill(end)
    await editor.getByRole('button', { name: 'Сохранить цикл' }).click()
    await expect(active).toContainText(name)
  }
  await editEnd('2026-11-30')
  await addCycle('Новый цикл на восемь недель', '2026-12-01', '2027-01-25')
  await page.goto('/dashboard')
  await expect(page.getByRole('heading', { name: 'Новый цикл на восемь недель' })).toBeVisible()
  await page.goto('/calendar')
  await editEnd('2026-12-31')
  await addCycle('Цикл на двенадцать недель после прерывания', '2027-01-01', '2027-03-25')
  await page.clock.setFixedTime(Date.parse('2027-01-01T10:00:00Z'))
  await page.goto('/dashboard')
  await expect(page.getByRole('heading', { name: 'Цикл на двенадцать недель после прерывания' })).toBeVisible()
  const after = await exportBackup()
  expect(after.data.cycles?.map(({ end }) => end).sort()).toEqual(['2026-11-30', '2026-12-31', '2027-03-25'])
  const snapshots = (sessions: typeof backup.data.sessions) => (sessions ?? []).map(({ id, endedAt, exercises }) => ({
    id, endedAt, exercises,
  })).sort((a, b) => a.id.localeCompare(b.id))
  expect(snapshots(after.data.sessions)).toEqual(snapshots(baseline.data.sessions))
  const last = backup.data.sessions!.at(-1)!
  await page.goto('/workouts/session/' + last.id)
  await expect(page.getByRole('heading', { name: 'Тренировка завершена', exact: true })).toBeVisible()
  await appendFile(root + '/cycle-lifecycle.jsonl', JSON.stringify({
    case: 'прерывание и цикл-преемник', cycleEnds: after.data.cycles?.map(c => c.end),
    preservedSessions: after.data.sessions?.length, oldHistory: true,
  }) + '\n')
})
