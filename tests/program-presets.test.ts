import { describe, expect, it } from 'vitest'
import { AtlasDatabase } from '../src/data/database'
import { AtlasRepository } from '../src/data/repository'
import { presetFields, programPreset } from '../src/domain/programPresets'
import type { ProgramGoal, TrainingRole } from '../src/domain/programPresets'
import { defaultAnswers, fullKit, programs, starterTemplates } from '../src/domain/starterPrograms'
import { parseWorkoutDraft } from '../src/domain/workouts'
import { plank, press, template } from './session-fixtures'

const rows: [ProgramGoal, TrainingRole, number, number, number, number, number][] = [
  ['strength', 'main', 3, 5, 3, 180, 3],
  ['strength', 'accessory', 5, 8, 3, 150, 2],
  ['strength', 'isolation', 10, 15, 2, 90, 2],
  ['hypertrophy', 'main', 6, 10, 3, 150, 2],
  ['hypertrophy', 'accessory', 10, 15, 3, 120, 2],
  ['hypertrophy', 'isolation', 15, 20, 2, 90, 2],
  ['mixed', 'main', 5, 8, 3, 180, 3],
  ['mixed', 'accessory', 10, 15, 3, 120, 2],
  ['mixed', 'isolation', 15, 20, 2, 90, 2],
]
const readyAnswers = { ...defaultAnswers, equipment: fullKit, experience: 'regular' as const,
  venue: 'gym' as const, basicSkill: true, minutes: 120, frequency: 3 }
const kinds = ['bodyweight', 'external', 'weighted', 'assisted', 'timed'] as const

describe.each(kinds)('матрица конструктора · %s', kind => {
  it.each(rows)('%s / %s', (goal, role, minReps, maxReps, workSets, restSeconds, rir) => {
    const plan = { kind, minReps: 8, maxReps: 12, baseWeight: 42, weightStep: 2.5, durationSeconds: 37, durationStep: 6 }
    expect(programPreset(plan, goal, role, presetFields)).toEqual(kind === 'timed' ? { workSets, restSeconds } :
      { minReps, maxReps, workSets, restSeconds, rir, progression: 'double' })
  })
})

it('оставляет ручные поля и не предлагает перевёрнутый диапазон', () => {
  expect(programPreset({ kind: 'weighted', minReps: 7, maxReps: 12 }, 'strength', 'main',
    ['maxReps', 'restSeconds'])).toEqual({ restSeconds: 180 })
  expect(programPreset({ kind: 'assisted', minReps: 4, maxReps: 12 }, 'strength', 'main',
    ['maxReps', 'workSets'])).toEqual({ maxReps: 5, workSets: 3 })
})

it('сохраняет роль позиции и цель через копию, стартовый вес, занятие и импорт', async () => {
  const name = 'program-builder-roundtrip'
  const db = new AtlasDatabase(name)
  const repo = new AtlasRepository(db)
  const restored = new AtlasDatabase(name + '-restored')
  try {
    await db.exercises.bulkAdd([press, plank])
    await db.templates.add(template)
    const legacy = parseWorkoutDraft(template)
    expect(legacy.goal).toBeUndefined()
    expect(legacy.items[0]?.role).toBeUndefined()
    expect(legacy.items[0]?.prescription).toEqual(template.items[0]?.prescription)

    const old = template.items[0]!
    const added = await repo.saveTemplate({ ...legacy, name: 'План с ролями', goal: 'strength', items: [
      { ...old, role: 'main', presetFields: ['restSeconds'] },
    ] })
    const copy = await repo.copyTemplate(added.id)
    expect(copy.goal).toBe('strength')
    expect(copy.items[0]).toMatchObject({ role: 'main', presetFields: ['restSeconds'] })
    expect(copy.items[0]?.id).not.toBe(old.id)
    const edited = await repo.saveTemplate({ ...copy, goal: 'hypertrophy', items: copy.items.map(item => ({ ...item, role: 'accessory' })) }, copy.id, copy)
    expect(edited.items[0]?.prescription).toEqual(old.prescription)
    expect((await db.templates.get(added.id))?.items[0]?.role).toBe('main')

    const session = await repo.startSession(edited.id)
    expect(session.exercises[0]).toMatchObject({ exerciseId: old.exerciseId, role: 'accessory' })

    const source = starterTemplates('hercules', readyAnswers)[0]!
    const ready = await repo.saveTemplate(source)
    const startWeights = (ready.pendingWeights ?? []).map(({ id }, index) => ({ id, weight: 20 + index }))
    expect(startWeights.length).toBeGreaterThan(0)
    const filled = await repo.setStarterWeights(ready.id, startWeights)
    expect(filled.items[0]).toMatchObject({ role: 'main', prescription: { baseWeight: 20, restSeconds: 240 } })

    await new AtlasRepository(restored).importBackup(await repo.exportBackup())
    expect(await restored.templates.get(edited.id)).toMatchObject({ goal: 'hypertrophy', items: [{ role: 'accessory' }] })
    expect(await restored.sessions.get(session.id)).toMatchObject({ exercises: [{ role: 'accessory' }] })
    expect((await restored.templates.get(template.id))?.items[0]?.role).toBeUndefined()
  } finally { await Promise.all([db.delete(), restored.delete()]) }
})

it.each(programs.map(({ id }) => id))('готовая программа %s хранит авторские параметры без автоматического пресета', id => {
  const templates = starterTemplates(id, readyAnswers)
  expect(templates.length).toBeGreaterThan(0)
  for (const draft of templates) {
    expect(draft.goal).toBeDefined()
    for (const item of [...draft.items, ...(draft.pendingWeights ?? [])]) {
      expect(item.role).toBeDefined()
      expect(item.presetFields).toBeUndefined()
    }
  }
})
