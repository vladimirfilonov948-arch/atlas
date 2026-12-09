import { writeFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { createBackup } from '../../src/data/backup'
import { createSession, finishSession } from '../../src/domain/sessions'
import { plank, press, template } from '../session-fixtures'
import { openCompletedEditor } from './assistant-actions'

const pressName = 'Мой жим гантелей с паузой в нижней точке и контролем амплитуды'
const custom = [
  { ...press, id: 'my-press', name: pressName },
  { ...plank, id: 'my-hold', name: 'Моя планка с опорой на предплечья' },
  { ...press, id: 'my-row', name: 'Моя тяга в наклоне в фунтах', prescription: { ...press.prescription, unit: 'lb' as const } as typeof press.prescription },
  { ...press, id: 'my-raise', name: 'Мой новый подъём на носки' },
]
const program = { ...template, items: custom.map(exercise => ({
  id: `slot-${exercise.id}`, exerciseId: exercise.id, prescription: exercise.prescription,
})) }

function complete(date: string, values: number[], wrongWeight = false, plan = program) {
  const at = Date.parse(date + 'T12:00:00Z')
  const items = plan.items.slice(0, values.length)
  let id = 0
  const session = createSession({ ...plan, items }, custom, [], at, () => `${date}-${++id}`, [], true, date)
  session.exercises.forEach((exercise, index) => {
    for (const set of exercise.sets.filter(item => item.kind === 'work')) {
      const weight = set.target.weight
      set.status = 'done'
      set.endedAt = at + 1000
      set.actual = { ...(exercise.base.kind === 'timed' ? { seconds: values[index]! } : { reps: values[index]! }),
        ...(weight === undefined ? {} : { weight: weight + Number(wrongWeight && index === 0) }),
        technique: 'good', rir: 2, pain: false, notes: '' }
    }
  })
  return finishSession(session, at + 1965000)
}

test('U09: собственные упражнения с четырьмя и пятью рабочими подходами', async ({ page }, info) => {
  const plan = { ...program, items: program.items.slice(0, 2).map((item, index) => ({
    ...item, prescription: { ...item.prescription, workSets: index + 4 },
  })) }
  const previous = complete('2026-11-27', [10, 30], false, plan)
  const current = complete('2026-12-01', [12, 25], false, plan)
  const backup = createBackup({ settings: { theme: 'dark' }, exercises: custom, templates: [plan], sessions: [current, previous] })
  await page.setViewportSize({ width: 390, height: 1500 })
  await page.clock.setFixedTime(new Date('2026-12-01T14:00:00Z'))
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({ name: 'ux09-multiple-sets.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backup)) })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await page.goto(`/workouts/session/${current.id}`)
  await openCompletedEditor(page)
  const panel = page.getByRole('region', { name: 'Итоговый экран ассистента' })
  const rows = panel.locator('.result-exercise')
  await expect(panel.locator('.result-metrics dd')).toHaveText(['32:45', '2/2', '9', '1', '1'])
  for (const [index, detail] of [
    { count: 4, prior: '40 повт.', current: '48 повт.', relative: '+20 %' },
    { count: 5, prior: '150 с', current: '125 с', relative: '-16,7 %' },
  ].entries()) {
    const row = rows.nth(index)
    await expect(row.locator(':scope > summary')).toContainText(`${detail.count} раб. подх.`)
    await expect(row.locator('.result-change')).toHaveText(detail.relative)
    await row.locator(':scope > summary').click()
    const prior = row.getByRole('region', { name: 'Предыдущий результат' })
    const current = row.getByRole('region', { name: 'Текущий результат' })
    await expect(prior).toContainText(detail.prior)
    await expect(current).toContainText(detail.current)
    await expect(prior.getByRole('listitem')).toHaveCount(detail.count)
    await expect(current.getByRole('listitem')).toHaveCount(detail.count)
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 1500 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    }
    await page.setViewportSize({ width: 390, height: 1500 })
    await page.evaluate(() => scrollTo(0, 0))
    await panel.screenshot({ path: info.outputPath(`ux09-${detail.count}-sets-390.png`), animations: 'disabled' })
  }
})

for (const theme of ['dark', 'light'] as const) {
  test(`U09: сравнение собственных упражнений, раскрытие и переход к ORACLE · ${theme}`, async ({ page }, info) => {
    test.setTimeout(60_000)
    const width = theme === 'dark' ? 390 : 1440
    await page.setViewportSize({ width, height: 900 })
    await page.clock.setFixedTime(new Date('2026-12-01T14:00:00Z'))
    const previous = complete('2026-11-27', [10, 30, 9])
    const newerWithDifferentWeight = complete('2026-11-30', [13, 30, 9], true)
    const current = complete('2026-12-01', [12, 25, 9, 8])
    const input = createBackup({ settings: { theme }, exercises: custom, templates: [program],
      sessions: [current, previous, newerWithDifferentWeight] })
    await page.goto('/settings')
    await page.getByLabel('Файл резервной копии').setInputFiles({ name: 'ux09.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(input)) })
    await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
    await expect(page.getByText(/Данные импортированы/)).toBeVisible()
    await page.goto(`/workouts/session/${current.id}`)
    await openCompletedEditor(page)
    const panel = page.getByRole('region', { name: 'Итоговый экран ассистента' })
    const window = panel.locator('.session-results-window')
    const list = panel.locator('.session-results-list')
    const rows = panel.locator('.result-exercise')
    const summary = (index: number) => rows.nth(index).locator(':scope > summary')
    const change = (index: number) => rows.nth(index).locator('.result-change')
    const capture = async (label: string) => {
      await page.setViewportSize({ width, height: 1500 })
      await page.evaluate(() => document.fonts.ready.then(() => undefined))
      await page.evaluate(() => scrollTo(0, 0))
      await panel.screenshot({ path: info.outputPath(`ux09-${label}-${width}.png`), animations: 'disabled' })
      await page.setViewportSize({ width, height: 900 })
    }
    await expect(panel.getByRole('heading', { name: 'Результаты сохранены' })).toBeVisible()
    await expect(rows.locator(':scope > summary b')).toHaveText(custom.map(exercise => exercise.name))
    await expect(change(0)).toHaveText('+20 %')
    await expect(change(1)).toHaveText(/[-−]16,7\s*%/)
    await expect(change(2)).toHaveText('0 %')
    await expect(change(3)).toHaveText('Нет данных')
    await expect(panel.getByRole('img', { name: 'Личный рекорд' })).toHaveCount(1)
    await expect(panel.locator('.result-metrics dd')).toHaveText(['32:45', '4/4', '11', '1', '1'])
    await capture('list')

    const geometry = []
    for (const viewport of [320, 375, 390, 430, 767, 768, 899, 900, 1024, 1440, 1920]) {
      await page.setViewportSize({ width: viewport, height: 900 })
      const values = await panel.evaluate(async element => {
        await document.fonts.ready
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        const rightEdges = Array.from(element.querySelectorAll('.result-change'), item => item.getBoundingClientRect().right)
        const heights = Array.from(element.querySelectorAll('.result-exercise > summary'), item => item.getBoundingClientRect().height)
        const goals = document.querySelector('.finished-progression')!.getBoundingClientRect()
        const title = getComputedStyle(element.querySelector('.result-exercise-name > b')!)
        return { width: innerWidth, actual: document.documentElement.scrollWidth, rightEdges, heights,
          titleFontSize: title.fontSize, titleLineHeight: title.lineHeight,
          beforeGoals: goals.top - element.getBoundingClientRect().bottom }
      })
      expect(values.actual).toBe(viewport)
      expect(Math.max(...values.rightEdges) - Math.min(...values.rightEdges)).toBeLessThanOrEqual(1)
      expect(Math.min(...values.heights)).toBeGreaterThanOrEqual(44)
      expect(Math.abs(values.beforeGoals - 8)).toBeLessThanOrEqual(1)
      if (viewport === 390) {
        expect(values.titleFontSize).toBe('14px')
        expect(values.titleLineHeight).toBe('18px')
      }
      geometry.push(values)
    }
    await writeFile(info.outputPath('ux09-geometry.json'), JSON.stringify(geometry, null, 2))
    await page.setViewportSize({ width, height: 900 })
    await summary(0).press('Enter')
    const prior = rows.nth(0).getByRole('region', { name: 'Предыдущий результат' })
    await expect(prior).toContainText('27 нояб.')
    await expect(prior).toContainText('30 повт.')
    await expect(prior).toContainText('20 кг на гантель')
    await expect(rows.nth(0).getByRole('region', { name: 'Текущий результат' })).toContainText('36 повт.')
    await expect(rows.nth(0).locator('.result-comparison')).toContainText('+6 повт. · +20 %')
    await capture('positive-record')

    await summary(1).click()
    await expect(rows.nth(0)).not.toHaveAttribute('open', '')
    await expect(rows.nth(1).locator('.result-comparison')).toContainText('Время обязательных рабочих подходов')
    await expect(rows.nth(1).getByRole('region', { name: 'Текущий результат' })).toContainText('50 с')
    await capture('timed-negative')

    await summary(2).click()
    await expect(rows.nth(2).getByRole('region', { name: 'Предыдущий результат' })).toContainText('20 фунты на гантель')
    await expect(rows.nth(2).locator('.result-comparison')).toContainText('0 повт. · 0 %')
    await capture('unchanged')

    await summary(3).click()
    await expect(rows.nth(3)).toContainText('Нет данных о сопоставимой тренировке.')
    await expect(rows.nth(3).getByRole('region', { name: 'Текущий результат' })).toContainText('24 повт.')
    await capture('without-history')

    await list.locator(':scope > summary').click()
    await expect(rows.first()).not.toBeVisible()
    await capture('list-collapsed')
    await window.locator(':scope > summary').click()
    await expect(panel.locator('.result-metrics')).not.toBeVisible()
    await capture('window-collapsed')
    await window.locator(':scope > summary').click()
    const goals = page.locator('.finished-progression')
    await goals.locator(':scope > summary').click()
    await expect(goals).not.toHaveAttribute('open', '')
    await panel.getByRole('button', { name: 'К целям следующих тренировок' }).click()
    await expect(goals).toHaveAttribute('open', '')
    await expect(goals.locator(':scope > summary')).toBeFocused()
    await expect(goals.getByRole('region', { name: 'Цели следующих тренировок', exact: true })).toBeVisible()
    await goals.screenshot({ path: info.outputPath(`ux09-oracle-${width}.png`), animations: 'disabled' })
  })
}

test('мобильные действия программы занимают равные ячейки на всю ширину', async ({ page }, info) => {
  const longProgram = { ...program, name: 'Программа с дополнительными упражнениями и индивидуальными темпами нагрузки' }
  await page.setViewportSize({ width: 390, height: 900 })
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({ name: 'program-actions.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(createBackup({ settings: { theme: 'dark' }, exercises: custom, templates: [longProgram] }))) })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await page.goto('/workouts')
  const card = page.getByRole('article', { name: longProgram.name })
  const actions = card.locator('.workout-template-actions')
  const observations = []
  for (const width of [320, 375, 390, 430, 559]) {
    await page.setViewportSize({ width, height: 900 })
    const geometry = await actions.evaluate(async panel => {
      await document.fonts.ready
      const read = (element: Element) => {
        const { x, y, width, height, right, bottom } = element.getBoundingClientRect()
        const style = getComputedStyle(element)
        return { x, y, width, height, right, bottom, fontSize: style.fontSize, textAlign: style.textAlign }
      }
      return { viewport: innerWidth, actual: document.documentElement.scrollWidth, panel: read(panel),
        buttons: Array.from(panel.querySelectorAll('button'), read) }
    })
    const [start, edit, copy, remove] = geometry.buttons
    expect(geometry.actual).toBe(width)
    expect(geometry.buttons).toHaveLength(4)
    expect(geometry.buttons.every(button => button.height >= 44 && button.fontSize === '13px' && button.textAlign === 'center')).toBe(true)
    expect(Math.max(...geometry.buttons.map(button => button.width)) - Math.min(...geometry.buttons.map(button => button.width))).toBeLessThanOrEqual(1)
    expect(Math.max(...geometry.buttons.map(button => button.height)) - Math.min(...geometry.buttons.map(button => button.height))).toBeLessThanOrEqual(1)
    expect(start!.y).toBe(edit!.y)
    expect(copy!.y).toBe(remove!.y)
    expect(Math.abs(start!.x - geometry.panel.x)).toBeLessThanOrEqual(1)
    expect(Math.abs(edit!.right - geometry.panel.right)).toBeLessThanOrEqual(1)
    expect(Math.abs(edit!.x - start!.right - 8)).toBeLessThanOrEqual(1)
    expect(Math.abs(copy!.y - start!.bottom - 8)).toBeLessThanOrEqual(1)
    observations.push(geometry)
  }
  await writeFile(info.outputPath('ux09-program-actions.json'), JSON.stringify(observations, null, 2))
  await page.setViewportSize({ width: 390, height: 900 })
  await card.getByRole('button', { name: 'Редактировать', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Редактировать шаблон' })).toBeVisible()
})
