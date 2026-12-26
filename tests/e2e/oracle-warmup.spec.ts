import { manualAssistant, showComposition, readyReps, workingWeight, openCompletedEditor } from './assistant-actions'
import { writeFile } from 'node:fs/promises'
import { expect, test, type Locator } from '@playwright/test'
import { createBackup } from '../../src/data/backup'
import { press, template } from '../session-fixtures'

const today = '2026-12-01'
const tomorrow = '2026-12-02'
const prescription = {
  kind: 'external' as const, unit: 'kg' as const, weightBasis: 'perDumbbell' as const, progression: 'double' as const,
  baseWeight: 8, weightStep: 1, minReps: 12, maxReps: 15, workSets: 3, warmupSets: 2, restSeconds: 30, secondsPerRep: 3, rir: 2,
}
const exercise = { ...press, name: 'Махи гантелями в стороны', prescription }
const program = { ...template, items: [{ id: 'oracle-position', exerciseId: exercise.id, prescription }] }
const slot = (date: string) => ({
  id: 'oracle-' + date, templateId: program.id, date, manual: true, source: 'manual' as const, status: 'planned' as const,
})

for (const state of ['accepted', 'pending', 'rejected', 'skipped'] as const) {
  test('ORACLE · цель разминки · ' + state, async ({ page }, info) => {
    test.setTimeout(75_000)
    const evidence: object[] = []
    const capture = async (label: string, anchor: Locator, widths = [390, 1440]) => {
      if (state !== 'accepted') return
      for (const width of widths) {
        const theme = width < 500 ? 'dark' : 'light'
        await page.setViewportSize({ width, height: 900 })
        await page.emulateMedia({ colorScheme: theme })
        await page.evaluate(() => document.fonts.ready.then(() => undefined))
        await anchor.evaluate(node => node.scrollIntoView({ block: 'center' }))
        const geometry = await anchor.evaluate((node) => {
          const box = node.getBoundingClientRect()
          const controls = Array.from(node.querySelectorAll('button, summary')).filter(item => item.checkVisibility())
            .map((item) => { const rect = item.getBoundingClientRect(); return { width: rect.width, height: rect.height } })
          return { width: box.width, height: box.height, viewport: innerWidth, overflow: document.documentElement.scrollWidth - innerWidth, controls }
        })
        evidence.push({ label, viewport: width, theme, geometry })
        expect(geometry.overflow).toBe(0)
        if (label === 'assistant') expect(geometry.controls.every(({ width, height }) => width === 44 && height === 44)).toBe(true)
        await page.screenshot({ path: info.outputPath(label + '-' + width + '.png'), animations: 'disabled' })
      }
      await page.setViewportSize({ width: 390, height: 900 })
      await page.emulateMedia({ colorScheme: 'dark' })
    }
    await page.setViewportSize({ width: 390, height: 900 })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.clock.setFixedTime(new Date(today + 'T12:00:00'))
    await page.goto('/settings')
    await page.getByLabel('Файл резервной копии').setInputFiles({
      name: 'warmup.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(createBackup({
        settings: { theme: 'system' }, wellness: manualAssistant, exercises: [exercise], templates: [program], planned: [slot(today), slot(tomorrow)],
      }))),
    })
    await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
    await expect(page.getByText(/Данные импортированы/)).toBeVisible()
    await page.goto('/')
    const current = page.getByRole('region', { name: 'Сегодняшняя тренировка' })
    await showComposition(current)
    const matrix = current.getByRole('button', { name: exercise.name, exact: true })
    await expect(matrix.locator('..').locator('[data-kind=warmup]')).toHaveText('Разминка2 подх.')
    await capture('matrix', matrix)
    await current.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
    const guide = page.getByRole('region', { name: 'Тренировочный ассистент' })
    const strip = guide.locator('.set-strip')
    const finishSet = async (reps: number) => {
      await guide.getByRole('button', { name: 'Начать подход', exact: true }).click()
      await guide.getByRole('button', { name: 'Закончить подход', exact: true }).click()
      await guide.getByRole('button', { name: 'Другое', exact: true }).click()
      await guide.getByLabel('Фактические повторения', { exact: true }).fill(String(reps))
      await guide.getByRole('button', { name: 'Сохранить повторения', exact: true }).click()
    }
    const saveWeight = async (weight: string) => {
      await workingWeight(guide).click()
      await guide.getByLabel(/Рабочий вес ·/).fill(weight)
      await guide.getByRole('button', { name: 'Сохранить вес', exact: true }).click()
    }
    const skipRest = () => guide.getByRole('button', { name: 'Пропустить отдых', exact: true }).click()
    await expect(strip.locator('[data-kind=warmup] button')).toHaveText(['Р1', 'Р2'])
    await expect(strip.locator('[data-kind=work] button')).toHaveText(['1', '2', '3'])
    await saveWeight('5')
    await finishSet(10)
    await skipRest()
    await expect(strip.locator('[aria-current=step] button')).toHaveText('Р2')
    await expect(strip.locator('[data-status=done] button')).toHaveText('Р1✓')
    await saveWeight('6')
    await capture('assistant', strip, [320, 390, 768, 1440])
    if (state === 'skipped') {
      await guide.getByText('Настроить занятие', { exact: true }).click()
      await guide.getByRole('button', { name: 'Пропустить подход', exact: true }).click()
      await expect(strip.locator('[data-kind=warmup][data-status=skipped] button')).toHaveText('Р2–')
    } else {
      await finishSet(10)
      await skipRest()
    }
    for (let index = 0; index < 3; index++) {
      if (index) await skipRest()
      await finishSet(15)
    }
    await expect(guide.getByRole('region', { name: 'Результат упражнения', exact: true })).toBeVisible()
    await guide.getByRole('button', { name: 'Завершить тренировку', exact: true }).click()

    const recommendation = page.locator('.result-goal')
    await page.locator('.control-method > summary').click()
    await recommendation.locator('summary').first().click()
    const goal = recommendation.locator('.warmup-details')
    if (state === 'skipped') await expect(goal).toHaveCount(0)
    else {
      await expect(goal).toBeVisible()
      await expect(goal).not.toHaveAttribute('open', '')
      await goal.locator(':scope > summary').press('Enter')
      await expect(goal).toHaveAttribute('open', '')
      await expect(goal.locator('li strong')).toHaveText(['5 кг × 10', '7 кг × 10'])
    }
    await expect(recommendation.locator('.progression-set-goals li strong')).toHaveText(['12', '12', '12'])
    await capture('oracle', goal)
    if (state === 'accepted') {
      const alignment = await recommendation.evaluate((card) => {
        const label = card.querySelector('.analytics-next-goal .warmup-mark')!
        const midpoint = (node: Element, axis: 'x' | 'y') => {
          const box = node.getBoundingClientRect()
          return axis === 'x' ? box.x + box.width / 2 : box.y + box.height / 2
        }
        const heading = card.querySelector('.warmup-details-heading')!
        const header = heading.closest('summary')!
        return {
          label: Math.abs(midpoint(label, 'x') - midpoint(label.parentElement!, 'x')),
          title: Math.abs(midpoint(heading.firstElementChild!, 'y') - midpoint(header, 'y')),
          count: Math.abs(midpoint(heading.lastElementChild!, 'y') - midpoint(header, 'y')),
        }
      })
      expect(Object.values(alignment).every((delta) => delta <= 1)).toBe(true)
      evidence.push({ label: 'oracle-alignment', viewport: 390, alignment })
      await recommendation.getByRole('button', { name: 'Принять', exact: true }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Подтвердить', exact: true }).click()
      await expect(recommendation).toContainText('Принято.')
      await openCompletedEditor(page)
      const history = page.locator('.session-history-exercise').filter({ hasText: exercise.name })
      await history.locator('summary').first().click()
      await expect(history.locator('.session-set[data-kind=warmup] h3')).toHaveText(['Разминочный подход 1', 'Разминочный подход 2'])
      await capture('history', history.locator('.session-set[data-kind=warmup]').first())
      await page.goto('/analytics')
      const overview = page.getByRole('region', { name: 'Тренировочная статистика' })
      await expect(overview.locator('.warmup-mark')).toHaveText('Разминка 2 подх. · 20 повт.')
      await expect(overview.locator('.insight-kpis')).toContainText('Рабочих повторений 45')
      await capture('analytics-overview', overview.locator('.insight-kpis'))
      await page.getByRole('region', { name: 'Выполненные упражнения' }).getByRole('link', { name: exercise.name }).click()
      await page.getByText('История подходов · 1', { exact: true }).click()
      const recorded = page.locator('.passport-log > li').first()
      await expect(recorded.locator('ol > li').filter({ hasText: 'Разминка' })).toHaveText([/5 кг.*10 повт/, /6 кг.*10 повт/])
      await capture('analytics-details', recorded)
    }
    if (state === 'rejected') {
      await recommendation.getByRole('button', { name: 'Отклонить', exact: true }).click()
      await expect(recommendation).toContainText('Отклонено.')
    }

    await page.clock.setFixedTime(new Date(tomorrow + 'T12:00:00'))
    await page.goto('/')
    await showComposition(current)
    await expect(matrix.locator('..').locator('[data-kind=warmup]')).toHaveText(state === 'accepted'
      ? 'Разминка2 подх. · 5 кг × 10 / 7 кг × 10' : 'Разминка2 подх.')
    await capture('next', matrix)
    if (state === 'accepted') {
      await current.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
      await expect(guide.locator('.weight-value strong')).toHaveText('5 кг')
      await expect(readyReps(guide)).toHaveText('10 повторений')
      await finishSet(10)
      await skipRest()
      await expect(guide.locator('.weight-value strong')).toHaveText('7 кг')
      await capture('next-active', strip)
      await writeFile(info.outputPath('geometry.json'), JSON.stringify(evidence, null, 2))
    }
  })
}
