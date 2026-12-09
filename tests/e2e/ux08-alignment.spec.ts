import { writeFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import type { Locator, Page, TestInfo } from '@playwright/test'
import { createBackup } from '../../src/data/backup'
import { defaultNutrition } from '../../src/domain/nutrition'
import { wellnessDefaults } from '../../src/domain/wellness'
import { press, template } from '../session-fixtures'
import { profile } from '../training-fixtures'
import { manualAssistant, readyReps } from './assistant-actions'

const date = '2026-12-01'
const baseline = process.env.ATLAS_CAPTURE_BASELINE === '1'
const widths = [320, 364, 365, 375, 379, 380, 390, 420, 421, 430, 431, 474, 475, 599, 600, 601,
  767, 768, 899, 900, 919, 920, 999, 1000, 1023, 1024, 1039, 1040, 1059, 1060, 1119, 1120, 1280, 1440, 1920]

async function measure(locator: Locator, selector: string, info: TestInfo, state: string) {
  const data = await locator.evaluate(async (panel, selector) => {
    await document.fonts.ready
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const content = panel.getBoundingClientRect()
    const style = getComputedStyle(panel)
    const horizontalCenter = (content.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft) +
      content.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight)) / 2
    const bounds = (items: DOMRect[]) => ({
      left: Math.min(...items.map(item => item.left)), right: Math.max(...items.map(item => item.right)),
      top: Math.min(...items.map(item => item.top)), bottom: Math.max(...items.map(item => item.bottom)),
    })
    const labels = Array.from(panel.querySelectorAll(selector)).filter(el => el.checkVisibility()).map(el => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      const rects: DOMRect[] = []
      let text = walker.nextNode()
      while (text) {
        if (text.textContent?.trim() && text.parentElement?.checkVisibility() && !text.parentElement.closest('svg')) {
          const range = document.createRange()
          range.setStart(text, text.textContent.search(/\S/))
          range.setEnd(text, text.textContent.trimEnd().length)
          rects.push(...range.getClientRects())
        }
        text = walker.nextNode()
      }
      const box = el.getBoundingClientRect()
      const ink = rects.length ? bounds(rects) : undefined
      return { label: el.textContent?.trim(), fontSize: getComputedStyle(el).fontSize, width: box.width, height: box.height,
        x: box.x, y: box.y, bottom: box.bottom, right: box.right,
        offsetX: ink ? (ink.left + ink.right) / 2 - horizontalCenter : undefined,
        offsetY: ink ? (ink.top + ink.bottom) / 2 - (box.top + box.bottom) / 2 : undefined }
    })
    return { width: innerWidth, docWidth: document.documentElement.scrollWidth, route: location.pathname,
      panel: { x: content.x, right: content.right, width: content.width, height: content.height, horizontalCenter }, labels }
  }, selector)
  await writeFile(info.outputPath(`ux08-${state}-${data.width}.json`), JSON.stringify(data, null, 2))
  if ([390, 1440].includes(data.width)) {
    await locator.screenshot({ path: info.outputPath(`ux08-${state}-${data.width}.png`), animations: 'disabled' })
  }
  if (!baseline) expect(data.docWidth, state).toBe(data.width)
  return data
}

async function dateAxis(page: Page) {
  const session = await page.context().newCDPSession(page)
  try {
    const { root } = await session.send('DOM.getDocument')
    const { nodeId } = await session.send('DOM.querySelector', { nodeId: root.nodeId, selector: '.nutrition-toolbar input[type=date]' })
    const { node } = await session.send('DOM.describeNode', { nodeId, depth: -1, pierce: true })
    const container = node.shadowRoots?.[0]?.children?.[0]
    const editor = container?.children?.find(child => child.attributes?.includes('-webkit-datetime-edit'))
    const segments = editor?.children?.find(child => child.attributes?.includes('-webkit-datetime-edit-fields-wrapper'))
    expect(segments).toBeDefined()
    const editorBox = (await session.send('DOM.getBoxModel', { backendNodeId: editor!.backendNodeId })).model
    const segmentBox = (await session.send('DOM.getBoxModel', { backendNodeId: segments!.backendNodeId })).model
    const center = ([left, , right]: number[]) => (left! + right!) / 2
    return { x: center(segmentBox.border) - center(editorBox.border), y: segmentBox.border[1]! - editorBox.border[1]! }
  } finally {
    await session.detach()
  }
}

for (const theme of ['dark', 'light'] as const) {
  test(`U08: оси заголовков, системного окна и нативных полей · ${theme}`, async ({ page }, info) => {
    test.setTimeout(75_000)
    await page.setViewportSize({ width: 390, height: 900 })
    await page.clock.setFixedTime(new Date(`${date}T12:00:00`))
    await page.goto('/settings')
    const longName = 'Жим гантелей с контролируемой эксцентрической фазой на каждую руку'
    const backup = createBackup({ settings: { theme }, profile,
      exercises: [{ ...press, name: longName }], templates: [{ ...template, items: template.items.slice(0, 1), name: longName }],
      nutrition: { ...defaultNutrition, mode: 'manual', manualMaintenance: 3000 },
      wellness: { ...wellnessDefaults, water: true, calories: true, periods: true },
      periods: [{ id: 'ux08-period', start: '2026-11-25', end: '2026-11-29', notes: '' }],
      waterLog: [{ id: 'ux08-water', date, ml: 6000, createdAt: Date.now() }],
      caloriesLog: [{ date, kcal: 29000, protein: 1700, fat: 800, carbs: 2100, complete: false }],
    })
    await page.getByLabel('Файл резервной копии').setInputFiles({ name: 'ux08.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(backup)) })
    const dialog = page.getByRole('dialog', { name: 'Заменить данные?' })
    const notice = await measure(dialog, 'h2, [id] > p, .dialog-actions > button', info, 'confirm')
    if (!baseline) {
      expect(notice.panel.width).toBe(288)
      expect(notice.panel.height).toBeLessThanOrEqual(155)
      const copy = notice.labels.slice(0, -2)
      expect(copy).toHaveLength(3)
      for (const item of copy) {
        expect(item.fontSize).toBe('11px')
        expect(Math.abs(item.offsetX!)).toBeLessThanOrEqual(1)
      }
      const [cancel, save] = notice.labels.slice(-2)
      expect(cancel!.height).toBeGreaterThanOrEqual(44)
      expect(save!.height).toBe(cancel!.height)
      expect(Math.abs((cancel!.x + save!.right) / 2 - notice.panel.horizontalCenter)).toBeLessThanOrEqual(1)
      expect(save!.x - cancel!.right).toBe(8)
    }
    await dialog.getByRole('button', { name: 'Заменить данные' }).click()
    await expect(page.getByText(/Данные импортированы/)).toBeVisible()
    const athlete = page.getByRole('region', { name: 'Профиль спортсмена' })
    const athleteBox = await measure(athlete, 'h2', info, 'profile')
    if (!baseline) {
      expect(Math.abs(athleteBox.labels[0]!.offsetX!)).toBeLessThanOrEqual(1)
      await expect(athlete.getByRole('spinbutton', { name: 'Возраст, лет' })).toHaveCSS('text-align', 'center')
      await expect(athlete.getByRole('textbox', { name: 'Имя' })).not.toHaveCSS('text-align', 'center')
    }
    await page.goto('/dashboard')
    const widget = page.locator('.dashboard-panel').first()
    const widgetBox = await measure(widget, ':scope > summary', info, 'dashboard')
    if (!baseline) expect(Math.abs(widgetBox.labels[0]!.offsetX!)).toBeLessThanOrEqual(1)
    const disclosure = widget.locator(':scope > summary')
    await disclosure.press('Enter')
    await expect(widget).not.toHaveAttribute('open', '')
    await disclosure.press('Enter')
    await expect(widget).toHaveAttribute('open', '')

    await page.goto('/workouts')
    await expect(page.getByRole('article', { name: longName })).toBeVisible()
    const tabs = page.getByRole('group', { name: 'Разделы тренировок' })
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 })
      const tabBox = await measure(tabs, '.data-button', info, 'tabs')
      if (!baseline) {
        const buttons = tabBox.labels
        expect(buttons).toHaveLength(4)
        const minHeight = Math.min(...buttons.map(x => x.height))
        expect(minHeight).toBeGreaterThanOrEqual(44)
        expect(Math.max(...buttons.map(x => x.height)) - minHeight).toBeLessThanOrEqual(1)
        for (const row of new Set(buttons.map(x => x.y))) {
          const siblings = buttons.filter(x => x.y === row)
          expect(Math.abs((siblings[0]!.x + siblings.at(-1)!.right) / 2 - tabBox.panel.horizontalCenter)).toBeLessThanOrEqual(1)
        }
      }
    }
    await page.goto('/nutrition')
    const toolbar = page.locator('.nutrition-toolbar')
    for (const width of [320, 390, 474, 475, 900, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await measure(toolbar, 'input', info, 'date')
      const offsets = await dateAxis(page)
      await writeFile(info.outputPath(`ux08-date-axis-${width}.json`), JSON.stringify(offsets))
      if (!baseline) {
        expect(Math.abs(offsets.x)).toBeLessThanOrEqual(1)
        expect(Math.abs(offsets.y)).toBeLessThanOrEqual(1)
      }
    }
    const dateInput = page.getByLabel('Дата рекомендаций')
    await dateInput.fill('2026-12-02')
    await expect(page).toHaveURL(/date=2026-12-02/)
    await page.getByRole('button', { name: 'Сегодня', exact: true }).click()
    await expect(dateInput).toHaveValue(date)
  })
}

test('U08: на отдыхе цель остаётся рядом с таймером, записанный подход доступен для исправления', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 900 })
  await page.clock.setFixedTime(new Date(`${date}T12:00:00`))
  const prescription = { ...press.prescription, warmupSets: 0, restSeconds: 90 }
  const exercise = { ...press, prescription }
  const program = { ...template, items: [{ id: 'ux08-rest-position', exerciseId: exercise.id, prescription }] }
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({ name: 'ux08-rest.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(createBackup({ settings: { theme: 'dark' }, wellness: manualAssistant,
      exercises: [exercise], templates: [program] }))) })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await page.goto('/workouts')
  await page.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
  const guide = page.getByRole('region', { name: 'Тренировочный ассистент' })
  const goal = baseline ? guide.getByRole('button', { name: 'Изменить: Цель по повторениям' })
    : guide.getByRole('group', { name: 'Цель по повторениям' }).locator('b')
  if (!baseline) await expect(readyReps(guide)).toHaveText('8 повторений')
  await guide.getByRole('button', { name: 'Начать подход' }).click()
  await guide.getByRole('button', { name: 'Закончить подход' }).click()
  await guide.getByRole('button', { name: '8 повторений', exact: true }).click()
  const rest = guide.getByRole('region', { name: 'Таймер отдыха' })
  const skip = rest.getByRole('button', { name: 'Пропустить отдых' })
  const previous = guide.getByRole('button', { name: baseline ? 'Предыдущий подход' : 'Управление подходом 1' })
  await expect(skip).toBeVisible()
  await expect(goal).toHaveCount(1)
  await expect(previous).toHaveCount(1)
  await expect(guide.getByRole('region', { name: baseline ? 'Прогноз следующей цели' : 'Результат упражнения' })).toBeVisible()
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await measure(guide.locator('.guide-content'), '.step-counter .data-button, .skip-rest, .previous-set, .rest-controls > button', info, 'rest')
    if (!baseline) {
      await expect(rest.getByRole('group', { name: 'Цель по повторениям' }).locator('b')).toBeVisible()
      const [primary, target, timer] = await Promise.all([skip.boundingBox(),
        rest.locator('.guide-approach-goal').boundingBox(), rest.locator('.guide-approach > .guide-hero').boundingBox()])
      expect(Math.abs(target!.y + target!.height / 2 - timer!.y - timer!.height / 2)).toBeLessThanOrEqual(1)
      expect(Math.abs(target!.x - timer!.x - timer!.width - 8)).toBeLessThanOrEqual(1)
      expect(primary!.height).toBeGreaterThanOrEqual(44)
      const buttons = await rest.locator('.rest-controls > button').evaluateAll(nodes =>
        nodes.map(node => ({ y: node.getBoundingClientRect().y, height: node.getBoundingClientRect().height })))
      expect(buttons).toHaveLength(3)
      for (const button of buttons) {
        expect(button.height).toBeGreaterThanOrEqual(44)
        expect(button.y).toBe(buttons[0]!.y)
      }
    }
  }
  if (baseline) {
    await goal.click()
    const input = guide.getByRole('spinbutton', { name: 'Точное значение: Цель по повторениям' })
    await expect(input).toBeFocused()
    await input.fill('9')
    await input.press('Enter')
    await expect(goal).toContainText('9 повт.')
    await expect(goal).toBeFocused()
  } else {
    await expect(goal).toHaveText('8 повт.')
    await expect(guide.getByRole('button', { name: 'Изменить: Цель по повторениям' })).toHaveCount(0)
  }
  await previous.click()
  const correction = guide.getByRole('region', { name: 'Исправление подхода' })
  await expect(correction).toBeVisible()
  await expect(correction.getByLabel('Фактические повторения')).toHaveValue('8')
  await correction.press('Escape')
  await expect(previous).toBeFocused()
  await expect(rest).toBeVisible()
  if (!baseline) {
    await page.setViewportSize({ width: 320, height: 900 })
    await rest.getByRole('button', { name: 'Точная настройка отдыха' }).click()
    const bounds = (await rest.boundingBox())!
    const controls = await rest.locator('.rest-duration :is(input[type=number], select, button)').evaluateAll(elements =>
      elements.map(element => {
        const { x, y, width, height, right } = element.getBoundingClientRect()
        return { x, y, width, height, right }
      }))
    expect(controls).toHaveLength(5)
    for (const [index, control] of controls.entries()) {
      expect(control.height).toBe(44)
      expect(control.width).toBeGreaterThanOrEqual(44)
      expect(control.right).toBeLessThanOrEqual(bounds.x + bounds.width + 1)
      expect(Math.abs(control.y - controls[0]!.y)).toBeLessThanOrEqual(1)
      if (index > 0) expect(Math.abs(control.x - controls[index - 1]!.right - 8)).toBeLessThanOrEqual(1)
    }
    await rest.getByLabel('Длительность отдыха, с', { exact: true }).fill('90')
    await rest.getByRole('button', { name: 'Сохранить отдых' }).click()
    await expect(rest.getByRole('button', { name: 'Точная настройка отдыха' })).toHaveAttribute('aria-expanded', 'false')
  }
})
