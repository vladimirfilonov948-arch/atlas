import { afterEach, expect, it, vi } from 'vitest'
import { AtlasDatabase } from '../src/data/database'
import { AtlasRepository } from '../src/data/repository'
import { forecastProgression } from '../src/domain/guidedProgression'
import { goalKey, recordedGoals, sessionTargets } from '../src/domain/nextGoals'
import { createSession, exerciseVolume, finishSession, snapshotExercise } from '../src/domain/sessions'
import type { WorkoutSession } from '../src/domain/sessions'
import { scaledWeight } from '../src/domain/workProgression'
import { press, template } from './session-fixtures'

const start = Date.UTC(2026, 11, 9, 12)
const day = 86400_000
const plan = { kind: 'external', baseWeight: 100, weightStep: 2.5, unit: 'kg', weightBasis: 'total', progression: 'double',
  minReps: 10, maxReps: 15, workSets: 3, warmupSets: 0, restSeconds: 30, rir: 2, secondsPerRep: 3 } as const
const lift = { ...press, equipment: 'machine' as const, prescription: plan }
const program = { ...template, items: [{ id: 'one', exerciseId: lift.id, prescription: plan }] }
const goals = [{ weight: 22.5, reps: 12 }, { weight: 22.5, reps: 15 }, { weight: 22.5, reps: 15 }]
let counter = 0
const id = () => 'control-' + ++counter
function measure(session: WorkoutSession, weight = 110, reps = [15, 15, 15]) {
  const item = session.exercises.at(-1)!
  item.sets.forEach((set, i) => {
    set.status = 'done'
    set.endedAt = session.startedAt + 1000
    set.actual = { reps: reps[i]!, weight, pain: false, notes: '' }
  })
  return session
}
const stores: AtlasDatabase[] = []
async function setup() {
  vi.setSystemTime(start)
  const db = new AtlasDatabase(id())
  stores.push(db)
  const repo = new AtlasRepository(db)
  await db.exercises.add(lift)
  await db.templates.add(program)
  const current = await repo.startSession(program.id, start, true)
  const session = await repo.saveSession(measure(current), 0, [], true)
  const item = session.exercises[0]!
  const choice = { exerciseId: item.id, scope: 'next' as const, goals, expected: null }
  return { db, repo, session, item, choice }
}
afterEach(async () => {
  vi.useRealTimers()
  for (const db of stores.splice(0)) await db.delete()
})

it.each([
  { name: 'Подъём на носки', baseWeight: 100, minReps: 10, weight: 110, reps: [15,15,15], amount: 45, percent: 50, volume: 4950, next: 112.5 },
  { name: 'Обратная бабочка', baseWeight: 18.25, minReps: 12, weight: 22.5, reps: [11,15,15], amount: 41, percent: 13.9, volume: 922.5, next: 22.5 },
])('ORACLE · $name · проценты, факт, ограничение и расчёт без ограничений', data => {
  const prescription = { ...plan, baseWeight: data.baseWeight, minReps: data.minReps }
  const session = measure(createSession({ ...program, items: [{ ...program.items[0]!, prescription }] }, [lift], [], start, id), data.weight, data.reps)
  const item = session.exercises[0]!
  const open = forecastProgression(session, item)
  expect(open.performance.total).toBe(data.amount)
  expect(open.analysis.comparisons.fullOriginalPlan?.percent).toBeCloseTo(data.percent, 1)
  expect(exerciseVolume(item)).toBe(data.volume)
  expect(open.status).toBe('final')
  expect(open.recommendation.proposed.workGoals?.[1]?.weight).toBe(data.next)
  if (data.minReps === 12) {
    expect(open.recommendation.proposed.workGoals?.[0]).toEqual({ weight: 20, reps: 12 })
    expect(open.recommendation.reason).toContain('нижней границы')
  }
  for (const assessment of [{ rir: 1 }, { technique: 'poor' as const }, { pain: true }]) {
    const sets = item.sets.map(set => ({ ...set, actual: { ...set.actual!, ...assessment } }))
    const limited = forecastProgression(session, { ...item, sets })
    expect(limited.status).toBe('limited')
    expect(limited.recommendation.current).toMatchObject({ weight: data.baseWeight, reps: Array(3).fill(data.minReps) })
    expect(limited.canAutoApply).toBe(false)
  }
  for (const local of [{ gentle: true }, { carryChanges: false }]) {
    expect(forecastProgression({ ...session, ...local }, item).status).toBe('limited')
  }
})

it('сохраняет правку до завершения, восстанавливает из копии, переносит по дате, расходует один раз', async () => {
  const { db, repo, session, item, choice } = await setup()
  const original = recordedGoals(item)
  await repo.saveNextGoals(session.id, session.revision, [choice])
  await expect(repo.saveNextGoals(session.id, session.revision, [choice])).rejects.toThrow(/изменилась/)
  const finished = await repo.saveSession(finishSession(session, start + 3000), session.revision, [], true)
  expect(recordedGoals(finished.exercises[0]!)).toEqual(original)
  const next = await repo.savePlanned({ templateId: program.id, date: '2026-12-10' })
  const later = await repo.savePlanned({ templateId: program.id, date: '2026-12-13' })
  const moved = await repo.savePlanned({ ...next, date: '2026-12-12' }, next)
  expect((await repo.getGoalOptions(finished))[0]?.date).toBe(moved.date)
  expect((await repo.previewPlanned(later.id))?.exercises[0]?.nextGoalToken).toBeUndefined()
  const backup = await repo.exportBackup()
  expect(backup.version).toBe(17)
  await db.nextGoals.clear()
  await repo.importBackup(JSON.parse(JSON.stringify(backup)))
  const preview = (await repo.previewPlanned(next.id))!.exercises[0]!
  expect(sessionTargets(preview)).toEqual(goals)
  expect(await db.nextGoals.count()).toBe(1)
  const running = await repo.startSession(program.id, start + 3*day, true, moved.date, moved.id)
  expect(sessionTargets(running.exercises[0]!)).toEqual(goals)
  await repo.saveSession(finishSession(measure(running, 22.5), running.startedAt + 3000), 0, [], true)
  expect(await db.nextGoals.count()).toBe(0)
  expect((await repo.previewPlanned(later.id))!.exercises[0]!.base).toMatchObject(plan)
})

it('правка из подготовки заменяет разовую цель, устаревшие правки и частичная запись исключены', async () => {
  const { db, repo, session, choice } = await setup()
  await expect(repo.saveNextGoals(session.id, session.revision, [choice, { ...choice, exerciseId: 'stale' }])).rejects.toThrow()
  expect(await db.nextGoals.count()).toBe(0)
  await repo.saveNextGoals(session.id, session.revision, [choice])
  await repo.saveSession(finishSession(session, start + 3000), session.revision, [], true)
  const next = await repo.savePlanned({ templateId: program.id, date: '2026-12-10' })
  const edit = (await repo.previewPlanned(next.id))!.exercises[0]!
  const override = { key: 'position:one', exerciseId: lift.id, fixedTarget: true as const, value: { ...plan, baseWeight: 65 } }
  const draft = { ...next, overrides: { prescriptions: [override] } }
  expect((await repo.previewPlannedDraft(draft, next, [edit.nextGoalToken!])).exercises[0]!.base).toMatchObject({ baseWeight: 65 })
  expect(await db.nextGoals.count()).toBe(1)
  await repo.savePlanned(draft, next, { goalEdits: [{ key: override.key, token: edit.nextGoalToken! }] })
  expect((await repo.previewPlanned(next.id))!.exercises[0]!.base).toMatchObject({ baseWeight: 65 })
  expect(await db.nextGoals.count()).toBe(0)
})

it('цель позиции хранится до изменения, даже после исправления результата', async () => {
  const { repo, session, choice } = await setup()
  const finished = await repo.saveSession(finishSession(session, start + 3000), session.revision, [], true)
  const options = (await repo.getGoalOptions(finished))[0]!
  await repo.saveNextGoals(finished.id, finished.revision, [{ ...choice, scope: 'program', basis: options.program!.basis }])
  expect((await repo.getGoalOptions(finished))[0]?.inProgram).toBe(true)
  const changed = await repo.saveSession(measure(finished, 80), finished.revision, [], true)
  expect(recordedGoals(changed.exercises[0]!)[0]?.weight).toBe(80)
  for (const n of [1,2]) {
    const active = await repo.startSession(program.id, start + n * day, true)
    expect(sessionTargets(active.exercises[0]!)).toEqual(goals)
    await repo.saveSession(finishSession(measure(active, 22.5), active.startedAt + 3000), 0, [], true)
  }
  const backup = await repo.exportBackup()
  await repo.importBackup(backup)
})

it('личная цель свободной тренировки различает id, оборудование и единицы, без шаблона', async () => {
  const db = new AtlasDatabase(id())
  stores.push(db)
  const repo = new AtlasRepository(db)
  const session = await repo.startSession('', start, true)
  const exercise = snapshotExercise(lift, plan, id(), id)
  const result = await repo.saveSession(finishSession(measure({ ...session, selectedId: exercise.id, exercises: [exercise] }), start + 3000), 0, [], true)
  await repo.saveNextGoals(result.id, result.revision, [{ exerciseId: exercise.id, scope: 'next', goals, expected: null }])
  const saved = (await repo.getNextGoals())[0]!
  expect(saved.id).toBe(goalKey(lift.id, lift.equipment, plan))
  expect(saved.id).not.toBe(goalKey(lift.id, 'cable', plan))
  expect(saved.id).not.toBe(goalKey('other', lift.equipment, plan))
  expect(saved.id).not.toBe(goalKey(lift.id, lift.equipment, { ...plan, unit: 'lb' }))
  expect(await db.templates.count()).toBe(0)
  expect((await repo.getSessionHistory())[0]!.exercises).toHaveLength(1)
})

it('масштабирует с учётом шага, не меняет произвольный вес без коэффициента и не делает половину шага у лимита', () => {
  expect(scaledWeight(22.5, 0.8, plan)).toBe(17.5)
  expect(scaledWeight(18.25, 1, plan)).toBe(18.25)
  expect(scaledWeight(1999, 1.25, plan)).toBe(1999)
  const session = measure(createSession(program, [lift], [], start, id), 1999)
  expect(forecastProgression(session, session.exercises[0]!).recommendation.proposed.weight).toBe(1999)
})
