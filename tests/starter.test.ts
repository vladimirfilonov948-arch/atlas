import { expect, it } from 'vitest'
import { validateBackup } from '../src/data/backup'
import { AtlasDatabase } from '../src/data/database'
import { AtlasRepository } from '../src/data/repository'
import { catalogById } from '../src/domain/exerciseCatalog'
import { buildStarterPlan, defaultAnswers, fullKit, rankPrograms } from '../src/domain/starterPrograms'
import type { StartAnswers } from '../src/domain/starterPrograms'
import { plan } from './training-fixtures'

const start = '2026-11-30'
const gym: StartAnswers = { ...defaultAnswers, minutes: 90, equipment: fullKit }
const home: StartAnswers = { ...defaultAnswers, venue: 'home', equipment: [], frequency: 2 }

it('выбирает программу по опыту, цели, условиям и фактическим ограничениям', () => {
  for (const [answers, id] of [
    [gym, 'atlant'],
    [{ ...gym, experience: 'regular', goal: 'muscle' }, 'prometheus'],
    [{ ...gym, experience: 'advanced', goal: 'strength', basicSkill: true }, 'hercules'],
    [{ ...gym, experience: 'regular', goal: 'muscle', split: true }, 'achilles'],
    [{ ...gym, experience: 'advanced', goal: 'muscle', split: true, frequency: 6 }, 'achilles'],
    [home, 'spartacus'],
    [{ ...gym, goal: 'endurance' }, 'apollo'],
  ] satisfies Array<[StartAnswers, string]>) expect(rankPrograms(answers)[0]?.id).toBe(id)
  expect(rankPrograms({ ...gym, experience: 'regular', goal: 'strength' }).some((entry) => entry.id === 'hercules')).toBe(false)
  expect(rankPrograms({ ...gym, minutes: 15 })).toHaveLength(0)
  for (const answers of [{ ...gym, age: 17 }, { ...gym, limited: true }]) {
    expect(rankPrograms(answers)).toEqual([])
    expect(() => buildStarterPlan('atlant', answers, start)).toThrow(/ручная настройка/)
  }
  const domestic = rankPrograms(home)[0]!
  expect(domestic.noPull).toBe(true)
  expect(domestic.days.flatMap(({ rows }) => rows.map(({ source }) => source.equipment))).toEqual(Array(8).fill('none'))
  for (const equipment of ['dumbbells', 'band'] as const) {
    const prepared = rankPrograms({ ...home, equipment: [equipment] })[0]!
    expect(prepared.noPull).toBe(false)
    expect(prepared.days.flatMap(({ rows }) => rows.map(({ source }) => source.equipment)).every((item) => item === 'none' || item === equipment)).toBe(true)
  }
})

it('формирует восемь недель, непрерывное чередование и питание из достаточных данных', () => {
  const base = { ...gym, experience: 'regular', goal: 'strength', age: 25, sex: 'male', height: 178, weight: 75,
    activity: 'moderate', targetWeight: 80, weekdays: [0, 2, 4] } satisfies StartAnswers
  const result = buildStarterPlan('prometheus', base, start)
  expect(result.profile).toMatchObject({ name: '', age: 25, weight: 75 })
  expect(result.intake).toMatchObject({ energy: { maintenance: expect.any(Number) }, day: { macros: { protein: expect.any(Number) } }, water: { base: expect.any(Number) } })
  expect(result.cycle).toMatchObject({ id: 'starter:prometheus:cycle', name: 'Прометей', type: 'maintain', end: '2027-01-24' })
  expect(result.planned).toHaveLength(24)
  expect(result.planned.slice(0, 5).map(({ date, templateId }) => [date, templateId])).toEqual([
    ['2026-11-30','starter:prometheus:1'],['2026-12-02','starter:prometheus:2'],['2026-12-04','starter:prometheus:3'],
    ['2026-12-07','starter:prometheus:4'],['2026-12-09','starter:prometheus:1'],
  ])
  expect(buildStarterPlan('atlant', { ...gym, goal: 'fat', weight: 75 }, start)).toMatchObject({ cycle: { type: 'maintain' } })
  expect(buildStarterPlan('atlant', gym, start).intake).toBeUndefined()
})

it('сохраняет черновик, копирует веса только после ввода и применяет программу без дублей', async () => {
  const db = new AtlasDatabase('starter-new')
  try {
    const repo = new AtlasRepository(db)
    expect(await repo.getStarterContext()).toMatchObject({ hadData: false })
    await repo.saveOnboarding({ step: 2, answers: { ...gym, age: 25 } })
    expect((await repo.getStarterContext()).onboarding).toMatchObject({ step: 2, answers: { age: 25 } })
    const results = await Promise.all([repo.applyStarter('atlant', gym), repo.applyStarter('atlant', gym)])
    expect(results[0]).toEqual(results[1])
    const { templateIds, cycleId } = results[0]!
    expect(cycleId).toBe('starter:atlant:cycle')
    const before = validateBackup(await repo.exportBackup())
    expect(before.version).toBe(13)
    expect(before.data.templates).toHaveLength(2)
    expect(before.data.cycles).toHaveLength(1)
    expect(before.data.planned?.length).toBeGreaterThan(20)
    expect(new Set(before.data.planned?.map(({ id }) => id)).size).toBe(before.data.planned?.length)
    const first = before.data.templates!.find(({ id }) => id === templateIds[0])!
    expect(first.pendingWeights).toHaveLength(4)
    expect(first.pendingWeights!.every(({ prescription }) => !('baseWeight' in prescription))).toBe(true)
    expect(before.data.exercises?.some(({ id }) => id === first.pendingWeights![0]!.exerciseId)).toBe(false)
    await repo.importBackup(before)
    await expect(repo.startSession(first.id)).rejects.toThrow(/стартовые веса/)
    const values = first.pendingWeights!.map(({ id }, index) => ({ id, weight: 15 + index }))
    const configured = await repo.setStarterWeights(first.id, values)
    expect(configured.items.map(({ exerciseId }) => catalogById.get(exerciseId)?.name)).toEqual([
      'Жим ногами', 'Жим гантелей лёжа', 'Тяга верхнего блока', 'Сгибание ног лёжа', 'Планка',
    ])
    expect(configured.items[0]?.prescription).toMatchObject({ baseWeight: 15 })
    await repo.applyStarter('atlant', gym)
    expect((await repo.startSession(first.id, Date.now(), true)).exercises).toHaveLength(5)
    const after = await repo.exportBackup()
    expect(after.data.cycles).toHaveLength(1)
    expect(after.data.planned).toHaveLength(before.data.planned!.length)
    expect(after.data.profile).toBeUndefined()
  } finally { await db.delete() }
})

it('даёт сверенный с предыдущей версией импорт и сохраняет существующий план без повторной анкеты', async () => {
  const db = new AtlasDatabase('starter-legacy')
  try {
    const repo = new AtlasRepository(db)
    const original = await repo.saveCycle({...plan,weekMode:"calendar"})
    const existing = await repo.exportBackup()
    expect(existing.version).toBeLessThan(11)
    await repo.importBackup(existing)
    expect(await repo.getStarterContext()).toMatchObject({ hadData: true, onboarding: undefined })
    await repo.applyStarter('spartacus', home, true)
    expect(await repo.getCycles()).toEqual([original])
  } finally { await db.delete() }
})
