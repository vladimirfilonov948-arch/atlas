import type { Exercise, WorkoutTemplate } from '../src/domain/workouts'

export const press: Exercise = {
  id: 'press', name: 'Жим гантелей', primaryMuscles: ['chest'], secondaryMuscles: ['triceps'],
  notes: '', archived: false, prescription: {
    kind: 'external', unit: 'kg', weightBasis: 'perDumbbell', baseWeight: 20, weightStep: 0.25,
    minReps: 8, maxReps: 12, secondsPerRep: 3, workSets: 3, warmupSets: 1, restSeconds: 60, rir: 2, progression: 'double',
  },
}

export const plank: Exercise = {
  id: 'plank', name: 'Планка', primaryMuscles: ['abs'], secondaryMuscles: [],
  notes: '', archived: false, prescription: {
    kind: 'timed', durationSeconds: 30, workSets: 2, warmupSets: 0,
    progression: 'timed', durationStep: 5, restSeconds: 30,
  },
}

export const template: WorkoutTemplate = {
  id: 'upper-a', name: 'Верх А', category: 'upper', notes: 'Держать темп',
  warmupSeconds: 0, transitionSeconds: 60,
  items: [press, plank].map((exercise) => ({
    id: `item-${exercise.id}`, exerciseId: exercise.id, prescription: exercise.prescription,
  })),
}
