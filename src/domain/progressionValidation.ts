import { parsePolicy, progressionKey } from './progression'
import type { ProgressionChange, ProgressionLoad, ProgressionRecord, ProgressionState, Recommendation } from './progression'
import { parseWarmupGoals, parseWorkGoals, weightBases, weightUnits } from './workouts'
import { number, option, record, string } from './validation'

const kinds = { increase: 1, reps: 1, hold: 1, warning: 1, insufficient: 1, manual: 1 }
const statuses = { pending: 1, accepted: 1, rejected: 1, review: 1 }
const sources = { recommendation: 1, manual: 1, reset: 1 }
const id = (value: unknown) => string(value, 'Идентификатор', 100)
const title = (value: unknown) => string(value, 'Название', 120)
const time = (value: unknown) => number(value, 'Время', 0, 8.64e15, true)

function boolean(value: unknown) {
  if (typeof value !== 'boolean') throw new Error('Некорректный логический признак.')
  return value
}

function reps(value: unknown) {
  if (!Array.isArray(value) || !value.length || value.length > 50) throw new Error('Некорректные цели повторений.')
  return Array.from(value, (item: unknown) => number(item, 'Повторения', 1, 1000, true))
}

export function parseProgressionLoad(value: unknown): ProgressionLoad {
  const row = record(value)
  const load = {
    ...(row.workGoals !== undefined ? { workGoals: parseWorkGoals(row.workGoals) } : {}),
    ...(row.weight !== undefined ? { weight: number(row.weight, 'Вес', 0, 2000) } : {}),
    ...(row.unit !== undefined ? { unit: option(row.unit, weightUnits, 'Единица веса') } : {}),
    ...(row.weightBasis !== undefined ? { weightBasis: option(row.weightBasis, weightBases, 'Способ учёта веса') } : {}),
    ...(row.seconds !== undefined ? { seconds: number(row.seconds, 'Длительность', 1, 3600, true) } : {}),
    ...(row.reps !== undefined ? { reps: reps(row.reps) } : {}),
    ...(row.workSets !== undefined ? { workSets: number(row.workSets, 'Рабочие подходы', 1, 50, true) } : {}),
    ...(row.warmupGoals !== undefined ? { warmupGoals: parseWarmupGoals(row.warmupGoals) } : {}),
  }
  const goals = load.workGoals
  const first = goals?.[0]
  if (goals && first && (load.workSets !== undefined && load.workSets !== goals.length ||
    goals.some(goal => (goal.seconds === undefined) !== (first.seconds === undefined) ||
      (goal.weight === undefined) !== (first.weight === undefined)) ||
    load.weight !== undefined && goals.some(goal => goal.weight !== load.weight) ||
    load.seconds !== undefined && goals.some(goal => goal.seconds !== load.seconds) ||
    load.reps && (load.reps.length !== goals.length || goals.some((goal, index) => goal.reps !== load.reps?.[index])))) {
    throw new Error('Сводная нагрузка не соответствует целям по подходам.')
  }
  return load
}

export function parseProgressionState(value: unknown): ProgressionState {
  const row = record(value)
  const templateId = id(row.templateId)
  const positionId = id(row.positionId)
  if (row.id !== progressionKey(templateId, positionId)) throw new Error('Некорректный ключ позиции.')
  return {
    id: row.id, templateId, positionId, exerciseId: id(row.exerciseId),
    policy: parsePolicy(row.policy), generation: id(row.generation), basis: string(row.basis, 'Параметры', 6000),
    ...(row.reps !== undefined ? { reps: reps(row.reps) } : {}),
  }
}

function parseRecommendation(value: unknown): Recommendation {
  const row = record(value)
  if (row.requiresConfirmation !== true || !Array.isArray(row.warnings) || row.warnings.length > 20) {
    throw new Error('Некорректная рекомендация.')
  }
  return {
    kind: option(row.kind, kinds, 'Тип рекомендации'), current: parseProgressionLoad(row.current),
    proposed: parseProgressionLoad(row.proposed), reason: string(row.reason, 'Причина', 600),
    warnings: Array.from(row.warnings, (warning: unknown) => string(warning, 'Предупреждение', 400)),
    sourceSessionId: id(row.sourceSessionId), requiresConfirmation: true,
    ...(row.confidence !== undefined ? { confidence: option(row.confidence,
      { предварительная: 'предварительная', подтверждённая: 'подтверждённая' }, 'Определённость') } : {}),
  }
}

export function parseProgressionRecord(value: unknown): ProgressionRecord {
  const row = record(value)
  const recommendation = parseRecommendation(row.recommendation)
  const sourceExerciseId = id(row.sourceExerciseId)
  if (row.sourceId !== recommendation.sourceSessionId || row.id !== progressionKey(recommendation.sourceSessionId, sourceExerciseId)) throw new Error('Некорректный ключ рекомендации.')
  const sourceStartedAt = time(row.sourceStartedAt)
  const sourceEndedAt = time(row.sourceEndedAt)
  if (sourceEndedAt < sourceStartedAt) throw new Error('Некорректные даты рекомендации.')
  return {
    id: row.id, templateId: id(row.templateId), positionId: id(row.positionId), exerciseId: id(row.exerciseId),
    exerciseName: title(row.exerciseName), templateName: title(row.templateName), sourceId: recommendation.sourceSessionId, sourceExerciseId,
    sourceStartedAt, sourceEndedAt,
    ...(row.modelVersion !== undefined ? { modelVersion: number(row.modelVersion, 'Версия ORACLE', 1, 1000, true) } : {}),
    evidence: string(row.evidence, 'Снимок результата', 30000),
    basis: string(row.basis, 'Параметры', 6000),
    ...(row.generation !== undefined ? { generation: id(row.generation) } : {}),
    recommendation, ...(row.auto !== undefined ? { auto: id(row.auto) } : {}), ...(row.applied !== undefined ? { applied: parseProgressionLoad(row.applied) } : {}), status: option(row.status, statuses, 'Статус рекомендации'),
    needsReview: boolean(row.needsReview), sourceDeleted: boolean(row.sourceDeleted),
  }
}

export function parseProgressionChange(value: unknown): ProgressionChange {
  const row = record(value)
  const memory = row.memory === undefined ? undefined : record(row.memory)
  return {
    id: id(row.id), templateId: id(row.templateId), positionId: id(row.positionId), exerciseId: id(row.exerciseId),
    exerciseName: title(row.exerciseName), templateName: title(row.templateName), at: time(row.at),
    before: parseProgressionLoad(row.before), after: parseProgressionLoad(row.after),
    reason: string(row.reason, 'Причина', 600), source: option(row.source, sources, 'Источник'),
    ...(row.sessionId !== undefined ? { sessionId: id(row.sessionId) } : {}),
    ...(memory ? { memory: {
      sourceExerciseId: id(memory.sourceExerciseId), candidate: string(memory.candidate, 'Источник цели', 500),
      evidence: string(memory.evidence, 'Снимок источника', 100000),
      scope: option(memory.scope, { template: true, plan: true, session: true }, 'Назначение'),
      destinationId: string(memory.destinationId, 'Идентификатор назначения', 180),
    } } : {}),
  }
}
