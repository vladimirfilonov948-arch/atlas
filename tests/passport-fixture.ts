import { defaultLibraryPreferences, defaultPanels } from '../src/domain/libraryPreferences'
import { createBackup } from '../src/data/backup'
import { dayNumber, dayString } from '../src/domain/dates'
import { createSession, finishSession } from '../src/domain/sessions'
import type { PlannedWorkout } from '../src/domain/schedule'
import type { TrainingCycle } from '../src/domain/training'
import type { Exercise, Prescription } from '../src/domain/workouts'
import { plan, profile } from './training-fixtures'
import { plank, press, template } from './session-fixtures'

export const passportToday = '2026-12-04'
const pressPlan = press.prescription as Extract<Prescription, { baseWeight: number }>

export const passportExercise = { ...press, name: 'Жим с паузой', equipment: 'dumbbells' as const }
export const passportCycles: TrainingCycle[] = [
  { ...plan, id: 'cycle-spring', name: 'Весенний цикл', start: '2026-03-02', end: '2026-03-29', sequence: ['heavy', 'light', 'heavy', 'heavy'], overrides: {} },
  { ...plan, id: 'cycle-summer', name: 'Летний цикл', start: '2026-06-01', end: '2026-06-18', sequence: ['heavy', 'light', 'heavy'], overrides: {},
    baseline: { start: '2026-06-01', end: '2026-06-28', startWeight: 80, targetWeight: 82 } },
  { ...plan, id: 'cycle-autumn', name: 'Осенний цикл', start: '2026-11-16', end: '2026-12-13', sequence: ['heavy', 'light', 'heavy', 'heavy'], overrides: {} },
]
export const passportLibrary: Exercise[] = [passportExercise, plank, ...Array.from({ length: 20 }, (_, index): Exercise => {
  const prescription = press.prescription
  if (prescription.kind !== 'external') throw new Error('В фикстуре ожидается внешний вес.')
  const base = { ...prescription, weightBasis: 'total' as const, workSets: 1, warmupSets: 0 }
  return { ...press, id: 'custom-' + index, name: index === 0 ? 'Архивная тяга' : 'Своя позиция ' + (index + 1), archived: index === 0,
    prescription: index % 4 === 1 ? { ...base, kind: 'bodyweight' } :
      index % 4 === 2 ? { ...base, kind: 'weighted' } : index % 4 === 3 ? { ...base, kind: 'assisted' } : base }
})]

export function passportFixture() {
  let id = 0
  const toItem = (exercise: Exercise) => ({ id: 'item-' + exercise.id, exerciseId: exercise.id, prescription: exercise.prescription })
  const a = { ...template, items: passportLibrary.map(toItem) }
  const b = { ...a, id: 'changed-program', name: 'Новая программа', items: [toItem(passportExercise), toItem(plank)] }
  const c = { ...b, id: 'another-load', name: 'Другой тип нагрузки', items: [
    { ...toItem(passportExercise), prescription: { ...pressPlan, kind: 'bodyweight' as const } },
  ] }
  const planned: PlannedWorkout[] = []
  const sessions = passportCycles.flatMap((cycle, ci) => [0, 3, 5, 8, 11, 14].map((offset, si) => {
    const date = dayString(dayNumber(cycle.start) + offset)
    const at = Date.parse(date + 'T12:00:00')
    const program = ci === 2 && si === 5 ? c : ci === 2 ? b : a
    const session = createSession(program, passportLibrary, passportCycles, at, () => 'passport-' + ++id, [], false, date)
    for (const exercise of session.exercises) {
      if (exercise.exerciseId === press.id && ci === 0) exercise.name = 'Старый жим'
      for (const set of exercise.sets) {
        const amount = exercise.base.kind === 'timed' ? { seconds: 26 + si } : { reps: 8 + ci + si % 3 }
        set.status = 'done'
        set.endedAt = at + 1000
        set.actual = { ...amount, ...('baseWeight' in exercise.base ? { weight: set.target.weight ?? exercise.base.baseWeight } : {}), pain: false,
          notes: '', rir: 2, technique: 'good' }
      }
    }
    if (ci === 0) session.exercises[0]!.name = 'Старый жим'
    const result = finishSession(session, at + 120_000)
    if (si !== 5) planned.push({ id: 'slot-' + result.id, cycleId: cycle.id, templateId: program.id, date, manual: true, source: 'manual', status: 'completed', sessionId: result.id })
    return result
  }))
  planned.push({ id: 'cut-slot', cycleId: passportCycles[1]!.id, templateId: a.id, date: '2026-06-18', manual: true, source: 'manual', status: 'cancelled' })
  const first = sessions.find(row => row.date === '2026-03-02')!
  const measurements = [
    { id: 'weight-first', metric: 'weight', date: '2026-03-02', value: 80, createdAt: 1, notes: '' },
    { id: 'weight-end', metric: 'weight', date: '2026-03-11', value: 81.5, createdAt: 2, notes: '' },
    { id: 'waist-first', metric: 'waist', date: '2026-03-02', value: 82, createdAt: 3, notes: '' },
    { id: 'waist-end', metric: 'waist', date: '2026-03-10', value: 82.4, createdAt: 4, notes: '' },
    { id: 'waist-summer', metric: 'waist', date: '2026-06-02', value: 84, createdAt: 5, notes: '' },
  ]
  const libraryPreferences = { ...defaultLibraryPreferences, panels: defaultPanels.map(panel =>
    panel.id === 'strength' ? { ...panel, visible: true } : panel) }
  const data = { settings: {}, libraryPreferences, profile, cycles: passportCycles, exercises: passportLibrary, templates: [a, b, c], sessions,
    measurements, planned, caloriesLog: [{ date: '2026-03-03', kcal: 2600, complete: true }] }
  return { ...data, first, backup: createBackup(data) }
}
