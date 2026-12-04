import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { at, fixture, program } from './fixture'

const evidence = process.env.ATLAS_RELEASE_EVIDENCE
const widths = [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920]
const sections = ['/', '/dashboard', '/calendar', '/workouts', '/nutrition', '/measurements', '/analytics', '/settings']

if (evidence) for (const theme of ['light', 'dark'] as const) {
  test('10 · визуальная матрица · ' + theme, async ({ page }) => {
    test.setTimeout(360_000)
    mkdirSync(evidence, { recursive: true })
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
    await page.clock.setFixedTime(at)
    const data = fixture(12, theme)
    const history = data.data.sessions!.at(-1)!
    const states = [sections, [...sections, '/workouts?view=history', '/workouts?view=ready',
      '/workouts/session/' + history.id, '/workouts/exercises/' + program.items[0]!.exerciseId, '/settings?guide=oracle']]
    for (const [phase, routes] of states.entries()) {
      if (phase === 1) {
        await page.goto('/settings')
        await page.getByLabel('Файл резервной копии').setInputFiles({
          name: 'stage10-visual.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)),
        })
        await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
        await expect(page.getByText(/Данные импортированы/)).toBeVisible()
      }
      for (const [index, width] of widths.entries()) {
        await page.setViewportSize({ width, height: 900 })
        for (const [position, route] of routes.entries()) {
          await page.goto(route)
          await expect(page.locator('main h1')).toBeVisible()
          if (route.startsWith('/workouts/exercises/')) {
            await expect(page.getByRole('region', { name: 'Паспорт упражнения' })).toBeVisible()
          }
          await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
          await page.evaluate(async () => {
            await document.fonts.ready
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          })
          const measured = await page.evaluate(() => {
            const visible = (el: Element) => (el as HTMLElement).checkVisibility() && el.getBoundingClientRect().width > 0
            const label = (el: Element) => (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 110)
            const cards = [...document.querySelectorAll('main [data-widget], main .workout-card')].filter(visible)
              .map(element => {
                const { x, y, width, height } = element.getBoundingClientRect()
                return { title: label(element.querySelector('summary,h2,h3') ?? element), x, y, width, height }
              })
            const controls = [...document.querySelectorAll('main button, main summary, main a.data-button')].filter(visible)
            const small = controls.flatMap(element => {
              const { height, width } = element.getBoundingClientRect()
              return height < 43 || width < 43 ? [{ label: label(element), height, width }] : []
            })
            return {
              document: document.documentElement.scrollWidth,
              heading: document.querySelector('main h1')?.textContent,
              gridGaps: [...document.querySelectorAll('main .widget-grid, main .adaptive-cards')].filter(visible)
                .map(element => ({ row: getComputedStyle(element).rowGap, col: getComputedStyle(element).columnGap })),
              cards, controls: controls.length, small: small.slice(0, 20),
            }
          })
          appendFileSync(join(evidence, 'visual.jsonl'), JSON.stringify({ width, theme, phase, route, ...measured }) + '\n')
          const selected = (phase === 1 && (width === 320 || width === 1440 || position === index)) ||
            (phase === 0 && width === 390 && [0, 4, 5, 6].includes(position))
          if (selected || measured.document > width + 1) {
            const name = route.replace(/[^\w]+/g, '-').replace(/^-|-$/g, '') || 'assistant'
            await page.screenshot({ path: join(evidence, `${phase}-${theme}-${width}-${name}.png`), animations: 'disabled' })
          }
          expect.soft(measured.document, `${route} при ${width} px`).toBeLessThanOrEqual(width + 1)
        }
      }
    }
  })
}
