import { forecastProgression } from '../src/domain/guidedProgression'
import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseBackup } from '../src/data/backup'
import { AtlasDatabase } from '../src/data/database'
import { AtlasRepository } from '../src/data/repository'
import { comparableSessions, defaultPolicy, progressionBasis } from '../src/domain/progression'
import type { ProgressionPolicy } from '../src/domain/progression'
import { createSession, finishSession, newSet } from '../src/domain/sessions'
import type { SessionExercise, SetActual, WorkoutSession } from '../src/domain/sessions'
import type { Prescription } from '../src/domain/workouts'
import { plank, press, template } from './session-fixtures'
import { plan as cyclePlan } from './training-fixtures'

const now = new Date(2024, 2, 20, 12).getTime()
let sequence = 0
const id = () => `progress-${++sequence}`
const pressPlan = { ...press.prescription, kind: 'external', baseWeight: 80, weightStep: 1.25,
  unit: 'kg', weightBasis: 'total', minReps: 8, maxReps: 12,
  rir: 2, secondsPerRep: 3, progression: 'double',
} satisfies Prescription
const good = { reps: 12, rir: 2, technique: 'good', pain: false, notes: '' } as const

function first(session: WorkoutSession) {
  const entry = session.exercises[0]
  if (!entry) throw new Error('Нет упражнения')
  return entry
}

function finish(
  session: WorkoutSession, reps: number[] = [12, 12, 12], patch: Partial<SetActual>[] = [],
  timedSeconds = 30,
) {
  return finishSession({ ...session, exercises: session.exercises.map((exercise) => {
    let index = 0
    const sets = exercise.sets.map((set) => {
      if (set.kind !== 'work') return set
      const position = index++
      if (exercise.base.kind !== 'timed' && reps[position] === undefined) return set
      const { reps: _reps, rir: _rir, ...timed } = good
      const actual = exercise.base.kind === 'timed' ? { ...timed, seconds: timedSeconds }
        : { ...good, reps: reps[position]!, ...('baseWeight' in exercise.base ? { weight: exercise.base.baseWeight } : {}),
          ...patch[position] }
      return { ...set, actual, status: 'done' as const, endedAt: session.startedAt + 1000 }
    })
    return { ...exercise, sets }
  }) }, session.startedAt + 2000)
}

function single(prescription: Prescription = pressPlan, type?: 'heavy' | 'medium' | 'light', unscaledMedium = false) {
  const item = { id: 'position-A', exerciseId: press.id, prescription }
  const factors = unscaledMedium ? { ...cyclePlan.factors, medium: { weightFactor: 1, setFactor: 1, rir: 2 } } : cyclePlan.factors
  const cycles = type ? [{ ...cyclePlan, id: 'cycle', sequence: [type], overrides: {}, factors }] : []
  return createSession({ ...template, items: [item] }, [press], cycles, now, id)
}

function evaluate(session: WorkoutSession, policy?: ProgressionPolicy) {
  const exercise = first(session)
  return forecastProgression(session, policy && exercise.origin ? { ...exercise, origin: { ...exercise.origin, policy } } : exercise).recommendation
}

describe('Чистый движок прогрессии', () => {
  it('12/12/11 сохраняет 80 кг и ставит посильную цель', () => {
    const session = finish(single(), [12, 12, 11])
    expect(evaluate(session)).toMatchObject({
      kind: 'reps', current: { weight: 80 }, proposed: { weight: 80, reps: [12, 12, 12] },
      requiresConfirmation: true, sourceSessionId: session.id,
    })
  })

  it('12/12/12 предлагает 81,25 кг и возвращает повторения к 8/8/8', () => {
    expect(evaluate(finish(single()))).toMatchObject({ kind: 'increase', proposed: { weight: 81.25, reps: [8, 8, 8] } })
    expect(evaluate(finish(single({ ...pressPlan, baseWeight: 0.1, weightStep: 0.2 }))).proposed.weight).toBe(0.3)
  })

  it.each([
    ['низкий RIR', { rir: 1 }, 'warning'],
    ['плохая техника', { technique: 'poor' }, 'warning'],
    ['боль', { pain: true }, 'warning'],
  ] as const)('блокирует повышение: %s', (_label, patch, kind) => {
    expect(evaluate(finish(single(), undefined, [patch]))).toMatchObject({ kind, proposed: { weight: 80 } })
  })

  it('рассчитывает шаг без оценок и блокирует только автоприменение', () => {
    const session = finish(single())
    for (const field of ['technique', 'rir'] as const) {
      const exercise = first(session)
      const sets = exercise.sets.map((set) => {
        if (!set.actual) return set
        const { [field]: _missing, ...actual } = set.actual
        return { ...set, actual }
      })
      expect(forecastProgression(session, { ...exercise, sets })).toMatchObject({ recommendation: { kind: 'increase' }, canAutoApply: false })
    }
  })

  it('дополнительные или разминочные подходы не компенсируют пропуск, а результат разминки не блокирует успех', () => {
    const partial = finish(single(), [12, 12])
    const exercise = first(partial)
    const extra = { ...newSet(exercise.adjusted, 'work', id()), status: 'done' as const,
      actual: { ...good, weight: 80 }, endedAt: now + 1000 }
    expect(forecastProgression(partial, { ...exercise, sets: [...exercise.sets, extra] }).recommendation).toMatchObject({ kind: 'reps', proposed: { weight: 80, reps: [12, 12, 8, 12], workSets: 4 } })
    const session = finish(single())
    const full = first(session)
    expect(forecastProgression(session, { ...full, sets: [...full.sets, { ...extra,
      actual: { ...extra.actual, pain: true } }] }).recommendation.kind).toBe('warning')
    expect(forecastProgression(session, { ...full, sets: full.sets.map((entry) => entry.kind === 'warmup'
      ? { ...entry, status: 'done', actual: { ...good, pain: true } } : entry) }).recommendation.kind).toBe('increase')
  })

  it('удаление сохраняет фактический объём, изменение цели не стирает достигнутые повторения', () => {
    const session = finish(single())
    const exercise = first(session)
    const id = exercise.origin?.required[0]?.id
    expect(forecastProgression(session, { ...exercise, sets: exercise.sets.filter((entry) => entry.id !== id) }).recommendation.kind)
      .toBe('reps')
    expect(forecastProgression(session, { ...exercise, sets: exercise.sets.map((entry) =>
      entry.id === id ? { ...entry, target: { ...entry.target, weight: 60 } } : entry) }).recommendation.kind).toBe('increase')
  })

  it('линейная прогрессия добавляет шаг на нижней цели, а ухудшение сохраняет базу', () => {
    const linear = { ...pressPlan, progression: 'linear' as const }
    expect(evaluate(finish(single(linear), [8, 8, 8])).proposed.weight).toBe(81.25)
    expect(evaluate(finish(single(linear), [7, 8, 8]))).toMatchObject({ kind: 'reps', proposed: { workGoals: [{ weight: 78.75, reps: 8 }, { weight: 80, reps: 8 }, { weight: 80, reps: 8 }] } })
  })

  it('временной шаг ограничен максимумом и требует достижения планового времени', () => {
    const session = single(plank.prescription)
    const tight = { ...defaultPolicy, minSeconds: 20, maxSeconds: 32 }
    expect(evaluate(finish(session, undefined, [], 30), tight)).toMatchObject({ kind: 'increase', proposed: { seconds: 32 } })
    expect(evaluate(finish(session, undefined, [], 28), tight)).toMatchObject({ kind: 'reps', proposed: { seconds: 28 } })
    expect(evaluate(finish(session), { ...tight, minSeconds: 31 }).proposed.seconds).toBe(32)
  })

  it('ручной режим не повышает базу, а собственный вес повышает только цель повторений', () => {
    expect(evaluate(finish(single({ ...pressPlan, progression: 'manual' }))).kind).toBe('manual')
    const bodyweight = { ...pressPlan, kind: 'bodyweight' } satisfies Prescription
    expect(evaluate(finish(single(bodyweight), [8, 9, 10]))).toMatchObject({ kind: 'reps', proposed: { reps: [9, 10, 11] } })
    expect(evaluate(finish(single(bodyweight))).proposed).not.toHaveProperty('weight')
    expect(evaluate(finish(single(), [5, 6, 7]))).toMatchObject({ kind: 'reps', proposed: { weight: 78.75, reps: [8, 8, 8] } })
  })

  it('увеличивает дополнительный вес и уменьшает противовес до нуля', () => {
    expect(evaluate(finish(single({ ...pressPlan, kind: 'weighted', baseWeight: 5.5 }))).proposed.weight).toBe(6.75)
    expect(evaluate(finish(single({ ...pressPlan, kind: 'assisted', baseWeight: 12.5 }))).proposed.weight).toBe(11.25)
    expect(evaluate(finish(single({ ...pressPlan, kind: 'assisted', baseWeight: 0.5 }))).proposed.weight).toBe(0)
    expect(evaluate(finish(single({ ...pressPlan, kind: 'assisted', baseWeight: 0 }))).kind).toBe('reps')
  })

  it('лёгкая неделя сохраняет базовый вес, средняя требует включения и сопоставимой нагрузки', () => {
    expect(evaluate(finish(single(pressPlan, 'light'), undefined, [{ rir: 3 }, { rir: 3 }, { rir: 3 }]))).toMatchObject({ kind: 'hold', proposed: { weight: 80 } })
    const medium = finish(single(pressPlan, 'medium', true), undefined, [{ rir: 3 }, { rir: 3 }, { rir: 3 }])
    const opted = { ...defaultPolicy, allowMedium: true }
    expect(evaluate(medium).kind).toBe('hold')
    expect(evaluate(medium, opted).kind).toBe('increase')
    const deload = finish(single(pressPlan, 'medium'), undefined, [{ rir: 3, weight: 72 }, { rir: 3 }, { rir: 3 }])
    expect(evaluate(deload, opted)).toMatchObject({ kind: 'hold', proposed: { weight: 80 } })
  })

  it('сопоставляет позиции, единицы, диапазон, число подходов, нагрузку, режим и неделю', () => {
    const a = single()
    const b = single()
    expect(comparableSessions(a, first(a), b, first(b))).toBe(true)
    for (const changed of [
      { unit: 'lb' }, { weightBasis: 'perDumbbell' }, { kind: 'assisted' }, { baseWeight: 81 },
      { maxReps: 13 }, { workSets: 2 }, { progression: 'linear' },
    ] as Partial<Prescription>[]) {
      const other = single({ ...pressPlan, ...changed } as Prescription)
      expect(comparableSessions(a, first(a), other, first(other))).toBe(false)
    }
    const heavy = single(pressPlan, 'heavy')
    expect(comparableSessions(a, first(a), heavy, first(heavy))).toBe(false)
    expect(comparableSessions(a, first(a), { ...b, templateId: 'other' }, first(b))).toBe(false)
    const exercise = first(b)
    expect(comparableSessions(a, first(a), b, { ...exercise, origin: { ...exercise.origin!, positionId: 'other' } })).toBe(false)
  })

  it('отвергает некорректный вес или шаг', () => {
    const session = finish(single())
    const exercise: SessionExercise = { ...first(session), base: { ...pressPlan, weightStep: 0 } }
    expect(forecastProgression(session, exercise).recommendation.kind).toBe('insufficient')
  })
})

describe('Прогрессия в IndexedDB', () => {
  let db: AtlasDatabase
  let repo: AtlasRepository
  beforeEach(() => {
    db = new AtlasDatabase(`progression-db-${id()}`)
    repo = new AtlasRepository(db)
  })
  afterEach(async () => { await db.delete() })

  async function seed(withTimed = false) {
    const exercise = await repo.saveExercise({ ...press, prescription: pressPlan })
    const items = [{ id: 'position-A', exerciseId: exercise.id, prescription: pressPlan as Prescription }]
    if (withTimed) {
      const timed = await repo.saveExercise(plank)
      items.push({ id: 'position-timed', exerciseId: timed.id, prescription: timed.prescription })
    }
    const source = await repo.saveTemplate({ ...template, items })
    return { source, exercise }
  }

  async function complete(source: string, count: number[] = [12, 12, 12], start = now) {
    const active = await repo.startSession(source, start)
    return repo.saveSession(finish(active, count), active.revision)
  }

  async function read(session: WorkoutSession, index = 0) {
    const row = (await repo.getProgression(session))[index]
    if (!row?.record) throw new Error('Нет сохранённой рекомендации')
    return row.record
  }

  it('принимает рекомендацию один раз, сохраняя исходную тренировку и независимость двух шаблонов', async () => {
    const { source, exercise } = await seed()
    const other = await repo.saveTemplate({ ...source, name: 'Верх Б', items: [{
      id: source.items[0]!.id, exerciseId: exercise.id, prescription: { ...pressPlan, baseWeight: 90 },
    }] })
    const session = await complete(source.id)
    const row = await read(session)
    expect(row.status).toBe('pending')
    expect((await repo.getWorkoutLibrary()).templates.find((entry) => entry.id === source.id)?.items[0]?.prescription)
      .toMatchObject({ baseWeight: 80 })
    await repo.decideProgression([{ id: row.id, action: 'accept' }])
    await expect(repo.decideProgression([{ id: row.id, action: 'accept' }])).resolves.toBeUndefined()
    expect(await read(session)).toMatchObject({ status: 'accepted', applied: { weight: 81.25, reps: [8, 8, 8] } })
    const library = await repo.getWorkoutLibrary()
    expect(library.exercises[0]?.prescription).toMatchObject({ baseWeight: 80 })
    expect(library.templates.find((entry) => entry.id === other.id)?.items[0]?.prescription).toMatchObject({ baseWeight: 90 })
    expect((await repo.getSession(session.id))?.exercises[0]?.base).toMatchObject({ baseWeight: 80 })
    const next = await repo.startSession(source.id, now + 10_000)
    expect(first(next).base).toMatchObject({ baseWeight: 81.25 })
    expect(first(next).sets.filter((entry) => entry.kind === 'work').map((entry) => entry.target.goalReps)).toEqual([8, 8, 8])
  })

  it('отклоняет рекомендацию и применяет отдельную ручную поправку с историей', async () => {
    const { source } = await seed()
    const initial = await complete(source.id)
    await repo.decideProgression([{ id: (await read(initial)).id, action: 'reject' }])
    expect((await read(initial)).status).toBe('rejected')
    expect(await repo.getProgressionHistory()).toHaveLength(0)
    const next = await complete(source.id, undefined, now + 10000)
    await repo.decideProgression([{ id: (await read(next)).id, action: 'accept', override: { weight: 80.625, reps: [9, 8, 8] } }])
    expect(await repo.getProgressionHistory()).toMatchObject([{
      source: 'manual', sessionId: next.id, before: { weight: 80 }, after: { weight: 80.625, reps: [9, 8, 8] },
    }])
  })

  it('применяет выбранные рекомендации одной транзакцией и откатывает всё при ошибке конца записи', async () => {
    const { source } = await seed(true)
    const session = await complete(source.id)
    const [first, second] = [await read(session), await read(session, 1)]
    const decisions = [first, second].map(({ id }) => ({ action: 'accept' as const, id }))
    const original = db.progressionHistory.add.bind(db.progressionHistory)
    const fail = vi.spyOn(db.progressionHistory, 'add')
      .mockImplementationOnce((...args) => original(...args))
      .mockRejectedValueOnce(new Error('Quota exceeded'))
    try {
      await expect(repo.decideProgression(decisions)).rejects.toThrow('Не удалось сохранить решение')
      expect(await repo.getProgressionHistory()).toHaveLength(0)
      expect((await read(session)).status).toBe('pending')
      expect((await read(session, 1)).status).toBe('pending')
      expect((await repo.getWorkoutLibrary()).templates[0]).toEqual(source)
      expect(await db.progressionStates.count()).toBe(0)
    } finally {
      fail.mockRestore()
    }
    await repo.decideProgression(decisions)
    expect(await repo.getProgressionHistory()).toHaveLength(2)
    expect((await repo.getWorkoutLibrary()).templates[0]?.items[1]?.prescription).toMatchObject({ durationSeconds: 35 })
  })

  it('заметки не инвалидируют рекомендацию, а изменение факта требует явного пересчёта', async () => {
    const { source } = await seed()
    const session = await complete(source.id)
    const row = await read(session)
    const withNotes = await repo.saveSession({ ...session, notes: 'Без изменения факта' }, session.revision)
    expect((await read(withNotes)).status).toBe('pending')
    const modified = await repo.saveSession(finish(withNotes, [12, 12, 11]), withNotes.revision)
    expect(await read(modified)).toMatchObject({ status: 'review', needsReview: true })
    await expect(repo.decideProgression([{ id: row.id, action: 'accept' }])).rejects.toThrow(/пересмотра/)
    await repo.reviewProgression(row.id)
    expect(await read(modified)).toMatchObject({ status: 'pending', needsReview: false,
      recommendation: { kind: 'reps', proposed: { weight: 80 } } })
  })

  it('правка и удаление источника не откатывают принятые решения; история остаётся доступной', async () => {
    const { source } = await seed()
    const session = await complete(source.id)
    const row = await read(session)
    await repo.decideProgression([{ id: row.id, action: 'accept' }])
    const changed = await repo.saveSession(finish(session, [11, 11, 11]), session.revision)
    expect(await read(changed)).toMatchObject({ status: 'accepted', needsReview: true })
    await repo.deleteSession(changed.id, changed.revision)
    expect(await db.progressionRecords.get(row.id)).toMatchObject({ status: 'accepted', sourceDeleted: true, needsReview: true })
    expect(await repo.getProgressionHistory()).toMatchObject([{ sessionId: session.id, needsReview: true }])
    expect((await repo.getWorkoutLibrary()).templates[0]?.items[0]?.prescription).toMatchObject({ baseWeight: 81.25 })
    await repo.deleteTemplate(source.id)
    expect(await db.progressionStates.count()).toBe(0)
    expect(await repo.getProgressionHistory()).toHaveLength(1)
    expect(parseBackup(JSON.stringify(await repo.exportBackup())).data.progressionHistory).toHaveLength(1)
  })

  it('отменяет устаревшую рекомендацию после нового решения, поддерживает ручную настройку и сброс', async () => {
    const { source } = await seed()
    const a = await complete(source.id)
    const b = await complete(source.id, undefined, now + 5000)
    await repo.decideProgression([{ id: (await read(b)).id, action: 'accept' }])
    expect(await read(a)).toMatchObject({ status: 'review', needsReview: true })
    await expect(repo.decideProgression([{ id: (await read(a)).id, action: 'accept' }])).rejects.toThrow(/пересмотра/)

    const data = await repo.getPositionProgression(source.id, 'position-A')
    if (!data.item || !data.state) throw new Error('Нет состояния позиции')
    await repo.updatePositionProgression(source.id, 'position-A', data.state.basis, data.state.generation,
      { ...defaultPolicy, allowMedium: true }, { weight: 83, reps: [10, 10, 9] })
    const changed = await repo.getPositionProgression(source.id, 'position-A')
    expect(changed.state).toMatchObject({ reps: [10, 10, 9], policy: { allowMedium: true } })
    await repo.updatePositionProgression(source.id, 'position-A', changed.state!.basis, changed.state!.generation, defaultPolicy, undefined, true)
    const reset = await repo.getPositionProgression(source.id, 'position-A')
    expect(reset.item?.prescription).toMatchObject({ baseWeight: 83 })
    expect(reset.state?.reps).toBeUndefined()
    expect(reset.state?.policy).toEqual(defaultPolicy)
  })

  it('выгружает и восстанавливает состояние, решения и историю без повторного применения', async () => {
    const { source } = await seed()
    const session = await complete(source.id)
    const row = await read(session)
    await repo.decideProgression([{ id: row.id, action: 'accept' }])
    const backup = parseBackup(JSON.stringify(await repo.exportBackup()))
    expect(backup.version).toBe(16)
    await repo.clearUserData()
    await repo.importBackup(backup)
    expect((await repo.getPositionProgression(source.id, 'position-A')).state).toEqual(backup.data.progressionStates?.[0])
    expect((await read(session)).status).toBe('accepted')
    expect(await repo.getProgressionHistory()).toMatchObject(backup.data.progressionHistory ?? [])
    await expect(repo.decideProgression([{ id: row.id, action: 'accept' }])).resolves.toBeUndefined()
  })

  it('мигрирует базу 0.5.0 и читает её тренировку без выдуманной привязки', async () => {
    const old = new Dexie(db.name)
    old.version(1).stores({ settings: 'key' })
    old.version(2).stores({ recovery: 'key' })
    old.version(3).stores({ profiles: 'id', cycles: 'id' })
    old.version(4).stores({ exercises: 'id', templates: 'id' })
    old.version(5).stores({ sessions: 'id, &activeKey' })
    const generated = finish(single())
    const legacy = { ...generated, exercises: generated.exercises.map(({ origin: _origin, ...entry }) => entry) }
    try {
      await old.table('sessions').add(legacy)
      await old.table('settings').add({ key: 'theme', value: 'dark' })
    } finally {
      old.close()
    }
    await expect(repo.getSession(legacy.id)).resolves.toEqual(legacy)
    await expect(repo.getSettings()).resolves.toEqual({ theme: 'dark' })
    const oldBackup = parseBackup(JSON.stringify(await repo.exportBackup()))
    expect(oldBackup.version).toBe(4)
    const rows = await repo.getProgression(legacy)
    expect(rows[0]).toMatchObject({ available: false, recommendation: { kind: 'increase', proposed: { weight: 81.25 } } })
    expect(rows[0]?.record).toBeUndefined()
    expect(await db.progressionRecords.count()).toBe(0)
    await repo.clearUserData()
    await repo.importBackup(oldBackup)
    await expect(repo.getSession(legacy.id)).resolves.toEqual(legacy)
  })

  it('фиксирует ручную смену веса в существующем редакторе шаблона', async () => {
    const { source } = await seed()
    const [item] = source.items
    if (!item) throw new Error('Нет позиции')
    await repo.saveTemplateItems(source.id, [{ ...item, prescription: { ...pressPlan, baseWeight: 82 } }], source)
    expect(await repo.getProgressionHistory()).toMatchObject([{
      source: 'manual', before: { weight: 80 }, after: { weight: 82 },
    }])
    expect((await repo.getPositionProgression(source.id, item.id)).state?.basis)
      .toBe(progressionBasis({ ...pressPlan, baseWeight: 82 }))
  })
})
