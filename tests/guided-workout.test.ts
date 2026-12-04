import { describe, expect, it, vi } from 'vitest'
import { createBackup, parseBackup } from '../src/data/backup'
import { AtlasDatabase } from '../src/data/database'
import { AtlasRepository } from '../src/data/repository'
import { comparePerformance, exercisePerformance, forecastProgression } from '../src/domain/guidedProgression'
import { defaultPolicy, progressionBasis } from '../src/domain/progression'
import { parseWorkoutSession } from '../src/domain/sessionValidation'
import { createSession, finishSession, pauseSession, resumeSession, sessionDuration } from '../src/domain/sessions'
import type { SetActual, WorkoutSession } from '../src/domain/sessions'
import { advancePhase, cardioTime, enterPhase, newFlow } from '../src/domain/workoutStages'
import { press, template } from './session-fixtures'

const start = Date.UTC(2026, 10, 27, 10)
const stages = { warmup: [{ id: 'prep', name: 'Плечи', kind: 'timer' as const, amount: 30 }],
  cardio: { name: 'Дорожка', seconds: 300, incline: 2 } }
const prescription = { kind: 'bodyweight' as const, workSets: 4, warmupSets: 0, minReps: 8, maxReps: 12,
  secondsPerRep: 3, restSeconds: 20, rir: 2, progression: 'double' as const }
const pullups = { ...press, name: 'Подтягивания', prescription }
const workout = { ...template, stages, items: [{ id: 'pullup-position', exerciseId: pullups.id, prescription }] }
let count = 0
const id = () => 'guided-' + ++count

function draft(now = start) {
  return createSession(workout, [pullups], [], now, id, [], true)
}

function results(session: WorkoutSession, reps: number[], extras: Partial<SetActual> = {}) {
  return { ...session, exercises: session.exercises.map((exercise) => ({
    ...exercise, sets: exercise.sets.map((set, i) => reps[i] === undefined ? set : {
      ...set, status: 'done' as const, endedAt: session.startedAt + 1000,
      actual: { reps: reps[i]!, pain: false, notes: '', ...extras },
    }),
  })) }
}

describe('Тренировочный ассистент', () => {
  it('показывает +3 и +9,4%, обновляет цели без RIR и техники и учитывает частичные результаты', () => {
    const session = results(draft(), [10, 9, 8, 8])
    expect(exercisePerformance(session.exercises[0]!)).toMatchObject({ plan: 32, actual: 35, delta: 3, percent: 9.4 })
    expect(forecastProgression(session, session.exercises[0]!).recommendation).toMatchObject({
      kind: 'reps', proposed: { reps: [11, 10, 9, 9] }, confidence: 'предварительная',
    })
    const partial = results(draft(), [10, 9])
    expect(exercisePerformance(partial.exercises[0]!)).toMatchObject({ actual: 19, completed: 2, comparable: false })
    expect(forecastProgression(partial, partial.exercises[0]!).recommendation).toMatchObject({
      proposed: { reps: [11, 10, 8, 8] }, confidence: 'предварительная',
    })
    const closed = finishSession(partial, start + 3000)
    expect(forecastProgression(closed, closed.exercises[0]!).recommendation.proposed.reps).toEqual([11, 10, 8, 8])
  })

  it('сверяет рекорд со всей сопоставимой историей и исключает другое упражнение', () => {
    const earlier = (offset: number, reps: number[]) => finishSession(results(draft(start - offset), reps), start - offset + 1500)
    const current = results(draft(), [10, 9, 8, 8])
    const slower = earlier(10000, [8, 9, 8, 8])
    const best = earlier(20000, [11, 10, 10, 8])
    expect(comparePerformance(current, current.exercises[0]!, [slower])).toEqual({ previous: 33, delta: 2, record: true })
    expect(comparePerformance(current, current.exercises[0]!, [best, slower])).toEqual({ previous: 33, delta: 2, record: false })
    expect(comparePerformance(current, current.exercises[0]!, [{ ...slower, templateId: 'another' }])).toBeUndefined()
  })

  it('сохраняет фазу и отсчитывает отдельные этапы без времени общей паузы', () => {
    let session = draft()
    const flow = { ...session.flow!, warmupRun: { id: 'prep', at: 0 } }
    session = { ...session, flow: advancePhase(flow, 'strength', 10_000) }
    expect(parseWorkoutSession(JSON.parse(JSON.stringify(session))).flow?.transition).toBe('strength')
    session = pauseSession(session, start + 12_000)
    session = resumeSession(parseWorkoutSession(session), start + 17_000)
    expect(sessionDuration(session, start + 18_000)).toBe(13_000)
    const entered = enterPhase(session.flow!, 13_000)
    const cardio = { ...enterPhase(advancePhase(entered, 'cardio', 23_000), 24_000), cardioAt: 24_000 }
    session = { ...session, flow: cardio }
    expect(cardioTime(cardio, 28_000)).toBe(4_000)
    expect(finishSession(session, start + 33_000).flow?.times).toEqual({ warmup: 10_000, strength: 10_000, cardio: 4_000 })
  })

  it('импортирует прежний шаблон целиком и подхватывает его время разминки', () => {
    const legacy = { ...template, warmupSeconds: 180 }
    const backup = createBackup({ settings: {}, templates: [legacy], exercises: [press, { ...press, id: 'plank' }] })
    expect(backup.version).toBe(3)
    const restored = parseBackup(JSON.stringify(backup)).data.templates![0]!
    expect(restored.items).toEqual(legacy.items)
    expect(newFlow(restored.stages, restored.warmupSeconds, true)).toMatchObject({
      phase: 'warmup', plan: { warmup: [{ amount: 180 }] },
    })
    expect(newFlow({ warmup: [] }, restored.warmupSeconds, true).phase).toBe('strength')
  })

  it('атомарно записывает итог, цели и историю, восстанавливает их и безопасно отменяет автообновление', async () => {
    const db = new AtlasDatabase('atlas-guided-' + id())
    const repo = new AtlasRepository(db)
    try {
      const weighted = { ...prescription, kind: 'external' as const, unit: 'kg' as const, weightBasis: 'total' as const,
        baseWeight: 80, weightStep: 1.25 }
      const item = { ...workout.items[0]!, exerciseId: press.id, prescription: weighted }
      await db.exercises.add({ ...press, prescription: weighted })
      await db.templates.add({ ...workout, items: [item] })
      await repo.updatePositionProgression(workout.id, item.id, progressionBasis(weighted), undefined,
        { ...defaultPolicy, autoWeight: true })
      const session = await repo.startSession(workout.id, start, true)
      const update = finishSession(results(session, [12, 12, 12, 12], { weight: 80, technique: 'good', rir: 2 }), start + 3000)
      const fail = vi.spyOn(db.progressionHistory, 'add').mockRejectedValueOnce(new Error('Сбой записи'))
      await expect(repo.saveSession(update, 0)).rejects.toThrow()
      fail.mockRestore()
      expect((await repo.getActiveSession())?.id).toBe(session.id)
      expect(await db.progressionRecords.count()).toBe(0)
      expect(await db.progressionHistory.filter(row => row.source === 'recommendation').count()).toBe(0)
      expect((await repo.getPositionProgression(workout.id, item.id)).item?.prescription).toMatchObject({ baseWeight: 80 })
      const done = await repo.saveSession(update, 0)
      expect((await repo.getPositionProgression(workout.id, item.id)).item?.prescription).toMatchObject({ baseWeight: 81.25 })
      const backup = parseBackup(JSON.stringify(await repo.exportBackup()))
      expect(backup.version).toBe(16)
      expect(backup.data.sessions?.[0]?.flow?.plan).toEqual(stages)
      await repo.importBackup(backup)
      expect((await repo.getProgression(done))[0]).toMatchObject({
        record: { status: 'accepted', recommendation: { confidence: 'подтверждённая' } },
      })
      await expect(repo.saveSession(update, 0)).rejects.toThrow()
      const [record] = await db.progressionRecords.toArray()
      await repo.undoAutomaticProgression(record!.id)
      expect((await repo.getPositionProgression(workout.id, item.id)).item?.prescription).toMatchObject({ baseWeight: 80 })
      await expect(repo.undoAutomaticProgression(record!.id)).rejects.toThrow()
    } finally {
      await db.delete()
    }
  })
})

it('автоматический шаг веса требует разрешения, хорошей техники и полного сопоставимого факта', async () => {
  const db = new AtlasDatabase('atlas-guided-' + id())
  const repo = new AtlasRepository(db)
  const weighted = { ...prescription, kind: 'external' as const, unit: 'kg' as const, weightBasis: 'total' as const,
    baseWeight: 80, weightStep: 1.25 }
  const position = { id: 'weighted-position', exerciseId: press.id, prescription: weighted }
  try {
    await db.exercises.add({ ...press, prescription: weighted })
    await db.templates.add({ ...workout, items: [position] })
    let session = await repo.startSession(workout.id, start, true)
    const facts = { technique: 'good' as const, rir: 2, weight: 80 }
    const success = [12, 12, 12, 12]
    await repo.saveSession(finishSession(results(session, success, facts), start + 2000), 0)
    const current = () => repo.getPositionProgression(workout.id, position.id)
    const initial = await current()
    expect(initial.item?.prescription).toMatchObject({ baseWeight: 80 })
    expect((await repo.getProgression({ ...session, endedAt: start + 2000 }))[0]).toMatchObject({
      record: { status: 'pending', recommendation: { proposed: { weight: 81.25 } } },
    })
    await repo.updatePositionProgression(workout.id, position.id, progressionBasis(initial.item!.prescription), initial.state?.generation,
      { ...(initial.state?.policy ?? defaultPolicy), autoWeight: true })
    for (const [index, evidence] of [{ weight: 80 }, { ...facts, pain: true },
      { ...facts, technique: 'fair' as const }, { ...facts, weight: 85 }, facts].entries()) {
      const at = start + (index + 1) * 5000
      session = await repo.startSession(workout.id, at, true)
      await repo.saveSession(finishSession(results(session, success, evidence), at + 2000), 0)
      expect((await current()).item?.prescription).toMatchObject({ baseWeight: index === 4 ? 81.25 : 80 })
    }
    expect((await current()).item?.prescription.workGoals).toEqual(Array.from({ length: 4 }, () => ({ weight: 81.25, reps: 8 })))
  } finally {
    await db.delete()
  }
})

it('сохраняет рабочий вес и обновляет повторения без субъективных оценок в расширенном режиме', async () => {
  const db = new AtlasDatabase('atlas-advanced-' + id())
  const repo = new AtlasRepository(db)
  const weighted = { ...prescription, kind: 'external' as const, unit: 'kg' as const, weightBasis: 'total' as const,
    baseWeight: 80, weightStep: 1.25 }
  const position = { id: 'advanced-position', exerciseId: press.id, prescription: weighted }
  try {
    await db.exercises.add({ ...press, prescription: weighted })
    await db.templates.add({ ...workout, items: [position] })
    const session = await repo.startSession(workout.id, start, false)
    expect(session.flow).toBeUndefined()
    const done = await repo.saveSession(finishSession(results(session, [12, 11, 10, 9], { weight: 80 }), start + 3000), 0)
    const current = await repo.getPositionProgression(workout.id, position.id)
    expect(current.item?.prescription).toMatchObject({ baseWeight: 80 })
    expect(current.state?.reps).toBeUndefined()
    expect((await repo.getProgression(done))[0]).toMatchObject({ record: {
      status: 'pending', recommendation: { kind: 'reps', confidence: 'предварительная', proposed: { weight: 80, reps: [12, 12, 11, 10] } },
    } })
  } finally {
    await db.delete()
  }
})
