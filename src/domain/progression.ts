import type { SessionExercise, SetTarget, WorkoutSession } from './sessions'
import { parsePrescription, weightBases, weightUnits } from './workouts'
import type { Prescription, WarmupGoal } from './workouts'
import { number, record } from './validation'

export interface ProgressionPolicy {
  allowMedium: boolean
  autoWeight?: boolean
  minSeconds: number
  maxSeconds: number
}

export const defaultPolicy: ProgressionPolicy = { allowMedium: false, minSeconds: 1, maxSeconds: 3600 }

export interface ProgressionLoad {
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

export function progressionBasis(plan: Prescription) {
  return JSON.stringify([
    plan.kind, plan.progression, plan.workSets,
    ...('minReps' in plan ? [plan.minReps, plan.maxReps, plan.rir] : [plan.durationSeconds, plan.durationStep]),
    ...('baseWeight' in plan ? [plan.unit, plan.weightBasis, plan.baseWeight, plan.weightStep] : []),
  ])
}

export function baseLoad(plan: Prescription, reps?: number[]): ProgressionLoad {
  if (plan.kind === 'timed') return Number.isFinite(plan.durationSeconds) ? { seconds: plan.durationSeconds } : {}
  const count = Number.isInteger(plan.workSets) && plan.workSets > 0 && plan.workSets <= 50 ? plan.workSets : 0
  return {
    ...('baseWeight' in plan && Number.isFinite(plan.baseWeight) ? { weight: plan.baseWeight, unit: plan.unit, weightBasis: plan.weightBasis } : {}),
    ...(count && Number.isFinite(plan.minReps) ? { reps: reps ? [...reps] : Array.from({ length: count }, () => plan.minReps) } : {}),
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

export function applyLoad(original: Prescription, load: ProgressionLoad, policy: ProgressionPolicy) {
  const plan = load.workSets === undefined ? original : {
    ...original, workSets: number(load.workSets, 'Рабочие подходы', 1, 50, true),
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
  return a.templateId === b.templateId && x.exerciseId === y.exerciseId &&
    !!x.origin && x.origin.positionId === y.origin?.positionId &&
    progressionBasis(x.base) === progressionBasis(y.base) &&
    progressionBasis(x.adjusted) === progressionBasis(y.adjusted) &&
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
export function progressionEvidence(exercise: SessionExercise, includeWarmup = false) {
  const pain = exercise.sets.some((set) => set.kind === 'work' && set.status === 'done' && set.actual?.pain)
  const count = revisedWorkSets(exercise)
  const required = count === undefined && !exercise.finishedEarly ? exercise.origin?.required : exercise.sets.filter(({ kind }) => kind === 'work')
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

export function evaluateProgression(
  session: WorkoutSession, exercise: SessionExercise, policy = exercise.origin?.policy ?? defaultPolicy,
): Recommendation {
  const plan = exercise.base
  const scheduled = exercise.origin?.required ?? []
  const current = initialProgressionLoad(exercise)

  function result(kind: RecommendationKind, reason: string, proposed = current, warnings: string[] = []): Recommendation {
    return { kind, current, proposed, reason, warnings, sourceSessionId: session.id, requiresConfirmation: true }
  }

  try {
    parsePrescription(plan)
    parsePolicy(policy)
  } catch {
    return result('insufficient', 'Некорректные параметры базовой нагрузки.')
  }
  if (exercise.sets.some((set) => set.kind === 'work' && set.status === 'done' && set.actual?.pain)) {
    return result('warning', 'В рабочем подходе отмечена боль или дискомфорт.', current, ['Повышение нагрузки заблокировано.'])
  }
  if (plan.progression === 'manual') return result('manual', 'Ручной режим. Здесь показаны подтверждённые результаты.')
  if (!exercise.origin || !scheduled.length || session.endedAt === null) {
    return result('insufficient', 'Нет снимка позиции шаблона и обязательных подходов.')
  }
  if (session.week?.type === 'light') return result('hold', 'Лёгкая неделя. Базовая нагрузка сохраняется.')
  if (session.week?.type === 'medium' && !policy.allowMedium) return result('hold', 'Средняя неделя отключена для оценки в этой позиции.')
  if (exercise.skipped || scheduled.length < plan.workSets) return result('insufficient', 'Плановых рабочих подходов меньше базового количества или упражнение пропущено.')

  const required = scheduled.map(({ id, target }) => ({ entry: exercise.sets.find((set) => set.id === id), target }))
  if (required.some(({ entry }) => !entry || entry.kind !== 'work' || entry.status !== 'done' || !entry.actual)) {
    return result('insufficient', 'Часть обязательных рабочих подходов пропущена или осталась без подтверждения.')
  }
  if (required.some(({ entry, target }) => !entry || !targetsEqual(entry.target, target))) {
    return result('insufficient', 'План обязательных подходов изменился во время тренировки.')
  }
  if (required.some(({ entry }) => entry?.actual?.technique === 'poor')) return result('warning', 'Техника хотя бы в одном обязательном подходе отмечена как плохая.')
  if (required.some(({ entry, target }) => !entry?.actual?.technique ||
    (plan.kind === 'timed' ? !Number.isFinite(entry.actual.seconds) :
      !Number.isFinite(entry.actual.reps) || !Number.isFinite(entry.actual.rir) || target.rir === undefined) ||
    ('baseWeight' in plan && !Number.isFinite(entry.actual.weight)))) {
    return result('insufficient', 'Для оценки не хватает фактических значений, RIR или оценки техники.')
  }
  if (required.some(({ entry, target }) => (entry?.actual?.rir ?? Infinity) < (target.rir ?? 0))) {
    return result('warning', 'В обязательном подходе фактический RIR ниже планового.')
  }

  if (plan.kind === 'timed') {
    const step = plan.durationStep
    if (!step || !Number.isFinite(step) || step <= 0 || plan.durationSeconds < policy.minSeconds || plan.durationSeconds > policy.maxSeconds) {
      return result('insufficient', 'Некорректный шаг или границы длительности.')
    }
    if (required.some(({ entry, target }) => (entry?.actual?.seconds ?? 0) < Math.max(plan.durationSeconds, target.seconds ?? 0))) {
      return result('hold', 'Не все обязательные подходы достигли плановой длительности.')
    }
    const seconds = Math.min(policy.maxSeconds, plan.durationSeconds + step)
    return seconds > plan.durationSeconds ? result('increase', 'Все обязательные подходы достигли цели по времени.', { seconds })
      : result('hold', 'Достигнут максимум длительности.')
  }

  if ('baseWeight' in plan && required.some(({ entry, target }) => {
    const weight = entry?.actual?.weight ?? NaN
    return plan.kind === 'assisted'
      ? weight > Math.min(plan.baseWeight, target.weight ?? plan.baseWeight) + 1e-8
      : weight + 1e-8 < Math.max(plan.baseWeight, target.weight ?? plan.baseWeight)
  })) return result('insufficient', 'Фактическая нагрузка обязательных подходов ниже сопоставимого базового плана.')

  const upper = required.every(({ entry }) => (entry?.actual?.reps ?? 0) >= plan.maxReps)
  const linearMet = required.every(({ entry, target }) => (entry?.actual?.reps ?? 0) >= (target.goalReps ?? target.minReps ?? plan.minReps))
  const canIncrease = plan.progression === 'linear' ? linearMet : upper
  if ('baseWeight' in plan && canIncrease) {
    if (!Number.isFinite(plan.weightStep) || plan.weightStep <= 0 || !Number.isFinite(plan.baseWeight) ||
      plan.baseWeight < 0 || plan.baseWeight > 2000) return result('insufficient', 'Некорректный вес или шаг изменения.')
    const raw = plan.baseWeight + (plan.kind === 'assisted' ? -plan.weightStep : plan.weightStep)
    const weight = Math.min(2000, Math.max(0, Math.round(raw * 1e9) / 1e9))
    if (weight === plan.baseWeight) return result('hold', 'Достигнута граница рабочего веса или противовеса.')
    return result('increase', plan.progression === 'double'
      ? 'Все обязательные подходы достигли верхней границы.' : 'Все обязательные подходы достигли плановых целей.',
    { ...current, weight, reps: Array.from({ length: plan.workSets }, () => plan.minReps) })
  }
  if (plan.progression === 'linear' && 'baseWeight' in plan) return result('hold', 'План повторений выполнен не во всех обязательных подходах.')

  const reps = (current.reps ?? []).map((goal, index) => {
    const actual = required[index]?.entry?.actual?.reps ?? 0
    if (actual < goal) return goal
    return Math.min(plan.maxReps, Math.max(goal, actual + (actual < plan.maxReps ? 1 : 0)))
  })
  if (reps.some((goal, index) => goal !== current.reps?.[index])) {
    return result('reps', 'Сохраняем нагрузку и предлагаем посильную цель повторений по каждому подходу.', { ...current, reps })
  }
  return result('hold', upper ? 'Достигнута верхняя граница повторений.' : 'Сохраняем текущую цель до следующего сопоставимого результата.')
}
