import { comparableKey, exerciseHistory, personalRecords } from './analytics'
import type { ExerciseResult } from './analytics'
import { comparablePerformance, forecastProgression } from './guidedProgression'
import { workoutDate } from './sessions'
import type { ProgressionLoad } from './progression'
import type { SessionExercise, WorkoutSession } from './sessions'
import type { PlannedWorkout } from './schedule'
import type { Exercise, Prescription } from './workouts'

export type CycleMembership = { id?: string; conflict?: boolean }

export function sessionMembership(plans: PlannedWorkout[]) {
  const links = new Map<string, Set<string>>()
  for (const { sessionId, cycleId, hidden } of plans) {
    if (!sessionId || !cycleId || hidden) continue
    const cycles = links.get(sessionId) ?? new Set<string>()
    cycles.add(cycleId)
    links.set(sessionId, cycles)
  }
  return (session: WorkoutSession): CycleMembership => {
    const cycles = links.get(session.id)
    const snapshot = session.week?.cycleId
    if (cycles && (cycles.size > 1 || snapshot && !cycles.has(snapshot))) return { conflict: true }
    const id = snapshot ?? cycles?.values().next().value
    return id ? { id } : {}
  }
}

export function performedExercises(sessions: WorkoutSession[], library: Exercise[], plans: PlannedWorkout[]) {
  const membership = sessionMembership(plans)
  const entries = new Map<string, { id: string; name: string; archived: boolean; aliases: Set<string>; rows: PassportRow[] }>()
  const definitions = new Map(library.map(item => [item.id, item]))
  const facts = new Map(exerciseHistory(sessions).map(fact => [passportRowKey(fact.session, fact.exercise), fact]))
  const completed = sessions.filter(session => session.endedAt !== null).sort((a, b) =>
    workoutDate(a).localeCompare(workoutDate(b)) || a.startedAt - b.startedAt || a.id.localeCompare(b.id))
  for (const session of completed) for (const exercise of [...session.exercises].sort((a, b) => a.id.localeCompare(b.id))) {
    const sets = exercise.sets.filter(set => set.status === 'done' && set.actual)
    if (!sets.length) continue
    const id = exercise.exerciseId
    const definition = definitions.get(id)
    const entry = entries.get(id) ?? { id, name: '', archived: !!definition?.archived, aliases: new Set<string>(), rows: [] }
    entry.name = definition?.name ?? exercise.name
    entry.aliases.add(exercise.name)
    entry.rows.push({
      key: passportRowKey(session, exercise), session, exercise, date: workoutDate(session), membership: membership(session), sets,
      fact: facts.get(passportRowKey(session, exercise)),
    })
    entries.set(id, entry)
  }
  return [...entries.values()].sort((a, b) => a.name.localeCompare(b.name, 'ru') || a.id.localeCompare(b.id))
}

export type PassportRow = {
  key: string
  session: WorkoutSession
  exercise: SessionExercise
  date: string
  membership: CycleMembership
  sets: SessionExercise['sets']
  fact: ExerciseResult | undefined
}

function passportRowKey(session: WorkoutSession, exercise: SessionExercise) {
  return JSON.stringify([session.id, exercise.id])
}

export function passportContext(exercise: SessionExercise) {
  const { base } = exercise
  return JSON.stringify([comparableKey(exercise), exercise.equipment, exercise.role, base.progression,
    'method' in base ? base.method : undefined, 'tempo' in base ? base.tempo : undefined])
}

export const passportMetrics = {
  reps: 'Повторения', weight: 'Нагрузка', time: 'Время', volume: 'Объём',
} as const
export type PassportMetric = keyof typeof passportMetrics

export function passportValue(fact: ExerciseResult, metric: PassportMetric) {
  if (metric === 'weight') return fact.load
  if (metric === 'time') return fact.exercise.base.kind === 'timed' ? fact.seconds : undefined
  if (metric === 'volume') return fact.sets.every(set => set.weight !== undefined && set.reps !== undefined) ? fact.volume : undefined
  return fact.exercise.base.kind !== 'timed' && fact.sets.every(set => set.reps !== undefined) ? fact.reps : undefined
}

export function passportGoalValue(goal: ProgressionLoad, plan: Prescription, metric: PassportMetric) {
  if (metric === 'weight') {
    const weights = goal.workGoals?.flatMap(row => row.weight === undefined ? [] : [row.weight])
    return weights?.length ? (plan.kind === 'assisted' ? Math.min(...weights) : Math.max(...weights)) : goal.weight
  }
  if (metric === 'time') {
    const times = goal.workGoals?.flatMap(row => row.seconds === undefined ? [] : [row.seconds])
    return times?.length ? Math.max(...times) : goal.seconds
  }
  if (metric === 'reps' && goal.reps?.length) return goal.reps.reduce((sum, reps) => sum + reps, 0)
}

export function passportComparison(current: PassportRow, previous: PassportRow, metric?: PassportMetric) {
  if (passportContext(current.exercise) !== passportContext(previous.exercise) || current.session.week?.type !== previous.session.week?.type) return
  const comparison = metric && metric !== 'reps' && metric !== 'time'
    ? comparePassportMetric(current, previous, metric)
    : comparablePerformance(current.session, current.exercise, previous.session, previous.exercise)
  if (comparison) return { ...comparison, delta: comparison.current - comparison.previous,
    percent: comparison.previous > 0 ? (comparison.current - comparison.previous) * 100 / comparison.previous : undefined }
}

function comparePassportMetric(current: PassportRow, previous: PassportRow, metric: 'weight' | 'volume') {
  if (!current.fact || !previous.fact || current.exercise.exerciseId !== previous.exercise.exerciseId) return
  const value = passportValue(current.fact, metric)
  const reference = passportValue(previous.fact, metric)
  if (value !== undefined && reference !== undefined) return { current: value, previous: reference }
}

export function passportRecords(rows: PassportRow[]) {
  return personalRecords(rows.flatMap(({ fact }) => fact ? [{ ...fact, key: passportContext(fact.exercise),
    volume: passportValue(fact, 'volume') }] : []))
}

export function passportForecast(row: PassportRow) {
  if (!row.fact) return
  const value = forecastProgression(row.session, row.exercise)
  if (value.status === 'final' && (value.recommendation.kind === 'reps' || value.recommendation.kind === 'increase')) return value
}
