import { activeWorkWeight } from './sessionChanges'
import { exerciseVolume, workoutDate } from './sessions'
import { sameWeight, workingLoadPattern } from './workingLoad'
import { baseLoad, comparableSessions, defaultPolicy, evaluateProgression, initialProgressionLoad, progressionEvidence, revisedWorkSets, targetsEqual } from './progression'
import type { ProgressionLoad, Recommendation } from './progression'
import type { SessionExercise, SetTarget, WorkoutSession } from './sessions'
import type { WarmupGoal } from './workouts'

const goalAmount = (target: SetTarget, timed: boolean) =>
  (timed ? target.seconds : target.goalReps ?? target.minReps) ?? 0

export function exercisePerformance(exercise: SessionExercise, required = exercise.origin?.required ?? exercise.sets.filter((set) => set.kind === 'work')) {
  const timed = exercise.base.kind === 'timed'
  const sets = new Map(exercise.sets.map((set) => [set.id, set]))
  const rows = required.map(({ id, target }) => {
    const set = sets.get(id)
    const actual = set?.kind === 'work' && set.status === 'done' ? set.actual : undefined
    return { id, baseline: target, target: set?.target, status: set?.status, actual,
      amount: timed ? actual?.seconds : actual?.reps }
  })
  const completedRows = rows.filter(({ amount }) => amount !== undefined)
  const matched = completedRows.filter(({ baseline, actual }) => sameWeight(baseline.weight, actual?.weight))
  const work = exercise.sets.filter(({ kind }) => kind === 'work')
  const liveMatched = work.filter(({ status, target, actual }) =>
    status === 'done' && (timed ? actual?.seconds : actual?.reps) !== undefined && sameWeight(target.weight, actual?.weight))
  const comparable = rows.length > 0 && !exercise.skipped && matched.length === rows.length &&
    rows.every(({ baseline, target }) => target && targetsEqual(baseline, target))
  const plan = rows.reduce((sum, { baseline }) => sum + goalAmount(baseline, timed), 0)
  const actual = completedRows.reduce((sum, row) => sum + row.amount!, 0)
  const matchedPlan = matched.reduce((sum, row) => sum + goalAmount(row.baseline, timed), 0)
  const matchedActual = matched.reduce((sum, row) => sum + row.amount!, 0)
  const livePlan = liveMatched.reduce((sum, row) => sum + goalAmount(row.target, timed), 0)
  const liveActual = liveMatched.reduce((sum, { actual }) => sum + (timed ? actual!.seconds! : actual!.reps!), 0)
  const requiredIds = new Set(rows.map(({ id }) => id))
  const extras = work.filter(({ id }) => !requiredIds.has(id))
  const goalsChanged = rows.some(({ baseline, target }) =>
    target && goalAmount(target, timed) !== goalAmount(baseline, timed))
  const recordedExtras = extras.filter(({ status, actual }) => status === 'done' && actual)
  const total = actual + recordedExtras.reduce((sum, { actual }) => sum + ((timed ? actual?.seconds : actual?.reps) ?? 0), 0)
  const recorded = completedRows.length + recordedExtras.length
  const relativeChange = matchedPlan ? (matchedActual - matchedPlan) / matchedPlan * 100 : null
  const liveRelativeChange = livePlan ? (liveActual - livePlan) / livePlan * 100 : null
  const liveTotal = work.reduce((sum, set) => sum + (set.status !== 'skipped' ? goalAmount(set.target, timed) : 0), 0)
  const remainingPlan = work.reduce((sum, set) => sum + (set.status === 'pending' ? goalAmount(set.target, timed) : 0), 0)
  return { rows, extras, plan, actual, total, recorded, liveTotal, relativeChange, completed: completedRows.length, required: rows.length, timed, comparable,
    matched: matched.length, matchedPlan, matchedActual, liveMatched: liveMatched.length, livePlan, liveActual, liveRelativeChange, goalsChanged, remainingPlan,
    delta: actual - plan, percent: comparable && plan ? Math.round((actual - plan) / plan * 1000) / 10 : null }
}

function nextWarmup(exercise: SessionExercise, workingGoal: ProgressionLoad): WarmupGoal[] | undefined {
  const plan = exercise.adjusted
  if (plan.kind === 'timed' || plan.kind === 'assisted' || plan.warmupSetSeconds !== undefined) return
  const sets = exercise.sets.filter(({ kind }) => kind === 'warmup')
  if (!sets.length || sets.length > 30) return
  const goals: WarmupGoal[] = []
  for (const { status, actual, target } of sets) {
    if (status !== 'done' || !actual || actual.reps === undefined || actual.reps > 1000 ||
      actual.pain || actual.technique === 'poor' || actual.technique === 'fair' ||
      actual.reps < (target.goalReps ?? 1)) return
    if (plan.kind === 'bodyweight') goals.push({ reps: actual.reps })
    else {
      if (actual.weight === undefined || actual.weight < (target.weight ?? 0)) return
      goals.push({ reps: actual.reps, weight: actual.weight })
    }
  }
  const last = goals[goals.length - 1]!
  if (plan.kind === 'bodyweight') {
    if (last.reps >= 1000) return
    last.reps += 1
  } else {
    const weight = Number((last.weight! + plan.weightStep).toFixed(3))
    const limit = Math.min(plan.baseWeight, workingGoal.weight ?? plan.baseWeight)
    if (weight <= last.weight! || weight >= limit || goals.some(goal => goal.weight! >= limit)) return
    last.weight = weight
  }
  return goals
}

function compareAmounts(actual: number, reference: number, actualSets: number, referenceSets = actualSets) {
  return reference > 0 && actualSets > 0
    ? { actual, reference, actualSets, referenceSets, percent: (actual - reference) * 100 / reference } : undefined
}

export const oracleModelVersion = 2

export function forecastProgression(session: WorkoutSession, original: SessionExercise, includeWarmup = true) {
  const work = original.sets.filter(({ kind }) => kind === 'work')
  const completedWork = original.finishedEarly ? work.filter(({ status }) => status === 'done') : []
  const early = completedWork.length > 0 && completedWork.length <= 50 && completedWork.length < work.length &&
    work.every(({ status }) => status !== 'pending')
  const workSets = early ? completedWork.length : revisedWorkSets(original)
  const exercise = workSets === undefined ? original : {
    ...original,
    base: { ...original.base, workSets },
    ...(original.origin ? { origin: { ...original.origin, required: early ? completedWork : work } }
      : early ? { sets: completedWork } : {}),
  }
  const originalPerformance = exercisePerformance(original)
  // The strict evaluator remains the gate for automatic increases. The forecast
  // can use confirmed evidence even when a session's load differs from its origin.
  const strict = evaluateProgression({ ...session, endedAt: session.endedAt ?? session.startedAt }, exercise)
  const performance = exercisePerformance(exercise)
  const { rows, timed, completed, required } = performance
  const base = exercise.base
  const manual = base.progression === 'manual'
  const linked = exercise.origin !== undefined
  const policy = exercise.origin?.policy ?? defaultPolicy
  const partial = session.endedAt === null && completed < required
  const sourceNotice = linked ? '' : ' Ориентир для упражнения этого занятия. Перенос цели доступен в итогах тренировки.'
  const done = rows.filter(({ amount }) => amount !== undefined)
  const missingTechnique = done.filter(({ actual }) => !actual?.technique).map(({ id }) => id)
  const missingRir = timed ? [] : done.filter(({ actual }) => actual?.rir === undefined).map(({ id }) => id)
  const missingAssessments = [
    ...(missingRir.length ? ['RIR'] : []),
    ...(missingTechnique.length ? ['техника'] : []),
  ]
  const limited = missingAssessments.length > 0
  const originalCount = original.origin?.required.length ?? original.base.workSets
  const liveWork = work.filter(({ status }) => status !== 'skipped')
  const baselineTargets = new Map(original.origin?.required.map(row => [row.id, row.target]))
  const load = 'baseWeight' in base ? workingLoadPattern(base, rows.map(row => ({ ...row, baseline: baselineTargets.get(row.id) })))
    : { pattern: 'unweighted' as const }
  const volume = exerciseVolume(original)
  const comparisons = {
    unit: timed ? 'seconds' as const : 'reps' as const,
    initialPlan: linked ? compareAmounts(originalPerformance.matchedActual, originalPerformance.matchedPlan, originalPerformance.matched) : undefined,
    currentPlan: compareAmounts(originalPerformance.liveActual, originalPerformance.livePlan, originalPerformance.liveMatched),
    fullOriginalPlan: linked ? compareAmounts(originalPerformance.total, originalPerformance.plan, originalPerformance.recorded, originalCount) : undefined,
    fullCurrentPlan: compareAmounts(originalPerformance.total, originalPerformance.liveTotal, originalPerformance.recorded, liveWork.length),
  }

  const mixedWeights = 'baseWeight' in base && done.length > 1 &&
    done.some(({ actual }) => !sameWeight(actual?.weight, done[0]?.actual?.weight))
  const mixedTonnage = mixedWeights && performance.actual > 0 && done.every(({ actual }) => actual?.weight !== undefined)
    ? done.reduce((sum, { actual, amount }) => sum + actual!.weight! * amount!, 0) : undefined

  function result(
    kind: Recommendation['kind'], reason: string, proposed = strict.current, canAutoApply = false,
    status: 'insufficient' | 'interim' | 'final' | 'limited' = kind === 'insufficient' ? 'insufficient' : kind === 'warning' ? 'limited' : partial ? 'interim' : 'final',
  ) {
    const transfersCount = workSets !== undefined && status !== 'limited' && status !== 'insufficient' && kind !== 'warning'
    const warmupGoals = includeWarmup && status === 'final' && (kind === 'increase' || kind === 'reps' || (kind === 'hold' && !mixedWeights))
      ? nextWarmup(original, proposed) : undefined
    const automaticBlockers = [
      ...(!linked ? ['local-exercise' as const] : []),
      ...(session.endedAt === null ? ['session-open' as const] : []),
      ...(workSets !== undefined ? ['changed-volume' as const] : []),
      ...(limited ? ['missing-assessment' as const] : []),
      ...(warmupGoals ? ['warmup-goals' as const] : []),
      ...(mixedWeights ? ['mixed-load' as const] : []),
      ...(policy.autoWeight !== true ? ['manual-policy' as const] : []),
      ...(!canAutoApply ? ['requires-manual-review' as const] : []),
    ]
    const recommendation: Recommendation = {
      ...strict, current: workSets === undefined ? strict.current : initialProgressionLoad(original),
      kind: (transfersCount || warmupGoals) && kind === 'hold' ? 'reps' : kind,
      reason: (early ? `Досрочное завершение. Выполнено ${completedWork.length} из ${work.length} рабочих подходов. ` : '') +
        reason + (transfersCount ? ' Цель переносится только после подтверждения.' : '') +
        (limited && (kind === 'reps' || kind === 'increase') ? ` Без оценки: ${missingAssessments.join(' и ')}.` : '') +
        (linked || status === 'insufficient' || status === 'limited' ? '' : sourceNotice),
      proposed: { ...proposed, ...(transfersCount ? { workSets } : {}), ...(warmupGoals ? { warmupGoals } : {}) },
      confidence: limited || partial || status === 'insufficient' || status === 'limited' ? 'предварительная' : 'подтверждённая',
    }
    const evidence = { sessionId: session.id, exerciseId: original.id, revision: session.revision,
      modelVersion: oracleModelVersion, signature: progressionEvidence(original, !!warmupGoals) }
    return { recommendation, performance: early ? exercisePerformance(original, work) : performance, originalPerformance, early, status, evidence,
      canAutoApply: automaticBlockers.length === 0,
      mixedCalculation: mixedTonnage === undefined ? undefined :
        { tonnage: mixedTonnage, reps: performance.actual, average: mixedTonnage / performance.actual },
      analysis: {
        load, comparisons, automaticBlockers, missingTechnique, missingRir,
        volume, volumePartial: volume !== undefined && work.some(({ status, actual }) =>
          status === 'done' && (actual?.weight === undefined || actual.reps === undefined)),
        context: { kind: base.kind, progression: base.progression, role: original.role,
          method: 'method' in base ? base.method : undefined,
          weightUnit: 'unit' in base ? base.unit : undefined, weightBasis: 'weightBasis' in base ? base.weightBasis : undefined,
          policy, week: session.week },
        work: work.map(({ id, target, status, actual }) =>
          ({ id, initialTarget: baselineTargets.get(id), target, status, actual: status === 'done' ? actual : undefined })),
      } }
  }

  if (strict.kind === 'warning') return result('warning', strict.reason)
  if (session.gentle || session.carryChanges === false) {
    return result('hold', 'Изменения этой тренировки сохранены только в её результатах.', strict.current, false, 'limited')
  }
  if (strict.reason.startsWith('Некорректные')) return result(strict.kind, strict.reason)
  if (session.week?.type === 'light' || (session.week?.type === 'medium' && !policy.allowMedium)) {
    return result('hold', session.week.type === 'light' ? 'Лёгкая неделя. Базовая нагрузка сохраняется.' :
      'Средняя неделя отключена для оценки в этой позиции.', strict.current, false, 'limited')
  }
  if (exercise.skipped || !completed || (linked && (required < base.workSets ||
    rows.some(({ status }) => status !== 'pending' && status !== 'done') ||
    done.length !== rows.filter(({ status }) => status === 'done').length || (!partial && completed < required)))) {
    return result('insufficient', 'Для базовой цели нужны подтверждённые обязательные подходы исходной позиции.')
  }
  if (done.some(({ actual, baseline, target }) => actual?.technique === 'poor' || actual?.technique === 'fair' ||
    (actual?.rir !== undefined && actual.rir < Math.max(baseline.rir ?? 0, target?.rir ?? 0)))) {
    return result('warning', 'Нагрузка сохранена. Отмечены отклонения техники или низкий RIR.')
  }

  if (session.week && (session.week.factors.setFactor !== 1 || ('baseWeight' in base && session.week.factors.weightFactor !== 1))) {
    return result('hold', 'Рабочая нагрузка рассчитана для недели цикла. Базовая цель сохранена.', initialProgressionLoad(original), false, 'limited')
  }

  const explanation = partial ? 'Если оставшиеся обязательные подходы подтвердят этот результат. ' : ''
  const samePlan = rows.every(({ baseline, target }) => target && targetsEqual(baseline, target))
  if (base.kind === 'timed') {
    if (manual) return result('manual', 'Ручной режим. Базовая длительность сохранена.')
    const step = base.durationStep
    if (!step || base.durationSeconds < policy.minSeconds || base.durationSeconds > policy.maxSeconds) {
      return result('insufficient', 'Проверьте шаг и границы длительности.')
    }
    const seconds = Math.min(policy.maxSeconds, base.durationSeconds + step)
    if (seconds > base.durationSeconds && done.every(({ amount, target }) =>
      amount! >= Math.max(base.durationSeconds, target?.seconds ?? 0))) {
      return result('increase', explanation + 'Достигнута цель по времени.', { seconds })
    }
    return result('hold', 'Базовая длительность сохранена.')
  }

  const goals = linked ? strict.current.reps ?? [] :
    Array.from({ length: Math.min(50, required) }, (_, index) => strict.current.reps?.[index] ?? base.minReps)
  const weighted = 'baseWeight' in base
  const linearGoals = weighted && base.progression === 'linear' ? goals.map((goal, index) => {
    const target = rows[index]?.target
    return Math.min(base.maxReps, Math.max(base.minReps, target?.goalReps ?? target?.minReps ?? goal))
  }) : undefined
  const changedGoals = linked && (
    originalPerformance.goalsChanged || originalPerformance.extras.some(({ target }) => target.goalReps !== undefined)
  )
  const workingWeight = done[0]?.actual?.weight
  if (weighted && done.some(({ actual }) => actual?.weight === undefined)) {
    return result('insufficient', 'Вес указан не во всех подходах. Проверьте факты и задайте цель вручную.')
  }
  if (weighted && mixedWeights) {
    const current = initialProgressionLoad(original)
    if (load.pattern === 'incomplete') return result('insufficient', 'Для оценки смешанной нагрузки нужны все обязательные подходы.', current)
    if (load.pattern === 'planned-matrix') {
      return result('hold', 'Выполнена запланированная матрица весов. Для её изменения используйте ручную настройку.', current, false, 'limited')
    }
    if (load.pattern === 'stable-block' && load.supportsNewLevel &&
      !early && (workSets === undefined || workSets <= original.base.workSets)) {
      return result(manual ? 'manual' : 'reps',
        `На ${load.weight.toLocaleString('ru-RU')} ${base.unit === 'kg' ? 'кг' : 'фунт.'} выполнено ${load.supportedSets} из ${load.requiredSets} подходов. Перенос этого веса на весь объём требует подтверждения.`,
        { ...strict.current, weight: load.weight, reps: linearGoals ?? goals.map(() => base.minReps) })
    }
    return result('hold', load.pattern === 'stable-block'
      ? 'Подтверждён рабочий блок. Отличающиеся подходы не подтверждают смену веса для всего объёма.'
      : 'Единый рабочий вес не подтверждён. Базовая цель сохранена.', current, false, 'limited')
  }

  const observed = { ...strict.current, ...(weighted && workingWeight !== undefined ? { weight: workingWeight } : {}) }
  const changedWeight = weighted && !sameWeight(workingWeight, base.baseWeight)
  const reachesGoal = done.every(({ amount, target }) => {
    const goal = target ? goalAmount(target, false) : base.minReps
    const threshold = base.progression === 'linear' ? Math.max(base.minReps, goal)
      : Math.max(base.maxReps, changedGoals ? goal : 0)
    return amount! >= threshold
  })
  if (!manual && weighted && !changedWeight && workSets === undefined && workingWeight !== undefined &&
    reachesGoal && (partial || completed === required) && base.weightStep > 0) {
    const raw = workingWeight + (base.kind === 'assisted' ? -base.weightStep : base.weightStep)
    const weight = Math.min(2000, Math.max(0, Math.round(raw * 1e9) / 1e9))
    if (weight !== workingWeight) {
      const proposed = { ...observed, weight, reps: linearGoals ?? goals.map(() => base.minReps) }
      return result('increase', explanation + 'Цель достигнута на подтверждённом рабочем весе.', proposed,
        samePlan &&
          strict.kind === 'increase' && strict.proposed.weight === weight)
    }
  }

  const reps = linearGoals ?? goals.map((originalGoal, index) => {
    const row = rows[index]
    const goal = row?.target ? goalAmount(row.target, false) : originalGoal
    const next = row?.amount !== undefined && row.amount >= goal ? row.amount + (manual ? 0 : 1) : goal
    return Math.max(base.minReps, Math.min(base.maxReps, next))
  })
  if (weighted && workingWeight !== undefined && changedWeight) {
    const harder = base.kind === 'assisted' ? workingWeight < base.baseWeight : workingWeight > base.baseWeight
    if (harder && done.some(({ amount }) => amount! < base.minReps)) {
      return result('hold', 'На более тяжёлой нагрузке есть подходы ниже диапазона. Базовая цель сохранена.',
        initialProgressionLoad(original), false, 'limited')
    }
  }
  if (manual) return result('manual', explanation + 'Ручной режим. Ориентир рассчитан по подтверждённым подходам.',
    { ...observed, reps })
  const changedReps = reps.some((value, index) => value !== goals[index])
  if (weighted && changedWeight && workingWeight !== undefined) {
    const stableGoals = workSets === undefined || !linked ? goals.map((goal, index) =>
      Math.min(base.maxReps, Math.max(goal, rows[index]?.amount ?? goal))) : goals
    const newGoals = linearGoals ?? (changedGoals ? reps : stableGoals)
    return result('reps', explanation + 'Цель опирается на фактический рабочий вес.' +
      (workSets === undefined ? ' Для переноса требуется ручное подтверждение.' : ''), { ...observed, reps: newGoals })
  }
  if (changedReps || !linked && goals.length !== strict.current.reps?.length) {
    return result('reps', explanation + 'Цели повторений уточнены по подтверждённым подходам.', { ...observed, reps })
  }
  return result('hold', explanation + 'Текущая цель сохраняется по подтверждённым подходам.',
    linked ? strict.current : { ...observed, reps })
}

export function oracleDecisionToken({ evidence, recommendation }: ReturnType<typeof forecastProgression>) {
  return JSON.stringify([evidence.modelVersion, evidence.sessionId, evidence.exerciseId, evidence.revision,
    evidence.signature, recommendation.kind, recommendation.proposed])
}

export function guidedRecommendation(session: WorkoutSession, exercise: SessionExercise, includeWarmup = true) {
  return forecastProgression(session, exercise, includeWarmup).recommendation
}

export const completionRecommendation = guidedRecommendation

export function plannedExerciseGoal(exercise: SessionExercise) {
  const work = exercise.sets.filter((set) => set.kind === 'work')
  const plan = exercise.adjusted
  const load = baseLoad(plan, plan.kind === 'timed' ? undefined :
    work.map(({ target }) => target.goalReps ?? target.minReps ?? plan.minReps))
  const weight = activeWorkWeight(exercise)
  return { load: { ...load, ...(weight === undefined ? {} : { weight }),
    ...(plan.warmupGoals ? { warmupGoals: plan.warmupGoals } : {}) }, count: work.length }
}

export function comparableWorkingFacts(current: SessionExercise, previous: SessionExercise) {
  const left = current.base
  const right = previous.base
  if (current.exerciseId !== previous.exerciseId || current.equipment !== previous.equipment ||
    left.kind !== right.kind || current.skipped || previous.skipped) return false
  if ('baseWeight' in left && (!('baseWeight' in right) || left.unit !== right.unit || left.weightBasis !== right.weightBasis)) return false
  const work = current.sets.filter(({ kind }) => kind === 'work')
  const prior = previous.sets.filter(({ kind }) => kind === 'work')
  return work.length > 0 && work.length === prior.length && work.every((set, index) => {
    const other = prior[index]!
    if (set.status !== 'done' || other.status !== 'done' || !set.actual || !other.actual) return false
    if (left.kind === 'timed') return set.actual.seconds !== undefined && other.actual.seconds !== undefined
    return set.actual.reps !== undefined && other.actual.reps !== undefined &&
      (!('baseWeight' in left) || (set.actual.weight !== undefined && set.actual.weight === other.actual.weight))
  })
}

export function comparablePerformance(session: WorkoutSession, exercise: SessionExercise, previous: WorkoutSession, other: SessionExercise) {
  if (exercise.exerciseId !== other.exerciseId || exercise.role !== other.role ||
    exercise.base.progression !== other.base.progression) return
  if ('minReps' in exercise.base && 'minReps' in other.base &&
    (exercise.base.method !== other.base.method || exercise.base.tempo !== other.base.tempo)) return
  if (!exercise.origin || !other.origin) {
    if (comparableWorkingFacts(exercise, other)) {
      return { current: exercisePerformance(exercise).total, previous: exercisePerformance(other).total, local: true }
    }
  } else if (comparableSessions(session, exercise, previous, other, true) && comparableWorkingFacts(exercise, other)) {
    const current = exercisePerformance(exercise)
    const prior = exercisePerformance(other)
    if (current.completed === current.required && current.recorded === current.required &&
      prior.completed === prior.required && prior.recorded === prior.required) {
      return { current: current.actual, previous: prior.actual, local: false }
    }
  }
}

export function comparePerformance(session: WorkoutSession, exercise: SessionExercise, history: WorkoutSession[]) {
  const prior = history.filter((other) => other.endedAt !== null && (workoutDate(other) < workoutDate(session) ||
    (workoutDate(other) === workoutDate(session) && other.startedAt < session.startedAt)))
    .sort((a, b) => workoutDate(b).localeCompare(workoutDate(a)) || b.startedAt - a.startedAt)
    .flatMap((other) => other.exercises.flatMap((item) => comparablePerformance(session, exercise, other, item) ?? []))
  const previous = prior[0]
  if (!previous) return
  return {
    previous: previous.previous, delta: previous.current - previous.previous,
    record: prior.every(({ current, previous }) => current > previous),
  }
}
