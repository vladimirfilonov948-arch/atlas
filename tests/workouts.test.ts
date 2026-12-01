import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBackup, parseBackup } from '../src/data/backup'
import { AtlasDatabase } from '../src/data/database'
import { AtlasRepository } from '../src/data/repository'
import {
  estimateWorkoutDuration, moveWorkoutItem, parseExerciseDraft, parsePrescription, parseWorkoutDraft,
} from '../src/domain/workouts'
import type { ExerciseDraft, WorkoutDraft, WorkoutItem } from '../src/domain/workouts'
import { plan, profile } from './training-fixtures'

const external = {
  kind: 'external', unit: 'kg', weightBasis: 'perDumbbell', baseWeight: 12.75, weightStep: 0.25,
  minReps: 8, maxReps: 10, secondsPerRep: 2.5, workSets: 3, warmupSets: 1, restSeconds: 60,
  rir: 2, progression: 'double',
} as const
const timed = {
  kind: 'timed', durationSeconds: 45, durationStep: 5, workSets: 2, warmupSets: 0,
  restSeconds: 30, progression: 'timed',
} as const
const exerciseDraft = {
  name: 'Жим гантелей', primaryMuscles: ['chest', 'frontDelts'], secondaryMuscles: ['triceps'],
  notes: 'Нейтральный хват', prescription: external,
} satisfies ExerciseDraft
const sessionBase = { name: 'Верх А', category: 'upper', notes: '', warmupSeconds: 300, transitionSeconds: 60 } as const

function row(exerciseId: string, id = 'one'): WorkoutItem {
  return { id, exerciseId, prescription: external }
}

describe('Нагрузки и расчёт времени', () => {
  it('сохраняет дробный вес, шаг и темп с отдельным учётом одной гантели', () => {
    expect(parseExerciseDraft(exerciseDraft)).toEqual(exerciseDraft)
    expect(parsePrescription({ ...external, weightBasis: 'total', unit: 'lb' })).toMatchObject({
      baseWeight: 12.75, weightStep: 0.25, weightBasis: 'total', unit: 'lb',
    })
  })

  it.each(['external', 'weighted', 'assisted'] as const)('обрабатывает вес для типа %s', (kind) => {
    expect(parsePrescription({ ...external, kind, weightBasis: 'total' })).toMatchObject({ kind, baseWeight: 12.75 })
  })

  it('сохраняет только параметры, относящиеся к собственному весу и времени', () => {
    const bodyweight = parsePrescription({ ...external, kind: 'bodyweight' })
    expect(bodyweight).toMatchObject({ kind: 'bodyweight', minReps: 8, progression: 'double' })
    expect(bodyweight).not.toHaveProperty('baseWeight')
    expect(bodyweight).not.toHaveProperty('weightBasis')
    expect(parsePrescription({ ...external, ...timed })).toEqual(timed)
    expect(parsePrescription({ ...timed, progression: 'manual' })).not.toHaveProperty('durationStep')
  })

  it.each([
    { minReps: 15 }, { workSets: 0 }, { warmupSets: -1 }, { restSeconds: -1 },
    { weightStep: 0 }, { baseWeight: Infinity }, { secondsPerRep: 0 }, { rir: 2.1 },
    { kind: 'assisted' }, { progression: 'timed' }, { unit: 'stone' },
  ])('отклоняет недопустимые параметры %j', (invalid) => {
    expect(() => parsePrescription({ ...external, ...invalid })).toThrow()
  })

  it('проверяет мышцы, временной шаг и режим прогрессии', () => {
    expect(() => parseExerciseDraft({ ...exerciseDraft, primaryMuscles: [] })).toThrow(/основную/)
    expect(() => parseExerciseDraft({ ...exerciseDraft, secondaryMuscles: ['chest'] })).toThrow(/одновременно/)
    expect(() => parseExerciseDraft({ ...exerciseDraft, secondaryMuscles: ['abs', 'abs'] })).toThrow(/повторно/)
    expect(() => parsePrescription({ ...timed, durationStep: 0 })).toThrow(/времени/)
    expect(() => parsePrescription({ ...timed, progression: 'double' })).toThrow(/прогрессии/)
    expect(() => parseWorkoutDraft({ ...sessionBase, items: [row('first'), row('second')] })).toThrow(/повторно/)
  })

  it('считает разминку, рабочие подходы, интервалы и переход без финального отдыха', () => {
    expect(estimateWorkoutDuration({
      warmupSeconds: 300, transitionSeconds: 60,
      items: [row('first'), { id: 'two', exerciseId: 'second', prescription: timed }],
    })).toEqual({ minSeconds: 740, maxSeconds: 760, workSets: 5 })
  })

  it('использует заданную длительность разминки и корректно считает единичный подход', () => {
    expect(estimateWorkoutDuration({
      warmupSeconds: 0, transitionSeconds: 999,
      items: [{ ...row('first'), prescription: { ...external, workSets: 1, warmupSetSeconds: 10 } }],
    })).toEqual({ minSeconds: 90, maxSeconds: 95, workSets: 1 })
    expect(estimateWorkoutDuration({ warmupSeconds: 20, transitionSeconds: 50, items: [] }))
      .toEqual({ minSeconds: 20, maxSeconds: 20, workSets: 0 })
  })

  it('меняет порядок без мутации списка и сохраняет границы', () => {
    const input = [row('a', 'a'), row('b', 'b'), row('c', 'c')]
    expect(moveWorkoutItem(input, 0, -1)).toBe(input)
    expect(moveWorkoutItem(input, 2, 1)).toBe(input)
    expect(moveWorkoutItem(input, 1, -1).map(({ id }) => id)).toEqual(['b', 'a', 'c'])
    expect(input.map(({ id }) => id)).toEqual(['a', 'b', 'c'])
  })
})

describe('Библиотека и конструктор в IndexedDB', () => {
  let db: AtlasDatabase
  let repo: AtlasRepository
  let sequence = 0
  beforeEach(() => {
    db = new AtlasDatabase(`atlas-workouts-${++sequence}`)
    repo = new AtlasRepository(db)
  })
  afterEach(async () => { await db.delete() })

  it('создаёт, редактирует, архивирует, восстанавливает и удаляет упражнение', async () => {
    const added = await repo.saveExercise(exerciseDraft)
    expect(added.archived).toBe(false)
    await repo.saveExercise({ ...exerciseDraft, name: 'Жим на наклонной' }, added.id)
    await repo.setExerciseArchived(added.id, true)
    expect((await repo.getWorkoutLibrary()).exercises).toMatchObject([{ name: 'Жим на наклонной', archived: true }])
    await repo.setExerciseArchived(added.id, false)
    expect((await repo.getWorkoutLibrary()).exercises[0]?.archived).toBe(false)
    await repo.deleteExercise(added.id)
    expect((await repo.getWorkoutLibrary()).exercises).toEqual([])
    await expect(repo.saveExercise(exerciseDraft, added.id)).rejects.toThrow('уже удалено')
  })

  it('сохраняет порядок, редактирует и копирует шаблоны независимо от библиотеки', async () => {
    const first = await repo.saveExercise(exerciseDraft)
    const second = await repo.saveExercise({ ...exerciseDraft, name: 'Планка', prescription: timed })
    const draft: WorkoutDraft = {
      ...sessionBase, items: [row(first.id), { id: 'two', exerciseId: second.id, prescription: timed }],
    }
    const original = await repo.saveTemplate(draft)
    const copied = await repo.copyTemplate(original.id)
    expect(copied.name).toBe('Верх А (копия)')
    expect(copied.id).not.toBe(original.id)
    expect(copied.items.map((item) => item.id)).not.toEqual(original.items.map((item) => item.id))
    expect(copied.items.map((item) => item.prescription)).toEqual(original.items.map((item) => item.prescription))
    const updated = moveWorkoutItem(draft.items, 0, 1).map((item) => item.exerciseId === first.id
      ? { ...item, prescription: { ...external, baseWeight: 16.125 } } : item)
    await repo.saveTemplate({ ...draft, items: updated, notes: 'Планка первой' }, original.id)
    await repo.saveExercise({ ...exerciseDraft, prescription: { ...external, baseWeight: 10.25 } }, first.id)
    const { templates, exercises } = await repo.getWorkoutLibrary()
    expect(templates.find((item) => item.id === original.id)).toMatchObject({ notes: 'Планка первой', items: updated })
    expect(templates.find((item) => item.id === copied.id)).toEqual(copied)
    expect(exercises.find((item) => item.id === first.id)?.prescription).toMatchObject({ baseWeight: 10.25 })
  })

  it('защищает ссылки при удалении, архивации и одновременной записи', async () => {
    const exercise = await repo.saveExercise(exerciseDraft)
    const draft = { ...sessionBase, items: [row(exercise.id)] }
    const template = await repo.saveTemplate(draft)
    await expect(repo.deleteExercise(exercise.id)).rejects.toThrow('используется')
    await repo.setExerciseArchived(exercise.id, true)
    await expect(repo.saveTemplate(draft)).rejects.toThrow('Архивное')
    await expect(repo.saveTemplate(draft, template.id)).resolves.toMatchObject({ id: template.id })
    await repo.saveTemplate({ ...draft, items: [] }, template.id)
    await repo.deleteExercise(exercise.id)
    await expect(repo.saveTemplate(draft)).rejects.toThrow('удалённое упражнение')

    const another = await repo.saveExercise(exerciseDraft)
    const results = await Promise.allSettled([
      repo.saveTemplate({ ...sessionBase, items: [row(another.id)] }), repo.deleteExercise(another.id),
    ])
    expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected'])
    const snapshot = await repo.getWorkoutLibrary()
    for (const entry of snapshot.templates) {
      expect(entry.items.every((item) => snapshot.exercises.some((exercise) => exercise.id === item.exerciseId))).toBe(true)
    }
  })

  it('сохраняет состав отдельно от полей шаблона и отклоняет устаревшую запись', async () => {
    const first = await repo.saveExercise(exerciseDraft)
    const second = await repo.saveExercise({ ...exerciseDraft, name: 'Планка', prescription: timed })
    const initial = await repo.saveTemplate({ ...sessionBase, items: [row(first.id)] })
    const added = await repo.saveTemplateItems(initial.id, [
      ...initial.items, { id: 'two', exerciseId: second.id, prescription: timed },
    ], initial)
    expect(added).toMatchObject({ ...sessionBase, items: [{ exerciseId: first.id }, { exerciseId: second.id }] })
    await expect(repo.saveTemplate(initial, initial.id, initial)).rejects.toThrow('изменился в другом окне')
    const rearranged = moveWorkoutItem(added.items, 1, -1)
    const updated = await repo.saveTemplateItems(initial.id, rearranged, added)
    const filtered = await repo.saveTemplateItems(initial.id, rearranged.slice(0, 1), updated)
    expect((await repo.getWorkoutLibrary()).templates).toEqual([filtered])
  })

  it('восстанавливает из JSON собственные упражнения с незаданным весом и сохраняет порядок при удалении', async () => {
    const first = await repo.saveExercise(exerciseDraft)
    const second = await repo.saveExercise({ ...exerciseDraft, name: 'Второе упражнение' })
    const { baseWeight: _weight, ...unassigned } = external
    const saved = await repo.saveTemplate({ ...sessionBase, items: [row(first.id, 'regular')], pendingWeights: [
      { id: 'to-remove', exerciseId: first.id, order: 0, prescription: unassigned },
      { id: 'kept', exerciseId: second.id, order: 2, prescription: unassigned },
    ] })
    const backup = parseBackup(JSON.stringify(await repo.exportBackup()))
    await repo.clearUserData()
    await repo.importBackup(backup)
    expect((await repo.getWorkoutLibrary()).templates).toEqual([saved])
    await expect(repo.deleteExercise(second.id)).rejects.toThrow('используется')
    await repo.deleteExercise(first.id, [saved.id])
    const [remaining] = (await repo.getWorkoutLibrary()).templates
    expect(remaining?.pendingWeights).toMatchObject([{ id: 'kept', order: 0 }])
    const complete = await repo.setStarterWeights(saved.id, [{ id: 'kept', weight: 0 }])
    expect(complete.items).toMatchObject([{ id: 'kept', prescription: { baseWeight: 0 } }])
    expect(complete.pendingWeights).toBeUndefined()
  })

  it('удаляет шаблон без удаления упражнений или других шаблонов', async () => {
    const exercise = await repo.saveExercise(exerciseDraft)
    const original = await repo.saveTemplate({ ...sessionBase, items: [row(exercise.id)] })
    const copy = await repo.copyTemplate(original.id)
    await repo.deleteTemplate(original.id)
    expect(await repo.getWorkoutLibrary()).toEqual({ exercises: [exercise], templates: [copy] })
    await expect(repo.saveTemplate(original, original.id)).rejects.toThrow('уже удалён')
  })

  it('атомарно удаляет связанные позиции и откатывает их при ошибке записи', async () => {
    const exercise = await repo.saveExercise(exerciseDraft)
    const other = await repo.saveExercise({ ...exerciseDraft, name: 'Другое упражнение' })
    const first = await repo.saveTemplate({ ...sessionBase, items: [row(exercise.id), row(other.id, 'other')] })
    const second = await repo.saveTemplate({ ...sessionBase, name: 'Верх Б', items: [row(exercise.id)] })
    await expect(repo.deleteExercise(exercise.id, [first.id])).rejects.toThrow('используется')
    const spy = vi.spyOn(db.exercises, 'delete').mockRejectedValueOnce(new Error('disk error'))
    try {
      await expect(repo.deleteExercise(exercise.id, [first.id, second.id])).rejects.toThrow('Не удалось удалить')
      const afterFailure = await repo.getWorkoutLibrary()
      expect(afterFailure.templates).toEqual([first, second])
      expect(afterFailure.exercises.map(({ id }) => id)).toContain(exercise.id)
    } finally {
      spy.mockRestore()
    }
    await repo.deleteExercise(exercise.id, [first.id, second.id])
    expect(await repo.getWorkoutLibrary()).toEqual({
      exercises: [other], templates: [{ ...first, items: [row(other.id, 'other')] }, { ...second, items: [] }],
    })
    const backup = parseBackup(JSON.stringify(await repo.exportBackup()))
    await repo.clearUserData()
    // Simulate an export whose primary-key order differs from the library's display order.
    const exported = backup.data.templates ?? []
    expect(new Map(exported.map((entry) => [entry.id, entry]))).toEqual(new Map([
      [first.id, { ...first, items: [row(other.id, 'other')] }], [second.id, { ...second, items: [] }],
    ]))
    const reverseDisplayOrder = [...exported].sort((a, b) => b.name.localeCompare(a.name, 'ru'))
    const reversed = { ...backup, data: { ...backup.data, templates: reverseDisplayOrder } }
    await repo.importBackup(reversed)
    const restored = await repo.getWorkoutLibrary()
    expect(new Map(restored.templates.map((entry) => [entry.id, entry])))
      .toEqual(new Map(reversed.data.templates.map((entry) => [entry.id, entry])))
    expect(restored.templates).toHaveLength(2)
    expect(restored.exercises).toEqual([other])
  })

  it('при ошибке записи состава оставляет последний сохранённый шаблон', async () => {
    const exercise = await repo.saveExercise(exerciseDraft)
    const initial = await repo.saveTemplate({ ...sessionBase, items: [] })
    const write = vi.spyOn(db.templates, 'put').mockRejectedValueOnce(new Error('disk error'))
    try {
      await expect(repo.saveTemplateItems(initial.id, [row(exercise.id)], initial)).rejects.toThrow('Не удалось сохранить состав')
      expect((await repo.getWorkoutLibrary()).templates).toEqual([initial])
    } finally {
      write.mockRestore()
    }
    await expect(repo.saveTemplateItems(initial.id, [row(exercise.id)], initial))
      .resolves.toMatchObject({ items: [row(exercise.id)] })
  })

  it('сбрасывает профиль отдельно от остальных данных', async () => {
    await repo.saveProfile(profile)
    await repo.saveTheme('dark')
    const cycle = await repo.saveCycle({ ...plan, weekMode:'calendar' })
    await repo.resetProfile()
    await expect(repo.getProfile()).resolves.toBeUndefined()
    await expect(repo.getSettings()).resolves.toEqual({ theme: 'dark' })
    await expect(repo.getCycles()).resolves.toEqual([cycle])
  })

  it('восстанавливает дробные нагрузки, архив и шаблоны из копии, отвергая битые связи', async () => {
    const exercise = await repo.saveExercise(exerciseDraft)
    const template = await repo.saveTemplate({ ...sessionBase, items: [{ ...row(exercise.id), prescription: timed }] })
    await repo.setExerciseArchived(exercise.id, true)
    await repo.saveProfile(profile)
    const cycle = await repo.saveCycle({ ...plan, weekMode:'calendar' })
    await repo.setWeekType(cycle.id, '2024-03-04', 'light')
    await repo.saveTheme('dark')
    const backup = parseBackup(JSON.stringify(await repo.exportBackup()))
    expect(backup.version).toBe(3)
    await expect(repo.importBackup({ ...backup, data: { ...backup.data, exercises: [] } })).rejects.toThrow('упражнения или шаблоны')
    expect((await repo.getWorkoutLibrary()).templates).toEqual([template])
    await repo.clearUserData()
    await repo.importBackup(backup)
    expect(await repo.getWorkoutLibrary()).toEqual({ exercises: [{ ...exercise, archived: true }], templates: [template] })
    await expect(repo.getProfile()).resolves.toEqual(profile)
    await expect(repo.getCycles()).resolves.toMatchObject([{ id: cycle.id, overrides: { '2024-03-04': 'light' } }])
    await expect(repo.getSettings()).resolves.toEqual({ theme: 'dark' })
  })

  it('мигрирует старую базу и принимает резервные копии 0.3.0', async () => {
    const old = new Dexie(db.name)
    old.version(1).stores({ settings: 'key' })
    old.version(2).stores({ recovery: 'key' })
    old.version(3).stores({ profiles: 'id', cycles: 'id' })
    const cycle = { ...plan, id: 'existing', overrides: { '2024-03-04': 'light' } } as const
    const backup = createBackup({ profile, cycles: [cycle], settings: { theme: 'dark' } })
    try {
      await old.table('profiles').put({ ...profile, id: 'athlete' })
      await old.table('cycles').put(cycle)
      await old.table('settings').put({ key: 'theme', value: 'dark' })
      await old.table('recovery').put({ key: 'before-import', backup })
    } finally {
      old.close()
    }
    await expect(repo.getProfile()).resolves.toEqual(profile)
    await expect(repo.getCycles()).resolves.toEqual([cycle])
    await expect(repo.getSettings()).resolves.toEqual({ theme: 'dark' })
    await expect(repo.getRecoveryBackup()).resolves.toEqual(backup)
    await expect(repo.getWorkoutLibrary()).resolves.toEqual({ exercises: [], templates: [] })
    const added = await repo.saveExercise(exerciseDraft)
    await repo.importBackup(backup)
    await expect(repo.getCycles()).resolves.toEqual([cycle])
    await expect(repo.getRecoveryBackup()).resolves.toMatchObject({ version: 3, data: { exercises: [added] } })
  })
})
