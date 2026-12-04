import { expect, test } from '@playwright/test'
import { createSession } from '../../src/domain/sessions'
import { createBackup } from '../../src/data/backup'
import type { Prescription } from '../../src/domain/workouts'
import { press, template } from '../session-fixtures'

const today = '2026-12-01'
const tomorrow = '2026-12-02'
const repsPlan = { workSets: 2, warmupSets: 0, restSeconds: 30, minReps: 8, maxReps: 12, secondsPerRep: 3, rir: 2 }
const weightPlan = { ...repsPlan, unit: 'kg', weightBasis: 'total', baseWeight: 8, weightStep: 1 } as const

interface Scenario {
  title: string
  plan: Prescription
  initialWeight?: number
  secondWeight?: number
  setGoals?: [number, number]
  worked: [number, number]
  corrected: number
  partial: string
  full: string
  afterCorrection: string
  saved: string
  nextGoals: [number, number]
  nextWeight?: number
  secondNextWeight?: number
  restore?: boolean
  manual?: boolean
}

const scenarios: Scenario[] = [
  {
    title: 'двойная · противовес', plan: { ...weightPlan, kind: 'assisted', progression: 'double', baseWeight: 1, weightStep: 2 },
    worked: [12, 12], corrected: 11,
    partial: '1 кг противовеса · 12/8 повт.', full: '0 кг противовеса · 8/8 повт.',
    afterCorrection: '1 кг противовеса · 12/12 повт.', saved: '0 кг противовеса · 8/8 повт.',
    nextGoals: [8, 8], nextWeight: 0, restore: true,
  },
  {
    title: 'линейная · дополнительный вес и индивидуальные цели', plan: { ...weightPlan, kind: 'weighted', progression: 'linear' },
    initialWeight: 10, setGoals: [9, 10], worked: [10, 11], corrected: 9,
    partial: '10 кг · 9/10 повт.', full: '11 кг · 9/10 повт.', afterCorrection: '10 кг · 9/10 повт.',
    saved: '11 кг · 9/10 повт.', nextGoals: [9, 10], nextWeight: 11, restore: true,
  },
  {
    title: 'линейная · смешанный дополнительный вес', plan: { ...weightPlan, kind: 'weighted', progression: 'linear' },
    initialWeight: 10, secondWeight: 12, setGoals: [9, 10], worked: [10, 11], corrected: 9,
    partial: '10 кг · 9/10 повт.', full: '11/13 кг · 9/10 повт.', afterCorrection: '10/12 кг · 9/10 повт.',
    saved: '10/12 кг · 9/10 повт.', nextGoals: [9, 10], nextWeight: 10, secondNextWeight: 12,
  },
  {
    title: 'двойная · собственный вес', plan: { ...repsPlan, kind: 'bodyweight', progression: 'double' },
    setGoals: [9, 8], worked: [10, 11], corrected: 9,
    partial: '11/8 повт.', full: '11/12 повт.', afterCorrection: '11/10 повт.',
    saved: '11/10 повт.', nextGoals: [11, 10],
  },
  {
    title: 'временная · планка', plan: { workSets: 2, warmupSets: 0, restSeconds: 30, kind: 'timed', progression: 'timed', durationSeconds: 30, durationStep: 5 },
    worked: [30, 31], corrected: 29, partial: '35/30 с', full: '35/36 с', afterCorrection: '35/29 с',
    saved: '35/36 с', nextGoals: [35, 36], restore: true,
  },
  {
    title: 'ручная · внешняя нагрузка', plan: { ...weightPlan, kind: 'external', progression: 'manual' },
    worked: [12, 12], corrected: 10, partial: '8 кг · 12/8 повт.', full: '8 кг · 12/12 повт.', afterCorrection: '8 кг · 12/10 повт.',
    saved: '9 кг · 9/10 повт.', nextGoals: [9, 10], nextWeight: 9, manual: true,
  },
]

for (const scenario of scenarios) {
  test(scenario.title, async ({ page }, info) => {
    const exercise = { ...press, name: 'Проверка прогрессии', prescription: scenario.plan }
    const program = { ...template, items: [{ id: 'method-position', exerciseId: exercise.id, prescription: scenario.plan }] }
    const slot = { id: 'method-next', templateId: program.id, date: tomorrow, manual: true, source: 'manual' as const, status: 'planned' as const }
    const timed = scenario.plan.kind === 'timed'
    const goalName = 'Цель по ' + (timed ? 'времени' : 'повторениям')
    const unit = timed ? 'с' : 'повт.'
    let now = new Date(today + 'T12:00:00').getTime()
    await page.setViewportSize({ width: 390, height: 840 })
    await page.clock.setFixedTime(now)
    let id = 0
    const prior = scenario.setGoals ? createSession(program, [exercise], [], now, () => 'oracle-method-history-' + ++id, [], true, today) : undefined
    prior?.exercises[0]!.sets.forEach((set, index) => {
      const goalReps = scenario.setGoals?.[index]
      if (goalReps !== undefined) set.target = { ...set.target, goalReps }
    })
    await page.goto('/settings')
    await page.getByLabel('Файл резервной копии').setInputFiles({
      name: 'atlas.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(createBackup({
        settings: {}, exercises: [exercise], templates: [program], planned: [slot], sessions: prior ? [prior] : [],
      }))),
    })
    await page.getByRole('dialog').getByRole('button', { name: 'Заменить данные' }).click()
    await expect(page.getByText(/Данные импортированы/)).toBeVisible()
    if (prior) await page.goto('/workouts/session/' + prior.id)
    else {
      await page.goto('/workouts')
      await page.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
    }
    const guide = page.getByRole('region', { name: 'Тренировочный ассистент' })
    const goal = timed ? guide.getByRole('button', { name: 'Изменить: ' + goalName })
      : guide.getByRole('group', { name: 'Цель по повторениям' }).locator('b')
    const weight = guide.getByRole('button', { name: 'Изменить фактический вес' })
    const forecast = guide.getByRole('region', { name: 'Прогноз следующей цели' })
    const next = forecast.getByRole('button', { name: /^Следующая цель/ })

    await expect(goal).toHaveText(timed ? '30 с' : (scenario.setGoals?.[0] ?? 8) + ' повт.')
    if ('baseWeight' in scenario.plan) await expect(weight).toContainText(scenario.plan.baseWeight + ' кг')
    else await expect(weight).toHaveCount(0)
    async function setWorkingWeight(value: number) {
      await weight.click()
      await guide.getByLabel(/Фактический вес ·/).fill(String(value))
      await guide.getByRole('button', { name: 'Сохранить вес' }).click()
      await expect(weight).toContainText(value + ' кг')
    }
    if (scenario.initialWeight !== undefined) await setWorkingWeight(scenario.initialWeight)

    async function record(amount: number) {
      await guide.getByRole('button', { name: 'Начать подход' }).click()
      now += (timed ? amount : 1) * 1000
      await page.clock.setFixedTime(now)
      await guide.getByRole('button', { name: 'Закончить подход' }).click()
      if (timed) {
        await guide.getByRole('button', { name: 'Сохранить · ' + amount + ' с', exact: true }).click()
      } else {
        await guide.getByRole('button', { name: 'Другое', exact: true }).click()
        await guide.getByLabel('Фактические повторения', { exact: true }).fill(String(amount))
        await guide.getByRole('button', { name: 'Сохранить повторения' }).click()
      }
    }

    async function assertForecast(expected: string, label: string) {
      await next.click()
      const panelId = await next.getAttribute('aria-controls')
      const panel = page.locator('[id="' + panelId + '"]')
      const table = panel.getByRole('table')
      if (await table.isVisible()) {
        const [load, repetitions] = expected.split(' · ')
        const amounts = load!.split(' ')[0]!.split('/')
        for (const [index, amount] of amounts.entries()) {
          const cells = table.getByRole('row').nth(index + 1).getByRole('cell')
          await expect(cells.first(), label).toContainText(amount + (timed ? ' с' : ' кг'))
          if (repetitions) await expect(cells.last()).toHaveText(repetitions.split(' ')[0]!.split('/')[index]!)
        }
      } else {
        await expect(panel.locator('.guide-next-load'), label).toHaveText(expected)
      }
      await next.click()
    }

    for (const [index, amount] of scenario.worked.entries()) {
      if (index === 1 && scenario.secondWeight !== undefined) await setWorkingWeight(scenario.secondWeight)
      if (scenario.setGoals) await expect(goal).toHaveText(scenario.setGoals[index] + ' повт.')
      await record(amount)
      const done = forecast.getByRole('button', { name: /^Сделано/ })
      await expect(done).toContainText((index + 1) + ' из 2 подх.')
      await expect(done).toContainText((index === 0 ? amount : scenario.worked[0] + amount) + ' ' + unit)
      await assertForecast(index === 0 ? scenario.partial : scenario.full, index === 0 ? 'Промежуточный прогноз' : 'Полный прогноз')
      if (index === 0) await guide.getByRole('button', { name: 'Пропустить отдых' }).click()
    }

    await guide.getByRole('button', { name: 'Завершить упражнение' }).click()
    async function correct(amount: number) {
      await forecast.getByRole('button', { name: /^Сделано/ }).click()
      await forecast.getByRole('button', { name: /^Подход 2/ }).click()
      const correction = guide.getByRole('region', { name: 'Исправление подхода' })
      await correction.getByLabel(timed ? /Фактическое время/ : 'Фактические повторения').fill(String(amount))
      await correction.getByRole('button', { name: 'Сохранить результат' }).click()
      await expect(forecast.getByRole('button', { name: /^Сделано/ })).toContainText((scenario.worked[0] + amount) + ' ' + unit)
      await forecast.getByRole('button', { name: /^Сделано/ }).click()
    }

    await correct(scenario.corrected)
    await assertForecast(scenario.afterCorrection, 'Прогноз после исправления факта')
    if (scenario.restore) {
      await correct(scenario.worked[1])
      await assertForecast(scenario.full, 'Прогноз после возврата факта')
    }
    await forecast.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath('corrected-forecast.png') })
    await guide.getByRole('button', { name: 'Завершить тренировку' }).click()

    const recommendation = page.locator('.result-goal')
    await recommendation.locator('summary').first().click()
    if (scenario.manual) {
      await expect(recommendation.getByRole('button', { name: 'Принять', exact: true })).toHaveCount(0)
      await recommendation.getByRole('button', { name: 'Изменить вручную' }).click()
      await recommendation.getByLabel(/Базовый вес/).fill('9')
      await recommendation.getByLabel('Цели повторений по подходам').fill('9/10')
      await recommendation.getByRole('button', { name: 'Подтвердить своё значение' }).click()
    } else {
      await expect(recommendation.locator('summary').first()).toContainText(scenario.saved)
      await recommendation.getByRole('button', { name: 'Принять', exact: true }).click()
    }
    await page.getByRole('dialog').getByRole('button', { name: 'Подтвердить', exact: true }).click()
    await expect(recommendation.locator('summary').first()).toContainText(scenario.saved)
    await expect(recommendation.locator('summary').first()).toContainText('применена')
    const plannedGoal = recommendation.locator('.analytics-next-goal > strong')
    await expect(plannedGoal).toBeVisible()
    await expect(plannedGoal).toHaveText(`${scenario.nextWeight !== undefined && scenario.secondNextWeight === undefined ? scenario.saved.replace(' · ', ' ') : scenario.saved} · ${scenario.nextGoals.length} подх.`)

    now = new Date(tomorrow + 'T12:00:00').getTime()
    await page.clock.setFixedTime(now)
    await page.goto('/')
    const planned = page.getByRole('region', { name: 'Сегодняшняя тренировка' })
    await planned.getByRole('button', { name: 'Начать тренировку', exact: true }).click()
    await expect(goal).toHaveText(scenario.nextGoals[0] + ' ' + unit)
    if (scenario.nextWeight !== undefined) await expect(weight).toContainText(scenario.nextWeight + ' кг')
    else await expect(weight).toHaveCount(0)
    await record(scenario.nextGoals[0])
    await expect(goal).toHaveText(scenario.nextGoals[1] + ' ' + unit)
    if (scenario.secondNextWeight !== undefined) {
      await guide.getByRole('button', { name: 'Пропустить отдых' }).click()
      await expect(weight).toContainText(scenario.secondNextWeight + ' кг')
    }
    await goal.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath('next-workout.png') })
  })
}
