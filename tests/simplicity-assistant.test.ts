import { expect, it } from 'vitest'
import { AtlasDatabase } from '../src/data/database'
import { AtlasRepository } from '../src/data/repository'
import { addSessionSet, removePendingSet } from '../src/domain/sessionChanges'
import { finishSession, removeExercise, updateSet } from '../src/domain/sessions'
import type { WorkoutSession } from '../src/domain/sessions'
import { press, plank, template } from './session-fixtures'

const now = Date.UTC(2026, 11, 9, 12)
const work = [{ weight: 75, reps: 10 }, { weight: 75, reps: 11 }, { weight: 80, reps: 10 }, { weight: 85, reps: 8 }]
const plan = { ...press.prescription, kind: 'external' as const, baseWeight: 75, weightBasis: 'total' as const, unit: 'kg' as const,
  weightStep: 2.5, workSets: 4, warmupSets: 1, warmupGoals: [{ weight: 50, reps: 8 }], progression: 'double' as const,
  minReps: 8, maxReps: 12, secondsPerRep: 3, restSeconds: 30, rir: 2 }
const exercise = { ...press, prescription: plan }

function measured(session: WorkoutSession, facts = work, pain = false) {
  const first = session.exercises[0]!
  const factsWithWarmup = [{ weight: 50, reps: 8 }, ...facts]
  return first.sets.reduce((value, row, index) => {
    const actual = factsWithWarmup[index]
    return actual ? updateSet(value, first.id, row.id, entry => ({ ...entry, status: 'done' as const,
      endedAt: now + 5000 + index * 1000, actual: { ...actual, notes: '', pain: pain && index === 1 } })) : value
  }, session)
}

it('сохраняет индивидуальные цели без RIR и техники, повтор не меняет вес или историю', async () => {
  const db = new AtlasDatabase('simplicity-oracle-example')
  const repo = new AtlasRepository(db)
  try {
    await db.exercises.add(exercise)
    const saved = await repo.saveTemplate({ ...template, items: [{ id: 'position', exerciseId: exercise.id, prescription: plan }] })
    const session = await repo.startSession(saved.id, now, true)
    const finished = await repo.saveSession(finishSession(measured(session), now + 20_000), session.revision, [], true)
    const pending = await repo.getProgression(finished)
    expect(pending[0]?.record?.status).toBe('pending')
    expect((await db.templates.get(saved.id))?.items).toEqual(saved.items)
    await repo.decideProgression([{ id: pending[0]!.record!.id, action: 'accept' }])
    const rows = await repo.getProgression(finished)
    expect(rows[0]?.record?.status).toBe('accepted')
    expect(rows[0]?.record?.applied?.workGoals).toEqual([
      { weight: 75, reps: 11 }, { weight: 75, reps: 12 }, { weight: 80, reps: 11 }, { weight: 85, reps: 9 },
    ])
    await repo.saveSession({ ...finished, notes: 'Повторное открытие и правка заметки' }, finished.revision, [], true)
    expect(await db.progressionHistory.count()).toBe(1)
    const upcoming = await repo.startSession(saved.id, now + 86_400_000, true)
    expect(upcoming.exercises[0]?.sets.map(({ target }) => [target.weight, target.goalReps])).toEqual([
      [52.5, 8], [75, 11], [75, 12], [80, 11], [85, 9],
    ])
  } finally { await db.delete() }
})

it('сохраняет резкие изменения факта и состава, защищая исходную программу', async () => {
  const db = new AtlasDatabase('simplicity-oracle-unusual')
  const repo = new AtlasRepository(db)
  try {
    await db.exercises.bulkAdd([exercise, plank])
    const saved = await repo.saveTemplate({ ...template, items: [
      { id: 'position', exerciseId: exercise.id, prescription: plan },
      { id: 'plank-position', exerciseId: plank.id, prescription: plank.prescription },
    ] })
    const session = await repo.startSession(saved.id, now, true)
    const selected = session.exercises[0]!
    const added = addSessionSet(session, selected.id, 'work', 'added-set')
    const shrunk = removePendingSet(added, selected.id, selected.sets[4]!.id, false, now)
    const changed = removeExercise(shrunk, session.exercises[1]!.id)
    const result = await repo.saveSession(finishSession(measured(changed,
      [{ weight: 147.5, reps: 4 }, { weight: 7.25, reps: 21 }, { weight: 122, reps: 1 }, { weight: 42, reps: 3 }]), now + 20_000), 0, [], true)
    expect(result.exercises[0]?.sets.map(set => set.actual?.weight)).toEqual([50, 147.5, 7.25, 122, 42])
    expect(result.exercises).toHaveLength(1)
    expect((await db.templates.get(saved.id))?.items).toEqual(saved.items)
    expect(await db.progressionHistory.count()).toBe(0)
  } finally { await db.delete() }
})

it.each(['manual', 'no-carry', 'pain'] as const)('учитывает ограничение %s', async mode => {
  const db = new AtlasDatabase('simplicity-limit-' + mode)
  const repo = new AtlasRepository(db)
  try {
    await db.exercises.add(exercise)
    const saved = await repo.saveTemplate({ ...template, items: [{ id: 'position', exerciseId: exercise.id, prescription: plan }] })
    if (mode === 'manual') await repo.saveWellness({ assistantManualGoals: true })
    const session = await repo.startSession(saved.id, now, true)
    const recorded = measured(session, work, mode === 'pain')
    const finished = await repo.saveSession(finishSession({ ...recorded, carryChanges: mode !== 'no-carry' }, now + 20_000), 0, [], true)
    expect((await repo.getProgression(finished))[0]?.record?.status).not.toBe('accepted')
    expect(await db.progressionHistory.count()).toBe(0)
  } finally { await db.delete() }
})
