import type { SessionExercise, WorkoutSession } from './sessions'
import type { Prescription, WorkGoal, Equipment } from './workouts'
import { equipmentNames, parsePrescription, parseWorkGoals } from './workouts'
import { option, record, string } from './validation'
import { goalFromTarget } from './workProgression'
import type { ProgressionLoad } from './progression'

export interface NextGoal {
  id: string
  token: string
  exerciseId: string
  equipment?: Equipment
  plan: Prescription
  templateId?: string
  positionId?: string
  sourceSessionId: string
  sourceExerciseId: string
}

export interface GoalChoice {
  exerciseId: string
  goals: WorkGoal[]
  scope: 'next' | 'program'
  expected: string | null
  generation?: string
  basis?: string
}

export function goalKey(exerciseId: string, equipment: Equipment | undefined, plan: Prescription, templateId?: string, positionId?: string) {
  return JSON.stringify([exerciseId, equipment, plan.kind, 'unit' in plan && plan.unit, 'weightBasis' in plan && plan.weightBasis, templateId, positionId])
}

export function sourceKey(session: WorkoutSession, exercise: SessionExercise) {
  return goalKey(exercise.exerciseId, exercise.equipment, exercise.base,
    exercise.origin ? session.templateId : undefined, exercise.origin?.positionId)
}

// The athlete can choose a target outside the old repetition range. Keep the rest of the prescription.
export function goalPlan(base: Prescription, input: WorkGoal[]): Prescription {
  const workGoals = parseWorkGoals(input)
  const reps = workGoals.flatMap(row => row.reps ?? [])
  return parsePrescription({ ...base, workGoals, workSets: workGoals.length, ...(base.kind === 'timed' ? {} : {
    minReps: Math.min(base.minReps, ...reps), maxReps: Math.max(base.maxReps, ...reps),
  }) })
}

export function recordedGoals(exercise: SessionExercise): WorkGoal[] {
  return exercise.sets.flatMap<WorkGoal>(({ status, actual, kind }) => {
    if (kind !== 'work' || status !== 'done' || !actual) return []
    if (actual.seconds) return [{ seconds: actual.seconds }]
    if (!actual.reps) return []
    return [{ reps: actual.reps, ...(actual.weight !== undefined ? { weight: actual.weight } : {}) }]
  })
}

export function sessionTargets(exercise: SessionExercise): WorkGoal[] {
  return exercise.sets.filter(set => set.kind === 'work').map(set => goalFromTarget(exercise.adjusted, set.target))
}

export function loadTargets(plan: Prescription, load: ProgressionLoad): WorkGoal[] {
  return load.workGoals ?? Array.from({ length: load.workSets ?? load.reps?.length ?? plan.workSets }, (_, i) =>
    plan.kind === 'timed' ? { seconds: load.seconds ?? plan.durationSeconds }
      : { reps: load.reps?.[i] ?? plan.minReps, ...('baseWeight' in plan ? { weight: load.weight ?? plan.baseWeight } : {}) })
}

export function parseNextGoal(input: unknown): NextGoal {
  const row = record(input)
  const plan = parsePrescription(row.plan)
  const exerciseId = string(row.exerciseId, 'Упражнение', 100)
  const equipment = row.equipment === undefined ? undefined : option(row.equipment, equipmentNames, 'Оборудование')
  const templateId = row.templateId === undefined ? undefined : string(row.templateId, 'Программа', 100)
  const positionId = row.positionId === undefined ? undefined : string(row.positionId, 'Позиция', 100)
  if (!plan.workGoals || !!templateId !== !!positionId || row.id !== goalKey(exerciseId, equipment, plan, templateId, positionId)) {
    throw new Error('Проверьте назначение следующей цели.')
  }
  return { id: row.id, plan, exerciseId, ...(equipment ? { equipment } : {}),
    ...(positionId && templateId ? { positionId, templateId } : {}),
    token: string(row.token, 'Версия цели', 100), sourceSessionId: string(row.sourceSessionId, 'Тренировка', 100),
    sourceExerciseId: string(row.sourceExerciseId, 'Результат', 100) }
}
