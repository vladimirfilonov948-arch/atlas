import { expect, test } from '@playwright/test'

test('08 · руководство открывается по главе, ищет и печатает все главы без сети', async ({ context, page }) => {
  await page.setViewportSize({ width: 320, height: 900 })
  await page.goto('/settings')
  await expect(page.getByText('Готов к работе без интернета', { exact: true })).toBeVisible()
  await context.setOffline(true)
  await page.goto('/settings?guide=session')
  await expect(page.getByRole('heading', { name: 'Во время тренировки', exact: true })).toBeVisible()
  await page.getByLabel('Поиск по руководству').fill('словарь')
  await expect(page.getByRole('heading', { name: 'Словарь', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Во время тренировки', exact: true })).toHaveCount(0)
  await page.getByLabel('Поиск по руководству').fill('')
  await page.getByRole('combobox', { name: 'Глава', exact: true }).selectOption('oracle')
  await expect(page).toHaveURL(/guide=oracle/)
  await expect(page.getByRole('heading', { name: 'Прогноз следующей цели', exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)

  await page.emulateMedia({ media: 'print' })
  await expect(page.getByRole('heading', { name: 'Во время тренировки', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Словарь', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Печать / PDF' })).toHaveCount(0)
})

test('08 · готовые программы сохраняют ширину карточек и управление с компьютера', async ({ page }) => {
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/workouts?view=ready')
    const catalog = page.getByRole('region', { name: 'Каталог готовых программ' })
    await expect(catalog.getByRole('article')).toHaveCount(6)
    const geometry = await catalog.evaluate(node => ({
      pageWidth: document.documentElement.scrollWidth,
      overflow: node.scrollWidth - node.clientWidth,
      cards: Array.from(node.querySelectorAll('article'), card => {
        const { x, right, y, width, height } = card.getBoundingClientRect()
        const heading = card.querySelector('h3')!
        return { x, right, y, width, height, headingWrap: getComputedStyle(heading).overflowWrap }
      }),
    }))
    expect(geometry.pageWidth).toBe(width)
    expect(geometry.overflow).toBeGreaterThan(0)
    for (const [index, card] of geometry.cards.entries()) {
      expect(card.width).toBeGreaterThanOrEqual(240)
      expect(Math.abs(card.height - geometry.cards[0]!.height)).toBeLessThanOrEqual(1)
      expect(Math.abs(card.y - geometry.cards[0]!.y)).toBeLessThanOrEqual(1)
      if (index > 0) expect(Math.abs(card.x - geometry.cards[index - 1]!.right - 8)).toBeLessThanOrEqual(1)
      expect(card.headingWrap).toBe('normal')
    }
    await page.getByRole('button', { name: 'Прокрутить вправо' }).click()
    await expect.poll(() => catalog.evaluate(node => node.scrollLeft)).toBeGreaterThan(0)
    const row = page.locator('.context-help-actions')
    const pick = row.getByRole('link', { name: 'Подобрать программу и расписание' })
    const help = row.getByRole('button', { name: 'Подсказки', exact: true })
    const [left, right, track] = await Promise.all([pick.boundingBox(), help.boundingBox(), catalog.boundingBox()])
    expect(Math.abs(left!.y - right!.y)).toBeLessThanOrEqual(1)
    expect(Math.abs(left!.width - right!.width)).toBeLessThanOrEqual(1)
    expect(Math.abs(right!.x - left!.x - left!.width - 8)).toBeLessThanOrEqual(1)
    expect(left!.height).toBe(right!.height)
    expect(right!.height).toBeGreaterThanOrEqual(44)
    expect(Math.abs(left!.y - track!.y - track!.height - 8)).toBeLessThanOrEqual(1)
    await help.click()
    await expect(page.getByRole('link', { name: 'Открыть руководство', exact: true })).toBeVisible()
    await expect(help).toHaveAttribute('aria-expanded', 'true')
  }
})

test('08 · подсказки компактны, переключатели оформления образуют матрицу', async ({ page }) => {
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/settings')
    const intro = page.locator('.context-intro')
    await expect(intro.locator('.context-tip > p')).toHaveCSS('font-size', '11px')
    expect((await intro.getByRole('button', { name: 'Закрыть подсказку' }).boundingBox())!.height).toBeGreaterThanOrEqual(44)
    const themes = page.locator('.theme-options')
    const cells = await themes.locator('.theme-option').evaluateAll(elements =>
      elements.map(element => {
        const { x, y, width, height, bottom, right } = element.getBoundingClientRect()
        return { x, y, width, height, bottom, right }
      }))
    expect(cells).toHaveLength(4)
    for (const cell of cells) {
      expect(Math.abs(cell.width - cells[0]!.width)).toBeLessThanOrEqual(1)
      expect(cell.height).toBe(cells[0]!.height)
      expect(cell.height).toBeGreaterThanOrEqual(44)
    }
    const [system, light, dark, reset] = cells
    expect(Math.abs(system!.y - light!.y)).toBeLessThanOrEqual(1)
    expect(Math.abs(dark!.y - reset!.y)).toBeLessThanOrEqual(1)
    expect(Math.abs(dark!.y - system!.bottom - 8)).toBeLessThanOrEqual(1)
    expect(Math.abs(light!.x - system!.right - 8)).toBeLessThanOrEqual(1)
    await expect(themes.getByRole('button', { name: 'Сбросить оформление' })).toBeDisabled()
    const darkOption = themes.getByRole('radio', { name: 'Тёмная', exact: true })
    await darkOption.click()
    await expect(darkOption).toBeChecked()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await themes.getByRole('button', { name: 'Сбросить оформление' }).click()
    await expect(themes.getByRole('radio', { name: 'Как в системе', exact: true })).toBeChecked()
  }
})
