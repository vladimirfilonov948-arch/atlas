import { dayNumber, dayString } from './dates'
import { exerciseVolume, sessionDuration, workoutDate } from './sessions'
import type { SessionExercise, WorkoutSession } from './sessions'
import type { PlannedWorkout } from './schedule'
import type { Muscle } from './workouts'
import { average } from './measurements'
import type { TrainingCycle } from './training'
import { cycleWeeks } from './training'

export const recordLabels = { load: 'Рабочий вес', added: 'Дополнительный вес', assistance: 'Меньший противовес', reps: 'Повторения', volume: 'Объём', seconds: 'Продолжительность' } as const

export function comparableKey(exercise: Pick<SessionExercise, 'base'>) {
  const { base } = exercise
  return [base.kind, ...(base.kind === 'external' || base.kind === 'weighted' || base.kind === 'assisted' ? [base.unit, base.weightBasis] : [])].join(':')
}

export function exerciseHistory(sessions: WorkoutSession[], exerciseId?: string) {
  return sessions.filter((session) => session.endedAt !== null)
    .sort((a, b) => workoutDate(a).localeCompare(workoutDate(b)) || a.startedAt - b.startedAt || a.id.localeCompare(b.id))
    .flatMap((session) => session.exercises.filter((exercise) => (!exerciseId || exercise.exerciseId === exerciseId) && !exercise.skipped)
      .flatMap((exercise) => {
        const sets = exercise.sets.flatMap((set) => set.kind === 'work' && set.status === 'done' && set.actual ? [set.actual] : [])
        if (!sets.length) return []
        const weights = sets.flatMap((set) => set.weight === undefined ? [] : [set.weight])
        const times = sets.flatMap((set) => set.seconds === undefined ? [] : [set.seconds])
        const load = weights.length ? (exercise.base.kind === 'assisted' ? Math.min(...weights) : Math.max(...weights)) : undefined
        const reps = sets.reduce((sum, set) => sum + (set.reps ?? 0), 0)
        const score = load ?? (times.length ? Math.max(...times) : reps)
        return [{ session, exercise, date: workoutDate(session), sets, reps, score, load,
          seconds: times.length ? Math.max(...times) : undefined, volume: exerciseVolume(exercise),
          key: comparableKey(exercise), base: 'baseWeight' in exercise.base ? exercise.base.baseWeight :
            exercise.base.kind === 'timed' ? exercise.base.durationSeconds : undefined }]
      }))
}

export type ExerciseResult = ReturnType<typeof exerciseHistory>[number]

export function isEarlierCompleted(candidate: WorkoutSession, current: WorkoutSession) {
  if (candidate.endedAt === null) return false
  const date = workoutDate(candidate)
  const currentDate = workoutDate(current)
  return date < currentDate || date === currentDate && candidate.startedAt < current.startedAt
}

export function previousExerciseResult(history: ExerciseResult[], session: WorkoutSession, exerciseId: string) {
  for (let index = history.length - 1; index >= 0; index--) {
    const row = history[index]!
    if (row.exercise.exerciseId === exerciseId && isEarlierCompleted(row.session, session)) return row
  }
}

export function personalRecords(history: ExerciseResult[]) {
  const best = new Map<string, number>()
  const records: { result: ExerciseResult; kind: keyof typeof recordLabels; value: number }[] = []
  const firstSessions = new Map<string, string>()
  for (const result of history) {
    const { exercise, sets, load, seconds, volume } = result
    const key = JSON.stringify([exercise.exerciseId, result.key, exercise.equipment, result.session.week?.type ?? 'outside'])
    const first = firstSessions.get(key)
    if (!first) firstSessions.set(key, result.session.id)
    const candidates: Array<[keyof typeof recordLabels, string, number]> = []
    if (load !== undefined) candidates.push([exercise.base.kind === 'assisted' ? 'assistance' : exercise.base.kind === 'weighted' ? 'added' : 'load', key, load])
    if (seconds !== undefined) candidates.push(['seconds', key, seconds])
    if (volume !== undefined) candidates.push(['volume', key + ':' + sets.length + ':' + exercise.base.workSets, volume])
    const repsByLoad = new Map<string, number>()
    for (const set of sets) {
      if (set.reps === undefined) continue
      const loadKey = String(set.weight ?? 'body')
      repsByLoad.set(loadKey, Math.max(repsByLoad.get(loadKey) ?? 0, set.reps))
    }
    for (const [loadKey, max] of repsByLoad) candidates.push(['reps', key + ':' + loadKey, max])
    for (const [kind, bucket, value] of candidates) {
      const id = kind + ':' + bucket
      const previous = best.get(id)
      const improved = previous !== undefined && (kind === 'assistance' ? value < previous : value > previous)
      if (improved && first !== result.session.id) records.push({ result, kind, value })
      if (previous === undefined || improved) best.set(id, value)
    }
  }
  return records
}

export function trainingStatistics(sessions: WorkoutSession[], plans: PlannedWorkout[], start: string, end: string, cycleId?: string) {
  const period = (date: string) => date >= start && date <= end
  const linked = new Map(plans.filter((row) => row.sessionId).map((row) => [row.sessionId, row]))
  const matching = sessions.filter((session) => session.endedAt !== null && period(workoutDate(session)) &&
    (!cycleId || (linked.get(session.id)?.cycleId ?? session.week?.cycleId) === cycleId))
  const matchingIds = new Set(matching.map(({ id }) => id))
  const schedule = plans.filter((row) => !row.hidden && (!cycleId || row.cycleId === cycleId) && period(row.date))
  const direct: Partial<Record<Muscle, number>> = {}
  const indirect: Partial<Record<Muscle, number>> = {}
  const volume: Record<string, number> = {}
  const totals = { work: 0, warmup: 0, reps: 0, warmupReps: 0, seconds: 0, cardio: 0 }
  for (const session of matching) {
    totals.seconds += session.manualDurationSeconds ?? sessionDuration(session, session.endedAt!) / 1000
    totals.cardio += (session.flow?.times.cardio ?? 0) / 1000
    for (const exercise of session.exercises) {
      if (exercise.skipped) continue
      const done = exercise.sets.filter((set) => set.status === 'done' && set.actual)
      const work = done.filter((set) => set.kind === 'work').length
      totals.work += work
      totals.warmup += done.length - work
      for (const set of done) {
        const reps = set.actual?.reps ?? 0
        totals.reps += reps
        if (set.kind === 'warmup') totals.warmupReps += reps
      }
      for (const muscle of exercise.primaryMuscles) if (work) direct[muscle] = (direct[muscle] ?? 0) + work / exercise.primaryMuscles.length
      for (const muscle of exercise.secondaryMuscles) if (work) indirect[muscle] = (indirect[muscle] ?? 0) + work / exercise.secondaryMuscles.length
      const load = exerciseVolume(exercise)
      if (load !== undefined && 'unit' in exercise.base) {
        const key = [exercise.base.kind, exercise.base.unit, exercise.base.weightBasis].join(':')
        volume[key] = (volume[key] ?? 0) + load
      }
    }
  }
  const count = (status: PlannedWorkout['status']) => schedule.filter((row) => row.status === status).length
  return { ...totals, direct, indirect, volume, done: matching.length, planned: schedule.length, waiting: count('planned'),
    skipped: count('skipped'), cancelled: count('cancelled'), average: matching.length ? totals.seconds / matching.length : 0,
    percent: schedule.length ? Math.round(count('completed') * 100 / schedule.length) : undefined,
    records: personalRecords(exerciseHistory(sessions)).filter(({ result }) => matchingIds.has(result.session.id)) }
}

export function strengthForecast(history: ExerciseResult[], plans: PlannedWorkout[], cycles: TrainingCycle[], today: string) {
  const latest = history.at(-1)
  if (!latest || latest.base === undefined || !latest.exercise.origin || latest.exercise.origin.programBasis !== undefined ||
    !['external', 'assisted', 'weighted'].includes(latest.exercise.base.kind)) return
  const comparable = history.filter((row) => row.session.templateId === latest.session.templateId && row.key === latest.key &&
    row.exercise.origin?.positionId === latest.exercise.origin?.positionId && row.exercise.origin?.programBasis === undefined &&
    (!row.session.week || row.session.week.type === 'heavy') && row.base !== undefined)
    .filter((row, index, list) => list.findIndex((item) => item.session.id === row.session.id) === index)
  if (comparable.length < 6) return
  const multiplier = latest.exercise.base.kind === 'assisted' ? -1 : 1
  const steps: Array<{ size: number; sessions: number }> = []
  let lastStep = 0
  for (let i = 1; i < comparable.length; i++) {
    const prev = comparable[i - 1]!
    const gain = (comparable[i]!.base! - prev.base!) * multiplier
    if (gain < 0) return
    const previous = prev.exercise
    const pass = 'maxReps' in previous.base && !!previous.origin && previous.origin.required.every(({ id }) => {
      const set = previous.sets.find((item) => item.id === id)
      return set?.status === 'done' && (set.actual?.reps ?? 0) >= (previous.base as { maxReps: number }).maxReps &&
        set.actual?.weight === set.target.weight && !set.actual?.pain && set.actual?.technique !== 'poor' &&
        (set.actual?.rir === undefined || set.actual.rir >= (set.target.rir ?? 0))
    })
    if (gain > 0 && pass) { steps.push({ size: gain, sessions: i - lastStep }); lastStep = i }
    else if (gain > 0) lastStep = i
  }
  if (steps.length < 2) return
  const weeks = new Map(cycles.map((cycle) => [cycle.id, cycleWeeks(cycle)]))
  const horizon = dayNumber(today) + 56
  const dates = [...new Set(plans.filter((row) => !row.hidden && row.status === 'planned' &&
    row.templateId === latest.session.templateId && row.date > today && dayNumber(row.date) <= horizon &&
    (!row.positions || row.positions.includes(latest.exercise.origin!.positionId)) &&
    (row.cycleId === undefined || weeks.get(row.cycleId)?.some((week) => week.start <= row.date && row.date <= week.end && week.type === 'heavy')))
    .map((row) => row.date))].sort()
  if (!dates.length) return
  const rates = steps.map(({ size, sessions }) => size / sessions)
  const origin = latest.base
  const scale = (step: number, index: number) => Math.min(2000, Math.max(0, origin + multiplier * step * (index + 1)))
  const scenarios = [Math.min(...rates), average(rates)!, Math.max(...rates)].map((rate) =>
    [{ date: today, value: origin }, ...dates.map((date, index) => ({ date, value: scale(rate, index) })),
      { date: dayString(horizon), value: scale(rate, dates.length - 1) }])
  return { scenarios, count: comparable.length, dates: dates.length }
}
