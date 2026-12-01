import Dexie from 'dexie'
import { expect, it } from 'vitest'
import { AtlasDatabase } from '../src/data/database'
import { AtlasRepository } from '../src/data/repository'
import { createBackup, validateBackup } from '../src/data/backup'
import { catalogById, exerciseCatalog, filterCatalog, stageReference } from '../src/domain/exerciseCatalog'
import { builtInScenarios, defaultPanels } from '../src/domain/libraryPreferences'
import { createSession, finishSession } from '../src/domain/sessions'
import { trainingProfile } from '../src/domain/trainingProfile'
import { press, plank, template } from './session-fixtures'
import { plan } from './training-fixtures'

const today = '2026-11-27'
const cycle = { ...plan, id: 'cycle', start: '2026-10-01', end: '2026-12-10', overrides: {} }

function actual(date = today, number = 1) {
  let serial = 0
  const now = new Date(date + 'T12:00:00').getTime()
  const session = createSession(template, [{ ...press, primaryMuscles: ['chest', 'frontDelts'],
    secondaryMuscles: ['biceps', 'triceps', 'sideDelts'] }, plank], [cycle], now, () => number + '-' + ++serial, [], true, date)
  return { session, now }
}

function finish(date = today, id = 1) {
  const { session, now } = actual(date, id)
  const rows = session.exercises[0]!.sets
  for (const set of [rows[0]!, rows[1]!, rows[2]!]) {
    Object.assign(set, { status: 'done', actual: { weight: 20, reps: 9, pain: false, notes: '' }, endedAt: now + 1000 })
  }
  return finishSession(session, now + 60000)
}

it('сохраняет пользовательский сценарий и независимые настройки цикла после правки и удаления', async () => {
  const db = new AtlasDatabase('scenarios-091')
  try {
    const repo = new AtlasRepository(db)
    const builtin = builtInScenarios[1]!
    const original = await repo.savePeriodScenario({ name: 'Свой', description: '', factors: builtin.factors, sequence: ['medium'] })
    expect(original.scenarios[0]?.sequence).toEqual(['medium'])
    const copy = (await repo.savePeriodScenario({ ...builtin, name: 'Копия', sequence: ['heavy', 'light'] })).scenarios[1]!
    expect(copy.id).not.toBe(builtin.id)
    const saved = await repo.saveCycle({ ...plan, weekMode:"calendar", sequence: copy.sequence, factors: copy.factors })
    await repo.savePeriodScenario({ ...copy, sequence: ['medium'], factors: { ...copy.factors, heavy: { ...copy.factors.heavy, rir: 4 } } }, copy.id)
    await repo.deletePeriodScenario(copy.id)
    const backup = validateBackup(await repo.exportBackup())
    expect(backup.version).toBe(10)
    expect(backup.data.libraryPreferences?.scenarios.map(({ name }) => name)).toEqual(['Свой'])
    expect(backup.data.cycles?.find(({ id }) => id === saved.id)).toMatchObject({ sequence: ['heavy', 'light'], factors: copy.factors })
    expect(builtin.sequence).toEqual(['light', 'medium', 'heavy', 'light'])
  } finally { await db.delete() }
})

it('находит алиасы, применяет совместные фильтры и проверяет ключевые группы', () => {
  expect(exerciseCatalog).toHaveLength(75)
  expect(catalogById.size).toBe(75)
  expect(filterCatalog('жим лежа', 'chest', 'barbell', 'strength').map(({ name }) => name)).toEqual(['Жим штанги лёжа'])
  expect(filterCatalog('гравитрон', 'lats', 'machine', 'strength')).toMatchObject([{ kind: 'assisted' }])
  expect(filterCatalog('', 'quads', 'bike', 'cardio')).toMatchObject([{ name: 'Велотренажёр' }])
  expect(filterCatalog('жим лежа', 'calves', 'barbell', 'strength')).toEqual([])
  expect(catalogById.get('atlas-catalog-bench')).toMatchObject({ primaryMuscles: ['chest'], secondaryMuscles: ['triceps', 'frontDelts'] })
  expect(catalogById.get('atlas-catalog-rdl')).toMatchObject({ primaryMuscles: ['hamstrings', 'glutes'] })
  for (const row of exerciseCatalog) {
    expect(row.primaryMuscles.some((muscle) => row.secondaryMuscles.includes(muscle))).toBe(false)
    expect(row.notes).not.toBe('')
  }
})

it('материализует справочник один раз и сохраняет отдельную ручную нагрузку, скрытие и порядок панелей', async () => {
  const db = new AtlasDatabase('catalog-091')
  try {
    const repo = new AtlasRepository(db)
    const source = catalogById.get('atlas-catalog-bench')!
    expect((await repo.getWorkoutLibrary()).exercises).toHaveLength(0)
    const own = await repo.saveExercise(press)
    if (press.prescription.kind !== 'external') throw new Error('Нужна силовая позиция')
    const manual = { ...press.prescription, weightBasis: 'total' as const, baseWeight: 32, workSets: 5 }
    const first = { ...template, items: [{ id: 'p1', exerciseId: source.id, prescription: manual }] }
    await repo.saveTemplate(first)
    await repo.saveTemplate({ ...first, name: 'Другая нагрузка', items: [{ ...first.items[0]!, prescription: { ...manual, baseWeight: 51 } }] })
    const activity = stageReference(catalogById.get('atlas-catalog-bike')!)!
    const copies = await repo.saveActivity({ ...activity, name: 'Свой велосипед' })
    const snapshot = copies.activities[0]!
    await repo.saveTemplate({ ...first, items: [], stages: { warmup: [], cardio: { name: snapshot.name, seconds: 123, reference: snapshot } } })
    await repo.deleteActivity(snapshot.id)
    await repo.setCatalogHidden(source.id, true)
    const panels = [...defaultPanels].reverse().map((row) => row.id === 'profile' ? { ...row, visible: true } : row)
    await repo.saveHomePanels(panels)
    const exported = validateBackup(await repo.exportBackup())
    await repo.importBackup(exported)
    const library = await repo.getWorkoutLibrary()
    expect(library.exercises).toHaveLength(2)
    expect(library.exercises.find(({ id }) => id === own.id)).toMatchObject({ name: press.name })
    expect(library.exercises.find(({ id }) => id === source.id)).toMatchObject({ primaryMuscles: ['chest'], equipment: 'barbell' })
    expect(library.templates.flatMap((row) => row.items.map(({ prescription }) => prescription))).toEqual(expect.arrayContaining([
      expect.objectContaining({ baseWeight: 32, workSets: 5 }), expect.objectContaining({ baseWeight: 51, workSets: 5 }),
    ]))
    expect(library.templates.find((row) => row.stages)?.stages?.cardio).toMatchObject({ reference: snapshot, seconds: 123 })
    expect((await repo.exportBackup()).data.libraryPreferences).toMatchObject({ hiddenCatalog: [source.id], panels, activities: [] })
  } finally { await db.delete() }
})

it('распределяет только подтверждённые рабочие подходы, считает косвенное участие отдельно и переключает периоды', () => {
  const sessions = [finish(), finish('2026-11-05', 2), finish('2026-09-06', 3), actual(today, 4).session, finish('2026-11-28', 5)]
  const skipped = finish(today, 6)
  skipped.exercises[0]!.skipped = true
  sessions.push(skipped)
  const week = trainingProfile(sessions, [], today, 'week')
  expect(week.groups.chest.direct).toBe(1)
  expect(week.groups.shoulders).toMatchObject({ direct: 1, indirect: 2 })
  expect(week.groups.arms).toMatchObject({ direct: 0, directSets: 0, indirect: 2 })
  expect(week.groups.arms.muscles.get('biceps')).toEqual({ direct: 0, directSets: 0, indirect: 2 })
  expect(week.groups.arms.muscles.get('triceps')).toEqual({ direct: 0, directSets: 0, indirect: 2 })
  expect(Object.values(week.groups).reduce((sum, group) => sum + group.direct, 0)).toBe(2)
  expect(trainingProfile(sessions, [], today, 'month').groups.chest.direct).toBe(2)
  expect(trainingProfile(sessions, [], today, 'cycle', cycle).groups.chest.direct).toBe(2)
  expect(trainingProfile(sessions, [], today, 'all').groups.chest.direct).toBe(3)
  expect(trainingProfile([], [], today, 'week').max).toBe(0)
})

it('сохраняет классификацию истории после удаления источника и пересчитывает профиль после удаления сессии', async () => {
  const db = new AtlasDatabase('profile-091')
  try {
    const repo = new AtlasRepository(db)
    const session = finish()
    await repo.importBackup(createBackup({ settings: {}, sessions: [session], exercises: [press, plank] }))
    await repo.deleteExercise(press.id)
    const data = await repo.getScheduleData()
    const result = trainingProfile(data.sessions, data.planned, today, 'week')
    expect(result.groups.shoulders.direct).toBe(1)
    expect(result.groups.chest.exercises.get(press.id)?.name).toBe(press.name)
    await repo.deleteSession(session.id, data.sessions[0]!.revision)
    expect(trainingProfile((await repo.getScheduleData()).sessions, [], today, 'week').max).toBe(0)
  } finally { await db.delete() }
})

it('мигрирует пропущенную классификацию по ID в IndexedDB 9 и старой резервной копии', async () => {
  const name = 'snapshot-migration-091'
  const legacy = new Dexie(name)
  legacy.version(9).stores({ sessions: 'id, &activeKey', exercises: 'id' })
  const session = finish()
  const first = { ...session.exercises[0]!, primaryMuscles: undefined, secondaryMuscles: undefined }
  const second = { ...session.exercises[1]!, primaryMuscles: undefined, secondaryMuscles: undefined }
  const old = { ...session, exercises: [first, second] }
  await legacy.table('sessions').add(old)
  await legacy.table('exercises').add(press)
  legacy.close()
  const next = new AtlasDatabase(name)
  try {
    const stored = (await next.sessions.toArray())[0]!
    const imported = validateBackup({ format: 'atlas-backup', version: 9, exportedAt: new Date().toISOString(),
      data: { settings: {}, sessions: [old], exercises: [press] } }).data.sessions?.[0]
    for (const row of [stored, imported]) {
      expect(row?.exercises[0]).toMatchObject({ primaryMuscles: ['chest'], secondaryMuscles: ['triceps'] })
      expect(row?.exercises[1]).toMatchObject({ primaryMuscles: [], secondaryMuscles: [] })
    }
  } finally { await next.delete() }
})
