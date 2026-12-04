import { expect, it } from 'vitest'
import { AtlasDatabase } from '../src/data/database'
import { AtlasRepository } from '../src/data/repository'
import { defaultPolicy, progressionBasis } from '../src/domain/progression'
import { comparePerformance, forecastProgression } from '../src/domain/guidedProgression'
import { addSessionSet, withWorkingWeight } from '../src/domain/sessionChanges'
import { createSession, exerciseVolume, finishSession } from '../src/domain/sessions'
import type { SetActual } from '../src/domain/sessions'
import type { Prescription } from '../src/domain/workouts'
import { press, template } from './session-fixtures'

const start = Date.UTC(2026, 11, 3, 10)
const baseline = {
  kind: 'external', baseWeight: 30, weightStep: 2.5, unit: 'kg', weightBasis: 'total', progression: 'double',
  minReps: 10, maxReps: 15, workSets: 3, warmupSets: 0, restSeconds: 30, rir: 2, secondsPerRep: 3,
} as const
const quality = { rir: 3, technique: 'good' } as const
let id = 0
const key = () => 'stage06-contract-' + ++id

function sample(prescription: Prescription = baseline, at = start) {
  const exercise = { ...press, prescription }
  const program = { ...template, items: [{ id: 'oracle-contract-position', exerciseId: exercise.id, prescription }] }
  return createSession(program, [exercise], [], at, key, [], true)
}

function facts(session: ReturnType<typeof sample>, reps: number[], weights: number[], extra: Partial<SetActual> = {}) {
  const exercise = session.exercises[0]!
  exercise.sets = exercise.sets.map((set, index) => reps[index] === undefined ? set : ({
    ...set, status: 'done' as const, endedAt: session.startedAt + 1000,
    actual: { reps: reps[index]!, weight: weights[index]!, pain: false, notes: '', ...extra },
  }))
  return finishSession(session, session.startedAt + 3000)
}

it('O01 · сохраняет объём и различает планы', () => {
  const initial = sample({ ...baseline, workSets: 2 })
  const session = addSessionSet(initial, initial.exercises[0]!.id, 'work', key())
  session.exercises[0] = withWorkingWeight(session.exercises[0]!, 50)
  const completed = facts(session, [12, 15, 15], [50, 50, 50])
  const exercise = completed.exercises[0]!
  const forecast = forecastProgression(completed, exercise)
  expect(exerciseVolume(exercise)).toBe(2100)
  expect(forecast.recommendation.proposed).toMatchObject({ weight: 50, workSets: 3, reps: [13, 15, 15] })
  expect(forecast.analysis.comparisons).toMatchObject({
    fullOriginalPlan: { actual: 42, reference: 20, percent: 110, actualSets: 3, referenceSets: 2 },
    fullCurrentPlan: { actual: 42, reference: 30, percent: 40, actualSets: 3, referenceSets: 3 },
  })
  expect(forecast.canAutoApply).toBe(false)
})

it('O02 · сохраняет каждую ступень рабочей пирамиды', () => {
  const session = sample({ ...baseline, baseWeight: 25, workSets: 4 })
  const exercise = session.exercises[0]!
  exercise.sets.forEach((set, i) => { set.target = { ...set.target, goalReps: [11, 11, 10, 10][i]! } })
  const completed = facts(session, [12, 12, 12, 10], [20, 30, 30, 30])
  const result = forecastProgression(completed, completed.exercises[0]!)
  expect(result.recommendation.proposed).toMatchObject({ workGoals: [{ weight: 20, reps: 13 }, { weight: 30, reps: 13 }, { weight: 30, reps: 13 }, { weight: 30, reps: 11 }] })
  expect(result.analysis).toMatchObject({ volume: 1260, mixedWeights: true })
  expect(result.analysis.comparisons.fullCurrentPlan?.percent).toBeCloseTo(100 * 4 / 42)
  expect(result.analysis.work.map(set => set.actual?.weight)).toEqual([20, 30, 30, 30])
  expect(result.canAutoApply).toBe(false)
})

it('O03 · достигнутый потолок даёт один шаг от веса каждой строки', () => {
  const plan = { ...baseline, baseWeight: 90, minReps: 8, maxReps: 10 }
  const mixed = facts(sample(plan), [10, 10, 10], [90, 90, 95], quality)
  const uniform = facts(sample(plan), [10, 10, 10], [90, 90, 90], quality)
  expect(forecastProgression(mixed, mixed.exercises[0]!).recommendation).toMatchObject({ kind: 'increase', proposed: { workGoals: [{ weight: 92.5, reps: 8 }, { weight: 92.5, reps: 8 }, { weight: 97.5, reps: 8 }] } })
  expect(forecastProgression(uniform, uniform.exercises[0]!).recommendation).toMatchObject({ kind: 'increase', proposed: { weight: 92.5, reps: [8, 8, 8] } })
})

it('O06 · изменение текущих целей сохраняет независимое сравнение с прошлым фактом', () => {
  const session = sample()
  session.exercises[0]!.sets[1]!.target.goalReps = 12
  const completed = facts(session, [12, 12, 12], [30, 30, 30])
  const previous = facts(sample(baseline, start - 86400_000), [11, 11, 12], [30, 30, 30])
  expect(comparePerformance(completed, completed.exercises[0]!, [previous])).toMatchObject({ previous: 34, delta: 2 })
  expect(comparePerformance(completed, completed.exercises[0]!, [])).toBeUndefined()
  const result = forecastProgression(completed, completed.exercises[0]!)
  expect(result.analysis.comparisons).toMatchObject({ initialPlan: { percent: 20 }, currentPlan: { percent: 12.5 } })
})

it('цель повторений при отсутствии оценок остаётся кандидатом до подтверждения', () => {
  const completed = facts(sample(), [10, 11, 13], [30, 30, 30])
  const result = forecastProgression(completed, completed.exercises[0]!)
  expect(result.recommendation).toMatchObject({ kind: 'reps', proposed: { weight: 30, reps: [11, 12, 14] } })
  expect(result.canAutoApply).toBe(false)
})

it('O02/O03 · сохраняет неоднородные веса и противовес по строкам', () => {
  const pyramid = sample({ ...baseline, workSets: 4 })
  pyramid.exercises[0]!.origin!.required.forEach((row, i) => { row.target = { ...row.target, weight: [20, 30, 30, 30][i]! } })
  const finished = facts(pyramid, [12, 12, 12, 10], [20, 30, 30, 30], quality)
  expect(forecastProgression(finished, finished.exercises[0]!)).toMatchObject({
    analysis: { mixedWeights: true }, recommendation: { kind: 'reps', proposed: { workGoals: [{ weight: 20, reps: 13 }, { weight: 30, reps: 13 }, { weight: 30, reps: 13 }, { weight: 30, reps: 11 }] } }, canAutoApply: false,
  })
  const ambiguous = facts(sample({ ...baseline, workSets: 4 }), [12, 12, 12, 12], [20, 20, 30, 30], quality)
  expect(forecastProgression(ambiguous, ambiguous.exercises[0]!)).toMatchObject({
    analysis: { mixedWeights: true }, recommendation: { kind: 'reps', proposed: { reps: [13, 13, 13, 13] } },
  })
  const assisted = facts(sample({ ...baseline, kind: 'assisted', workSets: 4 }), [12, 12, 12, 12], [40, 25, 25, 25], quality)
  expect(forecastProgression(assisted, assisted.exercises[0]!)).toMatchObject({
    analysis: { mixedWeights: true }, recommendation: { proposed: { workGoals: [{ weight: 40, reps: 13 }, { weight: 25, reps: 13 }, { weight: 25, reps: 13 }, { weight: 25, reps: 13 }] } }, canAutoApply: false,
  })
})

it.each([{}, { rir: 3 }, { technique: 'good' as const }])('O04 · численный шаг без одной или обеих оценок (%o)', assessments => {
  const session = sample({ ...baseline, baseWeight: 40, minReps: 8, maxReps: 12 })
  session.exercises[0]!.origin!.policy = { ...defaultPolicy, autoWeight: true }
  const done = facts(session, [12, 12, 12], [40, 40, 40], assessments)
  const result = forecastProgression(done, done.exercises[0]!)
  expect(result.recommendation).toMatchObject({ kind: 'increase', confidence: 'предварительная', proposed: { weight: 42.5, reps: [8, 8, 8] } })
  expect(result.analysis.automaticBlockers).toContain('missing-assessment')
  expect(result.canAutoApply).toBe(false)
})

it.each(['strength', 'growth', 'endurance'] as const)('O03 · метод %s сохраняется в источнике расчёта', method => {
  const done = facts(sample({ ...baseline, method, maxReps: 12 }), [12, 12, 12], [30, 30, 30], quality)
  expect(forecastProgression(done, done.exercises[0]!)).toMatchObject({
    analysis: { context: { method, progression: 'double' } }, recommendation: { proposed: { weight: 32.5 } },
  })
})

it('O01/O05 · подтверждает новый вес с объёмом один раз и отзывает доверие MEMORY после исправления', async () => {
  const db = new AtlasDatabase('oracle-stage06-completed')
  const repo = new AtlasRepository(db)
  const plan = { ...baseline, workSets: 2 }
  const exercise = { ...press, equipment: 'barbell' as const, prescription: plan }
  const item = { id: 'oracle-mutation', exerciseId: exercise.id, prescription: plan }
  const program = { ...template, items: [item] }
  const at = Date.now()
  try {
    await db.exercises.add(exercise)
    await db.templates.add(program)
    const active = await repo.startSession(program.id, at, true)
    const expanded = addSessionSet(active, active.exercises[0]!.id, 'work', key())
    expanded.exercises[0] = withWorkingWeight(expanded.exercises[0]!, 50)
    const finished = await repo.saveSession(facts(expanded, [12, 15, 15], [50, 50, 50]), active.revision)
    const [entry] = await repo.getProgression(finished)
    const record = entry!.record!
    const decision = { id: record.id, action: 'accept' as const }
    expect(record.status).toBe('pending')
    await expect(repo.decideProgression([{ ...decision, expected: 'old preview' }])).rejects.toThrow('изменилась')
    await repo.decideProgression([{ ...decision, expected: entry!.decisionToken! }])
    await repo.decideProgression([decision])
    expect(await db.progressionHistory.count()).toBe(1)
    const updated = (await db.templates.get(program.id))!.items[0]!.prescription
    expect(updated).toMatchObject({ workSets: 3, baseWeight: 50 })
    const request = { key: 'oracle-new-volume', exerciseId: exercise.id, prescription: updated }
    expect((await repo.getExerciseMemory([request]))[0]?.view.candidates[0]).toMatchObject({
      id: 'goal:' + record.id, mode: 'continue', plan: { workGoals: [{ reps: 13 }, { reps: 15 }, { reps: 15 }] },
    })
    const next = await repo.startSession(program.id, at + 86400_000, true)
    expect(next.exercises[0]?.sets.map(set => [set.target.weight, set.target.goalReps])).toEqual([[50, 13], [50, 15], [50, 15]])
    finished.exercises[0]!.sets[1]!.actual!.weight = 45
    const edited = await repo.saveSession(finished, finished.revision)
    expect(exerciseVolume(edited.exercises[0]!)).toBe(2025)
    expect((await db.progressionRecords.get(record.id))?.needsReview).toBe(true)
    expect((await repo.getExerciseMemory([request]))[0]?.view.candidates[0]).toMatchObject({ mode: 'adapt', sourceLoad: { workGoals: [{ weight: 50 }, { weight: 45 }, { weight: 50 }] } })
    await expect(repo.decideProgression([decision])).rejects.toThrow()
  } finally { await db.delete() }
})

it('O05 · правка секунд инвалидирует кандидат, одобрение всегда ручное', async () => {
  const db = new AtlasDatabase('oracle-stage06-seconds')
  const repo = new AtlasRepository(db)
  const plan = { kind: 'timed', progression: 'timed', durationSeconds: 30, durationStep: 5,
    workSets: 3, warmupSets: 0, restSeconds: 0 } as const
  const exercise = { ...press, prescription: plan }
  const item = { id: 'oracle-seconds', exerciseId: exercise.id, prescription: plan }
  const program = { ...template, items: [item] }
  try {
    await db.exercises.add(exercise)
    await db.templates.add(program)
    await repo.updatePositionProgression(program.id, item.id, progressionBasis(plan), undefined, { ...defaultPolicy, maxSeconds: 34 })
    const active = await repo.startSession(program.id, start, true)
    const session = active.exercises[0]!
    session.sets = session.sets.map((set, index) => ({ ...set, status: 'done' as const, endedAt: start + 1000,
      actual: { seconds: [32, 31, 30][index]!, technique: 'good' as const, pain: false, notes: '' } }))
    const done = await repo.saveSession(finishSession(active, start + 3000), active.revision)
    const row = (await repo.getProgression(done))[0]!.record!
    expect(row).toMatchObject({ status: 'pending', recommendation: { proposed: { seconds: 34 } } })
    done.exercises[0]!.sets[2]!.actual!.seconds = 29
    await repo.saveSession(done, done.revision)
    await repo.reviewProgression(row.id)
    expect(await db.progressionRecords.get(row.id)).toMatchObject({ status: 'pending', recommendation: { kind: 'increase', proposed: { workGoals: [{ seconds: 34 }, { seconds: 34 }, { seconds: 29 }] } } })
  } finally { await db.delete() }
})

it('O05 · правка веса, пропуск и черновик сохраняют фактические границы', () => {
  const session = sample({ ...baseline, baseWeight: 40, workSets: 4 })
  const completed = facts(session, [10, 8, 10], [40, 45, 40])
  const exercise = completed.exercises[0]!
  exercise.sets[3] = { ...exercise.sets[3]!, status: 'skipped', draft: { ...exercise.sets[3]!.draft, reps: '99' } }
  const result = forecastProgression(completed, exercise)
  expect(result.analysis).toMatchObject({ volume: 1160,
    work: [
      { actual: { weight: 40, reps: 10 } }, { actual: { weight: 45, reps: 8 } },
      { actual: { weight: 40, reps: 10 } }, { status: 'skipped', actual: undefined },
    ] })
  expect(result.performance.total).toBe(28)
  expect(result.recommendation.proposed.workGoals?.[3]).toEqual({ weight: 40, reps: 10 })
  expect(result.canAutoApply).toBe(false)
})

const lowRepCases = (['double', 'linear', 'manual'] as const).flatMap(progression =>
  (['external', 'weighted', 'assisted', 'bodyweight'] as const).map(kind => ({ kind, progression })))

it.each(lowRepCases)('один подтверждённый повтор · $kind / $progression', ({ kind, progression }) => {
  const { baseWeight, unit, weightBasis, weightStep, ...unweighted } = baseline
  const plan: Prescription = kind === 'bodyweight' ? { ...unweighted, kind, progression, workSets: 1 }
    : { ...baseline, kind, progression, workSets: 1 }
  const done = facts(sample(plan), [1], [baseWeight])
  const exercise = done.exercises[0]!
  if (kind === 'bodyweight') delete exercise.sets[0]!.actual!.weight
  const result = forecastProgression(done, exercise)
  expect(result.performance).toMatchObject({ actual: 1, total: 1, completed: 1 })
  expect(result.recommendation).toMatchObject({
    kind: progression === 'manual' ? 'manual' : kind === 'bodyweight' ? 'hold' : 'reps', proposed: { reps: [10] },
  })
  expect(result.recommendation.proposed.weight).toBe(kind === 'bodyweight' ? undefined : progression === 'manual' ? baseWeight : baseWeight + (kind === 'assisted' ? weightStep : -weightStep))
  expect(result.canAutoApply).toBe(false)
})

it.each(['timed', 'manual'] as const)('одна подтверждённая секунда · %s', progression => {
  const session = sample({ kind: 'timed', progression, durationSeconds: 30, durationStep: 5, restSeconds: 0, warmupSets: 0, workSets: 1 })
  const done = facts(session, [1], [30])
  const exercise = done.exercises[0]!
  exercise.sets[0]!.actual = { seconds: 1, pain: false, notes: '' }
  const result = forecastProgression(done, exercise)
  expect(result.performance).toMatchObject({ actual: 1, total: 1, completed: 1 })
  expect(result.recommendation).toMatchObject({
    kind: progression === 'manual' ? 'manual' : 'reps', proposed: { seconds: 1 },
  })
  expect(result.canAutoApply).toBe(false)
})

it('единичный повтор в истории и подтверждение конкретной облегчённой цели', async () => {
  const db = new AtlasDatabase('oracle-stage06-single-rep')
  const repo = new AtlasRepository(db)
  const plan = { ...baseline, workSets: 1 }
  const exercise = { ...press, prescription: plan }
  const item = { id: 'oracle-single-rep', exerciseId: exercise.id, prescription: plan }
  const program = { ...template, items: [item] }
  const at = Date.now()
  try {
    await db.exercises.add(exercise)
    await db.templates.add(program)
    const active = await repo.startSession(program.id, at, true)
    const done = await repo.saveSession(facts(active, [1], [50]), active.revision)
    const [entry] = await repo.getProgression(done)
    expect(entry?.analysis?.work[0]?.actual).toMatchObject({ reps: 1, weight: 50 })
    expect(entry?.recommendation).toMatchObject({ kind: 'reps', proposed: { weight: 47.5, reps: [10] } })
    await repo.decideProgression([{ id: entry!.record!.id, action: 'accept' }])
    const next = await repo.startSession(program.id, at + 86400_000, true)
    expect(next.exercises[0]?.sets[0]?.target).toMatchObject({ weight: 47.5, goalReps: 10 })
    expect(await db.progressionHistory.count()).toBe(1)
  } finally { await db.delete() }
})

it.each(['double', 'linear'] as const)('один повтор даёт весовой шаг, если цель равна одному · %s', progression => {
  const maxReps = progression === 'double' ? 1 : 8
  const done = facts(sample({ ...baseline, progression, workSets: 1, baseWeight: 50, minReps: 1, maxReps }), [1], [50], quality)
  expect(forecastProgression(done, done.exercises[0]!).recommendation).toMatchObject({
    kind: 'increase', proposed: { weight: 52.5, reps: [1] },
  })
})

it('собственный вес · один подтверждённый повтор при цели один повышает цель до двух', () => {
  const { baseWeight, unit, weightBasis, weightStep, ...unweighted } = baseline
  const done = facts(sample({ ...unweighted, kind: 'bodyweight', minReps: 1, maxReps: 8, workSets: 1 }), [1], [baseWeight])
  delete done.exercises[0]!.sets[0]!.actual!.weight
  expect(forecastProgression(done, done.exercises[0]!).recommendation).toMatchObject({ kind: 'reps', proposed: { reps: [2] } })
})
