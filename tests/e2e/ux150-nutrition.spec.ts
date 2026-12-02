import { writeFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import type { Locator, Page, TestInfo } from '@playwright/test'
import { createBackup } from '../../src/data/backup'
import { defaultNutrition } from '../../src/domain/nutrition'
import { wellnessDefaults } from '../../src/domain/wellness'
import { profile } from '../training-fixtures'

const date = '2026-12-01'
const baseline = process.env.ATLAS_CAPTURE_BASELINE === '1'

async function record(page: Page, selector: Locator, info: TestInfo, name: string) {
  const box = await selector.evaluate(async (panel) => {
    await document.fonts.ready
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const rect = (element: Element) => {
      const { x, y, width, height, right, bottom } = element.getBoundingClientRect()
      const style = getComputedStyle(element)
      return { x, y: y + scrollY, width, height, right, bottom: bottom + scrollY, margin: style.margin, padding: style.padding,
        gap: style.gap, align: style.alignItems, justify: style.justifyContent, textAlign: style.textAlign,
        fontFamily: style.fontFamily, fontSize: style.fontSize, fontWeight: style.fontWeight, lineHeight: style.lineHeight }
    }
    const controls = [...panel.querySelectorAll('button, input:not([type=hidden]), select, summary')].filter(el => el.checkVisibility())
    const summary = panel.querySelector('summary')
    const text = summary && [...summary.childNodes].find((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim())
    const labelBounds = text && text.textContent ? (() => {
      const range = document.createRange()
      range.setStart(text, text.textContent.search(/\S/))
      range.setEnd(text, text.textContent.trimEnd().length)
      const { x, y, width, height } = range.getBoundingClientRect()
      return { x, y: y + scrollY, width, height, lineCount: range.getClientRects().length }
    })() : undefined
    return { route: location.pathname, width: innerWidth, doc: document.documentElement.scrollWidth, labelBounds,
      panel: rect(panel), children: [...panel.children].filter(el => el.checkVisibility()).map(rect),
      controls: controls.map(element => ({ ...rect(element), label: element.getAttribute('aria-label') || element.textContent?.trim() })) }
  })
  const width = box.width
  await writeFile(info.outputPath(`ux150-u07-${name}-${width}.json`), JSON.stringify(box, null, 2))
  if (width === 390 || width === 1440) {
    await selector.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath(`ux150-u07-${name}-${width}.png`), animations: 'disabled' })
  }
  if (!baseline) expect(box.doc, name).toBe(width)
  return box
}

for (const theme of ['light', 'dark'] as const) {
  test('U07: питание, вложенные редакторы и настройки · ' + theme, async ({ page }, info) => {
    test.setTimeout(60_000)
    await page.setViewportSize({ width: 390, height: 900 })
    await page.clock.setFixedTime(new Date(date + 'T12:00:00'))
    await page.goto('/settings')
    const fixture = createBackup({
      settings: { theme }, profile, nutrition: { ...defaultNutrition, mode: 'manual', manualMaintenance: 3000 },
      wellness: { ...wellnessDefaults, water: true, calories: true, electrolytes: true },
      waterLog: [{ id: 'ux-water', date, ml: 750, createdAt: Date.now() }],
      caloriesLog: [{ date, kcal: 1600, protein: 78, fat: 45, carbs: 20, complete: false }],
    })
    await page.getByLabel('Файл резервной копии').setInputFiles({ name: 'nutrition.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(fixture)) })
    await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
    await expect(page.getByText(/Данные импортированы/)).toBeVisible()
    await page.goto('/nutrition')
    const toolbar = page.locator('.nutrition-toolbar')
    const water = page.getByRole('region', { name: 'Чистая вода' })
    const intake = page.getByRole('region', { name: 'Записанные калории' })
    const options = page.getByRole('button', { name: 'Настройки питания' })
    const settings = page.getByRole('region', { name: 'Настройки питания' })
    const history = page.getByText('История питьевой воды и калорий', { exact: true })
    const log = baseline ? water.getByText('Записи воды за день', { exact: true }) : history
    const entries = page.getByRole('region', { name: 'Порции за выбранную дату', exact: true })
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      const footer = [
        page.locator('.intake-settings').filter({ hasText: 'Настройки учёта воды и калорий' }),
        page.locator('.intake-settings').filter({ hasText: 'История питьевой воды и калорий' }),
        page.locator('.nutrition-toolbar ~ .context-help:not(.context-intro)'),
      ]
      const sizes = []
      for (const [index, panel] of footer.entries()) sizes.push(await record(page, panel, info, 'footer-' + index))
      if (!baseline) {
        expect(sizes.map(({ panel }) => panel.height)).toEqual([54, 54, 54])
        const [reference] = sizes[0]!.controls
        const referenceText = sizes[0]!.labelBounds!
        for (const [index, { panel, controls, labelBounds }] of sizes.entries()) {
          if (index) expect(Math.abs(panel.y - sizes[index - 1]!.panel.bottom - 8)).toBeLessThanOrEqual(1)
          const [heading] = controls
          expect(heading).toMatchObject({
            fontFamily: reference!.fontFamily, fontSize: '14px', fontWeight: '750', lineHeight: '20px', height: 44,
          })
          expect(labelBounds!.lineCount).toBe(1)
          expect(labelBounds!.height).toBe(referenceText.height)
          expect(labelBounds!.y - panel.y).toBeCloseTo(referenceText.y - sizes[0]!.panel.y, 1)
          expect(Math.abs(labelBounds!.x + labelBounds!.width / 2 - panel.x - panel.width / 2)).toBeLessThanOrEqual(1)
          expect(Math.abs(labelBounds!.y + labelBounds!.height / 2 - panel.y - panel.height / 2)).toBeLessThanOrEqual(1)
        }
      }
    }
    await page.setViewportSize({ width: 390, height: 900 })
    const help = page.locator('.nutrition-toolbar ~ .context-help:not(.context-intro)')
    const helpTrigger = help.getByText('Подсказки', { exact: true })
    await helpTrigger.press('Enter')
    await expect(help.locator(':scope > details')).toHaveAttribute('open', '')
    await record(page, help, info, 'help-open')
    await helpTrigger.press('Enter')
    await expect(help.locator(':scope > details')).not.toHaveAttribute('open', '')

    await options.click()
    await settings.getByText('Расширенные настройки', { exact: true }).click()
    await log.click()
    await (baseline ? water : entries).getByRole('button', { name: 'Изменить', exact: true }).click()
    if (baseline) await expect(water.getByLabel('Количество воды, мл')).toHaveValue('750')
    else {
      const edit = page.getByRole('dialog', { name: 'Изменить порцию', exact: true })
      await expect(edit.getByLabel('Количество воды, мл')).toHaveValue('750')
      await record(page, edit, info, 'water-edit')
      await edit.getByRole('button', { name: 'Отмена' }).click()
      const trigger = water.getByRole('button', { name: 'Добавить воду вручную' })
      await trigger.press('Enter')
      const exact = page.getByRole('dialog', { name: 'Добавить воду', exact: true })
      const amount = exact.getByLabel('Количество воды, мл')
      await expect(amount).toBeFocused()
      await amount.fill('125')
      await record(page, exact, info, 'water-exact')
      await exact.getByRole('button', { name: 'Добавить', exact: true }).click()
      await expect(exact).toBeHidden()
      await expect(water.locator('.intake-value')).toContainText('0,875')
      await expect(water.getByText('Записи воды за день', { exact: true })).toHaveCount(0)
      await expect(entries.locator('.water-entries-list .log-row')).toHaveCount(2)
    }
    await page.getByText('Настройки учёта воды и калорий', { exact: true }).click()
    if (baseline) await history.click()
    const dayToggle = page.getByText('Ориентиры и предпросмотр дня', { exact: true })
    await dayToggle.click()
    await page.getByText('Как это рассчитано', { exact: true }).click()
    const preview = page.getByRole('group', { name: 'Предварительный просмотр' })

    for (const width of [320, 375, 390, 430, 474, 475, 768, 900, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 })
      const bar = await record(page, toolbar, info, 'toolbar')
      const waterBox = await record(page, water, info, 'water')
      if (!baseline) {
        // The mobile and desktop compositions remember their disclosures separately.
        if (!await preview.isVisible()) await dayToggle.press('Enter')
        await expect(preview.getByRole('button')).toHaveCount(2)
        const [training, rest] = await preview.getByRole('button').evaluateAll(buttons =>
          buttons.map(button => button.getBoundingClientRect().toJSON()))
        expect(Math.abs(rest.left - training.right - 8)).toBeLessThanOrEqual(1)
        expect(Math.abs(rest.width - training.width)).toBeLessThanOrEqual(1)
        expect(Math.abs(rest.top - training.top)).toBeLessThanOrEqual(1)
        expect(Math.abs(rest.bottom - training.bottom)).toBeLessThanOrEqual(1)
        expect(Math.min(training.height, rest.height)).toBeGreaterThanOrEqual(44)
        const [dateBox, action] = bar.controls
        const gap = width < 475 ? action!.y - dateBox!.bottom : action!.x - dateBox!.right
        expect(Math.abs(gap - 8)).toBeLessThanOrEqual(1)
        const portions = waterBox.controls.filter(({ label }) => /^\+\d+ мл$/.test(label ?? ''))
        expect(portions).toHaveLength(2)
        expect(Math.abs(portions[0]!.x + portions[1]!.right - waterBox.panel.x - waterBox.panel.right)).toBeLessThanOrEqual(1)
        expect(portions[0]!.y).toBeCloseTo(portions[1]!.y, 1)
        expect(Math.abs(portions[1]!.x - portions[0]!.right - 8)).toBeLessThanOrEqual(1)
        expect(portions.every(({ width, height }) => width >= 44 && height >= 44)).toBe(true)
        const logGap = await entries.locator('.water-entries-list').evaluate(list => {
          const [first, second] = [...list.children].map(element => element.getBoundingClientRect())
          return second!.top - first!.bottom
        })
        expect(Math.abs(logGap - 8)).toBeLessThanOrEqual(1)
        const portionsWidth = portions.map(({ width }) => width)
        expect(Math.max(...portionsWidth) - Math.min(...portionsWidth)).toBeLessThanOrEqual(1)
        const corrections = await record(page, entries, info, 'water-history')
        const correction = corrections.controls.filter(({ label }) => /^−\d+ мл$/.test(label ?? '') || label === 'Отменить последнюю порцию')
        expect(Math.abs(correction[0]!.x + correction[1]!.right - corrections.panel.x - corrections.panel.right)).toBeLessThanOrEqual(1)
        expect(Math.abs(correction[1]!.x - correction[0]!.right - 8)).toBeLessThanOrEqual(1)
      }
    }

    await page.setViewportSize({ width: 390, height: 900 })
    await record(page, settings, info, 'settings')
    await settings.getByRole('button', { name: 'Сбросить настройки' }).click()
    const reset = page.getByRole('dialog', { name: 'Сбросить настройки питания?' })
    await record(page, reset, info, 'reset')
    await reset.getByRole('button', { name: 'Отмена' }).click()
    for (const title of ['Калории', 'Белки', 'Жиры', 'Углеводы']) {
      const trigger = intake.getByRole('button', { name: new RegExp('^Изменить: ' + title) })
      await trigger.press('Enter')
      const exact = intake.locator('.counter-editor')
      const data = await record(page, exact, info, 'точно-' + title)
      if (!baseline) {
        const [input, save, cancel] = data.controls
        expect(Math.abs(save!.y - input!.bottom - 8)).toBeLessThanOrEqual(1)
        expect(Math.abs(cancel!.x - save!.right - 8)).toBeLessThanOrEqual(1)
        expect(input!.textAlign).toBe('center')
      }
      await exact.getByRole('button', { name: 'Отмена' }).click()
      await expect(trigger).toBeFocused()
    }
    const totals = intake.getByRole('button', { name: 'Внести итоги' })
    await totals.click()
    await intake.getByText('Очистить показатель').click()
    const panel = intake.locator('form.atlas-form')
    const totalsData = await record(page, panel, info, 'totals')
    if (!baseline) {
      const options = totalsData.controls.filter(({ label }) => ['Калории', 'Белки', 'Жиры', 'Углеводы'].includes(label ?? ''))
      expect(options).toHaveLength(4)
      expect(Math.abs(options[1]!.x - options[0]!.right - 8)).toBeLessThanOrEqual(1)
      expect(Math.abs(options[2]!.y - options[0]!.bottom - 8)).toBeLessThanOrEqual(1)
      expect(options.every(({ height }) => height >= 43.99)).toBe(true)
    }
    await intake.getByLabel('Операция').selectOption('add')
    await record(page, panel, info, 'totals-add')
    await intake.getByRole('button', { name: 'Удалить дневную запись' }).click()
    const remove = page.getByRole('dialog', { name: 'Удалить запись?' })
    await record(page, remove, info, 'remove')
    await remove.getByRole('button', { name: 'Отмена' }).click()
    await totals.click()
    await page.getByLabel('Дата рекомендаций').fill('2026-12-02')
    await expect(water.getByRole('button', { name: baseline ? '+200 мл' : '+250 мл', exact: true })).toBeDisabled()
    if (!baseline) await expect(water.getByRole('button', { name: 'Добавить воду вручную' })).toBeDisabled()
    await expect(intake.getByRole('button', { name: /^Изменить: Белки/ })).toBeDisabled()
    await record(page, toolbar, info, 'toolbar-future')
  })
}
