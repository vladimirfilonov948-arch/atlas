import { expect, it } from 'vitest'
import { AtlasDatabase } from '../src/data/database'
import { AtlasRepository } from '../src/data/repository'
import { validateBackup } from '../src/data/backup'
import { plannedPositionKey } from '../src/domain/schedule'
import { press, plank, template } from './session-fixtures'
import { plan } from './training-fixtures'

const date = '2026-12-21'
const time = new Date(date + 'T12:00:00').valueOf()

it('не применяет коэффициенты недели повторно к цели дня при экспорте и запуске', async () => {
  const db = new AtlasDatabase('day-goal-cycle')
  try {
    const repo = new AtlasRepository(db)
    const cycle = await repo.saveCycle({ ...plan, start: date, end: '2027-01-17', sequence: ['light'], weekMode: 'start' })
    await db.exercises.bulkAdd([press, plank])
    await db.templates.add(template)
    const slot = await repo.savePlanned({ date, cycleId: cycle.id, templateId: template.id })
    const before = await repo.previewPlanned(slot.id)
    expect(before?.exercises[0]?.adjusted).toMatchObject({ baseWeight: 15, workSets: 2, rir: 4 })
    const value = { ...press.prescription, baseWeight: 18.5, rir: 3, workSets: 4 }
    await repo.savePlanned({ ...slot, overrides: { prescriptions: [{
      key: plannedPositionKey('item-press'), exerciseId: press.id, value, fixedTarget: true, reps: [10, 9, 8, 8],
    }] } }, slot)
    await repo.importBackup(validateBackup(await repo.exportBackup()))
    const preview = await repo.previewPlanned(slot.id)
    const session = await repo.startSession(template.id, time, true, date, slot.id)
    for (const result of [preview, session]) {
      expect(result?.week?.type).toBe('light')
      expect(result?.exercises[0]?.adjusted).toMatchObject(value)
      expect(result?.exercises[0]?.origin?.required.map(row => row.target.goalReps)).toEqual([10, 9, 8, 8])
      expect(result?.exercises[1]?.adjusted).toEqual(before?.exercises[1]?.adjusted)
    }
    expect(await db.templates.get(template.id)).toEqual(template)
  } finally { await db.delete() }
})

it('стартовый вес одной даты не меняет шаблон и оставляет следующую дату без веса', async () => {
  const db = new AtlasDatabase('day-goal-pending')
  try {
    if (!('baseWeight' in press.prescription)) throw new Error('Ожидался вес')
    const { baseWeight: _weight, ...pending } = press.prescription
    const repo = new AtlasRepository(db)
    await db.exercises.bulkAdd([press, plank])
    await db.templates.add({ ...template, items: [template.items[1]!],
      pendingWeights: [{ id: 'later', order: 0, exerciseId: press.id, prescription: pending }] })
    const slot = await repo.savePlanned({ date, templateId: template.id })
    const future = await repo.savePlanned({ date: '2026-12-24', templateId: template.id })
    expect((await repo.previewPlanned(slot.id, true))?.exercises[0]?.starterPositionId).toBe('later')
    await repo.savePlanned({ ...slot, overrides: { prescriptions: [{
      key: plannedPositionKey('later'), exerciseId: press.id, value: press.prescription, fixedTarget: true,
    }] } }, slot)
    const session = await repo.startSession(template.id, time, true, date, slot.id)
    expect(session.exercises[0]?.starterPositionId).toBeUndefined()
    expect(session.exercises[0]?.adjusted).toMatchObject({ baseWeight: 20 })
    expect((await repo.previewPlanned(future.id, true))?.exercises[0]?.starterPositionId).toBe('later')
  } finally { await db.delete() }
})
