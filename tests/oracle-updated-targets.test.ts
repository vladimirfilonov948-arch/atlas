import { expect, it } from 'vitest'
import { AtlasDatabase } from '../src/data/database'
import { AtlasRepository } from '../src/data/repository'
import { forecastProgression } from '../src/domain/guidedProgression'
import { addSessionSet, removePendingSet, withWorkingWeight } from '../src/domain/sessionChanges'
import { changeExercisePlan, createSession, finishSession } from '../src/domain/sessions'
import { press, template } from './session-fixtures'

const plan = {
  kind: 'external', baseWeight: 50, unit: 'kg', weightBasis: 'total', weightStep: 2.5,
  minReps: 8, maxReps: 12, progression: 'double', rir: 2, secondsPerRep: 3,
  restSeconds: 30, warmupSets: 0, workSets: 3,
} as const
const lift = { ...press, name: 'Жим ногами', equipment: 'barbell' as const, prescription: plan }
const program = { ...template, items: [{ id: 'oracle-o04-position', exerciseId: lift.id, prescription: plan }] }
const now = Date.now()
let id = 0
const nextId = () => 'oracle-o04-' + ++id

function record(session: ReturnType<typeof createSession>, targets: number[], facts: number[], weight = 50) {
  const exercise = session.exercises[0]!
  exercise.sets = exercise.sets.map((set, index) => {
    const goalReps = targets[index]
    const target = goalReps === undefined ? set.target : { ...set.target, goalReps }
    const reps = facts[index]
    return reps === undefined ? { ...set, target } : {
      ...set, target, status: 'done' as const, endedAt: now + 1000,
      actual: { reps, weight, notes: '', pain: false },
    }
  })
  return exercise
}

it('O04 · различает исходные 8/8/8, актуальные 10/10/10 и факт 10/11/12', () => {
  const session = createSession(program, [lift], [], now, nextId, [], true)
  const exercise = record(session, [10, 10, 10], [10, 11, 12])
  const result = forecastProgression(session, exercise)
  expect(result.performance).toMatchObject({
    plan: 24, liveTotal: 30, actual: 33, relativeChange: 37.5, liveRelativeChange: 10,
  })
  expect(result.recommendation).toMatchObject({
    current: { weight: 50, reps: [8, 8, 8] },
    proposed: { weight: 50, reps: [11, 12, 12] }, confidence: 'предварительная',
  })
  expect(result.canAutoApply).toBe(false)
})

it('O05 · использует редакцию одной цели, другое число подходов и однородный фактический вес', () => {
  const original = createSession(program, [lift], [], now, nextId, [], true)
  const originalExercise = original.exercises[0]!
  const expanded = addSessionSet(original, originalExercise.id, 'work', nextId())
  expanded.exercises[0] = withWorkingWeight(expanded.exercises[0]!, 52.5)
  const exercise = record(expanded, [11], [10, 9, 8, 8], 52.5)
  const result = forecastProgression(expanded, exercise)
  expect(result.recommendation.current).toMatchObject({ weight: 50, reps: [8, 8, 8] })
  expect(result.recommendation.proposed).toMatchObject({ weight: 52.5, reps: [11, 10, 9, 9], workSets: 4 })
  expect(result.originalPerformance).toMatchObject({ plan: 24, liveTotal: 35, total: 35, relativeChange: null, liveRelativeChange: 0 })
  expect(result.canAutoApply).toBe(false)

  const reduced = removePendingSet(original, originalExercise.id, originalExercise.sets[2]!.id, false, now)
  const reducedExercise = record(reduced, [10], [10, 12])
  expect(forecastProgression(reduced, reducedExercise).recommendation.proposed).toMatchObject({ reps: [11, 12], workSets: 2 })
  expect(reducedExercise.base).toMatchObject({ workSets: 3, minReps: 8, maxReps: 12 })
})

it('O05 · исправление принятого факта помечает цель для пересмотра в MEMORY', async () => {
  const db = new AtlasDatabase('oracle-stage06-o04-o05')
  const repo = new AtlasRepository(db)
  try {
    await db.exercises.add(lift)
    await db.templates.add(program)
    const active = await repo.startSession(program.id, now, true)
    record(active, [10, 10, 10], [10, 11, 12])
    let finished = await repo.saveSession(finishSession(active, now + 2000), active.revision)
    const row = (await repo.getProgression(finished))[0]!.record!
    expect(row.recommendation.proposed.reps).toEqual([11, 12, 12])
    finished.exercises[0]!.sets[1]!.actual!.reps = 9
    finished = await repo.saveSession(finished, finished.revision)
    expect((await db.progressionRecords.get(row.id))?.status).toBe('review')
    await expect(repo.decideProgression([{ id: row.id, action: 'accept' }])).rejects.toThrow('требует пересмотра')
    await repo.reviewProgression(row.id)
    expect((await db.progressionRecords.get(row.id))?.recommendation.proposed.reps).toEqual([11, 10, 12])

    finished.exercises[0]!.sets[1]!.actual!.reps = 11
    finished = await repo.saveSession(finished, finished.revision)
    await repo.reviewProgression(row.id)
    await repo.decideProgression([{ id: row.id, action: 'accept' }])
    const positionId = program.items[0]!.id
    const request = { key: 'oracle-next', positionId, templateId: program.id, exerciseId: lift.id, prescription: plan }
    const [memory] = await repo.getExerciseMemory([request])
    const candidate = memory!.view.candidates[0]!
    expect(candidate).toMatchObject({ id: 'goal:' + row.id, mode: 'continue', plan: { workGoals: [{ reps: 11 }, { reps: 12 }, { reps: 12 }] } })
    const current = (await db.templates.get(program.id))!
    const copyRequest = { ...request, prescription: current.items[0]!.prescription }
    const copyCandidate = (await repo.getExerciseMemory([copyRequest]))[0]!.view.candidates[0]!
    const copy = await repo.copyTemplate(program.id, [{ request: copyRequest, candidate: copyCandidate.id, signature: copyCandidate.signature, replace: true }])
    const copied = await repo.getPositionProgression(copy.id, copy.items[0]!.id)
    expect(copied.item?.prescription.workGoals?.map(goal => goal.reps)).toEqual([11, 12, 12])
    await expect(repo.decideProgression([{ id: row.id, action: 'accept' }])).resolves.toBeUndefined()

    const next = await repo.startSession(program.id, now + 86400_000, true)
    expect(next.exercises[0]?.sets.map(set => set.target.goalReps)).toEqual([11, 12, 12])
    expect(next.exercises[0]?.base).toMatchObject({ minReps: 8, maxReps: 12, baseWeight: 50 })

    finished.exercises[0]!.sets[1]!.actual!.reps = 9
    const corrected = await repo.saveSession(finished, finished.revision)
    expect(forecastProgression(corrected, corrected.exercises[0]!).recommendation.proposed.reps).toEqual([11, 10, 12])
    expect((await db.progressionRecords.get(row.id))?.needsReview).toBe(true)
    const [after] = await repo.getExerciseMemory([request])
    expect(after?.view.candidates.some(candidate => candidate.id === 'goal:' + row.id)).toBe(false)
    expect(after?.view.history.some(fact => fact.sets[1]?.actual.reps === 9)).toBe(true)
  } finally {
    await db.delete()
  }
})

it('O05 · редактирование веса и объёма сохраняет индивидуальные цели оставшихся подходов', () => {
  const session = createSession(program, [lift], [], now, nextId, [], true)
  const first = session.exercises[0]!
  const exact = { ...first, sets: first.sets.map(set => ({ ...set, target: { ...set.target, goalReps: 10 } })) }
  expect(exact.sets.map(set => set.target.goalReps)).toEqual([10, 10, 10])
  expect(exact.origin?.required.map(set => set.target.goalReps ?? set.target.minReps)).toEqual([8, 8, 8])

  session.exercises[0] = exact
  const completed = record(session, [], [10])
  const resized = changeExercisePlan(completed, { ...plan, baseWeight: 52.5 }, 4, nextId)
  expect(resized.sets.map(set => set.target.goalReps ?? set.target.minReps)).toEqual([10, 10, 10, 8])
  expect(resized.sets.map(set => set.target.weight)).toEqual([50, 52.5, 52.5, 52.5])
  expect(resized.sets[0]?.actual).toMatchObject({ weight: 50, reps: 10 })
  expect(resized.base).toEqual(plan)
})

it('O04 · считает 0%, +11,1% и +15,4% только по текущим целям подтверждённых подходов', () => {
  const session = createSession(program, [lift], [], now, nextId, [], true)
  for (const [index, percent] of [0, 100 / 9, 200 / 13].entries()) {
    const exercise = record(session, [10, 8, 8], Array<number>(index + 1).fill(10))
    expect(forecastProgression(session, exercise).performance.liveRelativeChange).toBeCloseTo(percent)
  }
  expect(forecastProgression(session, session.exercises[0]!).recommendation.proposed.reps).toEqual([11, 11, 11])
})

it('O04 · при достижении верхней границы вес повышается и только тогда цель возвращается к 8', () => {
  const session = createSession(program, [lift], [], now, nextId, [], true)
  const exercise = record(session, [10, 11, 12], [12, 12, 12])
  expect(forecastProgression(session, exercise).recommendation).toMatchObject({
    kind: 'increase', proposed: { weight: 52.5, reps: [8, 8, 8] },
  })
})
