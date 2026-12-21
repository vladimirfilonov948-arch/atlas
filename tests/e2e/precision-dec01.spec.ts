import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createBackup } from '../../src/data/backup'
import { plank, press, template } from '../session-fixtures'
import { plan, profile } from '../training-fixtures'

const today = '2026-12-01'
const longPress = { ...press, prescription: { ...press.prescription, warmupSets: 0 }, name: 'Жим гантелей лёжа на наклонной скамье с контролируемой эксцентрической фазой на каждую руку' }
const program = { ...template, items: [{ ...template.items[0]!, prescription: longPress.prescription }, template.items[1]!], name: 'Общая силовая программа с длинным названием и индивидуальной нагрузкой' }
const baseline = process.env.ATLAS_CAPTURE_BASELINE === '1'
const minimumControl = 44 - 0.01 // Allow subpixel rounding during layout transitions.

async function prepare(page: Page, width: number, theme: 'dark' | 'light') {
  await page.setViewportSize({ width, height: 900 })
  await page.clock.setFixedTime(new Date(today + 'T12:00:00'))
  await page.goto('/settings')
  const cycle = { ...plan, id: 'cycle', name: 'Проверочный цикл', start: '2026-11-30', end: '2026-12-28', overrides: {} }
  const fixture = createBackup({
    settings: { theme }, profile, exercises: [longPress, plank], templates: [program], cycles: [cycle],
    planned: [{ id: 'day', templateId: program.id, date: today, cycleId: cycle.id, status: 'planned', source: 'manual', manual: true }],
  })
  await page.getByLabel('Файл резервной копии').setInputFiles({ name: 'audit.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fixture)) })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
}

async function capture(page: Page, name: string, selectors: string[]) {
  await page.evaluate(async () => { await document.fonts.ready })
  const geometry = await page.evaluate(selectors => {
    const rects = Object.fromEntries(selectors.map(selector => [selector, Array.from(document.querySelectorAll(selector))
      .filter(el => el.checkVisibility() && el.getBoundingClientRect().width > 0).map(el => {
        const { top, bottom, left, right, width, height } = el.getBoundingClientRect()
        const style = getComputedStyle(el)
        return { top: top + scrollY, bottom: bottom + scrollY, left, right, width, height, scrollWidth: el.scrollWidth,
          margin: style.margin, padding: style.padding, gap: style.gap, lineHeight: style.lineHeight,
          minHeight: style.minHeight, rows: style.gridTemplateRows, align: style.alignItems, outline: style.outline,
          text: el.textContent?.trim().slice(0, 100) }
      })]))
    return { route: location.pathname, width: innerWidth, documentWidth: document.documentElement.scrollWidth, rects }
  }, selectors)
  const directory = process.env.ATLAS_PRECISION_EVIDENCE
  if (directory) {
    mkdirSync(directory, { recursive: true })
    writeFileSync(join(directory, name + '.json'), JSON.stringify(geometry, null, 2))
    if ([320, 390, 1440].includes(geometry.width)) {
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.screenshot({ path: join(directory, name + '.png'), fullPage: true, animations: 'disabled' })
    }
  }
  if (!baseline) expect(geometry.documentWidth, name).toBe(geometry.width)
}

async function gap(upper: Locator, lower: Locator) {
  const [a, b] = await Promise.all([upper.boundingBox(), lower.boundingBox()])
  return b!.y - (a!.y + a!.height)
}

async function inside(field: Locator) {
  const [input, label] = await Promise.all([field.boundingBox(), field.locator('..').boundingBox()])
  expect(input!.x + input!.width - label!.x - label!.width).toBeLessThanOrEqual(1)
  expect(input!.height).toBeGreaterThanOrEqual(minimumControl)
}

for (const width of [320, 375, 390, 430, 474, 475, 767, 768, 899, 900, 1024, 1059, 1060, 1280, 1440, 1920]) {
  for (const theme of ['dark', 'light'] as const) {
    test(`геометрия A–C · ${width} · ${theme}`, async ({ page }) => {
      test.setTimeout(90000)
      await prepare(page, width, theme)
      const snap = (name: string, selectors: string[]) => capture(page, `${name}-${width}-${theme}`, selectors)
      await page.goto('/')
      const metrics = page.locator('.assistant-metrics').first()
      await expect(metrics).toBeVisible()
      const current = page.getByRole('region', { name: 'Сегодняшняя тренировка' })
      if (baseline) await page.getByText('Быстрые настройки', { exact: true }).click()
      else await current.getByLabel('Действия с тренировкой').click()
      await snap('A-assistant', ['.atlas-workout-card', '.assistant-metrics', '.assistant-metrics > *', '.assistant-metrics b', '.atlas-card-menu a', 'summary'])
      if (!baseline) {
        const geometry = await metrics.evaluate(row => {
          const cover = row.closest('.day-cover')!
          const box = cover.getBoundingClientRect()
          const style = getComputedStyle(cover)
          const line = row.getBoundingClientRect()
          const cells = [...row.children].map(element => {
            const rect = element.getBoundingClientRect()
            return { left: rect.left, right: rect.right, top: rect.top, width: rect.width,
              overflow: element.scrollWidth - element.clientWidth }
          })
          return { left: line.left - box.left - parseFloat(style.paddingLeft),
            right: box.right - parseFloat(style.paddingRight) - line.right,
            width: line.width, cells }
        })
        expect(Math.abs(geometry.left)).toBeLessThanOrEqual(1)
        expect(geometry.right).toBeGreaterThanOrEqual(-1)
        expect(geometry.width).toBeLessThanOrEqual(441)
        expect(geometry.cells).toHaveLength(3)
        for (const [index, cell] of geometry.cells.entries()) {
          expect(cell.width).toBeGreaterThanOrEqual(minimumControl)
          expect(cell.overflow).toBeLessThanOrEqual(1)
          expect(Math.abs(cell.top - geometry.cells[0]!.top)).toBeLessThanOrEqual(1)
          if (index) expect(cell.left - geometry.cells[index - 1]!.right).toBeCloseTo(4, 0)
        }
        for (const link of ['Расписание', 'Программы и упражнения']) {
          expect((await current.getByRole('link', { name: link, exact: true }).boundingBox())!.height).toBeGreaterThanOrEqual(minimumControl)
        }
        await current.getByLabel('Действия с тренировкой').click()
      }
      await current.getByRole('button', { name: 'Начать тренировку' }).click()
      const guide = page.getByRole('region', { name: 'Тренировочный ассистент' })
      await expect(guide.getByRole('button', { name: 'Начать подход' })).toBeVisible()
      await snap('A-ready', ['.guide-content', '.guide-exercise-heading', '.guide-exercise-heading p', '.live-weight button', '.set-strip', '.guide-primary', '.guide-fields summary'])
      if (!baseline) {
        const [minus, value, plus] = await page.locator('.live-weight button').evaluateAll(elements => elements.map(el => {
          const { x, y, width, height } = el.getBoundingClientRect()
          return { x: x + width / 2, y: y + height / 2, width, height }
        }))
        expect(Math.abs(minus!.y - value!.y)).toBeLessThanOrEqual(1)
        expect(Math.abs(plus!.y - value!.y)).toBeLessThanOrEqual(1)
        expect(minus!.width).toBeGreaterThanOrEqual(minimumControl)
        expect(plus!.height).toBeGreaterThanOrEqual(minimumControl)
      }
      await guide.getByRole('button', { name: 'Начать подход' }).click()
      await expect(guide.getByRole('button', { name: 'Закончить подход' })).toBeVisible()
      if (!baseline) {
        const target = guide.getByRole('group', { name: 'Цель по повторениям', exact: true })
        await expect(target.getByText('Повторы', { exact: true })).toBeVisible()
        await expect(target.locator('b')).toHaveText(/^\d+ повт\.$/)
      }
      await snap('A-running', ['.guide-content', '.guide-exercise-heading p', '.guide-approach > *', '.guide-hero strong', '.set-strip', '.guide-primary', '.guide-fields summary'])

      await prepare(page, width, theme)
      await page.goto('/workouts')
      const card = page.getByRole('article', { name: program.name, exact: true })
      await expect(card).toBeVisible()
      const launch = card.getByText('Другая дата или режим', { exact: true })
      if (await launch.count()) {
        await launch.click()
        if (!baseline) {
          const date = card.getByLabel('Дата тренировки')
          await inside(date)
          expect(await gap(date, card.getByRole('button', { name: 'Начать в выбранную дату', exact: true }))).toBeCloseTo(8, 0)
        }
      }
      await card.getByText('Прогрессия позиций', { exact: true }).click()
      await snap('B-programs', ['.workout-card', '.workout-card summary', '.workout-card input', '.workout-card .data-button'])
      await card.getByRole('button', { name: 'Редактировать', exact: true }).click()
      const order = page.locator('.workout-order-item')
      await expect(order.first()).toContainText('1. ' + longPress.name)
      const parameters = order.first().getByRole('button', { name: 'Параметры', exact: true })
      await parameters.press('Enter')
      if (baseline) {
        await expect(page.locator('.workout-item-editor')).toBeFocused()
        await snap('B-parameters', ['.workout-editor', '.workout-order-item', '.workout-item-editor', '.workout-item-editor > h3', '.workout-item-editor input', '.workout-item-editor summary'])
      } else {
        const dialog = page.getByRole('dialog', { name: longPress.name })
        await expect(dialog).toBeVisible()
        const focused = dialog.locator(':focus')
        await expect(focused).toBeVisible()
        await expect(focused).not.toHaveCSS('outline-style', 'none')
        await page.keyboard.press('Tab')
        await expect(dialog.locator(':focus')).toBeVisible()
        await snap('B-parameters', ['.exercise-dialog', '.exercise-dialog h2', '.exercise-dialog input', '.exercise-dialog summary'])
        await dialog.getByRole('button', { name: 'Отмена', exact: true }).click()
        await expect(parameters).toBeFocused()
      }

      await page.goto('/calendar?date=' + today)
      const day = page.getByRole('region', { name: 'Тренировки на выбранную дату' })
      const add = day.getByRole('button', { name: 'Добавить тренировку' })
      await expect(add).toBeVisible()
      const plannedCard = day.locator('.atlas-workout-card').first()
      if (!baseline) expect(await gap(plannedCard, add)).toBeCloseTo(8, 0)
      const menuTrigger = day.getByLabel('Действия с тренировкой')
      await menuTrigger.click()
      if (!baseline) {
        expect((await menuTrigger.boundingBox())!.height).toBeGreaterThanOrEqual(minimumControl)
        const menu = day.locator('.atlas-card-menu > div')
        const [menuBox, cardBox] = await Promise.all([menu.boundingBox(), plannedCard.boundingBox()])
        expect(Math.abs(menuBox!.x - cardBox!.x)).toBeLessThanOrEqual(1)
        expect(Math.abs(menuBox!.x + menuBox!.width - cardBox!.x - cardBox!.width)).toBeLessThanOrEqual(1)
        const launchAction = plannedCard.getByRole('button', { name: 'Начать тренировку' })
        expect(await gap(menu, launchAction)).toBeGreaterThanOrEqual(7)
        for (const action of [launchAction, add]) {
          const box = (await action.boundingBox())!
          expect(Math.abs(box.x - cardBox!.x)).toBeLessThanOrEqual(1)
          expect(Math.abs(box.width - cardBox!.width)).toBeLessThanOrEqual(1)
          await expect(action).toHaveCSS('justify-content', 'center')
        }
        const editAction = menu.getByRole('button', { name: 'Изменить занятие' })
        for (const action of [editAction, add]) {
          const offset = await action.evaluate(element => {
            const range = document.createRange()
            range.selectNodeContents(element)
            const text = range.getBoundingClientRect()
            const button = element.getBoundingClientRect()
            return Math.abs(text.x + text.width / 2 - button.x - button.width / 2)
          })
          expect(offset).toBeLessThanOrEqual(1)
        }
        expect(await gap(plannedCard, add)).toBeCloseTo(8, 0)
        expect(await gap(page.locator('.calendar-cards'), page.locator('.scenario-library'))).toBeCloseTo(8, 0)
        const week = page.locator('.atlas-calendar-week')
        const help = page.locator('.context-help:not(.context-intro)')
        const [weekBox, helpBox] = await Promise.all([week.boundingBox(), help.boundingBox()])
        expect(Math.abs(weekBox!.height - helpBox!.height)).toBeLessThanOrEqual(1)
      }
      await snap('C-menu', ['.atlas-workout-card', '.atlas-card-menu summary', '.atlas-card-menu > div', '.selected-week > button',
        '[data-widget="week"]', '[data-widget="nutrition"]', '.scenario-library', '.context-help:not(.context-intro)'])
      await day.getByRole('button', { name: 'Изменить занятие' }).click()
      await page.getByText('Состав этого занятия', { exact: true }).click()
      const trigger = page.getByRole('button', { name: 'Параметры · ' + longPress.name, exact: true })
      if (baseline) await page.getByText('Параметры · ' + longPress.name, { exact: true }).click()
      else {
        await trigger.click()
        const dialog = page.getByRole('dialog', { name: longPress.name })
        await expect(dialog.getByLabel('Рабочие подходы', { exact: true })).toBeVisible()
        await dialog.getByRole('button', { name: 'Применить к занятию' }).click()
      }
      await page.getByText('Разминка, кардио и заминка', { exact: true }).click()
      await page.getByRole('button', { name: 'Добавить в разминку' }).click()
      await page.getByLabel('Пункт разминки 1').fill('Подготовка суставов')
      await page.getByRole('button', { name: 'Предпросмотр', exact: true }).click()
      await expect(page.getByRole('region', { name: 'Предварительный просмотр занятия' })).toBeVisible()
      await snap('C-unified-editor', ['.selected-week', '.selected-week form', '.selected-week summary', '.selected-week input',
        '.selected-week select', '.selected-week .data-actions', '.selected-week .workout-stage', '.selected-week fieldset'])
      if (!baseline) {
        await inside(page.getByLabel('Дата занятия'))
        await inside(page.getByLabel('Тренировочная программа'))
        await expect(page.getByText('Дата занятия', { exact: true })).toHaveCSS('text-align', 'center')
        await expect(page.getByText('Тренировочная программа', { exact: true })).toHaveCSS('text-align', 'center')
        const stages = page.locator('.planned-editor-stages > .workout-stage')
        expect(await gap(stages.nth(0), stages.nth(1))).toBeCloseTo(8, 0)
        await trigger.click()
        const dialog = page.getByRole('dialog', { name: longPress.name })
        const workSets = dialog.getByLabel('Рабочие подходы', { exact: true })
        await workSets.fill('5')
        await dialog.getByRole('button', { name: 'Применить к занятию' }).click()
        const composition = page.getByText('Состав этого занятия', { exact: true })
        await composition.click()
        await expect(trigger).toBeHidden()
        await composition.click()
        await trigger.click()
        await expect(workSets).toBeVisible()
        await expect(workSets).toHaveValue('5')
      }
    })
  }
}

test('стартовые веса отделены от прогрессии, номера позиций остаются последовательными', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 })
  const { baseWeight: _weight, ...unweighted } = longPress.prescription as Extract<typeof press.prescription, { baseWeight: number }>
  const pending = { id: 'pending', order: 1, exerciseId: longPress.id, prescription: unweighted }
  const weightsProgram = { ...program, items: [template.items[1]!], pendingWeights: [pending] }
  await page.goto('/settings')
  await page.getByLabel('Файл резервной копии').setInputFiles({ name: 'weights.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(createBackup({
      settings: { theme: 'dark' }, exercises: [longPress, plank], templates: [weightsProgram],
    }))) })
  await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
  await expect(page.getByText(/Данные импортированы/)).toBeVisible()
  await page.goto('/workouts')
  const card = page.getByRole('article', { name: program.name, exact: true })
  await card.getByText('Состав шаблона', { exact: true }).click()
  await card.getByText('Прогрессия позиций', { exact: true }).click()
  await card.getByRole('button', { name: 'Указать стартовые веса' }).click()
  await capture(page, 'B-weights-320-dark', ['.workout-facts li', '.plan-position-list li', '.workout-card .workout-disclosure', '.starter-weights', '.starter-weights summary'])
  if (!baseline) {
    await expect(card.locator('.plan-position-list .plan-position-tile > span > strong')).toHaveText([/^1\. Планка/, /^2\. Жим/])
    expect(await gap(card.locator('.workout-disclosure').last(), card.locator('.starter-weights'))).toBeCloseTo(8, 0)
  }
})
