import { exerciseResult, expectWorkoutSaved, manualAssistant } from './assistant-actions'
import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { performance as clock } from 'node:perf_hooks'
import { createSession, finishSession } from '../../src/domain/sessions'
import { createBackup } from '../../src/data/backup'
import { press, template } from '../session-fixtures'

const now = '2026-12-04T12:00:00Z'
const prescription = { ...press.prescription, warmupSets: 0 }
const program = { ...template, items: [{ id: 'target', exerciseId: press.id, prescription }] }

for (const [width, theme] of [[390, 'dark'], [1440, 'light']] as const) {
  test(`C09-01 · добавленный подход учитывается после снятия щадящего режима · ${width} · ${theme}`, async ({ page, context }, info) => {
    test.setTimeout(75_000)
    await page.setViewportSize({ width, height: 900 })
    await page.clock.setFixedTime(new Date(now))
    await page.goto('/settings')
    await page.getByLabel('Файл резервной копии').setInputFiles({
      name: 'chaos09.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(createBackup({
        settings: { theme }, wellness: manualAssistant, exercises: [press], templates: [program],
      }))),
    })
    await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
    await expect(page.getByText(/Данные импортированы/)).toBeVisible()
    await page.goto('/workouts')
    await page.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
    const guide = page.getByRole('region', { name: 'Тренировочный ассистент' })
    const goal = guide.getByRole('group', { name: 'Цель по повторениям' })
    await expect(goal.getByRole('button')).toHaveCount(0)
    await guide.getByRole('button', { name: 'Начать подход', exact: true }).click()
    await guide.getByRole('button', { name: 'Закончить подход', exact: true }).click()
    await guide.getByRole('button', { name: 'Другое', exact: true }).click()
    await guide.getByLabel('Фактические повторения', { exact: true }).fill('12')
    const saveAt = clock.now()
    await guide.getByRole('button', { name: 'Сохранить повторения', exact: true }).click()
    await expectWorkoutSaved(guide)
    console.log('CHAOS_SAVE_MS', width, clock.now() - saveAt)
    await guide.getByText('Настроить занятие', { exact: true }).click()
    await guide.getByText('Щадящая нагрузка', { exact: true }).click()
    await guide.getByLabel('Убрать рабочих подходов').fill('1')
    await guide.getByRole('button', { name: 'Применить на это занятие' }).click()
    await expect(guide.getByText('Щадящий режим на это занятие')).toBeVisible()
    await guide.getByRole('button', { name: 'Количество подходов', exact: true }).click()
    await guide.getByRole('button', { name: 'Добавить: Рабочие' }).click()
    await guide.getByRole('button', { name: 'Количество подходов', exact: true }).click()
    await guide.getByRole('button', { name: 'Восстановить оставшийся план' }).click()
    await expectWorkoutSaved(guide)
    if (width === 390) {
      await context.setOffline(true)
      await page.reload()
    }
    const preview = exerciseResult(guide)
    const fact = preview.getByRole('button', { name: /^Сделано/ })
    await expect(fact).toBeVisible()
    await preview.evaluate(node => node.scrollIntoView({ block: 'center' }))
    const geometry = await preview.evaluate(node => ({
      width: node.getBoundingClientRect().width, viewport: innerWidth,
      document: document.documentElement.scrollWidth,
    }))
    await info.attach('DOM', { body: JSON.stringify(geometry), contentType: 'application/json' })
    await page.screenshot({ path: info.outputPath('C09-01-' + width + '-' + theme + '.png'), animations: 'disabled' })
    expect(geometry.document).toBe(width)
    await expect(fact).toContainText('1 подх.')
    await expect(guide.locator('.guide-sets [data-kind=work]')).toHaveCount(4)
  })
}

test('09 · производительность и сохранность истории за пять лет на сборке', async ({ page, context }, info) => {
  test.setTimeout(75_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.clock.setFixedTime(new Date(now))
  const first = Date.UTC(2020, 7, 1, 12)
  const day = 86_400_000
  let id = 0
  const sessions = Array.from({ length: 270 }, (_, index) => {
    const at = first + index * 7 * day
    const session = createSession(program, [press], [], at, () => 'stage09-perf-' + ++id, [], true, new Date(at).toISOString().slice(0, 10))
    for (const set of session.exercises[0]!.sets) {
      set.status = 'done'
      set.endedAt = at + 1000
      set.actual = { reps: 8 + index % 5, weight: 20 + index % 10, pain: false, notes: '' }
    }
    return finishSession(session, at + 30 * 60_000)
  })
  const buffer = Buffer.from(JSON.stringify(createBackup({
    settings: { theme: 'light' }, exercises: [press], templates: [program], sessions,
  })))
  const measures: Record<string, number> = { sessions: sessions.length, days: 269 * 7, bytes: buffer.length }
  async function measure(label: string, operation: () => Promise<unknown>) {
    const start = clock.now()
    await operation()
    measures[label] = clock.now() - start
  }
  await measure('coldStartMs', async () => {
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'Ассистент', exact: true })).toBeVisible()
  })
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({
    name: 'chaos09-five-years.json', mimeType: 'application/json', buffer,
  })
  await measure('importMs', async () => {
    await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
    await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  })
  await measure('filledStartMs', async () => {
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'Ассистент', exact: true })).toBeVisible()
  })
  const index = page.getByRole('region', { name: 'Выполненные упражнения' })
  await measure('analyticsMs', async () => {
    await page.goto('/analytics')
    await expect(index.getByRole('link', { name: press.name, exact: true })).toBeVisible()
  })
  const passport = page.getByRole('region', { name: 'Паспорт упражнения' })
  await measure('passportMs', async () => {
    await index.getByRole('link', { name: press.name, exact: true }).click()
    await expect(passport).toBeVisible()
    await expect(page.getByText('История подходов · 270', { exact: true })).toBeVisible()
  })
  await page.screenshot({ path: info.outputPath('Паспорт с пятилетней историей.png'), animations: 'disabled' })
  await page.goBack()
  await expect(index.getByRole('link', { name: press.name, exact: true })).toBeVisible()
  const renderer = await context.newCDPSession(page)
  const heap = async () => (await renderer.send('Runtime.getHeapUsage')).usedSize
  measures.heapBeforeBytes = await heap()
  const routes = ['/calendar', '/nutrition', '/measurements', '/analytics', '/workouts', '/analytics']
  for (let round = 1; round <= 3; round++) {
    for (const path of routes) {
      await page.locator('.sidebar-nav a[href="' + path + '"]').click()
      await expect(page).toHaveURL(new RegExp(path + '$'))
      await expect(page.locator('main h1')).toBeVisible()
    }
    measures[`heapRound${round}Bytes`] = await heap()
    await renderer.send('HeapProfiler.collectGarbage')
    measures[`heapRound${round}AfterGcBytes`] = await heap()
  }
  await renderer.detach()
  await page.goto('/settings')
  await measure('exportMs', async () => {
    const [download] = await Promise.all([
      page.waitForEvent('download'), page.getByRole('button', { name: 'Экспорт', exact: true }).click(),
    ])
    const bytes = await readFile(await download.path())
    measures.exportedBytes = bytes.length
    const snapshot = JSON.parse(bytes.toString()) as ReturnType<typeof createBackup>
    expect(snapshot.data.sessions).toHaveLength(270)
    expect(snapshot.data.sessions?.reduce((sum, row) => sum + row.exercises[0]!.sets.filter(set => set.actual).length, 0)).toBe(810)
  })
  await info.attach('Производительность', { body: JSON.stringify(measures), contentType: 'application/json' })
  console.log('CHAOS_BROWSER', JSON.stringify(measures))
})
