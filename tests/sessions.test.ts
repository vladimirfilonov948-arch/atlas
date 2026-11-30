import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AtlasDatabase } from '../src/data/database'
import { AtlasRepository } from '../src/data/repository'
import { parseBackup } from '../src/data/backup'
import { confirmActual } from '../src/domain/sessionValidation'
import {
  adjustPrescription, changeExercisePlan, clearSetResult, createSession, emptySetDraft, exerciseVolume,
  finishSession, newSet, pauseSession, remainingRest, removeExercise, resumeSession,
  sessionDuration, sessionStats, startRest, updateExercise, updateSet,
} from '../src/domain/sessions'
import type { SessionExercise, WorkoutSession } from '../src/domain/sessions'
import { plan, profile } from './training-fixtures'
import { plank, press, template } from './session-fixtures'

const now = new Date(2024, 2, 20, 12).getTime()
const week = { cycleId: 'cycle', cycleName: 'Цикл', type: 'light', number: 4,
  factors: { weightFactor: 0.75, setFactor: 0.65, rir: 4 } } as const
let sequence = 0
const nextId = () => `id-${++sequence}`
const sample = () => createSession(template, [press, plank], [], now, nextId)

function first(session: WorkoutSession): SessionExercise {
  const exercise = session.exercises[0]
  if (!exercise) throw new Error('Нет упражнения')
  return exercise
}

function withFirstResult(session: WorkoutSession) {
  const exercise = first(session)
  const set = exercise.sets.find((entry) => entry.kind === 'work')
  if (!set) throw new Error('Нет подхода')
  const draft = { ...emptySetDraft, weight: '17,25', reps: '10', rir: '3', technique: 'fair' as const, pain: true, notes: 'Контроль' }
  return updateSet(session, exercise.id, set.id, (entry) => ({
    ...entry, draft, actual: confirmActual(exercise.adjusted, draft), status: 'done', endedAt: now + 1000,
  }))
}

describe('Модель проведения тренировки', () => {
  it('копирует упражнения и планы, применяя коэффициенты недели к рабочим подходам', () => {
    const cycle = { ...plan, id: 'cycle', overrides: {} }
    const session = createSession(template, [press, plank], [cycle], now, nextId)
    expect(session.week).toMatchObject({ cycleId: 'cycle', type: 'light', number: 4 })
    expect(first(session).base).toMatchObject({ baseWeight: 20, workSets: 3, weightBasis: 'perDumbbell' })
    expect(first(session).adjusted).toMatchObject({ baseWeight: 15, warmupSets: 1, workSets: 2, rir: 4 })
    expect(first(session).sets[0]).toMatchObject({ kind: 'warmup', target: { minReps: 8, maxReps: 12 } })
    expect(first(session).sets[1]).toMatchObject({ target: { weight: 15, rir: 4 } })
    expect(session.exercises[1]?.adjusted).toMatchObject({ workSets: 1, durationSeconds: 30 })
  })

  it('запускает вне цикла без изменения параметров и без заполнения факта', () => {
    const session = sample()
    expect(session.week).toBeUndefined()
    expect(first(session).base).toEqual(first(session).adjusted)
    expect(first(session).sets.every((entry) => entry.actual === undefined && entry.draft.weight === '')).toBe(true)
  })

  it('различает противовес, собственный вес и упражнения на время', () => {
    const base = press.prescription
    if (!('baseWeight' in base)) throw new Error('Нужен вес')
    expect(adjustPrescription({ ...base, kind: 'assisted', weightBasis: 'total' }, week))
      .toMatchObject({ baseWeight: 26.667, workSets: 2, rir: 4 })
    const own = adjustPrescription({ ...base, kind: 'bodyweight' }, week)
    expect(own).not.toHaveProperty('baseWeight')
    expect(own).toMatchObject({ workSets: 2, rir: 4 })
    expect(confirmActual(plank.prescription, { ...emptySetDraft, seconds: '31,5' }))
      .toEqual({ seconds: 31.5, pain: false, notes: '' })
    expect(() => confirmActual(own, emptySetDraft)).toThrow(/повторения/)
  })

  it('сохраняет дословный черновик, требует подтверждённые цифры и считает объём в исходном учёте', () => {
    const session = withFirstResult(sample())
    const exercise = first(session)
    expect(exercise.sets[1]).toMatchObject({
      target: { weight: 20, minReps: 8 }, actual: { weight: 17.25, reps: 10, rir: 3, technique: 'fair', pain: true, notes: 'Контроль' },
    })
    expect(exerciseVolume(exercise)).toBe(172.5)
    expect(sessionStats(session)).toMatchObject({ work: 1, reps: 10, exercises: 1, planned: 5 })
    expect(() => confirmActual(press.prescription, { ...emptySetDraft, reps: '10' })).toThrow(/вес/)
  })

  it('добавляет, убирает и отменяет подходы, сохраняя прежний план выполненного подхода', () => {
    const session = withFirstResult(sample())
    const exercise = first(session)
    const set = exercise.sets[1]
    if (!set) throw new Error('Нет подхода')
    if (exercise.adjusted.kind === 'timed') throw new Error('Нужны повторения')
    const next = changeExercisePlan(exercise, { ...exercise.adjusted, minReps: 5, maxReps: 6 }, 2, nextId)
    expect(next.sets).toHaveLength(3)
    expect(next.sets[1]).toEqual(set)
    expect(next.sets[2]?.target).toMatchObject({ minReps: 5, maxReps: 6 })
    const appended = newSet(next.adjusted, 'work', nextId())
    const updated = updateExercise(session, exercise.id, () => ({
      ...next, sets: [...next.sets.filter((row) => row.id !== set.id), appended],
    }))
    expect(first(updated).sets.map(({ id }) => id)).toContain(appended.id)
    expect(first(updated).sets.map(({ id }) => id)).not.toContain(set.id)
    expect(clearSetResult(set, 'pending')).toMatchObject({ draft: set.draft, status: 'pending' })
    expect(clearSetResult(set, 'pending')).not.toHaveProperty('actual')
    expect(removeExercise(updated, exercise.id).selectedId).toBe(session.exercises[1]?.id)
  })

  it('восстанавливает отсчёт по дедлайну и исключает паузу из времени тренировки', () => {
    const start = { ...sample(), rest: startRest(60, now) }
    expect(start.rest && remainingRest(start.rest, now + 15_000)).toBe(45_000)
    const paused = pauseSession(start, now + 15_000)
    expect(paused.rest && remainingRest(paused.rest, now + 40_000)).toBe(45_000)
    const resumed = resumeSession(paused, now + 45_000)
    expect(resumed.rest && remainingRest(resumed.rest, now + 60_000)).toBe(30_000)
    expect(sessionDuration(resumed, now + 60_000)).toBe(30_000)
    expect(resumed.rest && remainingRest(resumed.rest, now + 91_000)).toBe(0)
  })

  it('завершает досрочно с пропусками или штатно после обработки всех подходов', () => {
    const session = withFirstResult(sample())
    const early = finishSession(session, now + 4000)
    expect(early).toMatchObject({ early: true, endedAt: now + 4000, rest: null })
    expect(early.activeKey).toBeUndefined()
    expect(sessionStats(early)).toMatchObject({ skipped: 5, work: 1 })
    const settled = { ...session, exercises: session.exercises.map((exercise) => ({
      ...exercise, sets: exercise.sets.map((set) => set.status === 'pending' ? clearSetResult(set, 'skipped', now + 2000) : set),
    })) }
    expect(finishSession(settled, now + 4000).early).toBe(false)
  })
})

describe('Тренировки в IndexedDB', () => {
  let db: AtlasDatabase
  let repo: AtlasRepository
  beforeEach(() => {
    db = new AtlasDatabase(`session-test-${nextId()}`)
    repo = new AtlasRepository(db)
  })
  afterEach(async () => { await db.delete() })

  async function seed() {
    const a = await repo.saveExercise(press)
    const b = await repo.saveExercise(plank)
    return repo.saveTemplate({
      ...template, items: [{ ...template.items[0]!, exerciseId: a.id }, { ...template.items[1]!, exerciseId: b.id }],
    })
  }

  it('создаёт одну активную тренировку при параллельном запуске и сохраняет снимки после удаления источников', async () => {
    const source = await seed()
    const [a, b] = await Promise.all([repo.startSession(source.id, now), repo.startSession(source.id, now)])
    expect(a.id).toBe(b.id)
    expect(await db.sessions.count()).toBe(1)
    await repo.saveTemplate({ ...source, name: 'Другое имя' }, source.id)
    await repo.deleteTemplate(source.id)
    const { exercises } = await repo.getWorkoutLibrary()
    for (const exercise of exercises) await repo.deleteExercise(exercise.id)
    await expect(repo.getActiveSession()).resolves.toEqual(a)
    const finished = await repo.saveSession(finishSession(withFirstResult(a), now + 3000), 0)
    await expect(repo.getSessionHistory()).resolves.toEqual([finished])
    await expect(repo.getActiveSession()).resolves.toBeUndefined()
  })

  it('восстанавливает черновик, порядок, выбранное упражнение, факт и паузу после переоткрытия', async () => {
    const source = await seed()
    const active = withFirstResult(await repo.startSession(source.id, now))
    const exercise = first(active)
    const setId = exercise.sets[0]?.id ?? ''
    const draft = updateSet(active, exercise.id, setId, (set) => ({ ...set, draft: { ...set.draft, weight: '12,' } }))
    const paused = pauseSession({ ...draft, rest: startRest(60, now + 1000),
      exercises: [...draft.exercises].reverse(), selectedId: exercise.id }, now + 5000)
    const stored = await repo.saveSession(paused, 0)
    const name = db.name
    db.close()
    db = new AtlasDatabase(name)
    repo = new AtlasRepository(db)
    await expect(repo.getActiveSession()).resolves.toEqual(stored)
    expect(stored.exercises[1]?.sets[0]?.draft.weight).toBe('12,')
    expect(stored.rest && remainingRest(stored.rest, now + 600_000)).toBe(56_000)
  })

  it('редактирует историю, сортирует по датам и безопасно удаляет', async () => {
    const source = await seed()
    const one = await repo.startSession(source.id, now)
    const finished = await repo.saveSession(finishSession(withFirstResult(one), now + 5000), 0)
    const exercise = first(finished)
    const set = exercise.sets[1]
    if (!set?.actual) throw new Error('Нет результата')
    const edited = await repo.saveSession({
      ...updateSet(finished, exercise.id, set.id, (entry) => ({
        ...entry, actual: { ...set.actual!, reps: 11 }, draft: { ...entry.draft, reps: '11' },
      })), notes: 'Редакция заметки',
    }, finished.revision)
    expect(first(edited).sets[1]).toMatchObject({ actual: { reps: 11 }, endedAt: set.endedAt })
    const another = await repo.startSession(source.id, now + 50_000)
    const second = await repo.saveSession(finishSession(another, now + 60_000), 0)
    await expect(repo.getSessionHistory()).resolves.toEqual([second, edited])
    await expect(repo.deleteSession(edited.id, finished.revision)).rejects.toThrow(/другом окне/)
    await repo.deleteSession(edited.id, edited.revision)
    await expect(repo.getSessionHistory()).resolves.toEqual([second])
    await expect(repo.getSession(edited.id)).resolves.toBeUndefined()
  })

  it('не меняет сохранённую запись при отказе, принимает повтор и защищает от устаревшей записи', async () => {
    const source = await seed()
    const active = await repo.startSession(source.id, now)
    const pending = { ...active, notes: 'Сохранить после ошибки' }
    const write = vi.spyOn(db.sessions, 'put').mockRejectedValueOnce(new Error('quota'))
    try {
      await expect(repo.saveSession(pending, 0)).rejects.toThrow('Не удалось сохранить тренировку')
      await expect(repo.getActiveSession()).resolves.toEqual(active)
    } finally {
      write.mockRestore()
    }
    await expect(repo.saveSession(pending, 0)).resolves.toMatchObject({ notes: pending.notes, revision: 1 })
    await expect(repo.saveSession({ ...active, notes: 'Устарело' }, 0)).rejects.toThrow(/другом окне/)
  })

  it('восстанавливает исторические и активные снимки из JSON, отвергает две активные записи', async () => {
    const source = await seed()
    const firstSession = await repo.startSession(source.id, now)
    const finished = await repo.saveSession(finishSession(withFirstResult(firstSession), now + 5000), 0)
    const active = await repo.startSession(source.id, now + 50_000)
    await repo.deleteTemplate(source.id)
    for (const exercise of (await repo.getWorkoutLibrary()).exercises) await repo.deleteExercise(exercise.id)
    const saved = parseBackup(JSON.stringify(await repo.exportBackup()))
    expect(saved.version).toBe(5)
    await expect(repo.importBackup({ ...saved, data: { ...saved.data, sessions: [active, { ...active, id: 'duplicate' }] } }))
      .rejects.toThrow(/некорректные записи тренировок/)
    await repo.clearUserData()
    await repo.importBackup(saved)
    await expect(repo.getActiveSession()).resolves.toEqual(active)
    await expect(repo.getSessionHistory()).resolves.toEqual([finished])
    await expect(repo.getWorkoutLibrary()).resolves.toEqual({ exercises: [], templates: [] })
  })

  it('откатывает импорт целиком, если запись сессий оборвана', async () => {
    const source = await seed()
    const active = await repo.startSession(source.id, now)
    const original = await repo.exportBackup()
    const other = { ...original, data: { ...original.data, settings: { theme: 'dark' as const },
      sessions: [{ ...active, notes: 'Из импортируемого файла' }] } }
    const write = vi.spyOn(db.sessions, 'bulkAdd').mockRejectedValueOnce(new Error('quota'))
    try {
      await expect(repo.importBackup(other)).rejects.toThrow('Замена записей не выполнена')
      await expect(repo.getActiveSession()).resolves.toEqual(active)
      await expect(repo.getSettings()).resolves.toEqual({})
      await expect(repo.getRecoveryBackup()).resolves.toBeUndefined()
      expect((await repo.getWorkoutLibrary()).templates).toEqual([source])
    } finally {
      write.mockRestore()
    }
  })

  it('открывает базу 0.4.1 без изменения прежних данных и импортирует её формат копии', async () => {
    const old = new Dexie(db.name)
    old.version(1).stores({ settings: 'key' })
    old.version(2).stores({ recovery: 'key' })
    old.version(3).stores({ profiles: 'id', cycles: 'id' })
    old.version(4).stores({ exercises: 'id', templates: 'id' })
    try {
      await old.table('settings').add({ key: 'theme', value: 'dark' })
      await old.table('profiles').add({ ...profile, id: 'athlete' })
      await old.table('cycles').add({ ...plan, id: 'cycle', overrides: {} })
      await old.table('exercises').bulkAdd([press, plank])
      await old.table('templates').add(template)
    } finally { old.close() }
    await expect(repo.getSessionHistory()).resolves.toEqual([])
    const exported = parseBackup(JSON.stringify(await repo.exportBackup()))
    expect(exported.version).toBe(3)
    await repo.importBackup(exported)
    await expect(repo.getSettings()).resolves.toEqual({ theme: 'dark' })
    await expect(repo.getProfile()).resolves.toEqual(profile)
    await expect(repo.getCycles()).resolves.toMatchObject([{ id: 'cycle', name: plan.name }])
    const { templates, exercises } = await repo.getWorkoutLibrary()
    expect(templates).toEqual([template])
    expect(exercises).toHaveLength(2)
  })
})
