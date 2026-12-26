import { test, expect } from '@playwright/test'
import type { Locator } from '@playwright/test'
import { appendFileSync, mkdirSync } from 'node:fs'
import { createBackup } from '../src/data/backup'
import { fixture, lightWeekWeight, at, exercises, longExercise, program } from './fixture'

const output = process.env.ATLAS_AUDIT_EVIDENCE ?? 'audit-results/evidence'
mkdirSync(output, { recursive: true })
const report = (entry: object) => appendFileSync(`${output}/design-hotfix.jsonl`, JSON.stringify(entry) + '\n')

async function openAdvancedSettings(editor: Locator) {
  const summary = editor.getByText('Расширенные настройки', { exact: true })
  await summary.click()
  return summary.locator('..').locator(':scope > .prescription-options')
}

for (const [width, theme] of [[320, 'light'], [390, 'light'], [390, 'dark'], [1440, 'light'], [1440, 'dark']] as const) {
  test(`D151 · редактор, матрица и возврат · ${width} · ${theme}`, async ({ page }) => {
    test.setTimeout(65_000)
    await page.setViewportSize({ width, height: width < 500 ? 844 : 960 })
    await page.clock.setFixedTime(at)
    await page.goto('/settings')
    const { data } = fixture(4, theme, 1)
    const widgets = [{ id: 'strength', hidden: false }, { id: 'adaptation', hidden: false }]
    const backup = createBackup({ ...data, settings: { ...data.settings,
      cardLayouts: { dashboard: { desktop: widgets, mobile: widgets } } } })
    await page.getByLabel('Файл резервной копии').setInputFiles({ name: 'hotfix.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(backup)) })
    await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
    await expect(page.getByText(/Данные импортированы/)).toBeVisible()
    await page.goto('/')
    const current = page.getByRole('region', { name: 'Сегодняшняя тренировка' })
    await current.getByRole('button', { name: 'Состав тренировки', exact: true }).click()
    const composition = current.locator('.atlas-plan-preview')
    const warmup = composition.getByRole('button', { name: /Разминка · Развести плечи/ })
    const plan = page.getByRole('dialog', { name: 'Редактор планового занятия', exact: true })
    await warmup.click()
    await expect(plan.getByLabel('Пункт разминки 1')).toBeVisible()
    await expect(plan.getByLabel('Активность', { exact: true })).toBeVisible()
    await expect(plan.getByLabel('Пункт заминки 1')).toBeVisible()
    // Opening via a stage must preserve the same effective load as opening from the day card.
    await plan.getByText('Состав этого занятия', { exact: true }).click()
    await plan.getByRole('button', { name: 'Параметры · ' + longExercise, exact: true }).click()
    const fromStage = page.getByRole('dialog', { name: longExercise, exact: true })
    await expect(fromStage.getByLabel('Базовый рабочий вес', { exact: true })).toHaveValue(String(lightWeekWeight))
    await fromStage.getByRole('button', { name: 'Отмена', exact: true }).click()
    await plan.getByRole('button', { name: 'Отмена', exact: true }).click()
    await expect(warmup).toBeFocused()
    for (const [label, field] of [['Кардио · Дорожка', 'Активность'], ['Заминка · Растяжка', 'Пункт заминки 1']]) {
      await composition.getByRole('button', { name: new RegExp(label!) }).click()
      await expect(plan.getByLabel(field!, { exact: true })).toBeVisible()
      await plan.getByRole('button', { name: 'Отмена', exact: true }).click()
    }

    await current.getByLabel('Действия с тренировкой').click()
    await current.getByRole('button', { name: 'Изменить занятие', exact: true }).click()
    const footer = plan.locator('[data-compact-plan-actions]')
    await expect(footer.getByRole('button')).toHaveCount(3)
    const boxes = await plan.evaluate(dialog => {
      const date = dialog.querySelector('input[type=date]')!.getBoundingClientRect()
      const template = dialog.querySelector('select')!.getBoundingClientRect()
      const controls = Array.from(dialog.querySelectorAll('[data-compact-plan-actions] button'), node => node.getBoundingClientRect())
      const field = dialog.querySelector('input[type=date]')!.closest('.atlas-field')!.getBoundingClientRect()
      const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth
      return { dateWidth: date.width, templateWidth: template.width, dateLeftDelta: date.left - field.left,
        dateRightDelta: field.right - date.right, controls: controls.map(({ height, top }) => ({ height, top })), overflow }
    })
    expect(Math.abs(boxes.dateWidth - boxes.templateWidth)).toBeLessThanOrEqual(1)
    expect(Math.abs(boxes.dateLeftDelta)).toBeLessThanOrEqual(1)
    expect(Math.abs(boxes.dateRightDelta)).toBeLessThanOrEqual(1)
    expect(boxes.controls.every(({ height, top }) => height >= 44 && Math.abs(top - boxes.controls[0]!.top) <= 1)).toBe(true)
    expect(boxes.overflow).toBe(0)
    await page.screenshot({ path: `${output}/d151-plan-${width}-${theme}.png`, animations: 'disabled' })
    report({ id: 'D151-03/05', width, theme, boxes })

    await plan.getByText('Разминка, кардио и заминка', { exact: true }).click()
    const expandedFooter = await footer.boundingBox()
    expect(expandedFooter!.y + expandedFooter!.height).toBeLessThanOrEqual(page.viewportSize()!.height)
    await page.screenshot({ path: `${output}/d151-plan-expanded-${width}-${theme}.png`, animations: 'disabled' })
    await plan.getByLabel('Пункт разминки 1').fill('Черновик разминки')
    await plan.getByText('Состав этого занятия', { exact: true }).click()
    await plan.getByRole('button', { name: 'Параметры · ' + longExercise, exact: true }).click()
    const position = page.getByRole('dialog', { name: longExercise, exact: true })
    await position.getByLabel('Базовый рабочий вес', { exact: true }).fill('42')
    await position.getByRole('button', { name: 'Применить к занятию', exact: true }).click()
    await expect(position).toBeHidden()
    await expect(plan.getByLabel('Пункт разминки 1')).toHaveValue('Черновик разминки')
    await plan.getByRole('button', { name: 'Отмена', exact: true }).click()
    await page.getByRole('button', { name: 'Уйти без сохранения', exact: true }).click()
    await expect(plan).toBeHidden()

    const matrix = composition.getByRole('button', { name: longExercise, exact: true })
    const load = composition.getByRole('button', { name: new RegExp('^Нагрузка · ' + longExercise) })
    await expect(load).toBeVisible()
    const initial = await load.innerText()
    // Tapping the metric opens its dedicated editor. The exercise name opens all parameters.
    const displayedWeight = lightWeekWeight.toLocaleString('ru-RU')
    await expect(load).toContainText(displayedWeight)
    await load.click()
    await expect(position.locator('.day-input input')).toHaveValue(displayedWeight)
    await position.getByRole('button', { name: 'Отмена', exact: true }).click()
    await expect(load).toBeFocused()
    await matrix.click()
    const weight = position.getByLabel('Базовый рабочий вес', { exact: true })
    await expect(weight).toHaveValue(String(lightWeekWeight))
    await page.screenshot({ path: `${output}/d151-position-closed-${width}-${theme}.png`, animations: 'disabled' })
    await weight.fill('44.375')
    const advanced = await openAdvancedSettings(position)
    const warmups = advanced.getByLabel('Разминочные подходы', { exact: true })
    const initialWarmups = await warmups.inputValue()
    await warmups.fill('2')
    const advancedBoxes = await advanced.evaluate((grid) => {
      const bounds = grid.getBoundingClientRect()
      const fields = Array.from(grid.querySelectorAll('input:not([type=hidden]), select'), (node) => {
        const cell = node.closest('.atlas-field, .prescription-row')!
        const box = cell.getBoundingClientRect()
        const field = node.getBoundingClientRect()
        const label = cell.querySelector(':scope > label, :scope > span')!.getBoundingClientRect()
        return { name: (node as HTMLInputElement).name, left: field.left, right: field.right, height: field.height,
          top: field.top, bottom: field.bottom, width: field.width, rowLeft: box.left, rowRight: box.right,
          labelRight: label.right, labelBottom: label.bottom }
      })
      return { width: bounds.width, fields, right: bounds.right, overflow: grid.scrollWidth - grid.clientWidth }
    })
    expect(advancedBoxes.fields.every(field => field.height >= 44 && Math.abs(field.right - advancedBoxes.right) <= 1)).toBe(true)
    const numeric = advancedBoxes.fields.filter(field => field.name !== 'progression')
    expect(numeric.length).toBeGreaterThan(4)
    for (const field of numeric) {
      expect(field.labelRight).toBeLessThanOrEqual(field.left - 1)
      expect(Math.abs(field.left - numeric[0]!.left)).toBeLessThanOrEqual(1)
    }
    for (let i = 1; i < advancedBoxes.fields.length; i++) {
      expect(advancedBoxes.fields[i]!.top - advancedBoxes.fields[i - 1]!.bottom).toBeGreaterThanOrEqual(3)
    }
    expect(advancedBoxes.overflow).toBe(0)
    report({ id: 'advanced-matrix', width, theme, advancedBoxes })
    await advanced.evaluate((node) => node.scrollIntoView({ block: 'center' }))
    await page.screenshot({ path: `${output}/d151-advanced-${width}-${theme}.png`, animations: 'disabled' })
    await warmups.fill(initialWarmups)
    const actions = position.locator('[data-position-navigation]')
    const positionBoxes = await actions.evaluate(node => {
      const [save, back] = Array.from(node.querySelectorAll('button'), button => button.getBoundingClientRect())
      return { heights: [save!.height, back!.height], topDelta: Math.abs(save!.top - back!.top),
        bottom: Math.max(save!.bottom, back!.bottom), viewportHeight: window.innerHeight }
    })
    expect(positionBoxes.heights[0]).toBeGreaterThanOrEqual(44)
    expect(positionBoxes.heights[0]).toBeCloseTo(positionBoxes.heights[1]!, 0)
    expect(positionBoxes.topDelta).toBeLessThanOrEqual(1)
    expect(positionBoxes.bottom).toBeLessThanOrEqual(positionBoxes.viewportHeight)
    await page.screenshot({ path: `${output}/d151-position-${width}-${theme}.png`, animations: 'disabled' })
    await position.getByRole('button', { name: /^Сохранить/ }).click()
    await expect(position).toBeHidden()
    await expect(plan).toBeHidden()
    await expect(composition.getByRole('status')).toHaveText('Параметры упражнения сохранены.')
    await expect(matrix).toBeFocused()
    expect(await load.innerText()).not.toBe(initial)
    await matrix.scrollIntoViewIfNeeded()
    await page.screenshot({ path: `${output}/d151-return-${width}-${theme}.png`, animations: 'disabled' })
    await matrix.click()
    await expect(weight).toHaveValue('44.375')
    await position.getByRole('button', { name: 'Назад', exact: true }).click()
    await expect(matrix).toBeFocused()
    report({ id: 'D151-04/06/09', width, theme, positionBoxes, initial, applied: await load.innerText(), saved: 44.375 })

    await page.goto('/workouts')
    const template = page.getByRole('article', { name: program.name, exact: true })
    await template.getByText('Состав шаблона', { exact: true }).click()
    const templatePosition = template.getByRole('button', { name: '1. ' + longExercise, exact: true })
    await templatePosition.locator('.plan-position-metrics').click()
    await expect(position.getByText('Параметры позиции в шаблоне', { exact: true })).toBeVisible()
    const templateAdvanced = await openAdvancedSettings(position)
    await expect(templateAdvanced.getByLabel('Способ учёта веса')).toBeVisible()
    await position.getByRole('button', { name: 'Отмена', exact: true }).click()
    await expect(templatePosition).toBeFocused()

    for (const [index, proof] of [[3, 'Целевой RIR'], [4, 'Шаг увеличения времени, с']] as const) {
      const name = exercises[index]!.name
      await template.getByRole('button', { name: `${index + 1}. ${name}`, exact: true }).click()
      const editor = page.getByRole('dialog', { name, exact: true })
      const options = await openAdvancedSettings(editor)
      await expect(options.getByLabel(proof, { exact: true })).toBeVisible()
      await expect(editor.getByLabel('Единица веса')).toHaveCount(0)
      expect(await options.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
      await editor.getByRole('button', { name: 'Отмена', exact: true }).click()
    }

    await page.goto('/dashboard')
    const strength = page.locator('[data-widget=strength]')
    await strength.getByText('Силовой прогресс', { exact: true }).click()
    const reading = strength.locator('.dashboard-reading')
    await expect(reading).toContainText('95 с')
    await expect(reading).toContainText('К прошлому сопоставимому занятию')
    await reading.scrollIntoViewIfNeeded()
    await page.screenshot({ path: `${output}/d151-strength-${width}-${theme}.png`, animations: 'disabled' })
    await expect(reading.getByRole('link', { name: /^Паспорт · / })).toHaveAttribute('href', /^\/workouts\/exercises\//)
    await expect(page.getByRole('link', { name: 'Аналитика и прогнозы' })).toHaveAttribute('href', '/analytics')
    await expect(strength.getByRole('link', { name: 'Открыть аналитику' })).toHaveCount(0)
  })
}
