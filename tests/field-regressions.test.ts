import { expect, it } from 'vitest'
import { AtlasDatabase } from '../src/data/database'
import { AtlasRepository } from '../src/data/repository'
import { createBackup } from '../src/data/backup'
import { fieldData, fieldPlan, fieldTime, recordFieldFacts } from './field-regression-fixture'
import { finishSession } from '../src/domain/sessions'
import { plannedPositionKey } from '../src/domain/schedule'
import type { Prescription, WorkGoal } from '../src/domain/workouts'
import { comparePerformance } from '../src/domain/guidedProgression'
import { exerciseHistory, personalRecords, previousExerciseResult } from '../src/domain/analytics'
import { passportComparison, performedExercises } from '../src/domain/exercisePassport'

it('D02 · восстанавливает шесть позиций по связанному плану и не применяет старые цели повторно', async () => {
  const db = new AtlasDatabase('field-regression-171')
  const repo = new AtlasRepository(db)
  const input = fieldData()
  const original = input.sessions[1]!
  try {
    await repo.importBackup(createBackup(input))
    const [restored, reopened] = await Promise.all([repo.getSession(original.id), repo.getSession(original.id)])
    expect(restored?.exercises.map(row => row.origin?.positionId)).toEqual(input.templates[0]!.items.map(({ id }) => id))
    expect(restored?.exercises.map(row => row.sets)).toEqual(original.exercises.map(row => row.sets))
    const rows = await repo.getProgression(restored!)
    expect(rows.map(row => row.record?.status)).toEqual(Array(6).fill('pending'))
    expect(reopened).toEqual(restored)
    await repo.importBackup(await repo.exportBackup())
    expect(await repo.getSession(original.id)).toEqual(restored)
    const changed = await repo.saveSession({ ...original, notes: 'Правка из ранее открытой вкладки' }, original.revision)
    expect(changed.exercises.map(row => row.origin)).toEqual(restored?.exercises.map(row => row.origin))
    expect(await db.progressionRecords.count()).toBe(6)
    expect((await db.templates.toArray())).toEqual(input.templates)
    expect(await db.progressionHistory.count()).toBe(0)
  } finally { await db.delete() }
})

it.each(['вторая позиция', 'то же упражнение в дополнениях'])('D02 · неоднозначный архивный факт сохраняется без привязки (%s)', async (mode) => {
  const db = new AtlasDatabase('field-regression-171-ambiguous-' + mode)
  const repo = new AtlasRepository(db)
  const input = fieldData()
  const original = input.sessions[1]!
  try {
    const template = input.templates[0]!
    const plan = input.planned[0]!
    if (mode === 'вторая позиция') {
      template.items.push({ ...template.items[0]!, id: 'check-ambiguous' })
      plan.overrides!.prescriptions!.push({ ...plan.overrides!.prescriptions![0]!, key: plannedPositionKey('check-ambiguous') })
    } else plan.extras = [template.items[0]!.exerciseId]
    await repo.importBackup(createBackup(input))
    const result = await repo.getSession(original.id)
    expect(result?.exercises[0]?.origin).toBeUndefined()
    expect(result?.exercises[0]?.sets).toEqual(original.exercises[0]?.sets)
    expect(await db.progressionRecords.count()).toBe(5)
  } finally { await db.delete() }
})

const methods: Array<{ name: string; base: Prescription; local: Prescription; expected: WorkGoal; scope: 'next' | 'program' }> = [
  { name: 'внешний вес и двойная', base: fieldPlan,
    local: { ...fieldPlan, baseWeight: 42, workSets: 4, workGoals: [8, 8, 8, 8].map(reps => ({ weight: 42, reps })) },
    expected: { weight: 42, reps: 11 }, scope: 'next' },
  { name: 'дополнительный вес и линейная', base: { ...fieldPlan, kind: 'weighted', progression: 'linear' },
    local: { ...fieldPlan, kind: 'weighted', progression: 'linear', baseWeight: 42 },
    expected: { weight: 44, reps: 8 }, scope: 'program' },
  { name: 'противовес и линейная', base: { ...fieldPlan, kind: 'assisted', progression: 'linear' },
    local: { ...fieldPlan, kind: 'assisted', progression: 'linear', baseWeight: 42 },
    expected: { weight: 40, reps: 8 }, scope: 'next' },
  { name: 'собственный вес и ручная', base: { ...fieldPlan, kind: 'bodyweight', progression: 'manual' },
    local: { ...fieldPlan, kind: 'bodyweight', progression: 'manual', workSets: 4 },
    expected: { reps: 10 }, scope: 'program' },
  { name: 'время и временная', base: { kind: 'timed', progression: 'timed', durationSeconds: 30, durationStep: 5, restSeconds: 30, workSets: 3, warmupSets: 0 },
    local: { kind: 'timed', progression: 'timed', durationSeconds: 45, durationStep: 5, restSeconds: 30, workSets: 3, warmupSets: 0 },
    expected: { seconds: 50 }, scope: 'next' },
]

it.each(methods)('D02 · $name сохраняет рекомендацию и применяет только выбранную область', async ({ name, base, local, expected, scope }) => {
  const db = new AtlasDatabase('field-regression-' + name)
  const repo = new AtlasRepository(db)
  const { exercises: [first], templates: [original], planned: [, future] } = fieldData()
  const exercise = { ...first!, prescription: base }
  const position = { ...original!.items[0]!, prescription: base }
  const template = { ...original!, items: [position] }
  const current = { ...future!, id: 'today', date: '2026-10-20', overrides: { prescriptions: [
    { key: plannedPositionKey(position.id), exerciseId: exercise.id, value: local },
  ] } }
  try {
    await repo.importBackup(createBackup({ settings: {}, exercises: [exercise], templates: [template], planned: [current, future!] }))
    const session = await repo.startSession(template.id, fieldTime, true, undefined, current.id)
    expect(session.exercises[0]?.origin?.positionId).toBe(position.id)
    expect(session.exercises[0]?.adjusted.workSets).toBe(local.workSets)
    const finished = await repo.saveSession(finishSession(recordFieldFacts(session), fieldTime + 60_000), 0, [], true)
    const [row] = await repo.getProgression(finished)
    expect(row?.record?.status).toBe('pending')
    expect(row?.recommendation.proposed.workGoals?.[0]).toEqual(expected)
    const before = await db.templates.get(template.id)
    expect(before?.items[0]?.prescription.workSets).toBe(base.workSets)
    expect(await db.progressionHistory.count()).toBe(0)
    await repo.carrySessionGoals(finished.id, finished.revision, [position.id], scope)
    if (scope === 'next') {
      await repo.carrySessionGoals(finished.id, finished.revision, [position.id], scope)
      const saved = await db.planned.get(future!.id)
      expect(saved?.overrides?.prescriptions?.map(row => row.value.workGoals?.[0])).toEqual([expected])
      expect(await db.templates.get(template.id)).toEqual(before)
      expect(await db.progressionHistory.count()).toBe(0)
    } else {
      await repo.decideProgression([{ id: row!.record!.id, action: 'accept' }])
      expect((await db.templates.get(template.id))?.items[0]?.prescription.workGoals?.[0]).toEqual(expected)
      expect(await db.progressionHistory.count()).toBe(1)
      expect((await db.planned.get(future!.id))?.overrides).toBeUndefined()
    }
    expect((await db.sessions.get(finished.id))?.exercises.map(row => row.sets)).toEqual(finished.exercises.map(row => row.sets))
  } finally { await db.delete() }
})

it('D01 · сравнение нагрузки и объёма не подменяет сравнение повторов и поиск истории', () => {
  const data = fieldData()
  const [before, current] = data.sessions
  const work = current!.exercises[5]!
  const history = exerciseHistory(data.sessions)
  expect(previousExerciseResult(history, current!, work.exerciseId)?.sets).toHaveLength(3)
  expect(comparePerformance(current!, work, data.sessions)).toBeUndefined()
  expect(personalRecords(history)).toEqual([])
  const previous = before!.exercises[5]!
  previous.equipment = 'machine'
  const rows = performedExercises(data.sessions, data.exercises, []).find(entry => entry.id === work.exerciseId)!.rows
  expect(passportComparison(rows[1]!, rows[0]!, 'reps')).toBeUndefined()
  expect(passportComparison(rows[1]!, rows[0]!, 'weight')).toMatchObject({ previous: 34, current: 50 })
  expect(passportComparison(rows[1]!, rows[0]!, 'volume')).toMatchObject({ previous: 1020, current: 2000 })
  previous.base = { ...fieldPlan, weightBasis: 'perDumbbell' }
  expect(passportComparison(rows[1]!, rows[0]!, 'weight')).toBeUndefined()
})
