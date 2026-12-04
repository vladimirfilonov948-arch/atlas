import { expect, it } from 'vitest'
import { exerciseHistory, personalRecords, trainingStatistics } from '../src/domain/analytics'
import { forecastProgression } from '../src/domain/guidedProgression'
import { programPreset, presetFields } from '../src/domain/programPresets'
import type { ProgramGoal, TrainingRole } from '../src/domain/programPresets'
import { createSession, finishSession } from '../src/domain/sessions'
import type { Equipment, Prescription } from '../src/domain/workouts'
import { press, template } from './session-fixtures'

const start = Date.UTC(2026, 11, 4, 12)
const day = 86_400_000
const initial = {
  kind: 'external', baseWeight: 50, unit: 'kg', weightBasis: 'total', weightStep: 1.25, minReps: 8, maxReps: 12,
  workSets: 3, warmupSets: 0, restSeconds: 30, secondsPerRep: 3, rir: 2, progression: 'double',
} as const
let sequence = 0

function sample(prescription: Prescription, at: number, inputs: number[], equipment?: Equipment, ratings = true) {
  const definition = { ...press, ...(equipment ? { equipment } : {}) }
  const program = { ...template, items: [{ id: 'release10-position', exerciseId: press.id, prescription }] }
  const session = createSession(program, [definition], [], at, () => 'release10-' + ++sequence)
  const exercise = session.exercises[0]!
  exercise.sets.forEach((set, index) => {
    const value = inputs[index]
    if (value === undefined) return
    set.status = 'done'
    set.endedAt = at + 1000
    set.actual = { notes: '', pain: false,
      ...(prescription.kind === 'timed' ? { seconds: value } : { reps: value, ...(ratings ? { rir: 3, technique: 'good' as const } : {}) }),
      ...('baseWeight' in prescription ? { weight: prescription.baseWeight } : {}) }
  })
  return finishSession(session, at + 2000)
}

it.each([50, 125, 250, 500])('двойная прогрессия · два прохода и 160 полных циклов с шагом %i/100 кг', step => {
  let weight = 50
  for (let cycle = 0; cycle < 160; cycle++) {
    for (const reps of [8, 9, 10, 11]) {
      const session = sample({ ...initial, baseWeight: weight, weightStep: step / 100 }, start, [reps, reps, reps], 'barbell')
      const proposal = forecastProgression(session, session.exercises[0]!).recommendation.proposed
      expect(proposal.weight).toBe(weight)
      expect(proposal.reps).toEqual([reps + 1, reps + 1, reps + 1])
    }
    const session = sample({ ...initial, baseWeight: weight, weightStep: step / 100 }, start, [12, 12, 12], 'barbell', false)
    const result = forecastProgression(session, session.exercises[0]!)
    const expected = (5000 + step * (cycle + 1)) / 100
    expect(result.performance).toMatchObject({ total: 36, required: 3 })
    expect(result.recommendation.proposed).toMatchObject({ weight: expected, reps: [8, 8, 8] })
    expect(result.canAutoApply).toBe(false)
    weight = result.recommendation.proposed.weight!
  }
})

it('противовес движется в обратную сторону, секунды и ручной шаг остаются в своём режиме', () => {
  const cases: Array<{ prescription: Prescription; facts: number[]; expected: { weight?: number; seconds?: number; reps?: number[] } }> = [
    { prescription: { ...initial, kind: 'assisted', baseWeight: 18.75, progression: 'linear' }, facts: [8, 8, 8], expected: { weight: 17.5, reps: [8, 8, 8] } },
    { prescription: { ...initial, kind: 'weighted', baseWeight: 10, progression: 'linear' }, facts: [8, 8, 8], expected: { weight: 11.25 } },
    { prescription: { ...initial, kind: 'bodyweight', progression: 'double' }, facts: [9, 10, 11], expected: { reps: [10, 11, 12] } },
    { prescription: { kind: 'timed', progression: 'timed', durationSeconds: 91, durationStep: 7, restSeconds: 23, workSets: 3, warmupSets: 0 }, facts: [91, 91, 91], expected: { seconds: 98 } },
    { prescription: { ...initial, progression: 'manual' }, facts: [12, 12, 12], expected: { weight: 50 } },
  ]
  for (const { prescription, facts, expected } of cases) {
    const session = sample(prescription, start, facts)
    const result = forecastProgression(session, session.exercises[0]!)
    expect(result.recommendation.proposed).toMatchObject(expected)
  }
})

const rows: Array<[ProgramGoal, TrainingRole, number, number, number, number, number]> = [
  ['strength', 'main', 3, 5, 3, 180, 3], ['strength', 'accessory', 5, 8, 3, 150, 2], ['strength', 'isolation', 10, 15, 2, 90, 2],
  ['hypertrophy', 'main', 6, 10, 3, 150, 2], ['hypertrophy', 'accessory', 10, 15, 3, 120, 2], ['hypertrophy', 'isolation', 15, 20, 2, 90, 2],
  ['mixed', 'main', 5, 8, 3, 180, 3], ['mixed', 'accessory', 10, 15, 3, 120, 2], ['mixed', 'isolation', 15, 20, 2, 90, 2],
]
it.each(rows)('пресет %s/%s проверен для пяти нагрузок', (goal, role, minReps, maxReps, workSets, restSeconds, rir) => {
  for (const kind of ['external', 'weighted', 'assisted', 'bodyweight', 'timed'] as const) {
    const fields = programPreset({ ...initial, kind }, goal, role, presetFields)
    expect(fields).toEqual(kind === 'timed' ? { workSets, restSeconds }
      : { minReps, maxReps, workSets, restSeconds, rir, progression: 'double' })
    expect(programPreset({ ...initial, kind }, goal, role, ['restSeconds'])).toEqual({ restSeconds })
  }
})

it('R10-01 · рекорд в аналитике сравнивается только с тем же снарядом', () => {
  const history = [
    sample(initial, start - 4 * day, [8, 8, 8], 'barbell'),
    sample({ ...initial, baseWeight: 55 }, start - 3 * day, [10, 10, 10], 'machine'),
    sample({ ...initial, baseWeight: 57 }, start - 2 * day, [11, 11, 11], 'machine'),
    sample({ ...initial, baseWeight: 60 }, start - day, [12, 12, 12]),
  ]
  const summaries = exerciseHistory(history)
  expect(summaries.map(row => row.reps)).toEqual([24, 30, 33, 36])
  expect(personalRecords(summaries).filter(row => row.kind === 'load').map(row => row.value)).toEqual([57])
  expect(trainingStatistics(history, [], '2026-11-30', '2026-12-04')).toMatchObject({ done: 4, work: 12, reps: 123 })
})
