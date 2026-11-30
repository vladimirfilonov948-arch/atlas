import { nutritionAdaptation } from './adaptation'
import { dayNumber, dayString } from './dates'
import { dailyWeights, weightTrend } from './measurements'
import { calculateNutrition } from './nutrition'
import type { NutritionInput } from './nutrition'
import type { TrainingCycle } from './training'
import { nutritionLogSummary } from './wellness'
import type { CaloriesEntry, PeriodEntry, WellnessSettings } from './wellness'

export function nutritionEvidence(input: NutritionInput & {
  caloriesLog?: CaloriesEntry[]
  wellness?: WellnessSettings | undefined
  periods?: PeriodEntry[]
}, cycle: TrainingCycle, today: string) {
  const report = nutritionAdaptation(input.measurements ?? [], cycle, today, input.adjustments ?? [])
  const rows = input.wellness?.calories ? input.caloriesLog ?? [] : []
  const logged = nutritionLogSummary(rows.filter(({ date }) => date >= cycle.start), today, (date) => {
    const result = calculateNutrition(input, date)
    return !('problem' in result) && result.day.cycle?.id === cycle.id ? result.day.calories : undefined
  })
  const marked = input.wellness?.periods && input.periods?.some((row) => row.start <= today &&
    (row.end ?? row.start) >= report.trend.first)
  const previous = marked ? weightTrend(dailyWeights(input.measurements ?? [], today), dayString(dayNumber(today) - 7), cycle.start) : undefined
  const stable = !!previous && previous.rate !== undefined && report.goal !== undefined &&
    Math.sign(report.goal - previous.rate) === report.direction && Math.abs(report.goal - previous.rate) >= 0.1
  if (report.direction && marked && !stable) return { ...report, direction: 0, logged,
    message: 'Кратковременные колебания массы могут влиять на оценку. Дождись устойчивого тренда по нескольким неделям.' }
  if (report.direction && logged && Math.abs(logged.difference) > 150) return { ...report, direction: 0, logged,
    message: 'Записанная калорийность заметно отличается от цели. Пока сохраняем ориентир и наблюдаем за динамикой.' }
  return { ...report, logged }
}
