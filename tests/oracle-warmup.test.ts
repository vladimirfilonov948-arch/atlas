import { describe, expect, it } from 'vitest'
import { createBackup, validateBackup } from '../src/data/backup'
import { forecastProgression } from '../src/domain/guidedProgression'
import { applyLoad, defaultPolicy, progressionBasis } from '../src/domain/progression'
import { createSession, finishSession } from '../src/domain/sessions'
import type { Prescription } from '../src/domain/workouts'
import { plank, press, template } from './session-fixtures'

const now = Date.UTC(2026, 11, 1)
const weighted: Prescription = { ...press.prescription, kind: 'external', unit: 'kg', weightBasis: 'perDumbbell',
  baseWeight: 8, weightStep: 1, minReps: 12, maxReps: 15, workSets: 3, warmupSets: 2, secondsPerRep: 3, restSeconds: 30, rir: 2, progression: 'double' }
const bodyweight: Prescription = { ...weighted, kind: 'bodyweight' }
const assisted: Prescription = { ...weighted, kind: 'assisted', weightBasis: 'total' }
const timed: Prescription = { ...plank.prescription, warmupSets: 2 }

function fixture(plan = weighted) {
  let index = 0
  const nextId = () => 'warmup-' + ++index
  const exercise = { ...press, prescription: plan }
  const program = { ...template, items: [{ id: 'position', exerciseId: exercise.id, prescription: plan }] }
  const live = createSession(program, [exercise], [], now, nextId, [], true)
  let warmup = 0
  for (const set of live.exercises[0]!.sets) {
    set.status = 'done'
    set.endedAt = now + 1000
    set.actual = { pain: false, notes: '', technique: 'good', rir: 3,
      ...(plan.kind === 'timed' ? { seconds: plan.durationSeconds } : { reps: set.kind === 'warmup' ? 10 : plan.maxReps }),
      ...('baseWeight' in plan ? { weight: set.kind === 'warmup' ? 5 + warmup++ : plan.baseWeight } : {}) }
  }
  const session = finishSession(live, now + 2000)
  return { session, row: session.exercises[0]!, exercise, program, nextId }
}

describe('ORACLE · отдельная цель разминки', () => {
  it('предлагает один шаг только для последнего подхода и восстанавливает утверждённые цели после импорта', () => {
    const { session, row, exercise, program, nextId } = fixture()
    row.origin!.policy = { ...defaultPolicy, autoWeight: true }
    const result = forecastProgression(session, row)
    expect(result.performance).toMatchObject({ actual: 45, required: 3 })
    expect(result.recommendation.proposed).toMatchObject({ weight: 9, reps: [12, 12, 12],
      warmupGoals: [{ weight: 5, reps: 10 }, { weight: 7, reps: 10 }] })
    expect(result.canAutoApply).toBe(false)
    expect(row.base.warmupGoals).toBeUndefined()
    const { plan } = applyLoad(weighted, result.recommendation.proposed, defaultPolicy)
    const restored = validateBackup(createBackup({
      settings: {}, exercises: [exercise], templates: [{ ...program, items: [{ ...program.items[0]!, prescription: plan }] }],
    })).data
    const savedProgram = restored.templates![0]!
    const next = createSession(savedProgram, [exercise], [], now + 86400000, nextId, [], true)
    expect(next.exercises[0]!.sets.slice(0, 2).map(set => set.target)).toMatchObject([
      { weight: 5, goalReps: 10 }, { weight: 7, goalReps: 10 },
    ])
    expect(progressionBasis(plan)).toBe(progressionBasis({ ...weighted, baseWeight: 9, workGoals: [{ weight: 9, reps: 12 }, { weight: 9, reps: 12 }, { weight: 9, reps: 12 }] }))
  })

  it('для собственного веса добавляет повторение только в последнем подходе', () => {
    const { session, row } = fixture(bodyweight)
    const result = forecastProgression(session, row)
    expect(result.recommendation.proposed.warmupGoals).toEqual([{ reps: 10 }, { reps: 11 }])
    expect(result.performance.recorded).toBe(3)
  })

  it.each([timed, assisted])('сохраняет настройки разминки для $kind', (plan) => {
    const { session, row } = fixture(plan)
    expect(forecastProgression(session, row).recommendation.proposed.warmupGoals).toBeUndefined()
  })

  it.each(['skipped', 'pain', 'light', 'limited', 'heavy'] as const)('не повышает разминочную цель при условии %s', (condition) => {
    const { session, row } = fixture()
    if (condition === 'skipped') row.sets[1]!.status = 'skipped'
    if (condition === 'pain') row.sets[1]!.actual!.pain = true
    if (condition === 'light') session.week = { cycleId: 'test', cycleName: 'Тест', type: 'light', number: 1,
      factors: { weightFactor: 1, setFactor: 1, rir: 2 } }
    if (condition === 'limited') session.carryChanges = false
    if (condition === 'heavy') row.sets[1]!.actual!.weight = 7
    expect(forecastProgression(session, row).recommendation.proposed.warmupGoals).toBeUndefined()
  })
})
