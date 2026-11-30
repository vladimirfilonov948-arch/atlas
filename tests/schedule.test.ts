import Dexie from 'dexie'
import { describe, expect, it, vi } from 'vitest'
import { defaultPolicy, progressionBasis } from '../src/domain/progression'
import { AtlasDatabase } from '../src/data/database'
import { AtlasRepository } from '../src/data/repository'
import { validateBackup } from '../src/data/backup'
import { generateSchedule, nextPlanned } from '../src/domain/schedule'
import { finishSession, sessionDuration, workoutDate } from '../src/domain/sessions'
import { advancePhase, closeFlow, enterPhase, newFlow, parseFlow, presentPhases } from '../src/domain/workoutStages'
import { press, plank, template } from './session-fixtures'
import { plan } from './training-fixtures'

const today = '2026-11-27'
const cyclePlan = { ...plan, start: today, end: '2027-01-15' }
const cycle = { ...cyclePlan, id: 'cycle', overrides: {} }
const schedule = { first: today, mode: 'automatic' as const, templates: ['upper', 'lower'] }

describe('Расписание цикла', () => {
  it('распределяет три тренировки по схеме 2–2–3 и чередует шаблоны даже после отсечения прошедших дат', () => {
    const rows = generateSchedule(cycle, schedule, '2026-11-28')
    expect(rows.slice(0, 4).map(({ date, templateId }) => [date, templateId])).toEqual([
      ['2026-11-29', 'lower'], ['2026-12-01', 'upper'], ['2026-12-04', 'lower'], ['2026-12-06', 'upper'],
    ])
    expect(rows.some(({ date }) => date === '2027-01-01')).toBe(true)
    expect(rows.at(-1)?.date).toBe(cycle.end)
    expect(nextPlanned(rows, cycle.id, '2026-12-01')?.templateId).toBe('lower')
  })

  it('поддерживает заданные дни недели и интервалы через границу года', () => {
    expect(generateSchedule(cycle, { ...schedule, mode: 'weekdays', weekdays: [0, 4] }, today)
      .slice(0, 3).map(({ date }) => date)).toEqual([today, '2026-11-30', '2026-12-04'])
    expect(generateSchedule(cycle, { ...schedule, first: '2026-12-30', mode: 'interval', interval: 3 }, today)
      .slice(0, 2).map(({ date }) => date)).toEqual(['2026-12-30', '2027-01-02'])
  })

  it('сохраняет перенос и удаление, записывает ровно одну сессию и переносит связанные данные в JSON', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 10, 27, 12))
    const db = new AtlasDatabase('schedule-repository')
    try {
      const repo = new AtlasRepository(db)
      const stored = await repo.saveCycle({ ...cyclePlan, weekMode:'calendar' })
      await db.exercises.bulkAdd([press, plank])
      await db.templates.bulkAdd([{ ...template, id: 'upper' }, { ...template, id: 'lower' }])
      await repo.saveSchedule(stored.id, schedule)
      const original = (await repo.getScheduleData()).planned
      const first = original.find(({ date }) => date === today)!
      const second = original.find(({ date }) => date === '2026-11-29')!
      const third = original.find(({ date }) => date === '2026-12-01')!
      await repo.savePlanned({ date: '2026-11-30', templateId: second.templateId, cycleId: stored.id, positions: ['item-plank'] }, second)
      await repo.updatePlannedStatus(third, 'delete')
      await repo.saveSchedule(stored.id, schedule)
      const rows = (await repo.getScheduleData()).planned
      expect(rows).toHaveLength(original.length - 1)
      expect(rows.find(({ id }) => id === second.id)).toMatchObject({ date: '2026-11-30', manual: true, positions: ['item-plank'] })
      expect(rows.some(({ id }) => id === third.id)).toBe(false)
      const preview = await repo.previewPlanned(second.id)
      expect(preview?.exercises.map(({ name }) => name)).toEqual([plank.name])
      expect(preview?.week?.type).toBe('medium')
      expect(preview?.exercises[0]?.adjusted.workSets).toBe(2)
      const now = Date.now()
      const [session, same] = await Promise.all([
        repo.startSession(first.templateId, now, true, undefined, first.id),
        repo.startSession(first.templateId, now, true, undefined, first.id),
      ])
      expect(same.id).toBe(session.id)
      expect(await db.sessions.count()).toBe(1)
      const futureUpper = rows.find((row) => row.templateId === 'upper' && row.date > today)!
      await repo.updatePositionProgression('upper', 'item-press', progressionBasis(press.prescription),
        undefined, defaultPolicy, { weight: 22, reps: [10, 10, 10] })
      const revised = await repo.previewPlanned(futureUpper.id)
      expect(revised?.exercises[0]?.base).toMatchObject({ baseWeight: 22 })
      expect(revised?.exercises[0]?.sets.find(({ kind }) => kind === 'work')?.target.goalReps).toBe(10)
      expect((await repo.getSession(session.id))?.exercises[0]?.base).toMatchObject({ baseWeight: 20 })
      expect(session.startedAt).toBe(now)
      expect(workoutDate(session)).toBe(today)
      const completed = await repo.saveSession(finishSession(session, now + 3000), 0)
      expect(sessionDuration(completed, now + 9000)).toBe(3000)
      expect((await db.planned.get(first.id))?.status).toBe('completed')
      expect((await repo.startSession(first.templateId, now, true, undefined, first.id)).id).toBe(session.id)
      const moved = await repo.saveSession({ ...completed, date: '2026-11-26' }, completed.revision)
      expect(moved.startedAt).toBe(now)
      expect(moved.week).toBeUndefined()
      const backup = validateBackup(await repo.exportBackup())
      expect(backup.version).toBe(7)
      await repo.importBackup(backup)
      expect((await repo.getSession(session.id))?.date).toBe('2026-11-26')
      expect((await db.planned.get(third.id))?.hidden).toBe(true)
      await repo.deleteSession(session.id, moved.revision)
      expect((await db.planned.get(first.id))?.status).toBe('cancelled')
      await repo.clearUserData()
      expect(await db.planned.count()).toBe(0)
    } finally {
      await db.delete()
      vi.useRealTimers()
    }
  })

  it('обновляет IndexedDB v6 без потери сохранённого шаблона', async () => {
    const name = 'schedule-migration'
    const old = new Dexie(name)
    old.version(1).stores({ settings: 'key' })
    old.version(2).stores({ recovery: 'key' })
    old.version(3).stores({ profiles: 'id', cycles: 'id' })
    old.version(4).stores({ exercises: 'id', templates: 'id' })
    old.version(5).stores({ sessions: 'id, &activeKey' })
    old.version(6).stores({ progressionStates: 'id, templateId',
      progressionRecords: 'id, sourceId, [templateId+positionId]', progressionHistory: 'id, [templateId+positionId]' })
    await old.table('templates').add(template)
    old.close()
    const db = new AtlasDatabase(name)
    try {
      expect(await db.templates.get(template.id)).toEqual(template)
      expect(await db.planned.count()).toBe(0)
    } finally { await db.delete() }
  })
})

describe('Этапы тренировки', () => {
  it('пропускает отсутствующие этапы и сохраняет время кардио при переходе к заминке', () => {
    const cooldown = [{ id: 'stretch', name: 'Растяжка', kind: 'timer' as const, amount: 20 }]
    const flow = newFlow({ warmup: [], cardio: { name: 'Ходьба', seconds: 120 }, cooldown }, 0, false)
    expect(presentPhases(flow.plan, false)).toEqual(['cardio', 'cooldown'])
    expect(newFlow({ warmup: [], cooldown }, 0, false).phase).toBe('cooldown')
    expect(newFlow(undefined, 0, true).phase).toBe('strength')
    const transition = parseFlow(advancePhase({ ...flow, cardioAt: 1000 }, 'cooldown', 7000))
    const resumed = parseFlow(enterPhase(transition, 9000))
    const done = closeFlow({ ...resumed, warmupDone: ['stretch'] }, 29000)
    expect(parseFlow(done).times).toEqual({ cardio: 6000, cooldown: 20000 })
    expect(done.cardioMs).toBe(6000)
  })
})
