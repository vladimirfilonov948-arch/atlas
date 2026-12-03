import type { Prescription } from './workouts'

export const programGoals = { strength: 'Сила', hypertrophy: 'Гипертрофия', mixed: 'Смешанная' } as const
export const trainingRoles = { main: 'Основное', accessory: 'Вспомогательное', isolation: 'Изолирующее' } as const
export type ProgramGoal = keyof typeof programGoals
export type TrainingRole = keyof typeof trainingRoles

export const presetFieldNames = {
  workSets: 'Рабочие подходы', restSeconds: 'Отдых', minReps: 'Минимум повторений',
  maxReps: 'Максимум повторений', rir: 'Целевой RIR', progression: 'Прогрессия',
} as const
export type PresetField = keyof typeof presetFieldNames
export const presetFields = Object.keys(presetFieldNames) as PresetField[]

type RepPreset = Omit<Pick<Extract<Prescription, { kind: 'bodyweight' }>, PresetField>, 'progression'> & { progression: 'double' }
function row(minReps: number, maxReps: number, workSets: number, restSeconds: number, rir: number): RepPreset {
  return { minReps, maxReps, workSets, restSeconds, rir, progression: 'double' }
}

const matrix = {
  strength: { main: row(3, 5, 3, 180, 3), accessory: row(5, 8, 3, 150, 2), isolation: row(10, 15, 2, 90, 2) },
  hypertrophy: { main: row(6, 10, 3, 150, 2), accessory: row(10, 15, 3, 120, 2), isolation: row(15, 20, 2, 90, 2) },
  mixed: { main: row(5, 8, 3, 180, 3), accessory: row(10, 15, 3, 120, 2), isolation: row(15, 20, 2, 90, 2) },
} satisfies Record<ProgramGoal, Record<TrainingRole, RepPreset>>

export function programPreset(plan: { kind: 'timed' } | { kind: Exclude<Prescription['kind'], 'timed'>; minReps: number; maxReps: number }, goal: ProgramGoal, role: TrainingRole, eligible: readonly PresetField[]) {
  const values = matrix[goal][role]
  const fields = eligible.filter(field => plan.kind !== 'timed' || field === 'workSets' || field === 'restSeconds')
  if (plan.kind !== 'timed') {
    const min = fields.includes('minReps') ? values.minReps : plan.minReps
    const max = fields.includes('maxReps') ? values.maxReps : plan.maxReps
    if (min > max) {
      return Object.fromEntries(fields.filter(field => field !== 'minReps' && field !== 'maxReps')
        .map(field => [field, values[field]])) as Partial<RepPreset>
    }
  }
  return Object.fromEntries(fields.map(field => [field, values[field]])) as Partial<RepPreset>
}

// Changing these fields would invalidate the progression basis of exact targets.
export function protectTargetFields(position: { presetFields?: PresetField[] }, hasTargets: boolean) {
  return position.presetFields && hasTargets ? { presetFields: position.presetFields.filter(field => field === 'restSeconds') }
    : position.presetFields ? { presetFields: position.presetFields } : {}
}
