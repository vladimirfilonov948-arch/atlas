import { trainingStatistics } from './analytics'
import { dayNumber, todayDate } from './dates'
import { passportComparison, passportRecords, performedExercises, sessionMembership } from './exercisePassport'
import { average, orderedMeasurements } from './measurements'
import type { Measurement } from './measurements'
import { calculateNutrition } from './nutrition'
import type { NutritionInput } from './nutrition'
import type { PlannedWorkout } from './schedule'
import { workoutDate } from './sessions'
import type { WorkoutSession } from './sessions'
import { cycleWeeks } from './training'
import type { TrainingCycle } from './training'
import { intakeKeys } from './wellness'
import type { CaloriesEntry } from './wellness'
import type { Exercise } from './workouts'

type ComparisonData = { sessions: WorkoutSession[]; planned: PlannedWorkout[]; exercises: Exercise[] }
type FoodData = Omit<NutritionInput, 'today'> & { caloriesLog: CaloriesEntry[] }

export function cycleObservation(cycle: TrainingCycle, weeks: number | undefined, data: ComparisonData,
  measurements: Measurement[], food?: FoodData, today = todayDate()) {
  const start = cycle.start
  const selectedEnd = (weeks ? cycleWeeks(cycle)[weeks - 1]?.end : undefined) ?? cycle.end
  const end = selectedEnd < today ? selectedEnd : today
  const days = Math.max(0, dayNumber(end) - dayNumber(start) + 1)
  const inPeriod = (date: string) => date >= start && date <= end
  const membership = sessionMembership(data.planned)
  const scoped = data.sessions.filter(session => session.endedAt !== null && inPeriod(workoutDate(session)))
  const sessions = scoped.filter(session => membership(session).id === cycle.id)
  const conflicts = scoped.filter(session => membership(session).conflict &&
    (session.week?.cycleId === cycle.id || data.planned.some(plan => plan.cycleId === cycle.id && plan.sessionId === session.id))).length
  const schedule = data.planned.filter(plan => !plan.hidden && plan.cycleId === cycle.id && inPeriod(plan.date))
  const linked = new Set(schedule.flatMap(plan => plan.sessionId ? [plan.sessionId] : []))
  const matchingIds = new Set(sessions.map(session => session.id))
  const counts = trainingStatistics(sessions, schedule, start, end)
  const completed = schedule.filter(plan => plan.status === 'completed' && (!plan.sessionId || matchingIds.has(plan.sessionId))).length
  const byMetric = new Map<string, Measurement[]>()
  for (const row of orderedMeasurements(measurements)) {
    if (!inPeriod(row.date)) continue
    const rows = byMetric.get(row.metric) ?? []
    if (rows.at(-1)?.date === row.date) rows[rows.length - 1] = row
    else rows.push(row)
    byMetric.set(row.metric, rows)
  }
  const nutritionDays = food?.caloriesLog.filter(row => row.complete && inPeriod(row.date)) ?? []
  const goals = nutritionDays.map(actual => {
    const result = calculateNutrition({ ...food!, today }, actual.date)
    const day = 'day' in result && result.day.chartCalories !== undefined ? result.day : undefined
    return { actual, targets: day && { kcal: day.chartCalories, protein: day.macros?.protein, fat: day.macros?.fat, carbs: day.macros?.carbs } }
  })
  const nutrition = intakeKeys.map(key => {
    const pairs = goals.flatMap(({ actual, targets }) => actual[key] !== undefined && targets?.[key] !== undefined
      ? [{ actual: actual[key], target: targets[key] }] : [])
    return { key, count: pairs.length, actual: average(pairs.map(value => value.actual)),
      delta: average(pairs.map(value => value.actual - value.target)) }
  })
  const source = performedExercises(data.sessions, data.exercises, data.planned)
  const observations = source.flatMap(entry => {
    const rows = entry.rows.filter(row => matchingIds.has(row.session.id))
    return rows.length ? [{ ...entry, rows }] : []
  })
  const records = source.flatMap(entry => passportRecords(entry.rows)).filter(({ result }) => matchingIds.has(result.session.id))
  const workFacts = observations.flatMap(entry => entry.rows.flatMap(row => row.sets.flatMap(set => set.kind === 'work' && set.actual ? [set.actual] : [])))
  const sum = (field: 'seconds' | 'reps') => {
    const values = workFacts.flatMap(actual => actual[field] === undefined ? [] : [actual[field]])
    return values.length ? values.reduce((total, current) => total + current, 0) : undefined
  }
  return { cycle, start, selectedEnd, end, days, conflicts, counts, completed, source: observations,
    shortened: cycle.baseline !== undefined && cycle.end < cycle.baseline.end,
    unscheduled: sessions.filter(session => !linked.has(session.id)).length,
    frequency: days ? sessions.length * 7 / days : undefined,
    workPerWeek: days ? counts.work * 7 / days : undefined,
    timedSeconds: sum('seconds'), reps: sum('reps'), records,
    measurements: [...byMetric.entries()].map(([key, rows]) => ({ key, rows,
      delta: rows.length > 1 ? rows.at(-1)!.value - rows[0]!.value : undefined })),
    nutrition, daysWithIntake: nutritionDays.length,
  }
}

export type CycleObservation = ReturnType<typeof cycleObservation>

export function cycleExerciseChanges(left: CycleObservation, right: CycleObservation) {
  const rightById = new Map(right.source.map(entry => [entry.id, entry]))
  const leftIds = new Set(left.source.map(entry => entry.id))
  return [
    ...left.source.map(entry => {
      const other = rightById.get(entry.id)
      if (!other) return { id: entry.id, name: entry.name, state: 'Выбыло' as const }
      for (const current of [...other.rows].reverse()) {
        for (const previous of [...entry.rows].reverse()) {
          const comparison = passportComparison(current, previous)
          if (comparison) return { id: entry.id, name: other.name, state: 'Сопоставимо' as const, comparison,
            current, previous, leftCount: entry.rows.filter(row => passportComparison(current, row)).length,
            rightCount: other.rows.filter(row => passportComparison(row, previous)).length }
        }
      }
      return { id: entry.id, name: other.name, state: 'Разные условия' as const }
    }),
    ...right.source.filter(entry => !leftIds.has(entry.id)).map(entry => ({ id: entry.id, name: entry.name, state: 'Новое' as const })),
  ]
}
