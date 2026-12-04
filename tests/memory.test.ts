import { describe, expect, it } from 'vitest'
import { AtlasDatabase } from '../src/data/database'
import { AtlasRepository } from '../src/data/repository'
import { dayNumber, dayString, todayDate } from '../src/domain/dates'
import { createSession, finishSession, snapshotExercise } from '../src/domain/sessions'
import { baseLoad } from '../src/domain/progression'
import { plannedPositionKey } from '../src/domain/schedule'
import { defaultAnswers, fullKit, starterTemplates } from '../src/domain/starterPrograms'
import type { MemoryChoice, MemoryRequest } from '../src/domain/memory'
import type { Exercise, Prescription, WorkoutTemplate } from '../src/domain/workouts'
import { press, template } from './session-fixtures'
import { plan as cyclePlan } from './training-fixtures'

const today = todayDate()
const shift = (days: number) => dayString(dayNumber(today) + days)
const prescription: Prescription = {
  kind: 'external', baseWeight: 20, unit: 'kg', weightBasis: 'total', weightStep: 2,
  minReps: 8, maxReps: 12, progression: 'double', rir: 2, secondsPerRep: 3, restSeconds: 30, warmupSets: 0, workSets: 2,
}
const exercise: Exercise = { ...press, equipment: 'barbell', prescription }
const program: WorkoutTemplate = { ...template, items: [{ id: 'memory-position', exerciseId: exercise.id, prescription }] }
const request = (target: WorkoutTemplate = program): MemoryRequest => ({
  key: target.items[0]!.id, positionId: target.items[0]!.id, templateId: target.id,
  exerciseId: target.items[0]!.exerciseId, prescription: target.items[0]!.prescription, ...(target.items[0]!.role ? { role: target.items[0]!.role } : {}),
})

async function fixture(db: AtlasDatabase, age = 3, legacy = false, source = exercise, base = program, reps = 12, weights: number[] = []) {
  const repo = new AtlasRepository(db)
  const date = shift(-age)
  const now = new Date(date + 'T09:00:00').getTime()
  let key = 0
  const nextId = () => 'source-' + base.id + '-' + ++key
  const active = createSession(base, [source], [], now, nextId, [], true, date)
  const row = active.exercises[0]!
  if (legacy) delete row.equipment
  const set = row.sets.filter(item => item.kind === 'work')
  for (const [index, entry] of set.entries()) {
    entry.status = 'done'
    entry.endedAt = now + 500
    entry.actual = { reps, weight: weights[index] ?? 20, pain: false, notes: '', technique: 'good', rir: 3 }
  }
  await db.exercises.put(source)
  await db.templates.put(base)
  await db.sessions.put(active)
  const completed = await repo.saveSession(finishSession(active, now + 1000), active.revision)
  return { repo, completed }
}

async function choose(repo: AtlasRepository, request: MemoryRequest, replace = true): Promise<MemoryChoice> {
  const candidate = (await repo.getExerciseMemory([request]))[0]!.view.candidates[0]!
  expect(candidate).toBeDefined()
  return { request, signature: candidate.signature, candidate: candidate.id, ...(replace ? { replace: true } : {}),
    ...(candidate.needsEquipmentCheck ? { equipmentChecked: true } : {}) }
}

describe('MEMORY', () => {
  it('проверяет цель по исходному факту, границу 179/180/181, конфликт и совместимость', async () => {
    const db = new AtlasDatabase('memory-provenance')
    try {
      const { repo, completed } = await fixture(db, 180)
      const [entry] = await repo.getProgression(completed)
      await repo.decideProgression([{ id: entry!.record!.id, action: 'accept' }])
      const [younger, fresh, old] = await repo.getExerciseMemory([{ ...request(), date: shift(-1) }, request(), { ...request(), date: shift(1) }])
      expect(younger!.view.candidates).toMatchObject([{ mode: 'continue', plan: { baseWeight: 22, workGoals: [{ weight: 22, reps: 8 }, { weight: 22, reps: 8 }] } }])
      expect(fresh!.view.candidates).toMatchObject([{ mode: 'continue', plan: { baseWeight: 22, workGoals: [{ weight: 22, reps: 8 }, { weight: 22, reps: 8 }] } }])
      expect(old!.view.candidates).toMatchObject([{ mode: 'adapt' }])
      expect(old!.view.history).toEqual(fresh!.view.history)
      const impossible = { ...request(), prescription: { ...prescription, kind: 'assisted' as const } }
      const [different, absent] = await repo.getExerciseMemory([impossible, { ...request(), exerciseId: 'other' }])
      expect(different!.view.candidates).toEqual([])
      expect(absent!.view.history).toEqual([])
      const oldChoice = await choose(repo, request())
      const changed = structuredClone(completed)
      changed.exercises[0]!.sets[0]!.actual!.reps = 10
      await repo.saveSession(changed, completed.revision)
      await expect(repo.saveTemplate(program, undefined, undefined, [oldChoice])).rejects.toThrow('Источник MEMORY изменился')
      const view = (await repo.getExerciseMemory([request()]))[0]!.view
      expect(view.decisions.length).toBeGreaterThan(0)
      expect(view.history[0]!.sets[0]!.actual.reps).toBe(10)
      expect(view.candidates[0]).toMatchObject({ mode: 'adapt', plan: { baseWeight: 20 } })
      await repo.setExerciseArchived(exercise.id, true)
      expect((await repo.getExerciseMemory([request()]))[0]!.view.candidates).toEqual([])
      expect((await repo.getExerciseMemory([request()]))[0]!.view.history).toHaveLength(1)
    } finally { await db.delete() }
  })

  it('учитывает роль в цели и снимке и сохраняет достижения при смене роли', async () => {
    const db = new AtlasDatabase('memory-position-role')
    try {
      const base = { ...program, goal: 'strength' as const, items: [{ ...program.items[0]!, role: 'main' as const,
        presetFields: ['restSeconds', 'maxReps'] as ['restSeconds', 'maxReps'] }] }
      const { repo, completed } = await fixture(db, 3, false, exercise, base)
      await repo.decideProgression([{ id: (await repo.getProgression(completed))[0]!.record!.id, action: 'accept' }])
      const [same, different, legacy] = await repo.getExerciseMemory([request(base),
        { ...request(base), role: 'accessory' },
        request()])
      expect(same!.view.candidates[0]).toMatchObject({ mode: 'continue', sourceRole: 'main' })
      for (const result of [different, legacy]) {
        expect(result!.view.candidates[0]).toMatchObject({ mode: 'adapt', sourceRole: 'main' })
        expect(result!.view.history).toEqual(same!.view.history)
      }

      const selected = await choose(repo, request(base))
      const current = (await db.templates.get(base.id))!
      expect(current.items[0]?.presetFields).toEqual(['restSeconds'])
      const edited = await repo.saveTemplate({ ...current, items: current.items.map(item => ({ ...item, role: 'accessory' })) }, current.id, current)
      expect(edited.items[0]?.prescription).toEqual(current.items[0]?.prescription)
      expect(edited.items[0]?.prescription.workGoals?.map(goal => goal.reps)).toEqual([8, 8])
      expect((await repo.getSession(completed.id))?.exercises[0]?.role).toBe('main')
      await expect(repo.saveTemplate(edited, edited.id, edited, [selected])).rejects.toThrow('Позиция MEMORY изменилась')
    } finally { await db.delete() }
  })

  it.each(['O01', 'O02', 'O03', 'O04', 'O05', 'O06'])('%s · старое решение исключается при сохранённом факте', async (scenario) => {
    const db = new AtlasDatabase('memory-legacy-' + scenario)
    try {
      const { repo, completed } = await fixture(db)
      const row = (await repo.getProgression(completed))[0]!.record!
      await repo.decideProgression([{ id: row.id, action: 'accept' }])
      const saved = (await db.progressionRecords.get(row.id))!
      const actual = structuredClone(completed)
      switch (scenario) {
        case 'O01': await db.progressionRecords.update(row.id, { applied: { ...saved.applied, workSets: 3 } }); break
        case 'O02':
          actual.exercises[0]!.sets[0]!.actual!.weight = 30
          await db.sessions.put(actual)
          break
        case 'O03': await db.progressionRecords.update(row.id, { applied: { ...saved.applied, weight: 99 } }); break
        case 'O04': await db.progressionRecords.update(row.id, { sourceEndedAt: row.sourceEndedAt + 1 }); break
        case 'O05': await db.progressionRecords.update(row.id, { needsReview: true }); break
        case 'O06': await db.progressionRecords.update(row.id, { evidence: JSON.stringify({ plan: 24, fact: 30 }) }); break
      }
      const view = (await repo.getExerciseMemory([request()]))[0]!.view
      expect(view.history[0]?.sets).toHaveLength(2)
      expect(view.decisions.find(change => change.id === row.id)?.status).toBe('Требует проверки')
      expect(view.candidates.some(candidate => candidate.id === 'goal:' + row.id)).toBe(false)
    } finally { await db.delete() }
  })

  it('показывает конфликт двух действующих целей, а переименование сохраняет идентичность', async () => {
    const db = new AtlasDatabase('memory-conflict')
    try {
      const first = await fixture(db)
      await first.repo.decideProgression([{ id: (await first.repo.getProgression(first.completed))[0]!.record!.id, action: 'accept' }])
      const other = { ...program, id: 'another-template', name: 'Другой контекст',
        items: [{ ...program.items[0]!, prescription: { ...prescription, weightStep: 1 } }] }
      const second = await fixture(db, 2, false, exercise, other)
      await second.repo.decideProgression([{ id: (await second.repo.getProgression(second.completed))[0]!.record!.id, action: 'accept' }])
      await second.repo.saveExercise({ ...exercise, name: 'Жим после переименования' }, exercise.id)
      const [entry] = await second.repo.getExerciseMemory([request()])
      expect(entry!.view.candidates).toMatchObject([
        { mode: 'adapt', plan: { baseWeight: 22 } }, { mode: 'adapt', plan: { baseWeight: 21 } },
      ])
      expect(entry!.view.history).toHaveLength(2)
      await second.repo.saveExercise({ ...exercise, equipment: 'machine' }, exercise.id)
      expect((await second.repo.getExerciseMemory([request()]))[0]!.view.candidates).toEqual([])
    } finally { await db.delete() }
  })

  it('пишет новый и скопированный шаблон только после выбора, повтор без дублей и восстановление из копии', async () => {
    const db = new AtlasDatabase('memory-templates')
    const restored = new AtlasDatabase('memory-restored')
    try {
      const { repo, completed } = await fixture(db, 270, true, exercise, program, 11, [20, 24])
      const row = { ...program, id: 'new-program', items: [{ ...program.items[0]!, id: 'fresh' }] }
      const choice = await choose(repo, request(row))
      const { replace: _replace, ...locked } = choice
      await expect(repo.saveTemplate(row, undefined, undefined, [locked], 'new-program')).rejects.toThrow()
      const saved = await repo.saveTemplate(row, undefined, undefined, [choice], 'new-program')
      expect(await repo.saveTemplate(row, undefined, undefined, [choice], 'new-program')).toEqual(saved)
      const copyChoice = await choose(repo, request())
      const copy = await repo.copyTemplate(program.id, [copyChoice], program, 'copied')
      const expected = [{ weight: 20, reps: 11 }, { weight: 24, reps: 11 }]
      expect(saved.items[0]?.prescription.workGoals).toEqual(expected)
      expect(copy.items[0]?.prescription.workGoals).toEqual(expected)
      expect(copy.items[0]!.id).not.toBe(program.items[0]!.id)
      expect(copy.items[0]!.exerciseId).toBe(exercise.id)
      expect(await db.progressionHistory.filter(row => !!row.memory).count()).toBe(2)
      const another = new AtlasRepository(restored)
      await another.importBackup(await repo.exportBackup())
      expect(await another.getSession(completed.id)).toEqual(completed)
      expect((await another.getProgressionHistory()).filter(row => row.memory)).toHaveLength(2)
      await repo.deleteSession(completed.id, completed.revision)
      expect((await repo.getProgressionHistory()).filter(row => row.memory).every(row => row.needsReview)).toBe(true)
    } finally { await Promise.all([db.delete(), restored.delete()]) }
  })

  it('масштабирует цель нового цикла один раз и сохраняет локальную цель в занятии', async () => {
    const db = new AtlasDatabase('memory-calendar')
    try {
      const { repo } = await fixture(db, 6, true, exercise, program, 10, [20, 24])
      const cycle = { ...cyclePlan, id: 'memory-cycle', start: shift(1), end: shift(29), weekMode: 'start' as const,
        sequence: ['medium' as const], overrides: {} }
      await db.cycles.put(cycle)
      const date = cycle.start
      const settings = { mode: 'automatic' as const, templates: [program.id], first: date }
      const target = { ...request(), date, cycleId: cycle.id }
      const choice = await choose(repo, target)
      await repo.saveSchedule(cycle.id, settings, cycle.frequency, [choice], cycle)
      await repo.saveSchedule(cycle.id, settings, cycle.frequency, [choice], cycle)
      const slot = await db.planned.filter(row => row.date === date).first()
      const preview = await repo.previewPlanned(slot!.id)
      expect(preview!.exercises[0]!.sets.map(set => set.target)).toMatchObject([
        { weight: 18, goalReps: 10 }, { weight: 21.6, goalReps: 10 },
      ])
      expect((await db.templates.get(program.id))!.items[0]!.prescription).toEqual(prescription)
      expect(await db.progressionHistory.filter(row => !!row.memory).count()).toBe(1)
      const position = { ...request(), key: plannedPositionKey(program.items[0]!.id), date: today }
      const manual = await choose(repo, position)
      const candidate = (await repo.getExerciseMemory([position]))[0]!.view.candidates[0]!
      const input = { templateId: program.id, date: today, overrides: { prescriptions: [
        { key: position.key, exerciseId: exercise.id, value: candidate.plan, reps: candidate.reps! },
      ] } }
      const saved = await repo.savePlanned(input, undefined, { inheritance: [manual], requestId: 'memory-planned' })
      expect(await repo.savePlanned(input, undefined, { inheritance: [manual], requestId: 'memory-planned' })).toEqual(saved)
      expect((await repo.previewPlanned(saved.id))?.exercises[0]?.sets.map(set => set.target)).toMatchObject([
        { weight: 20, goalReps: 10 }, { weight: 24, goalReps: 10 },
      ])
    } finally { await db.delete() }
  })

  it('применяет готовую программу и добавляет упражнение в сессию транзакционно', async () => {
    const db = new AtlasDatabase('memory-starter')
    try {
      const answers = { ...defaultAnswers, equipment: fullKit, venue: 'gym' as const, experience: 'regular' as const, minutes: 120, frequency: 3 }
      const ready = starterTemplates('hercules', { ...answers, basicSkill: true })
      const target = ready.find(row => row.pendingWeights?.length)!
      const pending = target.pendingWeights![0]!
      const sourcePlan = { ...pending.prescription, baseWeight: 20 }
      const source = { ...exercise, id: pending.exerciseId, prescription: sourcePlan }
      const base = { ...program, items: [{ ...program.items[0]!, exerciseId: source.id, prescription: sourcePlan }] }
      const { repo, completed } = await fixture(db, 3, true, source, base, 12, [20, 24])
      const starter = { key: pending.id, ...(pending.role ? { role: pending.role } : {}), templateId: target.id, positionId: pending.id, exerciseId: source.id, prescription: { ...pending.prescription, baseWeight: 0 } }
      const starterChoice = await choose(repo, starter, false)
      await repo.applyStarter('hercules', { ...answers, basicSkill: true }, true, false, [starterChoice])
      const stored = await db.templates.get(target.id)
      expect(baseLoad(stored!.items.find(row => row.id === pending.id)!.prescription).workGoals?.slice(0, 2).map(goal => goal.weight)).toEqual([20, 24])
      const active = await repo.startSession(base.id, Date.now(), true)
      const to = { key: 'included', exerciseId: source.id, prescription: sourcePlan, templateId: active.templateId, destinationId: active.id, date: today }
      const choice = await choose(repo, to)
      const candidate = (await repo.getExerciseMemory([to]))[0]!.view.candidates[0]!
      const included = snapshotExercise(source, candidate.plan, to.key, () => crypto.randomUUID(), active.week, candidate.reps)
      await repo.saveSession({ ...active, exercises: [...active.exercises, included] }, active.revision, [choice])
      expect((await repo.getActiveSession())?.exercises.at(-1)?.id).toBe(to.key)
      expect((await repo.getActiveSession())?.exercises.at(-1)?.sets.filter(set => set.kind === 'work').slice(0, 2).map(set => set.target.weight)).toEqual([20, 24])
      expect(await repo.getSession(completed.id)).toEqual(completed)
    } finally { await db.delete() }
  })
})
