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
  for (const width of [320, 1440]) {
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
  }
})
