import { expect, it } from 'vitest'
import { createBackup } from '../src/data/backup'
import { AtlasDatabase } from '../src/data/database'
import { AtlasRepository } from '../src/data/repository'
import { comparePerformance } from '../src/domain/guidedProgression'
import { revisedWorkSets } from '../src/domain/progression'
import { addSessionSet, gentleLoad, restoreGentle } from '../src/domain/sessionChanges'
import { parseWorkoutSession } from '../src/domain/sessionValidation'
import { changeExercisePlan, createSession, finishSession, updateSet } from '../src/domain/sessions'
import { press, template } from './session-fixtures'

const start = Date.UTC(2026, 11, 4, 12)
const workout = { ...template, items: template.items.slice(0, 1) }

function activeSession() {
  let index = 0
  return createSession(workout, [press], [], start, () => 'chaos09-' + ++index, [], true, '2026-12-04')
}

it('C09-01 · восстановление после щадящего режима учитывает добавленный рабочий подход', () => {
  const active = activeSession()
  const exercise = active.exercises[0]!
  const initial = structuredClone(exercise.origin)
  const first = exercise.sets.find(set => set.kind === 'work')!
  const done = updateSet(active, exercise.id, first.id, set => ({
    ...set, status: 'done', endedAt: start + 1000, actual: { weight: 20, reps: 12, notes: '', pain: false },
  }))
  const gentle = gentleLoad(done, { sets: 1, percent: 10, rest: 30 })
  const changed = addSessionSet(gentle, exercise.id, 'work', 'user-added')
  const restored = parseWorkoutSession(restoreGentle(changed)).exercises[0]!
  expect(restored.sets.filter(set => set.kind === 'work')).toHaveLength(4)
  expect(restored.adjusted.workSets).toBe(4)
  expect(revisedWorkSets(restored)).toBe(4)
  expect(restored.origin).toEqual(initial)
  expect(restored.sets.find(set => set.id === first.id)).toMatchObject({ status: 'done', actual: { weight: 20, reps: 12 } })
})

it('09 · конфликт одновременных сохранений и битая копия сохраняют прежние факты', async () => {
  const db = new AtlasDatabase('chaos-09-concurrent')
  const repository = new AtlasRepository(db)
  const active = activeSession()
  try {
    await repository.importBackup(createBackup({
      settings: {}, exercises: [press], templates: [workout], sessions: [active],
    }))
    const results = await Promise.allSettled([
      repository.saveSession({ ...active, notes: 'Первая запись' }, 0),
      repository.saveSession({ ...active, notes: 'Вторая запись' }, 0),
    ])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1)
    const saved = (await repository.getSession(active.id))!
    const finished = await repository.saveSession(finishSession(saved, start + 3000), saved.revision)
    const before = await repository.exportBackup()
    const invalid = structuredClone(before)
    invalid.data.sessions!.push(finished)
    await expect(repository.importBackup(invalid)).rejects.toThrow()
    expect((await repository.exportBackup()).data.sessions).toEqual(before.data.sessions)
  } finally {
    await db.delete()
  }
})

it('C09-02 · смена оборудования разрывает сопоставление подходов при том же весе', () => {
  const historical = activeSession()
  const current = activeSession()
  const makeFacts = (session: ReturnType<typeof activeSession>, equipment: 'dumbbells' | 'barbell' | undefined, reps: number) => ({
    ...session, exercises: session.exercises.map(exercise => ({
      ...exercise, ...(equipment ? { equipment } : {}),
      sets: exercise.sets.map(set => ({
        ...set, status: 'done' as const, endedAt: session.startedAt + 1000,
        actual: { pain: false, notes: '', weight: 20, reps },
      })),
    })),
  })
  const before = finishSession(makeFacts(historical, 'dumbbells', 9), start + 3000)
  current.id = 'different-session'
  current.date = '2026-12-05'
  current.startedAt += 86_400_000
  const matching = makeFacts(current, 'dumbbells', 10)
  const different = makeFacts(current, 'barbell', 10)
  const unknown = makeFacts(current, undefined, 10)
  expect(comparePerformance(matching, matching.exercises[0]!, [before])).toEqual({ previous: 27, delta: 3, record: true })
  expect(comparePerformance(different, different.exercises[0]!, [before])).toBeUndefined()
  expect(comparePerformance(unknown, unknown.exercises[0]!, [before])).toBeUndefined()
})

it('C09-03 · щадящий режим сохраняет место для временно убранного подхода', () => {
  let active = activeSession()
  const { id } = active.exercises[0]!
  for (let index = 0; index < 116; index++) active = addSessionSet(active, id, 'work', 'capacity-' + index)
  expect(active.exercises[0]!.sets).toHaveLength(120)
  const gentle = gentleLoad(active, { sets: 1, percent: 10, rest: 30 })
  expect(gentle.exercises[0]!.sets).toHaveLength(119)
  const attempted = addSessionSet(gentle, id, 'work', 'capacity-in-gentle')
  expect(attempted.exercises[0]!.sets).toHaveLength(119)
  const restored = parseWorkoutSession(restoreGentle(attempted))
  expect(restored.exercises[0]!.sets.map(set => set.id)).toEqual(active.exercises[0]!.sets.map(set => set.id))
})

it('C09-04 · редактор не превышает общий лимит разминочных и рабочих подходов', () => {
  let active = activeSession()
  const { id } = active.exercises[0]!
  for (let index = 0; index < 116; index++) active = addSessionSet(active, id, 'warmup', 'warmup-limit-' + index)
  const exercise = active.exercises[0]!
  expect(exercise.sets).toHaveLength(120)
  expect(() => changeExercisePlan(exercise, exercise.adjusted, 4, () => 'overflow')).toThrow(/120/)
  expect(parseWorkoutSession(active).exercises[0]!.sets).toHaveLength(120)
})
