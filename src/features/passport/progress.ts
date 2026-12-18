import { isEarlierCompleted } from '../../domain/analytics'
import { dayNumber, formatDay } from '../../domain/dates'
import { passportComparison, passportContext, passportValue } from '../../domain/exercisePassport'
import type { PassportMetric, PassportRow } from '../../domain/exercisePassport'
import { weightUnits } from '../../domain/workouts'
import { weightLabel } from '../sessions/sessionLabels'

export const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 })
export const dateLabel = (date: string) => formatDay(date) + ' ' + date.slice(0, 4)
export const metricLabels = { weight: 'Вес', reps: 'Повторы', volume: 'Объём', time: 'Время' } as const
const clock = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' })
const metrics = Object.keys(metricLabels) as PassportMetric[]

export function reading(row: PassportRow, metric: PassportMetric) {
  return row.fact && passportValue(row.fact, metric)
}

export function unitFor(row: PassportRow, metric: PassportMetric) {
  const { base } = row.exercise
  if (metric === 'time') return 'с'
  if (metric === 'reps') return 'повт.'
  if (metric === 'weight') return weightLabel(base)
  return 'unit' in base ? weightUnits[base.unit] + '·повт.' + (base.weightBasis === 'perDumbbell' ? ' на гантель' : '') : ''
}

export function metricTitle(row: PassportRow, metric: PassportMetric) {
  if (metric === 'time') return 'Лучшее время подхода'
  if (metric === 'reps') return 'Всего повторений'
  if (metric === 'volume') return 'Объём рабочих подходов'
  return row.exercise.base.kind === 'assisted' ? 'Минимальный противовес' :
    row.exercise.base.kind === 'weighted' ? 'Дополнительный вес' : 'Макс. рабочий вес'
}

export function progressSeries(rows: PassportRow[], params: URLSearchParams) {
  const groups = new Map<string, PassportRow>()
  let latest: string | undefined
  for (const row of rows) {
    if (!row.fact) continue
    latest = passportContext(row.exercise)
    groups.set(latest, row)
  }
  // Map keeps insertion order when the athlete returns to an earlier machine.
  const requested = params.get('series')
  const series = requested && groups.has(requested) ? requested : latest
  const seriesRows = rows.filter(row => row.fact && passportContext(row.exercise) === series)
  const available = metrics.filter(key => seriesRows.some(row => reading(row, key) !== undefined))
  const last = seriesRows.at(-1)
  const metric = available.find(key => key === params.get('metric')) ??
    available.find(key => last && reading(last, key) !== undefined) ?? available[0] ?? 'reps'
  return { groups, series, seriesRows, available, metric }
}

export function progressPoints(rows: PassportRow[], metric: PassportMetric) {
  const counts = new Map<string, number>()
  for (const { date } of rows) counts.set(date, (counts.get(date) ?? 0) + 1)
  let ordinal = 0
  return rows.map((row, i) => {
    const previous = rows[i - 1]
    const count = counts.get(row.date)!
    ordinal = previous?.date === row.date ? ordinal + 1 : 1
    const suffix = count > 1 ? ' · ' + clock.format(row.session.startedAt) + ' №' + ordinal : ''
    return {
      row, value: reading(row, metric), label: dateLabel(row.date) + suffix,
      // Preserve calendar gaps and give same-day results separate positions inside the day.
      day: dayNumber(row.date) + (ordinal - .5) / count,
      connected: !!previous && previous.session.id !== row.session.id && !!passportComparison(row, previous, metric),
    }
  })
}

export type ProgressPoint = ReturnType<typeof progressPoints>[number]

export function previousPoint(points: ProgressPoint[], index: number, metric: PassportMetric) {
  const point = points[index]
  if (!point || point.value === undefined) return
  for (let i = index - 1; i >= 0; i--) {
    const prior = points[i]!
    if (prior.value === undefined || !isEarlierCompleted(prior.row.session, point.row.session)) continue
    if (passportComparison(point.row, prior.row, metric)) {
      // ORACLE checks eligibility by totals. The time plotted is the best single set.
      return { prior, change: point.value - prior.value }
    }
  }
}

export function lineSegments(points: ProgressPoint[], x: (index: number) => number, y: (value: number) => number) {
  const segments: string[][] = []
  points.forEach(({ value, connected }, index) => {
    if (value === undefined) return
    if (!connected || points[index - 1]?.value === undefined) segments.push([])
    segments.at(-1)!.push(x(index) + ',' + y(value))
  })
  return segments
}
