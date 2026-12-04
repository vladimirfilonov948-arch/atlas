import { expect, test, type Page } from '@playwright/test'
import { createBackup } from '../../src/data/backup'
import { press, template } from '../session-fixtures'

const today = '2026-12-01'
const tomorrow = '2026-12-02'
const prescription = {
  kind: 'external' as const, unit: 'kg' as const, weightBasis: 'perDumbbell' as const, progression: 'double' as const,
  baseWeight: 8, weightStep: 1, minReps: 12, maxReps: 15, workSets: 3, warmupSets: 0, restSeconds: 30, secondsPerRep: 3, rir: 2,
}
const exercise = { ...press, name: 'Махи гантелями в стороны', prescription }
const program = { ...template, items: [{ id: 'oracle-position', exerciseId: exercise.id, prescription }] }
const slot = (date: string) => ({
  id: 'oracle-' + date, templateId: program.id, date, manual: true, source: 'manual' as const, status: 'planned' as const,
})

for (const scenario of [
  { title: 'подтверждает 4 из 4', id: 'confirmed', count: 4, completed: 4, accept: true, next: 4 },
  { title: 'оставляет 4 из 4 без подтверждения', id: 'unconfirmed', count: 4, completed: 4, accept: false, next: 3 },
  { title: 'отклоняет цель после 4 из 4', id: 'rejected', count: 4, completed: 4, accept: false, next: 3 },
  { title: 'подтверждает новую цель после досрочных 3 из 4', id: 'partial-confirmed', count: 4, completed: 3, accept: true, next: 3 },
  { title: 'оставляет 4 в программе после досрочных 3 из 4', id: 'partial-unconfirmed', count: 4, completed: 3, accept: false, next: 4 },
  { title: 'добавляет четвёртый подход во время занятия', id: 'added', count: 3, completed: 4, accept: true, next: 4 },
  { title: 'убирает четвёртый подход во время занятия', id: 'removed', count: 4, completed: 3, accept: true, next: 3 },
  { title: 'уменьшает число подходов с 3 до 2', id: 'reduced', count: 3, completed: 2, accept: true, next: 2 },
  { title: 'записывает разминку отдельно от рабочих подходов и цели', id: 'warmup', count: 3, completed: 3, accept: true, next: 3 },
]) {
  test('ORACLE · ' + scenario.title, async ({ page }, info) => {
    test.setTimeout(75_000)
    const early = scenario.id.startsWith('partial')
    const initialCount = early ? 4 : 3
    const startingProgram = early
      ? { ...program, items: [{ ...program.items[0]!, prescription: { ...prescription, workSets: 4 } }] } : program
    const capture = async (label: string, anchor?: ReturnType<Page['locator']>) => {
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 840 })
        await page.evaluate(() => document.fonts.ready.then(() => undefined))
        await anchor?.evaluate((node) => node.scrollIntoView({ block: 'center' }))
        await page.screenshot({ path: info.outputPath(scenario.id + '-' + label + '-' + width + '.png'), animations: 'disabled' })
      }
      await page.setViewportSize({ width: 390, height: 840 })
    }
    await page.setViewportSize({ width: 390, height: 840 })
    await page.clock.setFixedTime(new Date(today + 'T12:00:00'))
    await page.goto('/settings')
    await page.getByLabel('Файл резервной копии').setInputFiles({
      name: 'atlas.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(createBackup({
        settings: { theme: 'dark' }, exercises: [exercise], templates: [startingProgram], planned: [slot(today), slot(tomorrow)],
      }))),
    })
    await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
    await expect(page.getByText(/Данные импортированы/)).toBeVisible()
    await page.goto('/')
    const current = page.getByRole('region', { name: 'Сегодняшняя тренировка' })
    const matrix = current.getByRole('button', { name: exercise.name, exact: true })
    const sets = (parent: ReturnType<Page['locator']>) =>
      parent.locator('.plan-position-metrics > span').filter({ hasText: 'Подходы' })
    await expect(sets(matrix)).toHaveText('Подходы' + initialCount)
    if (scenario.count !== initialCount) {
      await matrix.click()
      const editor = page.getByRole('dialog', { name: exercise.name, exact: true })
      await editor.getByLabel('Рабочие подходы', { exact: true }).fill('4')
      if (scenario.id === 'confirmed') await capture('matrix-editor', editor.getByLabel('Рабочие подходы', { exact: true }))
      await editor.getByRole('button', { name: /^Сохранить/ }).click()
      await expect(sets(matrix)).toHaveText('Подходы4')
      if (scenario.id === 'confirmed') await capture('before-start', matrix)
    }
    await current.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
    const guide = page.getByRole('region', { name: 'Тренировочный ассистент' })
    const preview = guide.getByRole('region', { name: 'Прогноз следующей цели' })
    const factPanel = preview.getByRole('button', { name: /^Сделано/ })
    const finishSet = async () => {
      await guide.getByRole('button', { name: 'Начать подход', exact: true }).click()
      await guide.getByRole('button', { name: 'Закончить подход', exact: true }).click()
      await guide.getByRole('button', { name: 'Другое', exact: true }).click()
      await guide.getByLabel('Фактические повторения', { exact: true }).fill('15')
      await guide.getByRole('button', { name: 'Сохранить повторения', exact: true }).click()
    }
    await finishSet()
    if (scenario.id === 'added' || scenario.id === 'removed' || scenario.id === 'reduced') {
      await guide.getByRole('button', { name: 'Количество подходов', exact: true }).click()
      const counters = guide.locator('.set-counters')
      await capture('counter-before', counters)
      await guide.getByRole('button', { name: (scenario.id === 'added' ? 'Добавить' : 'Уменьшить') + ': Рабочие' }).click()
      await capture('counter-after', counters)
      await guide.getByRole('button', { name: 'Готово', exact: true }).click()
      await expect(factPanel).toContainText('1 из ' + scenario.completed + ' подх.')
      await capture('adjusted', preview)
      await page.reload()
      await expect(factPanel).toContainText('1 из ' + scenario.completed + ' подх.')
    }
    if (scenario.id === 'warmup') {
      await guide.getByRole('button', { name: 'Количество подходов', exact: true }).click()
      const counters = guide.locator('.set-counters')
      await capture('counter-before', counters)
      await guide.getByRole('button', { name: 'Добавить: Разминочные', exact: true }).click()
      const weight = guide.getByLabel(/Фактический вес ·/)
      await weight.fill('5')
      await capture('weight', weight)
      await guide.getByRole('button', { name: 'Сохранить вес', exact: true }).click()
      await capture('counter-after', counters)
      await guide.getByRole('button', { name: 'Готово', exact: true }).click()
      await guide.getByRole('button', { name: 'Пропустить отдых' }).click()
      await expect(guide.getByText('Разминочный подход 1 из 1', { exact: true })).toBeVisible()
      await capture('warmup-set', guide.getByText('Разминочный подход 1 из 1', { exact: true }))
      await finishSet()
      await expect(factPanel).toContainText('1 из 3 подх.')
      await expect(preview.locator('.guide-forecast-change')).toContainText('15/12 повт.')
      await capture('warmup-forecast', preview)
    }
    for (let count = 2; count <= scenario.completed; count++) {
      await guide.getByRole('button', { name: 'Пропустить отдых' }).click()
      await finishSet()
    }
    if (early) {
      await expect(factPanel).toContainText('3 из 4 подх.')
      await capture('before-finish', preview)
      await guide.getByRole('button', { name: 'Пропустить отдых' }).click()
      await guide.getByText('Настроить занятие', { exact: true }).click()
      await guide.getByRole('button', { name: 'Завершить упражнение досрочно', exact: true }).click()
      await expect(guide.getByText('Упражнение закончено досрочно', { exact: true })).toBeVisible()
      await expect(factPanel).toContainText('3 из 4 подх.')
      await expect(preview.getByRole('button', { name: /^Следующая цель/ })).toContainText('3 подх. × 15 повт.')
      await capture('early-forecast', preview)
    } else {
      await guide.getByRole('button', { name: 'Завершить упражнение', exact: true }).click()
      await expect(guide.getByText('Упражнение завершено', { exact: true })).toBeVisible()
      await expect(preview.locator('.guide-forecast-change')).toContainText(`${scenario.completed * 15}/${scenario.completed * 12} повт.`)
      if (scenario.id === 'confirmed') await expect(preview.getByText('Исходный план · 45/36 повт. · 3 подх.')).toBeVisible()
      if (['added', 'removed', 'reduced', 'warmup'].includes(scenario.id)) await capture('completed', preview)
    }
    await guide.getByRole('button', { name: 'Завершить тренировку', exact: true }).click()
    const recommendation = page.locator('.result-goal')
    await recommendation.locator('summary').first().click()
    const accept = recommendation.getByRole('button', { name: 'Принять', exact: true })
    if (early) await expect(recommendation).toContainText('Досрочно завершено · 3 из 4 рабочих подходов')
    await expect(recommendation).toContainText('Ожидает подтверждения.')
    await expect(recommendation.locator('.progression-set-goals li')).toHaveCount(scenario.completed)
    await expect(accept).toBeVisible()
    await capture('recommendation', recommendation)
    if (scenario.accept) {
      await accept.click()
      const confirm = page.getByRole('dialog')
      if (scenario.id === 'confirmed') await capture('confirmation', confirm)
      await confirm.getByRole('button', { name: 'Подтвердить', exact: true }).click()
      await expect(recommendation).toContainText('Принято.')
    } else if (scenario.id === 'rejected') {
      await recommendation.getByRole('button', { name: 'Отклонить', exact: true }).click()
      await expect(recommendation).toContainText('Отклонено.')
    }

    await page.goto('/calendar?date=' + tomorrow)
    const calendar = page.getByRole('region', { name: 'Тренировки на выбранную дату' })
    await calendar.getByLabel('Действия с тренировкой').click()
    await calendar.getByRole('button', { name: 'Посмотреть программу' }).click()
    const menu = calendar.locator('.atlas-card-menu')
    if (await menu.getAttribute('open') !== null) await menu.locator('summary').click()
    await expect(sets(calendar)).toHaveText('Подходы' + scenario.next)
    const unchangedVolume = scenario.id === 'warmup' || scenario.id === 'removed'
    await expect(calendar.locator('.atlas-plan-preview')).toContainText((scenario.accept && unchangedVolume ? '9' : '8') + ' кг на гантель')
    const warmups = calendar.locator('.plan-position-metrics > [data-kind="warmup"]')
    if (scenario.id === 'warmup') {
      await expect(warmups).toHaveText('Разминка1 подх. · 6 кг × 15')
    } else {
      await expect(warmups).toHaveCount(0)
    }
    await capture('next', calendar.locator('.atlas-plan-preview'))
    await page.clock.setFixedTime(new Date(tomorrow + 'T12:00:00'))
    await page.goto('/')
    await expect(sets(current)).toHaveText('Подходы' + scenario.next)
    await current.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
    const activeSet = guide.locator('.guide-sets [aria-current="step"]')
    if (scenario.id === 'warmup') {
      await expect(activeSet).toHaveAttribute('data-kind', 'warmup')
      await expect(guide.getByRole('button', { name: 'Изменить фактический вес' })).toContainText('6 кг')
      await finishSet()
      await expect(guide.locator('.guide-sets [data-kind="warmup"][data-status="done"]')).toHaveCount(1)
      await expect(factPanel).toHaveCount(0)
      await guide.getByRole('button', { name: 'Пропустить отдых' }).click()
    }
    await expect(activeSet).toHaveAttribute('data-kind', 'work')
    await finishSet()
    await expect(factPanel).toContainText('1 из ' + scenario.next + ' подх.')
  })
}
