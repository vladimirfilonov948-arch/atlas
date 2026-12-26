import { comparableKey, isEarlierCompleted } from './analytics'
import { exerciseVolume, workoutDate } from './sessions'
import { confirmedWorkGoal, goalFromTarget, proposeWorkGoals, sameWeight } from './workProgression'
import { baseLoad, comparableSessions, defaultPolicy, initialProgressionLoad, loadFromWorkGoals, parsePolicy, progressionEvidence, targetsEqual } from './progression'
import type { ProgressionLoad, Recommendation } from './progression'
import type { SessionExercise, SetTarget, WorkoutSession } from './sessions'
import { parsePrescription, workGoalsFor } from './workouts'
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
    const limit = Math.min(...workGoalsFor(plan).flatMap(row => row.weight === undefined ? [] : [row.weight]),
      ...(workingGoal.workGoals?.flatMap(row => row.weight === undefined ? [] : [row.weight]) ?? []),
      workingGoal.weight ?? plan.baseWeight)
    if (weight <= last.weight! || weight >= limit || goals.some(goal => goal.weight! >= limit)) return
    last.weight = weight
  }
  return goals
}

function compareAmounts(actual: number, reference: number, actualSets: number, referenceSets = actualSets) {
  return reference > 0 && actualSets > 0
    ? { actual, reference, actualSets, referenceSets, percent: (actual - reference) * 100 / reference } : undefined
}

export const oracleModelVersion = 3

export function forecastProgression(session: WorkoutSession, exercise: SessionExercise, includeWarmup = true) {
  const base = exercise.base
  const policy = exercise.origin?.policy ?? defaultPolicy
  const work = exercise.sets.filter(set => set.kind === 'work')
  const baselineTargets = new Map(exercise.origin?.required.map(row => [row.id, row.target]))
  const originalPerformance = exercisePerformance(exercise)
  const completedWork = work.filter(row => row.status === 'done')
  const early = !!exercise.finishedEarly && completedWork.length > 0 && completedWork.length < work.length
  const rows = early ? completedWork : work
  const performance = early || rows.length !== originalPerformance.required ? exercisePerformance(exercise, rows) : originalPerformance
  const countChanged = rows.length !== base.workSets
  const structureChanged = countChanged || !!exercise.origin &&
    (baselineTargets.size !== rows.length || rows.some(row => !baselineTargets.has(row.id)))
  const inputs = rows.map(set => {
    const target = set.status === 'skipped' ? baselineTargets.get(set.id) ?? set.target : set.target
    return { goal: goalFromTarget(base, target), fact: confirmedWorkGoal(base, set.status === 'done' ? set.actual : undefined) }
  })
  const observed = inputs.filter(({ fact }) => fact !== undefined)
  const complete = observed.length === rows.length && rows.length > 0
  const partial = session.endedAt === null && !complete
  const missingTechnique = completedWork.filter(({ actual }) => !actual?.technique).map(({ id }) => id)
  const missingRir = base.kind === 'timed' ? [] : completedWork.filter(({ actual }) => actual?.rir === undefined).map(({ id }) => id)
  const missing = [...(missingRir.length ? ['RIR'] : []), ...(missingTechnique.length ? ['техника'] : [])]
  const current = initialProgressionLoad(exercise)
  const baselineGoals = workGoalsFor(base, current.reps)
  const volume = exerciseVolume(exercise)
  const mixedWeights = observed.length > 1 && observed.some(({ fact }) => !sameWeight(fact?.weight, observed[0]?.fact?.weight))
  const liveWork = work.filter(({ status }) => status !== 'skipped')
  const comparisons = {
    unit: base.kind === 'timed' ? 'seconds' as const : 'reps' as const,
    initialPlan: exercise.origin ? compareAmounts(originalPerformance.matchedActual, originalPerformance.matchedPlan, originalPerformance.matched) : undefined,
    currentPlan: compareAmounts(originalPerformance.liveActual, originalPerformance.livePlan, originalPerformance.liveMatched),
    fullOriginalPlan: exercise.origin ? compareAmounts(originalPerformance.total, originalPerformance.plan, originalPerformance.recorded, baselineTargets.size) : undefined,
    fullCurrentPlan: compareAmounts(originalPerformance.total, originalPerformance.liveTotal, originalPerformance.recorded, liveWork.length),
  }

  function result(kind: Recommendation['kind'], reason: string, proposal = current,
    options: { limited?: boolean; warnings?: string[]; weightStep?: boolean } = {}) {
    const status = options.limited ? 'limited' : kind === 'insufficient' ? 'insufficient' : partial ? 'interim' : 'final'
    const warmupGoals = includeWarmup && status === 'final' && complete && kind !== 'manual'
      ? nextWarmup(exercise, proposal) : undefined
    const proposed = warmupGoals ? { ...proposal, warmupGoals } : proposal
    const unchangedAtStart = rows.every((set, index) => {
      const origin = baselineTargets.get(set.id)
      return origin && targetsEqual(set.target, origin) && sameWeight(inputs[index]?.fact?.weight, origin.weight)
    })
    const automaticBlockers = [
      ...(!exercise.origin ? ['local-exercise' as const] : []),
      ...(exercise.origin?.programBasis !== undefined ? ['planned-override' as const] : []),
      ...(session.endedAt === null ? ['session-open' as const] : []),
      ...(countChanged ? ['changed-volume' as const] : []),
      ...(mixedWeights ? ['mixed-load' as const] : []),
      ...(missing.length ? ['missing-assessment' as const] : []),
      ...(warmupGoals ? ['warmup-goals' as const] : []),
      ...(policy.autoWeight !== true ? ['manual-policy' as const] : []),
      ...(!complete || !unchangedAtStart || !options.weightStep || status !== 'final' ? ['requires-manual-review' as const] : []),
    ]
    const recommendation: Recommendation = {
      kind: warmupGoals && kind === 'hold' ? 'reps' : kind,
      current, proposed, reason: (early ? `Досрочное завершение. Выполнено ${rows.length} из ${work.length} рабочих подходов. ` : '') + reason +
        (missing.length && !options.limited && observed.length ? ` Без оценки: ${missing.join(' и ')}.` : ''),
      warnings: options.warnings ?? [], sourceSessionId: session.id, requiresConfirmation: true,
      confidence: status === 'final' && !missing.length ? 'подтверждённая' : 'предварительная',
    }
    const evidence = { sessionId: session.id, exerciseId: exercise.id, revision: session.revision,
      modelVersion: oracleModelVersion, signature: progressionEvidence(exercise, !!warmupGoals, true) }
    const nextById = new Map(rows.map((row, index) => [row.id, proposed.workGoals?.[index]]))
    return { recommendation, performance, originalPerformance, early, status, evidence, canAutoApply: automaticBlockers.length === 0,
      analysis: { comparisons, automaticBlockers, missingTechnique, missingRir, mixedWeights, volume,
        volumePartial: volume !== undefined && completedWork.some(({ actual }) => actual?.weight === undefined || actual.reps === undefined),
        context: { kind: base.kind, progression: base.progression, role: exercise.role,
          method: 'method' in base ? base.method : undefined, weightUnit: 'unit' in base ? base.unit : undefined,
          weightBasis: 'weightBasis' in base ? base.weightBasis : undefined, policy, week: session.week },
        work: work.map(({ id, target, status, actual }) => ({ id, initialTarget: baselineTargets.get(id), target, status,
          actual: status === 'done' ? actual : undefined, next: nextById.get(id) })) },
    }
  }

  try {
    parsePrescription(base)
    parsePolicy(policy)
  } catch {
    return result('insufficient', 'Некорректные параметры базовой нагрузки.')
  }
  if (completedWork.some(({ actual }) => actual?.pain)) {
    return result('warning', 'В рабочем подходе отмечена боль или дискомфорт.', current,
      { limited: true, warnings: ['Отмечен дискомфорт. Повышение веса не предлагается.'] })
  }
  if (session.gentle || session.carryChanges === false) {
    return result('hold', session.gentle ? 'Щадящая тренировка. Пересчёт пропущен.' : 'Перенос изменений для этой тренировки отключён.', current, { limited: true })
  }
  const week = session.week
  if (week && (week.type === 'light' || week.type === 'medium' && !policy.allowMedium ||
    week.factors.setFactor !== 1 || 'baseWeight' in base && week.factors.weightFactor !== 1)) {
    return result('hold', 'На этой неделе нагрузка изменена по циклу. Пересчёт пропущен.', current, { limited: true })
  }
  if (completedWork.some(({ id, actual, target }) => actual?.technique === 'poor' || actual?.technique === 'fair' ||
    (actual?.rir !== undefined && actual.rir < Math.max(target.rir ?? 0, baselineTargets.get(id)?.rir ?? 0)))) {
    return result('warning', completedWork.some(row => row.actual?.technique === 'poor' || row.actual?.technique === 'fair')
      ? 'Отмечены отклонения техники. Повышение не предлагается.' : 'Запас повторений ниже цели. Повышение не предлагается.', current, { limited: true })
  }
  if (exercise.skipped || !observed.length || !rows.length || rows.length > 50) {
    return result('insufficient', 'Для оценки нужны подтверждённые рабочие подходы.')
  }

  const { goals, increasedWeight, increasedTime } = proposeWorkGoals(base, inputs, policy, complete && !structureChanged)
  const proposed = { ...loadFromWorkGoals(base, goals), ...(countChanged ? { workSets: goals.length } : {}) }
  const changed = countChanged || goals.some((goal, index) => {
    const before = baselineGoals[index]
    return !before || goal.reps !== before.reps || goal.seconds !== before.seconds || !sameWeight(goal.weight, before.weight)
  })
  const explanation = complete ? '' : 'Для незаписанных подходов остаются их цели. '
  const reduced = goals.some((goal, i) => {
    const fact = inputs[i]?.fact
    if (goal.weight === undefined || fact?.weight === undefined) return false
    return base.kind === 'assisted' ? goal.weight > fact.weight : goal.weight < fact.weight
  })
  if (reduced) return result('reps', explanation + 'Повторов меньше нижней границы. В этих подходах нагрузка снижена на один шаг.', proposed)
  if (base.progression === 'manual') {
    return result('manual', explanation + 'Ориентир по подтверждённым подходам в пределах плана.', proposed)
  }
  if (increasedWeight || increasedTime) {
    return result('increase', explanation + (increasedWeight ? 'Цели достигнуты. Вес меняется на заданный шаг для каждого подхода.'
      : 'Время увеличено в подходах, достигших цели.'), proposed, { weightStep: increasedWeight })
  }
  return result(changed ? 'reps' : 'hold', explanation + (changed ? 'Следующая цель рассчитана по факту каждого подхода.'
    : 'Цели рабочих подходов сохранены.'), proposed)
}

export function oracleDecisionToken({ evidence, recommendation }: ReturnType<typeof forecastProgression>) {
  return JSON.stringify([evidence.modelVersion, evidence.sessionId, evidence.exerciseId, evidence.revision,
    evidence.signature, recommendation.kind, recommendation.proposed])
}

export function plannedExerciseGoal(exercise: SessionExercise) {
  const work = exercise.sets.filter(set => set.kind === 'work')
  const plan = exercise.adjusted
  const load = work.length ? loadFromWorkGoals(plan, work.map(set => goalFromTarget(plan, set.target))) : baseLoad(plan)
  return { load: { ...load, ...(plan.warmupGoals ? { warmupGoals: plan.warmupGoals } : {}) }, count: work.length }
}

export function comparableWorkingFacts(current: SessionExercise, previous: SessionExercise) {
  const left = current.base
  if (current.exerciseId !== previous.exerciseId || current.equipment !== previous.equipment ||
    comparableKey(current) !== comparableKey(previous) || current.skipped || previous.skipped) return false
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
  if (session.week?.type !== previous.week?.type || exercise.role !== other.role ||
    exercise.base.progression !== other.base.progression) return
  if ('minReps' in exercise.base && 'minReps' in other.base &&
    (exercise.base.method !== other.base.method || exercise.base.tempo !== other.base.tempo)) return
  if (!comparableWorkingFacts(exercise, other)) return
  if (!exercise.origin || !other.origin) {
    return { current: exercisePerformance(exercise).total, previous: exercisePerformance(other).total, local: true }
  }
  if (!comparableSessions(session, exercise, previous, other, true)) return
  const current = exercisePerformance(exercise)
  const prior = exercisePerformance(other)
  if (current.completed === current.required && current.recorded === current.required &&
    prior.completed === prior.required && prior.recorded === prior.required) {
    return { current: current.actual, previous: prior.actual, local: false }
  }
}

export function comparePerformance(session: WorkoutSession, exercise: SessionExercise, history: WorkoutSession[]) {
  const prior = history.filter((other) => isEarlierCompleted(other, session))
    .sort((a, b) => workoutDate(b).localeCompare(workoutDate(a)) || b.startedAt - a.startedAt)
    .flatMap((other) => other.exercises.flatMap((item) => comparablePerformance(session, exercise, other, item) ?? []))
  const previous = prior[0]
  if (!previous) return
  return {
    previous: previous.previous, delta: previous.current - previous.previous,
    record: prior.every(({ current, previous }) => current > previous),
  }
}
