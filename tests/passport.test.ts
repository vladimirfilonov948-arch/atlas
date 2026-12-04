import { forecastProgression } from '../src/domain/guidedProgression'
import { readExerciseMemory } from '../src/domain/memory'
import { progressionBasis } from '../src/domain/progression'
import type { ProgressionRecord } from '../src/domain/progression'
import { validateBackup } from '../src/data/backup'
import { expect, it } from 'vitest'
import { cycleExerciseChanges, cycleObservation } from '../src/domain/cycleComparison'
import { passportComparison, passportRecords, passportValue, performedExercises, sessionMembership } from '../src/domain/exercisePassport'
import { passportCycles, passportFixture, passportToday } from './passport-fixture'

it('indexes every confirmed exercise and keeps renamed and archived results beyond twelve entries', () => {
  const data = passportFixture()
  expect(() => validateBackup(data.backup)).not.toThrow()
  const entries = performedExercises(data.sessions, data.exercises, data.planned)
  expect(entries).toHaveLength(22)
  const press = entries.find(entry => entry.id === 'press')!
  expect(press.name).toBe('Жим с паузой')
  expect(press.aliases.has('Старый жим')).toBe(true)
  expect(press.rows).toHaveLength(18)
  expect(new Set(press.rows.map(row => row.session.templateId)).size).toBe(3)
  expect(entries.find(entry => entry.id === 'custom-0')).toMatchObject({ archived: true })
  expect(passportComparison(press.rows[0]!, press.rows[6]!)).toMatchObject({ delta: -3 })
  expect(passportComparison(press.rows[6]!, press.rows[13]!)).toBeUndefined()
  expect(passportComparison(press.rows[12]!, press.rows[17]!)).toBeUndefined()
  expect(passportRecords(press.rows).some(record => record.kind === 'reps')).toBe(true)
  expect(passportValue(entries.find(entry => entry.id === 'plank')!.rows[0]!.fact!, 'weight')).toBeUndefined()
  expect(passportValue(entries.find(entry => entry.id === 'custom-3')!.rows[0]!.fact!, 'volume')).toBeUndefined()
})

it('counts an interrupted cycle, aligned weeks, unknown observations, and conflicting links once', () => {
  const data = passportFixture()
  const [spring, summer] = passportCycles
  const whole = cycleObservation(summer!, undefined, data, data.measurements, undefined, passportToday)
  expect(whole).toMatchObject({ shortened: true, days: 18, completed: 5, unscheduled: 1 })
  expect(whole.measurements.find(row => row.key === 'weight')).toBeUndefined()
  expect(whole.measurements.find(row => row.key === 'waist')?.delta).toBeUndefined()
  expect(whole.nutrition.every(row => row.count === 0 && row.actual === undefined)).toBe(true)
  const left = cycleObservation(spring!, 2, data, data.measurements, undefined, passportToday)
  const right = cycleObservation(summer!, 2, data, data.measurements, undefined, passportToday)
  expect([left.days, right.days]).toEqual([14, 14])
  expect(cycleExerciseChanges(left, right).find(row => row.id === 'press')).toMatchObject({ state: 'Сопоставимо' })
  const conflicting = [{ ...data.planned[0]!, id: 'bad-link', cycleId: summer!.id }, ...data.planned]
  expect(sessionMembership(conflicting)(data.first)).toEqual({ conflict: true })
  expect(cycleObservation(spring!, 2, { ...data, planned: conflicting }, data.measurements, undefined, passportToday))
    .toMatchObject({ conflicts: 1, completed: 4 })
})

it('displays a recorded ORACLE decision while the source evidence is current', () => {
  const data = passportFixture()
  const exercise = data.first.exercises[0]!
  const { recommendation, evidence } = forecastProgression(data.first, exercise)
  const record: ProgressionRecord = {
    id: 'accepted', templateId: data.first.templateId, positionId: exercise.origin!.positionId,
    exerciseId: exercise.exerciseId, exerciseName: exercise.name, templateName: data.first.name,
    sourceId: data.first.id, sourceExerciseId: exercise.id,
    sourceStartedAt: data.first.startedAt, sourceEndedAt: data.first.endedAt!,
    recommendation, evidence: evidence.signature, modelVersion: evidence.modelVersion,
    basis: progressionBasis(exercise.base), applied: recommendation.proposed,
    status: 'accepted', needsReview: false, sourceDeleted: false,
  }
  const memory = (records: ProgressionRecord[]) => readExerciseMemory({
    key: exercise.exerciseId, exerciseId: exercise.exerciseId, prescription: exercise.base,
  }, { sessions: data.sessions, templates: data.templates, library: data.exercises, records, states: [], journal: [] },
  passportToday, 'UTC')
  expect(memory([record]).recordedGoals[0]?.load).toEqual(recommendation.proposed)
  expect(memory([{ ...record, modelVersion: 1 }]).recordedGoals).toEqual([])
  exercise.sets.find(set => set.kind === 'work')!.actual!.reps = 10
  expect(memory([record]).recordedGoals).toEqual([])
  expect(memory([record]).history.find(row => row.sessionId === data.first.id)?.sets[0]?.actual.reps).toBe(10)
})
