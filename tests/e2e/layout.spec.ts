import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

const routes = [
  ['/', 'Ассистент'],
  ['/dashboard', 'Дашборд'],
  ['/calendar', 'Календарь'],
  ['/workouts', 'Тренировки'],
  ['/nutrition', 'Питание'],
  ['/measurements', 'Замеры'],
  ['/analytics', 'Аналитика'],
  ['/settings', 'Настройки'],
] as const

async function checkLayout(page: Page, width: number, mobile: boolean) {
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme })

    for (const [path, title] of routes) {
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      await expect(page.locator(mobile ? '.mobile-nav' : '.sidebar')).toBeVisible()
      await expect(page.locator(mobile ? '.sidebar' : '.mobile-nav')).toBeHidden()
      await page.evaluate(() => document.fonts.ready)
      const overflow = await page.evaluate(() => {
        const root = document.documentElement
        const clipped = [...document.querySelectorAll('main h1, main h3, main p, .mobile-link')]
          .filter((item) => item.clientWidth > 0 && item.scrollWidth > item.clientWidth + 1)
          .map((item) => item.textContent)
        return { viewport: root.clientWidth, document: root.scrollWidth, clipped }
      })
      expect(overflow, `${path} · ${theme} · ${width}px`).toEqual({
        viewport: width,
        document: width,
        clipped: [],
      })

      if (path === '/dashboard' && mobile) {
        const card = page.getByRole('link', { name: 'Посмотреть календарь', exact: true })
        await card.scrollIntoViewIfNeeded()
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
        const cardBounds = await card.boundingBox()
        const navBounds = await page.locator('.mobile-nav').boundingBox()
        expect(cardBounds).not.toBeNull()
        expect(navBounds).not.toBeNull()
        expect((cardBounds?.y ?? 0) + (cardBounds?.height ?? 0)).toBeLessThan(navBounds?.y ?? 0)
      }
    }
  }
}

test.describe('Мобильная компоновка', () => {
  test.use({ isMobile: true, hasTouch: true, deviceScaleFactor: 2 })

  for (const [width, height] of [[320, 568], [375, 667], [390, 844], [430, 932]] as const) {
    test(`${width}px · восемь маршрутов в двух темах`, async ({ page }) => {
      await page.setViewportSize({ width, height })
      await checkLayout(page, width, true)
    })
  }

  test('календарь на 320 px сохраняет семь колонок и области нажатия', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 })
    await page.goto('/calendar')
    for (const name of ['Предыдущий месяц', 'Следующий месяц']) {
      const arrow = await page.getByRole('button', { name }).boundingBox()
      expect(arrow?.width).toBeGreaterThanOrEqual(44)
      expect(arrow?.height).toBeGreaterThanOrEqual(44)
    }
    const days = await page.locator('.calendar-day').evaluateAll((buttons) =>
      buttons.map((button) => ({ top: button.getBoundingClientRect().top, height: button.getBoundingClientRect().height })))
    expect(days.filter(({ top }) => top === days[0]?.top)).toHaveLength(7)
    expect(Math.min(...days.map(({ height }) => height))).toBeGreaterThanOrEqual(44)
  })

  test('меню, настройки и возврат фокуса', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/')
    const trigger = page.getByRole('button', { name: 'Ещё', exact: true })
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: 'Ещё разделы' })
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(trigger).toBeFocused()

    await trigger.click()
    await dialog.getByRole('link', { name: 'Замеры' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByRole('heading', { name: 'Замеры' })).toBeFocused()
    await expect(trigger).toHaveAttribute('data-section-active', 'true')

    await page.getByRole('link', { name: 'Настройки' }).click()
    await page.getByRole('radio', { name: 'Тёмная' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect(page.getByRole('radio', { name: 'Тёмная' })).toBeChecked()
  })

  test('в мобильном меню прогрессия подсвечивает тренировки, а сессия — ассистента', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const more = page.getByRole('button', { name: 'Ещё', exact: true })
    await page.goto('/workouts/progression/program/position')
    await expect(more).toHaveAttribute('data-section-active', 'true')
    await more.click()
    const workouts = page.getByRole('dialog').getByRole('link', { name: 'Тренировки' })
    await expect(workouts).toHaveAttribute('aria-current', 'page')
    await page.goto('/workouts/session/session')
    await expect(more).toHaveAttribute('data-section-active', 'false')
    await expect(page.locator('.mobile-nav').getByRole('link', { name: 'Ассистент' })).toHaveClass(/\bactive\b/)
  })

  test('панель скрывается при имитации экранной клавиатуры', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/settings')
    await page.evaluate(() => {
      const viewport = window.visualViewport
      if (!viewport) throw new Error('VisualViewport отсутствует')
      const height = viewport.height
      const input = document.createElement('input')
      input.id = 'keyboard-probe'
      document.querySelector('main')?.append(input)
      input.focus()
      Object.defineProperty(viewport, 'height', { configurable: true, value: height - 270 })
      viewport.dispatchEvent(new Event('resize'))
    })
    await expect(page.locator('html')).toHaveAttribute('data-keyboard-open', '')
    await expect(page.locator('.mobile-nav')).toBeHidden()

    await page.locator('#keyboard-probe').blur()
    await expect(page.locator('html')).not.toHaveAttribute('data-keyboard-open')
    await expect(page.locator('.mobile-nav')).toBeVisible()
  })
})

for (const [width, height] of [[768, 1024], [1024, 900], [1280, 900], [1440, 900]] as const) {
  test(`${width}px · восемь маршрутов в двух темах`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await checkLayout(page, width, false)
  })
}

for (const width of [320, 1920]) {
  test(`заголовки и карточки примыкают к общей сетке на ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/')
    const starter = page.getByRole('region', { name: 'Персональный старт' })
    await expect(starter.getByRole('link', { name: 'Подобрать программу' })).toBeVisible()
    const spacing = await page.locator('.page-heading').evaluate((heading) => {
      const title = heading.querySelector('h1')!.getBoundingClientRect()
      const caption = heading.querySelector('p')!.getBoundingClientRect()
      const firstPanel = heading.nextElementSibling!.getBoundingClientRect()
      return { titleToCaption: caption.top - title.bottom, headingToPanel: firstPanel.top - heading.getBoundingClientRect().bottom }
    })
    expect(spacing).toEqual({ titleToCaption: 4, headingToPanel: 12 })
    const startButton = (await starter.getByRole('link').boundingBox())!
    expect(startButton.height).toBeGreaterThanOrEqual(44)

    await page.goto('/settings')
    const themes = page.locator('.theme-panel')
    await expect(themes.getByRole('radio', { name: 'Светлая' })).toBeVisible()
    const alignment = await themes.evaluate((card) => {
      const title = card.querySelector('legend')!.getBoundingClientRect()
      const options = card.querySelector('.theme-options')!.getBoundingClientRect()
      const frame = card.getBoundingClientRect()
      const toolbar = document.querySelector('.topbar-inner')!
      const main = document.querySelector('main')!
      const inset = (node: Element) => node.getBoundingClientRect().left + parseFloat(getComputedStyle(node).paddingLeft)
      return { titleInset: title.top - frame.top, titleToOptions: options.top - title.bottom,
        horizontalOffset: title.left - options.left, shellOffset: inset(toolbar) - inset(main) }
    })
    expect(alignment).toEqual({ titleInset: 13, titleToOptions: 8, horizontalOffset: 0, shellOffset: 0 })
  })
}

test('боковая панель и переключение темы', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  const navigation = page.getByRole('navigation', { name: 'Основные разделы' })
  await navigation.getByRole('link', { name: 'Аналитика' }).click()
  await expect(navigation.getByRole('link', { name: 'Аналитика' })).toHaveAttribute('aria-current', 'page')
  await page.getByRole('button', { name: 'Включить тёмную тему' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.goBack()
  await expect(page.getByRole('heading', { level: 1, name: 'Ассистент' })).toBeVisible()
})
