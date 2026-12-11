import { createSession, finishSession } from '../src/domain/sessions'
import type { WorkoutSession } from '../src/domain/sessions'
import { plannedPositionKey } from '../src/domain/schedule'
import type { PlannedWorkout } from '../src/domain/schedule'
import type { Exercise, WorkoutTemplate } from '../src/domain/workouts'
import { template } from './session-fixtures'

export const fieldTime = Date.UTC(2026, 9, 20, 12)
export const fieldPlan = {
  kind: 'external', baseWeight: 34, unit: 'kg', weightBasis: 'total', weightStep: 2,
  minReps: 8, maxReps: 12, secondsPerRep: 3, rir: 2, workSets: 3, warmupSets: 0,
  restSeconds: 30, progression: 'double',
} as const

export function fieldData() {
  const exercises: Exercise[] = Array.from({ length: 6 }, (_, index) => ({
    id: 'check-exercise-' + index, name: 'Проверочное упражнение ' + (index + 1), notes: '', archived: false,
    primaryMuscles: ['chest'], secondaryMuscles: [], equipment: 'machine', prescription: fieldPlan,
  }))
  const program: WorkoutTemplate = { ...template, id: 'check-template', name: 'Проверочная программа', items: exercises.map((exercise, index) => ({
    id: 'check-position-' + index, exerciseId: exercise.id, prescription: fieldPlan,
  })) }
  const overrides = program.items.map((item, index) => ({ key: plannedPositionKey(item.id), exerciseId: item.exerciseId,
    value: { ...fieldPlan, baseWeight: 40 + index * 2, workSets: index < 4 ? 3 : 4 },
    reps: Array.from({ length: index < 4 ? 3 : 4 }, (_, n) => 8 + n),
  }))
  let sequence = 0
  const identifier = () => 'check-' + ++sequence
  const before = createSession(program, exercises.map(({ equipment: _equipment, ...exercise }) => exercise), [],
    fieldTime - 9 * 86_400_000, identifier, [], true, '2026-10-11')
  const localProgram = { ...program, items: program.items.map((item, index) => ({ ...item, prescription: overrides[index]!.value })) }
  const current = createSession(localProgram, exercises, [], fieldTime, identifier, [], true, '2026-10-20')
  current.exercises.forEach((exercise, index) => {
    delete exercise.origin
    exercise.sets.forEach((set, order) => { set.target.goalReps = overrides[index]!.reps[order]! })
  })
  const sessions = [before, current].map(session => finishSession(recordFieldFacts(session), session.startedAt + 60_000))
  const planned: PlannedWorkout[] = [{ id: 'check-completed', date: '2026-10-20', templateId: program.id, source: 'manual', manual: true,
    status: 'completed', sessionId: current.id, overrides: { prescriptions: overrides } },
  { id: 'check-next', date: '2090-10-21', templateId: program.id, source: 'manual', manual: true, status: 'planned' }]
  return { settings: {}, exercises, templates: [program], sessions, planned }
}

export function recordFieldFacts(session: WorkoutSession) {
  return { ...session, exercises: session.exercises.map(exercise => ({ ...exercise, sets: exercise.sets.map((set, index) => ({
    ...set, status: 'done' as const, endedAt: session.startedAt + 1000 + index * 1000,
    actual: { pain: false, notes: '', technique: 'good' as const, rir: 3,
      ...(set.target.seconds === undefined ? { reps: 10 } : { seconds: set.target.seconds }),
      ...(set.target.weight === undefined ? {} : { weight: set.target.weight }),
    },
  })) })) }
}
