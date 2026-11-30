import { workoutDate } from './sessions'
import { comparableSessions, evaluateProgression, targetsEqual } from './progression'
import type { SessionExercise, WorkoutSession } from './sessions'

export function exercisePerformance(exercise: SessionExercise) {
  const required = exercise.origin?.required ?? exercise.sets.filter((set) => set.kind === 'work')
  const timed = exercise.base.kind === 'timed'
  let plan = 0
  let actual = 0
  let completed = 0
  let comparable = !!required.length && !exercise.skipped
  for (const { id, target } of required) {
    const set = exercise.sets.find((entry) => entry.id === id)
    const amount = timed ? set?.actual?.seconds : set?.actual?.reps
    plan += (timed ? target.seconds : target.goalReps ?? target.minReps) ?? 0
    if (set?.status === 'done' && amount !== undefined) {
      completed++
      actual += amount
      if (!targetsEqual(target, set.target) || (target.weight !== undefined && Math.abs((set.actual?.weight ?? Infinity) - target.weight) > 1e-8)) comparable = false
    } else comparable = false
  }
  return { plan, actual, completed, required: required.length, timed, comparable,
    delta: actual - plan, percent: plan ? Math.round((actual - plan) / plan * 1000) / 10 : null }
}

export function guidedRecommendation(session: WorkoutSession, exercise: SessionExercise) {
  const strict = evaluateProgression({ ...session, endedAt: session.endedAt ?? session.startedAt }, exercise)
  if (session.gentle || session.carryChanges === false) return { ...strict, kind: 'hold' as const, proposed: strict.current,
    confidence: 'предварительная' as const, reason: 'Изменения этой тренировки сохранены только в её результатах.' }
  const stats = exercisePerformance(exercise)
  const policy = exercise.origin?.policy
  const facts = exercise.origin?.required.map(({ id, target }) => ({
    set: exercise.sets.find((set) => set.id === id), target,
  })) ?? []
  const limited = facts.some(({ set }) => !set?.actual?.technique || (!stats.timed && set.actual.rir === undefined))
  const confidence = limited || !stats.comparable ? 'предварительная' : 'подтверждённая'
  const base = exercise.base
  if (strict.kind === 'warning' || strict.kind === 'manual' || !exercise.origin ||
    session.week?.type === 'light' || (session.week?.type === 'medium' && !policy?.allowMedium) ||
    stats.required < base.workSets) return { ...strict, confidence } as const
  if (facts.some(({ set, target }) => {
    const actual = set?.actual
    return actual?.technique === 'fair' || (actual?.rir !== undefined && actual.rir < (target.rir ?? 0))
  })) {
    return { ...strict, kind: 'warning', proposed: strict.current, confidence,
      reason: 'Вес и цель сохранены. В подходах отмечены отклонения техники или низкий RIR.' } as const
  }
  if (base.kind === 'timed') {
    if (!stats.comparable) return { ...strict, confidence } as const
    return { ...strict, ...(limited ? { kind: 'hold' as const, reason: 'Время учтено. Цель сохранена до оценки техники.' } : {}), confidence } as const
  }
  if ('baseWeight' in base && facts.some(({ target }) => target.weight === undefined ||
    (base.kind === 'assisted' ? target.weight > base.baseWeight + 1e-8 : target.weight + 1e-8 < base.baseWeight))) {
    return { ...strict, kind: 'hold', proposed: strict.current, confidence: 'предварительная',
      reason: 'План недели отличается от базовой нагрузки. Базовая цель сохранена.' } as const
  }
  const goals = strict.current.reps ?? []
  const knownReps = (index: number) => {
    const set = facts[index]?.set
    const actual = set?.actual
    if (!actual || set?.status !== 'done') return 0
    if (!('baseWeight' in base)) return actual.reps ?? 0
    if (actual.weight === undefined) return 0
    return (base.kind === 'assisted' ? actual.weight <= base.baseWeight + 1e-8 : actual.weight + 1e-8 >= base.baseWeight) ? actual.reps ?? 0 : 0
  }
  const reps = goals.map((goal, index) =>
    Math.min(base.maxReps, Math.max(goal, knownReps(index))))
  if (!stats.comparable) {
    if (exercise.workingWeight !== undefined && stats.completed > 0 && (session.endedAt === null || stats.completed === stats.required) && reps.some((value, index) => value !== goals[index])) {
      return { ...strict, kind: 'reps', proposed: { ...strict.current, reps },
        confidence: 'предварительная', reason: 'Повторения учтены по фактической нагрузке. Базовый вес пока сохраняется.' } as const
    }
    const canPreview = session.endedAt === null && stats.completed > 0 &&
      facts.every(({ set, target }) => set?.kind === 'work' && targetsEqual(set.target, target) &&
        (set.status === 'pending' || (set.status === 'done' && set.actual?.reps !== undefined &&
          (target.weight === undefined || Math.abs((set.actual.weight ?? Infinity) - target.weight) <= 1e-8))))
    return canPreview ? { ...strict, kind: 'reps', proposed: { ...strict.current, reps }, confidence: 'предварительная',
      reason: 'Промежуточная цель по выполненным подходам. Итог зависит от оставшихся подходов.' } as const
      : { ...strict, kind: 'insufficient', proposed: strict.current, confidence,
        reason: stats.completed === stats.required
          ? 'Фактическая нагрузка или условия подходов отличаются от плана.'
          : strict.reason } as const
  }
  if (strict.kind === 'insufficient' && (!limited || strict.reason.startsWith('Некорректные'))) {
    return { ...strict, confidence: 'предварительная' } as const
  }
  if (strict.kind === 'increase' && policy?.autoWeight) return { ...strict, confidence } as const

  const changed = reps.some((value, index) => value !== goals[index])
  if (!changed && strict.kind === 'increase') return { ...strict, confidence } as const
  return {
    ...strict, kind: changed ? 'reps' as const : 'hold' as const,
    proposed: { ...strict.current, reps },
    reason: limited
      ? 'Повторения учтены. Для повышения веса нужны RIR и оценка техники.'
      : changed ? 'Цели повторений уточнены по фактическим подходам.' : 'Текущая цель сохранена.',
    confidence,
  } as const
}

export function completionRecommendation(session: WorkoutSession, exercise: SessionExercise) {
  if (session.flow || session.gentle || session.carryChanges === false) return guidedRecommendation(session, exercise)
  const strict = evaluateProgression(session, exercise)
  if (strict.kind !== 'insufficient' || session.endedAt === null) return strict
  return guidedRecommendation(session, exercise)
}

export function comparePerformance(session: WorkoutSession, exercise: SessionExercise, history: WorkoutSession[]) {
  const current = exercisePerformance(exercise)
  if (!current.comparable || !exercise.origin) return
  const prior = history.filter((other) => other.endedAt !== null && (workoutDate(other) < workoutDate(session) ||
    (workoutDate(other) === workoutDate(session) && other.startedAt < session.startedAt)))
    .sort((a, b) => workoutDate(b).localeCompare(workoutDate(a)) || b.startedAt - a.startedAt)
    .flatMap((other) => other.exercises.filter((item) => comparableSessions(session, exercise, other, item, true))
      .map((item) => exercisePerformance(item)).filter((result) => result.comparable))
  const previous = prior[0]
  if (!previous) return
  return {
    previous: previous.actual, delta: current.actual - previous.actual,
    record: prior.every(({ actual }) => current.actual > actual),
  }
}
