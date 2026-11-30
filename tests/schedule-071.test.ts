import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { validateBackup } from '../src/data/backup'
import { AtlasDatabase } from '../src/data/database'
import { AtlasRepository } from '../src/data/repository'
import { cycleWorkoutProgress } from '../src/domain/schedule'
import { finishSession, workoutDate } from '../src/domain/sessions'
import { plan } from './training-fixtures'
import { template } from './session-fixtures'

const today = '2026-11-27'
const cycleInput = { ...plan, start: today, end: '2026-12-22' }
const upper = { ...template, id: 'upper', items: [], stages: { warmup: [{ id: 'warm', name: 'Разминка плеч', kind: 'check' as const }] } }
const lower = { ...upper, id: 'lower', name: 'Низ тела', category: 'lower' as const }
let db: AtlasDatabase
let repo: AtlasRepository

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 10, 27, 12))
  db = new AtlasDatabase('schedule-071')
  repo = new AtlasRepository(db)
  await db.templates.add(upper)
})

afterEach(async () => {
  try { await db.delete() }
  finally { vi.useRealTimers() }
})

describe('Запуск и продолжение цикла', () => {
  it('переносит будущий слот атомарно и оставляет ручные даты при сдвиге', async () => {
    const cycle = await repo.saveCycle(cycleInput)
    await db.templates.add(lower)
    const settings = { first: today, mode: 'automatic' as const, templates: [upper.id, lower.id] }
    await repo.saveSchedule(cycle.id, settings)
    const plans = (await repo.getScheduleData()).planned
    const future = plans.find((item) => item.date === '2026-11-29')!
    const originalNext = plans.find((item) => item.date === '2026-12-01')!
    const pinned = plans.find((item) => item.date === '2026-12-04')!
    await repo.savePlanned({ date: pinned.date, templateId: pinned.templateId, cycleId: cycle.id }, pinned)
    const at = Date.now()
    const start = () => repo.startSession(future.templateId, at, true, today, future.id, { move: true, shiftFuture: true, expected: future })
    const [session, retry] = await Promise.all([start(), start()])
    expect(retry.id).toBe(session.id)
    expect(workoutDate(session)).toBe(today)
    expect(session.startedAt).toBe(at)
    expect(await db.planned.get(pinned.id)).toMatchObject({ date: pinned.date, manual: true })
    expect(await db.planned.get(originalNext.id)).toMatchObject({ date: future.date, manual: true })
    expect(await db.planned.get(future.id)).toMatchObject({ date: today, sessionId: session.id, status: 'active' })
    await repo.saveSchedule(cycle.id, settings)
    expect((await repo.getScheduleData()).planned.filter((row) => row.date === future.date).map(({ id }) => id)).toEqual([originalNext.id])
    expect((await repo.getScheduleData()).planned.filter((row) => row.date === today)).toHaveLength(2)
    expect(validateBackup(await repo.exportBackup()).data.planned?.find((row) => row.id === future.id)?.sessionId).toBe(session.id)
  })

  it('предлагает дату после запуска из шаблона в цикле без расписания и защищает подтверждение от дублей', async () => {
    const cycle = await repo.saveCycle(cycleInput)
    const at = Date.now()
    const initial = await repo.startSession(upper.id, at, true, today)
    const session = await repo.saveSession(finishSession(initial, at + 4000), initial.revision)
    const { suggestion } = await repo.nextWorkoutFor(session)
    expect(suggestion).toMatchObject({ date: '2026-11-29', templateId: upper.id })
    const confirm = () => repo.confirmNextWorkout(session.id, cycle.id, '2026-11-29', upper.id)
    const [first, same] = await Promise.all([confirm(), confirm()])
    expect(same.id).toBe(first.id)
    expect((await repo.getScheduleData()).planned).toHaveLength(1)
    const extra = await repo.startSession(upper.id, at + 5000, true, today, undefined, { requestId: 'independent-workout' })
    expect(extra.id).not.toBe(session.id)
    const second = await repo.saveSession(finishSession(extra, at + 7000), extra.revision)
    expect((await repo.nextWorkoutFor(second)).suggestion).toMatchObject({ plan: { id: first.id } })
    const data = await repo.getScheduleData()
    expect(cycleWorkoutProgress(cycle.id, data.planned, data.sessions)).toMatchObject({ total: 1, waiting: 1, completed: 0, unscheduled: 2 })
    await repo.deleteSession(second.id, second.revision)
    await repo.updatePlannedStatus(first, 'skipped')
    const changed = await repo.getScheduleData()
    expect(cycleWorkoutProgress(cycle.id, changed.planned, changed.sessions)).toMatchObject({ waiting: 0, skipped: 1, unscheduled: 1 })
  })

  it('держит место для отсутствующей категории и сохраняет чередование после создания шаблона', async () => {
    const cycle = await repo.saveCycle(cycleInput)
    await repo.saveSchedule(cycle.id, { first: today, mode: 'automatic', rotation: 'upper-lower', templates: [] })
    const data = await repo.getScheduleData()
    const first = data.planned.find((row) => row.date === today)!
    expect(data.planned.some((row) => row.date === '2026-11-29')).toBe(false)
    const now = Date.now()
    const initial = await repo.startSession(first.templateId, now, true, today, first.id)
    const session = await repo.saveSession(finishSession(initial, now + 500), initial.revision)
    const pending = (await repo.nextWorkoutFor(session)).suggestion!
    expect(pending).toMatchObject({ date: '2026-11-29', category: 'lower' })
    expect(pending.templateId).toBeUndefined()
    await db.templates.add(lower)
    const ready = (await repo.nextWorkoutFor(session)).suggestion!
    expect(ready).toMatchObject({ date: pending.date, templateId: lower.id })
    expect('id' in ready).toBe(true)
    await repo.confirmNextWorkout(session.id, cycle.id, ready.date, lower.id, undefined, 'id' in ready ? ready.id : undefined)
    await repo.saveSchedule(cycle.id, { first: today, mode: 'automatic', rotation: 'upper-lower', templates: [] })
    expect((await repo.getScheduleData()).planned.filter((row) => row.date === ready.date)).toHaveLength(1)
    const backup = validateBackup(await repo.exportBackup())
    await repo.importBackup(backup)
    expect((await repo.getCycles())[0]?.schedule?.rotation).toBe('upper-lower')
    await repo.deleteCycle(cycle.id)
    expect(await repo.getSession(session.id)).toMatchObject({ id: session.id })
  })

  it('поддерживает несколько занятий в сутки и отдельное подтверждение второго ручного слота', async () => {
    const cycle = await repo.saveCycle({ ...cycleInput, frequency: 14 })
    await repo.saveSchedule(cycle.id, { first: today, mode: 'automatic', templates: [upper.id] })
    const params = { date: today, cycleId: cycle.id, templateId: upper.id }
    expect((await repo.getScheduleData()).planned.filter((row) => row.date === today)).toHaveLength(2)
    await expect(repo.savePlanned(params)).rejects.toThrow(/второго занятия/)
    await Promise.all([repo.savePlanned(params, undefined, { allowSameDay: true, requestId: 'third' }),
      repo.savePlanned(params, undefined, { allowSameDay: true, requestId: 'third' })])
    await repo.saveSchedule(cycle.id, { first: today, mode: 'automatic', templates: [upper.id] })
    expect((await repo.getScheduleData()).planned.filter((row) => row.date === today)).toHaveLength(3)
  })
})

it('учитывает плановый результат один раз и связывает внеплановый только по явному выбору', async () => {
  const cycle = await repo.saveCycle(cycleInput)
  await repo.saveSchedule(cycle.id, { first: today, mode: 'automatic', templates: [upper.id] })
  const [slot, ...future] = (await repo.getScheduleData()).planned
  if (!slot || !future[0]) throw new Error('Нет тестовых слотов')
  const now = Date.now()
  const active = await repo.startSession(upper.id, now, true, today)
  const extra = await repo.saveSession(finishSession(active, now + 1000), active.revision)
  const snapshot = await repo.getScheduleData()
  expect(cycleWorkoutProgress(cycle.id, snapshot.planned, snapshot.sessions)).toMatchObject({ completed: 0, unscheduled: 1 })
  await expect(repo.linkCompletedSession(extra.id, future[0].id)).rejects.toThrow(/занятие/)
  await Promise.all([repo.linkCompletedSession(extra.id, slot.id), repo.linkCompletedSession(extra.id, slot.id)])
  const revised = await repo.saveSession({ ...extra, notes: 'Уточнение результата' }, extra.revision)
  expect(revised.endedAt).toBe(extra.endedAt)
  const linked = await repo.getScheduleData()
  expect(cycleWorkoutProgress(cycle.id, linked.planned, linked.sessions)).toMatchObject({ completed: 1, unscheduled: 0 })
  expect(await db.planned.get(slot.id)).toMatchObject({ sessionId: extra.id, status: 'completed' })
  await repo.saveSchedule(cycle.id, { first: today, mode: 'automatic', templates: [upper.id] }, 4)
  expect(await db.planned.get(slot.id)).toMatchObject({ sessionId: extra.id, status: 'completed' })
})
