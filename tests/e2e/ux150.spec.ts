import { writeFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import type { Locator, Page, TestInfo } from '@playwright/test'
import { createBackup } from '../../src/data/backup'
import { createSession, finishSession } from '../../src/domain/sessions'
import { plank, press, template } from '../session-fixtures'
import { openCompletedEditor, readyReps, showComposition } from './assistant-actions'

const today = '2026-12-01'
const date = new Date(today + 'T12:00:00')
const name = 'Жим гантелей с контролируемой эксцентрической фазой на каждую руку'
const base = { ...press.prescription, warmupSets: 0, method: 'strength' as const }
const exercise = { ...press, name, primaryMuscles: ['chest', 'frontDelts'] as typeof press.primaryMuscles, prescription: base }
const program = { ...template, items: [{ id: 'one', exerciseId: exercise.id, prescription: base },
  { id: 'two', exerciseId: exercise.id, prescription: { ...base, restSeconds: 30 } }] }
const slot = { id: 'ux150-today', templateId: program.id, date: today, manual: true, source: 'manual' as const, status: 'planned' as const }
const baseline = process.env.ATLAS_CAPTURE_BASELINE === '1'

async function seed(page: Page, theme: 'dark' | 'light', extra?: Partial<Parameters<typeof createBackup>[0]>) {
  await page.clock.setFixedTime(date)
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({ name: 'ux150.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(createBackup({
      settings: { theme }, exercises: [exercise, plank], templates: [program], planned: [slot], ...extra,
    }))) })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
}

async function measure(page: Page, panel: Locator, info: TestInfo, state: string) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  const geometry = await panel.evaluate(element => {
    const rect = (node: Element) => {
      const { x, y, width, height, bottom } = node.getBoundingClientRect()
      const style = getComputedStyle(node)
      return { x, y, width, height, bottom, margin: style.margin, padding: style.padding, gap: style.gap,
        lineHeight: style.lineHeight, minHeight: style.minHeight, rows: style.gridTemplateRows, align: style.alignItems }
    }
    const children = [...element.children].filter(child => child.checkVisibility()).map(rect)
    const following = element.nextElementSibling?.getBoundingClientRect()
    const own = rect(element)
    return { route: location.pathname, width: innerWidth, height: innerHeight, docWidth: document.documentElement.scrollWidth,
      nextGap: following ? following.top - own.bottom : null, panel: own, children, gaps: children.slice(1).map((child, index) => child.y - children[index]!.bottom) }
  })
  await writeFile(info.outputPath('ux150-' + state + '.json'), JSON.stringify(geometry, null, 2))
  await panel.scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('ux150-' + state + '.png'), animations: 'disabled' })
  if (!baseline) expect(geometry.docWidth).toBe(geometry.width)
  return geometry
}

for (const theme of ['dark', 'light'] as const) {
  test('U02/U03: цель, ручные повторения и справка · ' + theme, async ({ page }, info) => {
    test.setTimeout(60_000)
    await page.setViewportSize({ width: 390, height: 900 })
    await seed(page, theme)
    await page.goto('/')
    const guide = page.getByRole('region', { name: 'Тренировочный ассистент' })
    await page.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
    if (baseline) {
      await guide.getByRole('button', { name: /Изменить: Цель по повторениям/ }).click()
      const exact = guide.locator('.counter-editor')
      await measure(page, exact, info, 'goal-editor')
      await exact.getByRole('button', { name: 'Отмена' }).click()
    } else {
      const target = guide.locator('.ready-rep-goal')
      await expect(readyReps(guide)).toBeVisible()
      await expect(target.getByRole('button')).toHaveCount(0)
      await measure(page, target, info, 'goal-preview')
    }
    const help = page.locator('.training-help')
    const heading = help.getByText('Как выполнять', { exact: true })
    await heading.press('Enter')
    await expect(help).toHaveAttribute('open', '')
    const helpBody = baseline ? help : help.locator('.training-help-copy')
    const helpGeometry = await measure(page, helpBody, info, 'strength-help')
    if (!baseline) expect(helpGeometry.gaps).toEqual([8, 8])
    await heading.press('Enter')
    await expect(help).not.toHaveAttribute('open', '')
    await guide.getByRole('button', { name: 'Начать подход' }).click()
    await guide.getByRole('button', { name: 'Закончить подход' }).click()
    await guide.getByRole('button', { name: 'Другое', exact: true }).click()
    const form = guide.getByLabel('Фактические повторения', { exact: true }).locator('xpath=../..')
    for (const width of [320, 375, 390, 430, 767, 768, 899, 900, 1024, 1280, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 })
      const geometry = await measure(page, form, info, 'reps-' + width)
      if (!baseline) for (const gap of geometry.gaps) expect(Math.abs(gap - 8)).toBeLessThanOrEqual(1)
    }
  })
}

test('U01: правка выбранной позиции, отмена и возврат в календарь', async ({ page, context }, info) => {
  await page.setViewportSize({ width: 320, height: 840 })
  await seed(page, 'dark')
  await expect(page.getByText('Готов к работе без интернета', { exact: true })).toBeVisible()
  await page.goto('/')
  const preview = page.locator('.atlas-plan-preview').first()
  if (!baseline) await showComposition(page.getByRole('region', { name: 'Сегодняшняя тренировка' }))
  const second = preview.getByRole('button', { name, exact: true }).nth(1)
  await second.click()
  const position = page.getByRole('dialog', { name, exact: true })
  const rest = position.getByLabel('Отдых между подходами, с', { exact: true })
  await expect(rest).toHaveValue('30')
  const geometry = await measure(page, position, info, 'planned-position-mobile')
  expect(geometry.panel.width).toBe(320)
  expect(geometry.panel.height).toBe(840)
  await rest.fill('91')
  await position.getByRole('button', { name: 'Назад', exact: true }).click()
  await page.getByRole('dialog', { name: 'Отменить правку позиции?' }).getByRole('button', { name: 'Не сохранять' }).click()
  await expect(second).toBeFocused()
  await second.click()
  await expect(rest).toHaveValue('30')
  await rest.fill('75')
  await position.getByRole('button', { name: 'Применить к занятию' }).click()
  await expect(position).toBeHidden()
  await expect(page.getByRole('region', { name: 'Редактор планового занятия' })).toHaveCount(0)
  await expect(preview.getByText('Параметры упражнения сохранены.', { exact: true })).toBeVisible()
  await expect(second).toBeFocused()
  await expect(second.locator('..').locator('.plan-position-metrics')).toBeVisible()
  await context.setOffline(true)
  await page.goto('/calendar?date=' + today)
  const day = page.getByRole('region', { name: 'Тренировки на выбранную дату' })
  await day.getByLabel('Действия с тренировкой').click()
  await day.getByRole('button', { name: 'Посмотреть программу' }).click()
  const calendarRows = day.locator('.atlas-plan-preview').getByRole('button', { name, exact: true })
  await calendarRows.nth(1).click()
  await expect(rest).toHaveValue('75')
  await position.getByRole('button', { name: 'Отмена', exact: true }).click()
  await calendarRows.first().click()
  await expect(rest).toHaveValue('60')
  await position.getByRole('button', { name: 'Отмена', exact: true }).click()
  await page.goto('/workouts')
  const card = page.getByRole('article', { name: program.name, exact: true })
  await card.getByText('Состав шаблона').click()
  await card.getByRole('button', { name: '2. ' + name }).click()
  await expect(rest).toHaveValue('30')
  await position.getByRole('button', { name: 'Отмена', exact: true }).click()
  await expect(card.getByRole('button', { name: '2. ' + name })).toBeFocused()
  await page.getByRole('button', { name: 'Упражнения', exact: true }).click()
  await page.getByRole('button', { name, exact: true }).click()
  await expect(position.getByText('Базовое упражнение в библиотеке')).toBeVisible()
  await expect(rest).toHaveValue('60')
})

test('U04/U05: группы итогов и прямой объём · светлая тема', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  let id = 0
  const draft = createSession({ ...program, items: [program.items[0]!] }, [exercise], [], date.getTime(), () => 'ux-' + id++, [], false, today)
  for (const set of draft.exercises[0]!.sets) Object.assign(set, { status: 'done',
    actual: { weight: 20, reps: 15, pain: false, notes: '' }, endedAt: date.getTime() + 1000 })
  const completed = finishSession(draft, date.getTime() + 60_000)
  await seed(page, 'light', { sessions: [completed] })
  await page.goto('/analytics')
  const profile = page.getByRole('region', { name: 'Тренировочный профиль' })
  const chest = profile.getByRole('button', { name: /^Грудь/ })
  await expect(chest).toBeVisible()
  await measure(page, profile, info, 'profile')
  if (!baseline) {
    await expect(chest.locator('strong')).toHaveText('3')
    await expect(chest).toContainText('1,5 распр.')
    const index = page.getByRole('region', { name: 'Выполненные упражнения' })
    await index.getByRole('link', { name, exact: true }).click()
    await expect(page.getByRole('region', { name: 'Паспорт упражнения' })).toBeVisible()
    await page.getByRole('button', { name: 'Настройки в библиотеке', exact: true }).click()
    const library = page.getByRole('dialog', { name, exact: true, description: 'Базовое упражнение в библиотеке' })
    await expect(library).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(library).toHaveCount(0)
  }
  await page.goto('/workouts/session/' + completed.id)
  if (!baseline) await openCompletedEditor(page)
  await expect(page.getByRole('region', { name: 'Сводка тренировки' })).toBeVisible()
  const finished = await measure(page, page.locator('.finished-layout'), info, 'finished')
  if (!baseline) {
    expect(finished.nextGap).toBeCloseTo(8, 0)
    for (const label of ['Цели следующих тренировок', 'Подходы и результаты']) {
      const group = page.locator('.session-result-group').filter({ has: page.getByText(label, { exact: true }) }).first()
      const summary = group.locator(':scope > summary')
      await expect(summary).toContainText('1 упр.')
      await summary.click()
      await expect(group).not.toHaveAttribute('open', '')
      await summary.press('Enter')
      await expect(group).toHaveAttribute('open', '')
    }
  }
})

test('U03: справка на разминке и заминке · тёмная тема', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 900 })
  const stages = { warmup: [{ id: 'warmup-check', name: 'Подготовка суставов', kind: 'check' as const, reference: {
    id: 'warmup-reference', name: 'Подготовка суставов', aliases: '', notes: 'Плавно вращай плечами.',
    stage: 'warmup' as const, equipment: 'none' as const, kind: 'bodyweight' as const,
    weightBasis: 'total' as const, primaryMuscles: [], secondaryMuscles: [],
  } }],
    cooldown: [{ id: 'cooldown-check', name: 'Спокойное дыхание после нагрузки', kind: 'check' as const }] }
  await seed(page, 'dark', { templates: [{ ...program, items: [], stages }] })
  await page.goto('/')
  const guide = page.getByRole('region', { name: 'Тренировочный ассистент' })
  await page.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
  const disclosure = page.locator('.training-help')
  for (const [phase, label] of [['warmup', stages.warmup[0]!.name], ['cooldown', stages.cooldown[0]!.name]] as const) {
    if (!baseline && phase === 'cooldown') {
      const item = guide.getByRole('button', { name: label })
      await expect(item).toBeVisible()
      await item.press('Enter')
      await expect(item).toHaveAttribute('aria-pressed', 'true')
      expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await measure(page, guide.locator('.guide-content'), info, 'cooldown-checklist')
      continue
    }
    const trigger = disclosure.getByText('Как выполнять', { exact: true })
    await trigger.press('Enter')
    await expect(disclosure.getByText(label, { exact: true })).toBeVisible()
    await measure(page, disclosure, info, phase + '-help')
    if (!baseline) {
      await expect(disclosure.getByText('Плавно вращай плечами.')).toBeVisible()
      expect((await trigger.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await expect(trigger).toBeFocused()
    }
    await trigger.press('Enter')
    await expect(disclosure.getByText(label, { exact: true })).toBeHidden()
    if (phase === 'warmup') {
      await guide.getByRole('button', { name: 'Закончить разминку' }).click()
      if (baseline) await guide.getByRole('button', { name: 'Перейти к заминке' }).click()
    }
  }
})
