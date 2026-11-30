import { dayNumber, dayString, isDate } from './dates'
import { number, record, string } from './validation'
import type { TrainingCycle } from './training'

export const bodyMetrics = {
  neck: 'Шея', chest: 'Грудь', shoulders: 'Плечевой пояс', arm: 'Плечо', forearm: 'Предплечье',
  waist: 'Талия', hips: 'Бёдра', thigh: 'Бедро', calf: 'Голень',
} as const

export interface Measurement {
  id: string
  metric: string
  date: string
  value: number
  notes: string
  createdAt: number
}

export interface MeasurementMetric {
  id: string
  name: string
  unit: string
  hidden: boolean
}

export const defaultMetrics: MeasurementMetric[] = Object.entries(bodyMetrics)
  .map(([id, name]) => ({ id, name, unit: 'см', hidden: false }))

export function parseMeasurement(value: unknown): Measurement {
  const row = record(value)
  if (!isDate(row.date)) throw new Error('Выбери дату замера.')
  const metric = string(row.metric, 'Показатель', 100)
  return { id: string(row.id, 'Запись', 100), metric, date: row.date,
    value: number(row.value, 'Значение', metric === 'weight' ? 20 : 0.001, metric === 'weight' ? 500 : 100000),
    notes: string(row.notes, 'Заметка', 500, true), createdAt: number(row.createdAt, 'Время записи', 0, 8.64e15, true) }
}

export function parseMeasurementMetric(value: unknown): MeasurementMetric {
  const row = record(value)
  if (typeof row.hidden !== 'boolean' || row.id === 'weight') throw new Error('Некорректный показатель.')
  const id = string(row.id, 'Показатель', 100)
  const builtin = defaultMetrics.find((item) => item.id === id)
  return { id, hidden: row.hidden, name: builtin?.name ?? string(row.name, 'Название', 60),
    unit: builtin?.unit ?? string(row.unit, 'Единица измерения', 12) }
}

export function orderedMeasurements(rows: Measurement[]) {
  return [...rows].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt || a.id.localeCompare(b.id))
}

export function dailyWeights(rows: Measurement[], through: string) {
  return [...new Map(orderedMeasurements(rows.filter((row) => row.metric === 'weight' && row.date <= through))
    .map((row) => [row.date, row])).values()]
}

export function average(values: number[]) {
  return values.length ? values.reduce((total, value) => total + value, 0) / values.length : undefined
}

export function movingWeight(rows: Measurement[]) {
  return rows.flatMap((row, index) => {
    const first = dayNumber(row.date) - 6
    const values: number[] = []
    for (let i = index; i >= 0 && dayNumber(rows[i]!.date) >= first; i--) values.push(rows[i]!.value)
    return values.length >= 2 ? [{ date: row.date, value: average(values)! }] : []
  })
}

export function weightTrend(weights: Measurement[], through: string, since?: string) {
  const last = dayNumber(through)
  const first = dayString(last - 13)
  const pivot = dayString(last - 6)
  const early = weights.filter((row) => row.date >= first && row.date < pivot && (!since || row.date >= since))
  const recent = weights.filter((row) => row.date >= pivot && row.date <= through && (!since || row.date >= since))
  const mean = average(recent.map((row) => row.value))
  const prior = average(early.map((row) => row.value))
  const time = average(recent.map((row) => dayNumber(row.date)))
  const oldTime = average(early.map((row) => dayNumber(row.date)))
  const rate = early.length >= 4 && recent.length >= 4 && time !== undefined && oldTime !== undefined
    ? (mean! - prior!) * 7 / (time - oldTime) : undefined
  return { first, last: through, early: early.length, recent: recent.length, rate, mean }
}

export function activeCycle(cycles: TrainingCycle[], date: string) {
  return cycles.filter((item) => item.start <= date && date <= item.end)
    .sort((a, b) => b.start.localeCompare(a.start) || a.id.localeCompare(b.id))[0]
}

export function weightForecast(weights: Measurement[], date: string) {
  const trend = weightTrend(weights, date)
  const before = weightTrend(weights, dayString(dayNumber(date) - 7))
  if (Math.abs(trend.rate ?? 0) < 0.05 || Math.abs(before.rate ?? 0) < 0.05 ||
    Math.sign(trend.rate!) !== Math.sign(before.rate!)) return
  const mid = trend.rate!
  const slow = Math.abs(mid) <= Math.abs(before.rate!) ? mid : before.rate!
  const fast = slow === mid ? before.rate! : mid
  return { date, value: trend.mean!, slow, mid, fast }
}

export function cycleTrajectory(cycle: TrainingCycle, through: string, weight?: number) {
  const plan = cycle.baseline ?? cycle
  if (plan.startWeight === undefined || plan.targetWeight === undefined) return {
    plan, delta: weight === undefined || plan.startWeight === undefined ? undefined : weight - plan.startWeight,
    planned: undefined, rate: undefined, progress: undefined,
  }
  const distance = plan.targetWeight - plan.startWeight
  const elapsed = Math.max(0, Math.min(1, (dayNumber(through) - dayNumber(plan.start)) / Math.max(1, dayNumber(plan.end) - dayNumber(plan.start))))
  return { plan, delta: weight === undefined ? undefined : weight - plan.startWeight,
    planned: plan.startWeight + distance * elapsed, rate: distance * 7 / Math.max(1, dayNumber(plan.end) - dayNumber(plan.start)),
    progress: weight === undefined || !distance || (cycle.type !== 'bulk' && cycle.type !== 'cut')
      ? undefined : Math.round((weight - plan.startWeight) * 100 / distance) }
}
