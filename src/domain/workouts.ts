import { presetFieldNames, programGoals, trainingRoles } from './programPresets'
import type { PresetField, ProgramGoal, TrainingRole } from './programPresets'
import { methodNames, readTempo } from './trainingMethods'
import type { Method } from './trainingMethods'
import { equipmentNames, loadKinds, muscleList, weightBases } from './exerciseMetadata'
import type { Equipment, Muscle } from './exerciseMetadata'
import { parseStages } from './workoutStages'
import type { WorkoutStages } from './workoutStages'
import { number, option, record, string } from './validation'

export { equipmentNames, loadKinds, muscles, weightBases } from './exerciseMetadata'
export type { Equipment, LoadKind, Muscle } from './exerciseMetadata'

export const weightUnits = { kg: 'кг', lb: 'фунты' } as const
export const progressionModes = { double: 'Двойная', linear: 'Линейная', timed: 'Временная', manual: 'Ручная' } as const
export const workoutCategories = { upper: 'Верх', lower: 'Низ' } as const

interface SetPlan {
  workSets: number
  warmupSets: number
  warmupSetSeconds?: number
  warmupGoals?: WarmupGoal[]
  workGoals?: WorkGoal[]
  restSeconds: number
}

export type WorkGoal =
  | { reps: number; weight?: number; seconds?: never }
  | { seconds: number; reps?: never; weight?: never }

export function parseWorkGoals(value: unknown): WorkGoal[] {
  if (!Array.isArray(value) || !value.length || value.length > 50) throw new Error('Проверьте число целей рабочих подходов.')
  return Array.from(value, (entry: unknown): WorkGoal => {
    const goal = record(entry)
    if (goal.seconds !== undefined) {
      if (goal.reps !== undefined || goal.weight !== undefined) throw new Error('У подхода на время должна быть только цель в секундах.')
      return { seconds: number(goal.seconds, 'Целевое время подхода', 1, 3600, true) }
    }
    return { reps: number(goal.reps, 'Целевые повторения подхода', 1, 1000, true),
      ...(goal.weight === undefined ? {} : { weight: number(goal.weight, 'Целевой вес подхода', 0, 2000) }) }
  })
}

export interface WarmupGoal {
  weight?: number
  reps: number
}

export function parseWarmupGoals(value: unknown): WarmupGoal[] {
  if (!Array.isArray(value) || !value.length || value.length > 30) throw new Error('Проверьте число целей разминки.')
  return Array.from(value, (entry: unknown) => {
    const goal = record(entry)
    return { reps: number(goal.reps, 'Повторения в разминке', 1, 1000, true),
      ...(goal.weight === undefined ? {} : { weight: number(goal.weight, 'Вес разминки', 0, 2000) }) }
  })
}

interface RepPlan {
  method?: Method
  tempo?: string
  minReps: number
  maxReps: number
  secondsPerRep: number
  rir: number
  progression: 'double' | 'linear' | 'manual'
}

interface WeightPlan {
  unit: keyof typeof weightUnits
  weightBasis: keyof typeof weightBases
  baseWeight: number
  weightStep: number
}

export type Prescription = SetPlan & (
  | (RepPlan & WeightPlan & { kind: 'external' | 'weighted' | 'assisted' })
  | (RepPlan & { kind: 'bodyweight' })
  | { kind: 'timed'; durationSeconds: number; progression: 'timed' | 'manual'; durationStep?: number }
)

export function defaultWorkGoal(plan: Prescription): WorkGoal {
  if (plan.kind === 'timed') return { seconds: plan.durationSeconds }
  return { reps: plan.minReps, ...('baseWeight' in plan ? { weight: plan.baseWeight } : {}) }
}

export function workGoalsFor(plan: Prescription, legacyReps?: number[]): WorkGoal[] {
  if (plan.workGoals) return plan.workGoals
  if (!Number.isInteger(plan.workSets) || plan.workSets < 1 || plan.workSets > 50) return []
  return Array.from({ length: plan.workSets }, (_, index) => {
    const fallback = defaultWorkGoal(plan)
    const reps = legacyReps?.[index]
    return fallback.reps !== undefined && reps !== undefined ? { ...fallback, reps } : fallback
  })
}

export function withWorkSetCount(plan: Prescription, workSets: number): Prescription {
  return { ...plan, workSets, ...(plan.workGoals ? {
    workGoals: Array.from({ length: workSets }, (_, index) => plan.workGoals?.[index] ?? defaultWorkGoal(plan)),
  } : {}) }
}

export interface ExerciseDraft {
  name: string
  equipment?: Equipment
  aliases?: string
  primaryMuscles: Muscle[]
  secondaryMuscles: Muscle[]
  prescription: Prescription
  notes: string
}

export interface Exercise extends ExerciseDraft {
  id: string
  archived: boolean
}

interface PositionContext {
  id: string
  exerciseId: string
  role?: TrainingRole
  presetFields?: PresetField[]
}

export interface WorkoutItem extends PositionContext {
  prescription: Prescription
}

export interface PendingWeight extends PositionContext {
  order: number
  prescription: Omit<Extract<Prescription, { baseWeight: number }>, 'baseWeight'>
}

export interface WorkoutDraft {
  goal?: ProgramGoal
  defaultMethod?: Method
  name: string
  category: keyof typeof workoutCategories
  notes: string
  warmupSeconds: number
  transitionSeconds: number
  items: WorkoutItem[]
  stages?: WorkoutStages
  pendingWeights?: PendingWeight[]
}

export interface WorkoutTemplate extends WorkoutDraft {
  id: string
}

const repProgression = { double: progressionModes.double, linear: progressionModes.linear, manual: progressionModes.manual }
const timeProgression = { timed: progressionModes.timed, manual: progressionModes.manual }

export function parsePrescription(value: unknown): Prescription {
  const input = record(value)
  const kind = option(input.kind, loadKinds, 'Тип нагрузки')
  const warmupSets = number(input.warmupSets, 'Разминочные подходы', 0, 30, true)
  const warmupGoals = input.warmupGoals !== undefined ? parseWarmupGoals(input.warmupGoals) : undefined
  if (warmupGoals && (warmupGoals.length !== warmupSets || kind === 'timed' || kind === 'assisted' ||
    input.warmupSetSeconds !== undefined || warmupGoals.some(({ weight }) => (weight === undefined) !== (kind === 'bodyweight')))) {
    throw new Error('Цели разминки не соответствуют плану упражнения.')
  }
  const workSets = number(input.workSets, 'Рабочие подходы', 1, 50, true)
  const workGoals = input.workGoals === undefined ? undefined : parseWorkGoals(input.workGoals)
  if (workGoals && (workGoals.length !== workSets || workGoals.some(goal => kind === 'timed'
    ? goal.seconds === undefined : goal.reps === undefined || (kind === 'bodyweight') !== (goal.weight === undefined)))) {
    throw new Error('Цели рабочих подходов не соответствуют типу нагрузки или числу подходов.')
  }
  const sets = {
    workSets,
    ...(workGoals ? { workGoals } : {}),
    warmupSets,
    ...(warmupSets > 0 && input.warmupSetSeconds !== undefined
      ? { warmupSetSeconds: number(input.warmupSetSeconds, 'Время разминочного подхода', 1, 3600, true) } : {}),
    ...(warmupGoals ? { warmupGoals } : {}),
    restSeconds: number(input.restSeconds, 'Отдых между подходами', 0, 3600, true),
  }
  if (kind === 'timed') {
    const progression = option(input.progression, timeProgression, 'Режим прогрессии')
    const durationSeconds = workGoals?.[0]?.seconds ?? number(input.durationSeconds, 'Время подхода', 1, 3600, true)
    return {
      ...sets, kind, durationSeconds, progression,
      ...(progression === 'timed' ? { durationStep: number(input.durationStep, 'Шаг увеличения времени', 1, 3600, true) } : {}),
    }
  }
  const reps = {
    minReps: number(input.minReps, 'Минимум повторений', 1, 1000, true),
    maxReps: number(input.maxReps, 'Максимум повторений', 1, 1000, true),
    secondsPerRep: number(input.secondsPerRep, 'Секунд на повторение', 0.1, 120),
    ...(input.method ? { method:option(input.method,methodNames,'Метод') } : {}),
    ...(input.tempo ? readTempo(input.tempo,number(input.secondsPerRep,'Оценка времени',0.1,120)) : {}),
    rir: number(input.rir, 'Целевой RIR', 0, 10, true),
    progression: option(input.progression, repProgression, 'Режим прогрессии'),
  }
  if (reps.minReps > reps.maxReps) throw new Error('Минимум повторений не может превышать максимум.')
  if (workGoals?.some(goal => goal.reps! < reps.minReps || goal.reps! > reps.maxReps)) {
    throw new Error('Цели подходов должны быть в диапазоне повторений.')
  }
  if (kind === 'bodyweight') return { ...sets, ...reps, kind }

  const weightBasis = option(input.weightBasis, weightBases, 'Способ учёта веса')
  if (kind === 'assisted' && weightBasis !== 'total') throw new Error('Противовес учитывается целиком.')
  return {
    ...sets, ...reps, kind, weightBasis,
    unit: option(input.unit, weightUnits, 'Единица веса'),
    baseWeight: workGoals?.[0]?.weight ?? number(input.baseWeight, kind === 'assisted' ? 'Вес противовеса' : 'Базовый вес', 0, 2000),
    weightStep: number(input.weightStep, 'Шаг изменения веса', 0.001, 500),
  }
}

export function parseExerciseDraft(value: unknown, allowUnknownMuscles = false): ExerciseDraft {
  const input = record(value)
  const primaryMuscles = muscleList(input.primaryMuscles)
  const secondaryMuscles = muscleList(input.secondaryMuscles)
  if (!primaryMuscles.length && !allowUnknownMuscles) throw new Error('Выберите хотя бы одну основную группу мышц.')
  if (primaryMuscles.some((muscle) => secondaryMuscles.includes(muscle))) {
    throw new Error('Одна группа мышц не может быть одновременно основной и дополнительной.')
  }
  return {
    name: string(input.name, 'Название', 120),
    primaryMuscles, secondaryMuscles,
    notes: string(input.notes, 'Заметки', 4000, true),
    ...(input.equipment === undefined ? {} : { equipment: option(input.equipment, equipmentNames, 'Оборудование') }),
    ...(input.aliases === undefined ? {} : { aliases: string(input.aliases, 'Другие названия', 240, true) }),
    prescription: parsePrescription(input.prescription),
  }
}

export function parseExercise(value: unknown): Exercise {
  const input = record(value)
  if (typeof input.archived !== 'boolean') throw new Error('Некорректное состояние архива.')
  return { ...parseExerciseDraft(input), id: string(input.id, 'Идентификатор упражнения', 100), archived: input.archived }
}

function parsePositionContext(input: Record<string, unknown>, plan: Prescription) {
  const fields = input.presetFields
  if (fields !== undefined && (!Array.isArray(fields) || fields.length > 6)) {
    throw new Error('Проверьте поля пресета позиции.')
  }
  const eligible = Array.isArray(fields)
    ? [...new Set(fields.map(field => option(field, presetFieldNames, 'Поле пресета')))]
      .filter(field => plan.kind !== 'timed' || field === 'workSets' || field === 'restSeconds')
    : []
  return {
    ...(input.role !== undefined ? { role: option(input.role, trainingRoles, 'Роль упражнения') } : {}),
    ...(eligible.length ? { presetFields: eligible } : {}),
  }
}

export function parseWorkoutDraft(value: unknown): WorkoutDraft {
  const input = record(value)
  if (!Array.isArray(input.items) || input.items.length > 100) throw new Error('В шаблоне может быть до 100 упражнений.')
  const ids = new Set<string>()
  const items = Array.from(input.items, (raw: unknown) => {
    const item = record(raw)
    const id = string(item.id, 'Позиция шаблона', 100)
    if (ids.has(id)) throw new Error('Позиция шаблона указана повторно.')
    ids.add(id)
    const prescription = parsePrescription(item.prescription)
    return {
      id,
      exerciseId: string(item.exerciseId, 'Идентификатор упражнения', 100),
      ...parsePositionContext(item, prescription), prescription,
    }
  })
  const pending = input.pendingWeights ?? []
  if (!Array.isArray(pending) || pending.length + items.length > 100) throw new Error('Некорректный список начальных весов.')
  const orders = new Set<number>()
  const pendingWeights: PendingWeight[] = pending.map((raw: unknown) => {
    const row = record(raw)
    const id = string(row.id, 'Позиция шаблона', 100)
    const order = number(row.order, 'Порядок позиции', 0, pending.length + items.length - 1, true)
    if (ids.has(id) || orders.has(order)) throw new Error('Позиция шаблона указана повторно.')
    ids.add(id)
    orders.add(order)
    const plan = record(row.prescription)
    if (Object.hasOwn(plan, 'baseWeight')) throw new Error('Для отложенной позиции вес вводится вручную.')
    const prescription = parsePrescription({ ...plan, baseWeight: 0 })
    if (!('baseWeight' in prescription)) throw new Error('Для этой позиции начальный вес не нужен.')
    const { baseWeight: _checkedDefault, ...other } = prescription
    return { id, exerciseId: string(row.exerciseId, 'Упражнение', 100), order, ...parsePositionContext(row, prescription), prescription: other }
  })
  return {
    name: string(input.name, 'Название', 120),
    ...(input.goal !== undefined ? { goal: option(input.goal, programGoals, 'Цель программы') } : {}),
    ...(input.defaultMethod ? {defaultMethod:option(input.defaultMethod,methodNames,'Метод шаблона')} : {}),
    category: option(input.category, workoutCategories, 'Категория'),
    notes: string(input.notes, 'Заметки', 4000, true),
    warmupSeconds: number(input.warmupSeconds, 'Общая разминка', 0, 3600, true),
    transitionSeconds: number(input.transitionSeconds, 'Переход между упражнениями', 0, 3600, true),
    items,
    ...(pendingWeights.length ? { pendingWeights } : {}),
    ...(input.stages !== undefined ? { stages: parseStages(input.stages) } : {}),
  }
}

export function parseWorkoutTemplate(value: unknown): WorkoutTemplate {
  const input = record(value)
  return { ...parseWorkoutDraft(input), id: string(input.id, 'Идентификатор шаблона', 100) }
}

export function estimateWorkoutDuration({ warmupSeconds, transitionSeconds, items, stages }:
  Pick<WorkoutDraft, 'warmupSeconds' | 'transitionSeconds' | 'items' | 'stages'>) {
  const preparation = stages ? [...stages.warmup, ...(stages.cooldown ?? [])].reduce((total, item) =>
    total + (item.kind === 'timer' ? item.amount ?? 0 : 0), 0) : warmupSeconds
  const fixed = preparation + (stages?.cardio?.seconds ?? 0) + Math.max(0, items.length - 1) * transitionSeconds
  let minSeconds = fixed
  let maxSeconds = fixed
  let workSets = 0
  for (const { prescription: plan } of items) {
    const sets = plan.workSets + plan.warmupSets
    const rest = (sets - 1) * plan.restSeconds
    const shortest = plan.kind === 'timed' ? plan.durationSeconds : plan.minReps * plan.secondsPerRep
    const longest = plan.kind === 'timed' ? plan.durationSeconds : plan.maxReps * plan.secondsPerRep
    minSeconds += plan.workSets * shortest + plan.warmupSets * (plan.warmupSetSeconds ?? shortest) + rest
    maxSeconds += plan.workSets * longest + plan.warmupSets * (plan.warmupSetSeconds ?? longest) + rest
    workSets += plan.workSets
  }
  return { minSeconds, maxSeconds, workSets }
}

export function moveWorkoutItem<T>(items: T[], index: number, direction: -1 | 1): T[] {
  const next = index + direction
  const current = items[index]
  const target = items[next]
  if (!current || !target) return items
  const reordered = items.slice()
  reordered[index] = target
  reordered[next] = current
  return reordered
}
