import { dayNumber, dayString, isDate } from './dates'
import { cycleTrajectory, dailyWeights, weightTrend } from './measurements'
import type { Measurement } from './measurements'
import type { TrainingCycle } from './training'
import { number, option, record, string } from './validation'

const directions = { bulk: true, cut: true, recomp: true, maintain: true } as const

export interface NutritionAdjustment {
  id: string
  cycleId: string
  cycleType: TrainingCycle['type']
  date: string
  before: number
  after: number
  offset: number
  reason: string
  kind: 'applied' | 'declined' | 'reversed'
}

export function parseAdjustment(value: unknown): NutritionAdjustment {
  const row = record(value)
  if (!isDate(row.date)) throw new Error('Некорректная дата корректировки.')
  return { id: string(row.id, 'Корректировка', 100), cycleId: string(row.cycleId, 'Цикл', 100),
    cycleType: option(row.cycleType, directions, 'Тип цикла'), date: row.date,
    before: number(row.before, 'Исходная калорийность', 1200, 8500, true),
    after: number(row.after, 'Новая калорийность', 1200, 8500, true),
    offset: number(row.offset, 'Сдвиг калорийности', -300, 300, true), reason: string(row.reason, 'Причина', 220),
    kind: option(row.kind, { applied: true, declined: true, reversed: true }, 'Действие') }
}

export function currentAdjustment(rows: NutritionAdjustment[], cycle: TrainingCycle | undefined, date: string) {
  return cycle && rows.filter((row) => row.cycleId === cycle.id && row.cycleType === cycle.type && row.date <= date && row.kind !== 'declined')
    .reduce<NutritionAdjustment | undefined>((last, row) => !last || row.date >= last.date ? row : last, undefined)
}

export function nutritionAdaptation(measurements: Measurement[], cycle: TrainingCycle, today: string, history: NutritionAdjustment[]) {
  const weights = dailyWeights(measurements, today)
  const trend = weightTrend(weights, today, cycle.start)
  const prior = history.filter((row) => row.cycleId === cycle.id && row.cycleType === cycle.type && row.date <= today)
    .sort((a, b) => b.date.localeCompare(a.date))[0]
  const { rate: goal } = cycleTrajectory(cycle, today)
  const weight = weights.at(-1)?.value
  const remaining = dayNumber(cycle.end) - dayNumber(today)
  const required = weight === undefined || remaining <= 0 || cycle.targetWeight === undefined ? undefined : (cycle.targetWeight - weight) * 7 / remaining
  const lower = cycle.type === 'cut'
  const limit = lower ? 0.75 : 0.5
  let message: string
  let direction = 0
  if (goal === undefined) message = 'Добавь стартовый и целевой вес, чтобы оценить движение к цели.'
  else if (trend.rate === undefined) message = 'Для оценки нужно не менее четырёх дней взвешивания в каждую из двух последних недель.'
  else if (prior && trend.first <= prior.date) {
    message = 'После последнего решения нужен новый 14-дневный период наблюдения.'
  } else if (cycle.type !== 'bulk' && cycle.type !== 'cut') message = 'Для этой цели показана динамика веса. Калорийность остаётся около поддержания.'
  else if (remaining < 7 || required === undefined || required * goal <= 0) message = 'Цель уже достигнута, близок конец цикла или направление цели изменилось.'
  else if (Math.abs(required) > weight! * limit / 100) message = 'Оставшийся темп слишком высокий для автоматического предложения. Пересмотри цель или срок.'
  else if (Math.abs(goal - trend.rate) < Math.max(0.1, Math.abs(goal) * 0.3)) message = 'Темп близок к плану. Пока сохраняем цель по калорийности.'
  else {
    direction = Math.sign(goal - trend.rate)
    message = direction > 0 ? 'Фактический темп ниже планового. Возможна небольшая прибавка калорийности.'
      : 'Фактический темп выше планового. Возможно небольшое снижение калорийности.'
  }
  return { trend, goal, required, direction, message, nextReview: prior ? dayString(dayNumber(prior.date) + 14) : undefined }
}
