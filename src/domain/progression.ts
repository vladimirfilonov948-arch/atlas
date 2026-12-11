import type { SessionExercise, SetTarget, WorkoutSession } from './sessions'
import { parsePrescription, weightBases, weightUnits } from './workouts'
import type { Prescription, WarmupGoal, WorkGoal } from './workouts'
import { number, record } from './validation'

export interface ProgressionPolicy {
  allowMedium: boolean
  autoWeight?: boolean
  minSeconds: number
  maxSeconds: number
}

export const defaultPolicy: ProgressionPolicy = { allowMedium: false, minSeconds: 1, maxSeconds: 3600 }

export interface ProgressionLoad {
  workGoals?: WorkGoal[]
  warmupGoals?: WarmupGoal[]
  workSets?: number
  weight?: number
  unit?: keyof typeof weightUnits
  weightBasis?: keyof typeof weightBases
  seconds?: number
  reps?: number[]
}

export interface ProgressionOrigin {
  positionId: string
  policy: ProgressionPolicy
  required: { id: string; target: SetTarget }[]
  generation?: string
  programBasis?: string
}

export type RecommendationKind = 'increase' | 'reps' | 'hold' | 'warning' | 'insufficient' | 'manual'
export interface Recommendation {
  kind: RecommendationKind
  current: ProgressionLoad
  proposed: ProgressionLoad
  reason: string
  warnings: string[]
  sourceSessionId: string
  requiresConfirmation: true
  confidence?: 'предварительная' | 'подтверждённая'
}

export interface ProgressionState {
  id: string
  templateId: string
  positionId: string
  exerciseId: string
  policy: ProgressionPolicy
  generation: string
  basis: string
  reps?: number[]
}

export interface ProgressionRecord {
  id: string
  templateId: string
  positionId: string
  exerciseId: string
  exerciseName: string
  templateName: string
  sourceId: string
  sourceExerciseId: string
  sourceEndedAt: number
  sourceStartedAt: number
  modelVersion?: number
  evidence: string
  basis: string
  generation?: string
  recommendation: Recommendation
  applied?: ProgressionLoad
  auto?: string
  status: 'pending' | 'accepted' | 'rejected' | 'review'
  needsReview: boolean
  sourceDeleted: boolean
}

export interface ProgressionChange {
  id: string
  templateId: string
  positionId: string
  exerciseId: string
  exerciseName: string
  templateName: string
  at: number
  before: ProgressionLoad
  after: ProgressionLoad
  reason: string
  source: 'recommendation' | 'manual' | 'reset'
  sessionId?: string
  memory?: {
    sourceExerciseId: string
    candidate: string
    evidence: string
    scope: 'template' | 'plan' | 'session'
    destinationId: string
  }
}

export function progressionKey(templateId: string, positionId: string) {
  return JSON.stringify([templateId, positionId])
}

export function progressionBasis(plan: Prescription, includeMatrix = true) {
  return JSON.stringify([
    plan.kind, plan.progression, plan.workSets,
    ...('minReps' in plan ? [plan.minReps, plan.maxReps, plan.rir] : [plan.durationSeconds, plan.durationStep]),
    ...('baseWeight' in plan ? [plan.unit, plan.weightBasis, plan.baseWeight, plan.weightStep] : []),
    ...(includeMatrix && plan.workGoals ? [plan.workGoals.map(({ weight, reps, seconds }) => [weight, reps, seconds])] : []),
  ])
}

export function sourceProgramBasis(exercise: SessionExercise) {
  return exercise.origin?.programBasis ?? progressionBasis(exercise.base)
}

export function applySessionGoal(destination: Prescription, load: ProgressionLoad, policy: ProgressionPolicy, source?: SessionExercise) {
  const count = source?.origin?.programBasis === undefined ? undefined : load.workGoals?.length ?? load.reps?.length
  return applyLoad(destination, count !== undefined && count !== destination.workSets && load.workSets === undefined
    ? { ...load, workSets: count } : load, policy)
}

export function baseLoad(plan: Prescription, reps?: number[]): ProgressionLoad {
  if (plan.workGoals) return loadFromWorkGoals(plan, plan.workGoals)
  if (plan.kind === 'timed') return Number.isFinite(plan.durationSeconds) ? { seconds: plan.durationSeconds } : {}
  const count = Number.isInteger(plan.workSets) && plan.workSets > 0 && plan.workSets <= 50 ? plan.workSets : 0
  return {
    ...('baseWeight' in plan && Number.isFinite(plan.baseWeight) ? { weight: plan.baseWeight, unit: plan.unit, weightBasis: plan.weightBasis } : {}),
    ...(count && Number.isFinite(plan.minReps) ? { reps: reps ? [...reps] : Array.from({ length: count }, () => plan.minReps) } : {}),
  }
}

export function loadFromWorkGoals(plan: Prescription, workGoals: WorkGoal[]): ProgressionLoad {
  const first = workGoals[0]
  const unit = 'baseWeight' in plan ? { unit: plan.unit, weightBasis: plan.weightBasis } : {}
  return { ...unit, workGoals,
    ...(first?.weight !== undefined && workGoals.every(goal => goal.weight === first.weight) ? { weight: first.weight } : {}),
    ...(first?.seconds !== undefined && workGoals.every(goal => goal.seconds === first.seconds) ? { seconds: first.seconds } : {}),
    ...(first?.reps !== undefined ? { reps: workGoals.flatMap(goal => goal.reps === undefined ? [] : [goal.reps]) } : {}),
  }
}

export function parsePolicy(value: unknown): ProgressionPolicy {
  const input = record(value)
  const minSeconds = number(input.minSeconds, 'Минимальное время', 1, 3600, true)
  const maxSeconds = number(input.maxSeconds, 'Максимальное время', minSeconds, 3600, true)
  if (typeof input.allowMedium !== 'boolean') throw new Error('Некорректная настройка средней недели.')
  if (input.autoWeight !== undefined && typeof input.autoWeight !== 'boolean') throw new Error('Некорректное разрешение повышения веса.')
  return { allowMedium: input.allowMedium, minSeconds, maxSeconds,
    ...(input.autoWeight !== undefined ? { autoWeight: input.autoWeight } : {}) }
}

export function applyLoad(original: Prescription, load: ProgressionLoad, policy: ProgressionPolicy): { plan: Prescription; reps?: number[] | undefined } {
  if (load.workGoals) {
    const workSets = number(load.workSets ?? original.workSets, 'Рабочие подходы', 1, 50, true)
    if ('baseWeight' in original && ((load.unit !== undefined && load.unit !== original.unit) ||
      (load.weightBasis !== undefined && load.weightBasis !== original.weightBasis))) throw new Error('Способ учёта веса изменился.')
    const workGoals = load.workGoals
    const first = workGoals[0]
    const plan = parsePrescription({ ...original, workSets, workGoals,
      ...(original.kind === 'timed' ? { durationSeconds: first?.seconds } :
        'baseWeight' in original ? { baseWeight: first?.weight } : {}),
      ...(load.warmupGoals ? { warmupSets: load.warmupGoals.length, warmupGoals: load.warmupGoals } : {}),
    })
    for (const goal of workGoals) {
      if (plan.kind === 'timed') number(goal.seconds, 'Длительность', policy.minSeconds, policy.maxSeconds, true)
      else number(goal.reps, 'Цель повторений', plan.minReps, plan.maxReps, true)
    }
    const weights = workGoals.flatMap(goal => goal.weight === undefined ? [] : [goal.weight])
    if (load.warmupGoals && weights.length && load.warmupGoals.some(goal => goal.weight !== undefined && goal.weight >= Math.min(...weights))) {
      throw new Error('Разминочный вес должен быть меньше рабочего.')
    }
    return { plan, reps: undefined }
  }
  const { workGoals: _matrix, ...legacy } = original
  const plan = load.workSets === undefined ? legacy : {
    ...legacy, workSets: number(load.workSets, 'Рабочие подходы', 1, 50, true),
  }
  if (plan.kind === 'timed') {
    return { plan: { ...plan, durationSeconds: number(load.seconds, 'Длительность', policy.minSeconds, policy.maxSeconds, true) } }
  }
  if (!load.reps || load.reps.length !== plan.workSets) throw new Error('Нужна цель повторений для каждого рабочего подхода.')
  if ('baseWeight' in plan && ((load.unit !== undefined && load.unit !== plan.unit) ||
    (load.weightBasis !== undefined && load.weightBasis !== plan.weightBasis))) throw new Error('Способ учёта веса изменился.')
  const reps = Array.from(load.reps, (value) => number(value, 'Цель повторений', plan.minReps, plan.maxReps, true))
  const updated = 'baseWeight' in plan
    ? { ...plan, baseWeight: number(load.weight, 'Базовый вес', 0, 2000) } : plan
  if (!load.warmupGoals) return { plan: updated, reps }
  if ('baseWeight' in updated && load.warmupGoals.some(({ weight }) => weight !== undefined && weight >= updated.baseWeight)) {
    throw new Error('Разминочный вес должен быть меньше рабочего.')
  }
  return { plan: parsePrescription({ ...updated, warmupSets: load.warmupGoals.length, warmupGoals: load.warmupGoals }), reps }
}

export function targetsEqual(a: SetTarget, b: SetTarget, ignoreRepGoal = false) {
  return a.weight === b.weight && a.minReps === b.minReps && a.maxReps === b.maxReps &&
    a.seconds === b.seconds && a.rir === b.rir && (ignoreRepGoal || a.goalReps === b.goalReps)
}

export function comparableSessions(a: WorkoutSession, x: SessionExercise, b: WorkoutSession, y: SessionExercise, ignoreRepGoal = false) {
  const basis = (plan: Prescription) => progressionBasis(plan, !ignoreRepGoal)
  return a.templateId === b.templateId && x.exerciseId === y.exerciseId &&
    !!x.origin && x.origin.positionId === y.origin?.positionId &&
    basis(x.base) === basis(y.base) &&
    basis(x.adjusted) === basis(y.adjusted) &&
    a.week?.type === b.week?.type && x.origin.required.length === y.origin.required.length &&
    x.origin.required.every((set, index) => {
      const other = y.origin?.required[index]
      return other && targetsEqual(set.target, other.target, ignoreRepGoal)
    })
}

function targetSignature(target: SetTarget) {
  return [target.weight, target.minReps, target.maxReps, target.seconds, target.rir, target.goalReps]
}

export function revisedWorkSets(exercise: SessionExercise) {
  const original = exercise.origin?.required.length ?? exercise.base.workSets
  const actual = exercise.sets.filter(({ kind }) => kind === 'work').length
  const count = exercise.adjusted.workSets
  return count !== original && count === actual ? count : undefined
}

// Drafts and notes do not affect a confirmed result. A deliberate count change includes the current plan in its evidence.
export function progressionEvidence(exercise: SessionExercise, includeWarmup = false, allWorkRows = false) {
  const pain = exercise.sets.some((set) => set.kind === 'work' && set.status === 'done' && set.actual?.pain)
  const count = revisedWorkSets(exercise)
  const required = !allWorkRows && count === undefined && !exercise.finishedEarly
    ? exercise.origin?.required : exercise.sets.filter(({ kind }) => kind === 'work')
  return JSON.stringify([exercise.skipped, pain, required?.map(({ id, target }) => {
    const set = exercise.sets.find((item) => item.id === id)
    const value = set?.actual
    return [id, targetSignature(target), set?.status, set && targetSignature(set.target), value?.weight, value?.reps, value?.seconds,
      value?.rir, value?.technique, value?.pain]
  }), ...(count === undefined ? [] : [count]), ...(exercise.finishedEarly ? ['early'] : []),
  ...(includeWarmup ? [exercise.sets.filter(({ kind }) => kind === 'warmup').map(({ id, target, status, actual }) =>
    [id, targetSignature(target), status, actual?.weight, actual?.reps, actual?.seconds, actual?.technique, actual?.pain])] : [])])
}

export function initialProgressionLoad(exercise: SessionExercise) {
  const plan = exercise.base
  const scheduled = exercise.origin?.required ?? []
  return baseLoad(plan, plan.kind !== 'timed' && Number.isInteger(plan.workSets) && plan.workSets <= 50 && scheduled.some((set) => set.target.goalReps !== undefined)
    ? Array.from({ length: plan.workSets }, (_, index) => scheduled[index]?.target.goalReps ?? plan.minReps) : undefined)
}
