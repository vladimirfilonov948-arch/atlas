import { describe, expect, it } from 'vitest'
import { comparePerformance, exercisePerformance, forecastProgression } from '../src/domain/guidedProgression'
import { createSession, exerciseVolume, finishSession, newSet } from '../src/domain/sessions'
import { trainingProfile } from '../src/domain/trainingProfile'
import { AtlasDatabase } from '../src/data/database'
import { AtlasRepository } from '../src/data/repository'
import { todayDate, dayNumber, dayString } from '../src/domain/dates'
import { plannedPositionKey } from '../src/domain/schedule'
import type { Prescription } from '../src/domain/workouts'
import type { SetActual } from '../src/domain/sessions'
import { plan as cyclePlan } from './training-fixtures'
import { plank, press, template } from './session-fixtures'

const start = Date.UTC(2026, 11, 1)
const plan = {
  restSeconds: 30, secondsPerRep: 3, rir: 2, kind: 'external' as const, unit: 'kg' as const, weightBasis: 'perDumbbell' as const,
  workSets: 3, warmupSets: 0, minReps: 12, maxReps: 15, baseWeight: 8, weightStep: 1, progression: 'double' as const,
}
const workout = { ...template, items: [{ id: 'oracle-position', exerciseId: press.id, prescription: plan }] }

function fixture(reps: number[], facts: Partial<SetActual> = {}, base: Prescription = plan, ended = false) {
  let index = 0
  const session = createSession({ ...workout, items: [{ ...workout.items[0]!, prescription: base }] },
    [{ ...press, prescription: base }], [], start, () => 'oracle-' + ++index, [], true)
  const exercise = session.exercises[0]!
  exercise.sets = exercise.sets.map((set, i) => reps[i] === undefined ? set : {
    ...set, status: 'done', endedAt: start + 1000, actual: { reps: reps[i]!, ...('baseWeight' in base ? { weight: base.baseWeight } : {}), pain: false, notes: '', ...facts },
  })
  if (ended) session.endedAt = start + 2000
  return { session, exercise }
}

describe('Сопоставимость упражнения без позиции в шаблоне', () => {
  it('сравнивает все одинаково нагруженные рабочие подходы и исключает разминку, другие единицы и другую нагрузку', () => {
    const current = fixture([12, 14, 15], { weight: 10 }, plan, true)
    const older = (reps: number[], weight: number, base: Prescription = plan) => {
      const { session, exercise } = fixture(reps, { weight }, base, true)
      const warmup = { ...newSet(base, 'warmup', 'warmup'), status: 'done' as const, endedAt: start, actual: { reps: 20, pain: false, notes: '' } }
      exercise.sets.unshift(warmup)
      delete exercise.origin
      return { ...session, templateId: 'old-program', startedAt: start - 1000 }
    }
    const previous = older([11, 12, 13], 10)
    expect(comparePerformance(current.session, current.exercise, [previous])).toEqual({ previous: 36, delta: 5, record: true })
    expect(comparePerformance(current.session, current.exercise, [
      older([12, 14, 15], 11), older([12, 14], 10),
      older([12, 14, 15], 10, { ...plan, unit: 'lb' }), older([12, 14, 15], 10, { ...plan, kind: 'weighted' }),
    ])).toBeUndefined()
    previous.exercises[0]!.sets[2]!.actual!.weight = 10.001
    expect(comparePerformance(current.session, current.exercise, [previous])).toBeUndefined()
  })
})

describe('Прогноз ORACLE по подтверждённым подходам', () => {
  it('P01: 45/36, 9 кг и 12/12/12 при неполной оценке RIR и техники', () => {
    const { session, exercise } = fixture([15, 15, 15], {}, plan, true)
    expect(exercisePerformance(exercise)).toMatchObject({ plan: 36, actual: 45, percent: 25 })
    expect(forecastProgression(session, exercise).recommendation).toMatchObject({
      kind: 'increase', confidence: 'предварительная', proposed: { weight: 9, reps: [12, 12, 12] },
    })
  })

  it.each([1, 2])('P02: сравнивает только %i завершённых подходов и сохраняет вес до полной матрицы фактов', (count) => {
    const { session, exercise } = fixture(Array<number>(count).fill(15))
    expect(exercisePerformance(exercise)).toMatchObject({ completed: count, matchedPlan: 12 * count, matchedActual: 15 * count })
    expect(forecastProgression(session, exercise).recommendation).toMatchObject({ proposed: { weight: 8, reps: [15, 15, 15].map((reps, index) => index < count ? reps : 12) } })
  })

  it.each([
    [20, 40, 10, 12, 40], [0, 50, 10, 12, 50], [50, 50, 12, 12, 51], [10, 14, 15, 15, 15],
  ])('P03–P06: исходный %i, факт %i, %i повторений, предел %i, цель %i', (before, weight, reps, maxReps, proposed) => {
    const base = { ...plan, baseWeight: before, minReps: 8, maxReps, workSets: before === 10 ? 2 : 3 }
    const { session, exercise } = fixture(Array<number>(base.workSets).fill(reps), { weight }, base, true)
    expect(forecastProgression(session, exercise).recommendation).toMatchObject({
      current: { weight: before }, proposed: { weight: proposed },
    })
  })
})

it('P07: веса 20/22/24/26 дают четыре отдельные цели', () => {
  const base = { ...plan, baseWeight: 20, weightStep: 2, minReps: 8, maxReps: 12, workSets: 4 }
  const { session, exercise } = fixture([10, 8, 6, 4], { technique: 'good', rir: 2 }, base, true)
  exercise.sets.forEach((set, index) => { set.actual!.weight = 20 + index * 2 })
  expect(forecastProgression(session, exercise).recommendation).toMatchObject({
    kind: 'reps', proposed: { workGoals: [{ weight: 20, reps: 11 }, { weight: 22, reps: 9 }, { weight: 22, reps: 8 }, { weight: 24, reps: 8 }] }, requiresConfirmation: true,
  })
  const last = exercise.sets[3]!
  exercise.sets[3] = { id: last.id, kind: 'work', status: 'skipped', target: last.target, draft: last.draft }
  expect(forecastProgression(session, exercise).analysis.work.at(-1)).toMatchObject({ status: 'skipped', next: { weight: 20, reps: 8 } })
})

it('P08: 15/15/8 остаётся на 8 кг с раздельной целью повторений', () => {
  const { session, exercise } = fixture([15, 15, 8], {}, plan, true)
  expect(forecastProgression(session, exercise).recommendation).toMatchObject({
    kind: 'reps', proposed: { workGoals: [{ weight: 8, reps: 15 }, { weight: 8, reps: 15 }, { weight: 7, reps: 12 }] },
  })
})

it.each([
  [{ pain: true }, {}], [{ technique: 'poor' as const }, {}], [{ technique: 'fair' as const }, {}],
  [{ rir: 0 }, {}], [{}, { gentle: true }], [{}, { carryChanges: false }],
  [{}, { week: { type: 'light' as const } }], [{}, { week: { type: 'medium' as const } }],
])('P09: ограничения факта %j и сессии %j исключают повышение', (facts, changes) => {
  const { session, exercise } = fixture([15, 15, 15], { technique: 'good', rir: 2, ...facts }, plan, true)
  const { week, ...settings } = changes as { week?: { type: 'light' | 'medium' }; gentle?: boolean; carryChanges?: boolean }
  const adjusted = { ...session, ...settings, ...(week ? { week: {
    ...week, number: 1, cycleId: 'cycle', cycleName: 'Цикл', factors: { weightFactor: 1, setFactor: 1, rir: 2 },
  } } : {}) }
  expect(forecastProgression(adjusted, exercise).recommendation.kind).not.toBe('increase')
})

it('P09: снижение цели RIR сессии не отменяет ограничение из исходного плана', () => {
  const { session, exercise } = fixture([15, 15, 15], { technique: 'good', rir: 1 }, plan, true)
  exercise.sets.forEach((set) => { set.target = { ...set.target, rir: 0 } })
  expect(forecastProgression(session, exercise)).toMatchObject({
    recommendation: { kind: 'warning', proposed: { weight: 8 } }, canAutoApply: false,
  })
})

it('P07/P19: своё добавленное упражнение получает ориентир из четырёх рабочих подходов; разминка исключена', () => {
  const base = { ...plan, baseWeight: 20, weightStep: 2, minReps: 8, maxReps: 12, workSets: 4 }
  const { session, exercise } = fixture([10, 8, 6, 4], { technique: 'good', rir: 2 }, base, true)
  delete exercise.origin
  exercise.sets.forEach((set, index) => { set.actual!.weight = 20 + index * 2 })
  exercise.sets.unshift({ ...newSet(base, 'warmup', 'warmup'), status: 'done',
    actual: { reps: 60, weight: 10, pain: false, notes: '' }, endedAt: start + 500 })
  expect(exerciseVolume(exercise)).toBe(624)
  expect(forecastProgression(session, exercise)).toMatchObject({
    recommendation: { kind: 'reps', proposed: { workGoals: [{ weight: 20, reps: 11 }, { weight: 22, reps: 9 }, { weight: 22, reps: 8 }, { weight: 24, reps: 8 }] } }, canAutoApply: false,
    performance: { completed: 4, actual: 28 },
  })
})

it('P10: противовес в фунтах уменьшается до границы 0, собственный вес остаётся без веса', () => {
  const base = { ...plan, kind: 'assisted' as const, baseWeight: 0.5, weightStep: 1, unit: 'lb' as const, weightBasis: 'total' as const }
  const { session, exercise } = fixture([15, 15, 15], {}, base, true)
  expect(forecastProgression(session, exercise).recommendation.proposed).toMatchObject({ weight: 0, unit: 'lb', weightBasis: 'total', reps: [12, 12, 12] })

  const { baseWeight, weightStep, unit, weightBasis, ...withoutWeight } = plan
  const body = { ...withoutWeight, kind: 'bodyweight' as const }
  const { session: unweighted, exercise: row } = fixture([13, 14, 15], {}, body, true)
  expect(forecastProgression(unweighted, row).recommendation.proposed).toEqual({ reps: [14, 15, 15], workGoals: [{ reps: 14 }, { reps: 15 }, { reps: 15 }] })
})

it('P10: линейный шаг сохраняет фиксированные 12 повторений, ручной режим требует решения', () => {
  const { session, exercise } = fixture([12, 12, 12], {}, { ...plan, maxReps: 12 }, true)
  exercise.base = { ...plan, maxReps: 12, progression: 'linear' }
  expect(forecastProgression(session, exercise).recommendation.proposed).toMatchObject({ weight: 9, reps: [12, 12, 12] })
  exercise.base = { ...plan, maxReps: 12, progression: 'manual' }
  expect(forecastProgression(session, exercise).recommendation.kind).toBe('manual')
})

it('P10: время увеличивается на настроенный шаг в пределах политики', () => {
  let index = 0
  const hold = createSession({ ...template, items: [{ id: 'timed', exerciseId: plank.id, prescription: plank.prescription }] },
    [plank], [], start, () => 'timed-' + ++index, [], true)
  const exercise = hold.exercises[0]!
  hold.endedAt = start + 60000
  exercise.origin!.policy = { allowMedium: false, minSeconds: 10, maxSeconds: 33 }
  exercise.sets = exercise.sets.map((set) => ({ ...set, status: 'done', endedAt: start + 30000,
    actual: { seconds: 30, pain: false, notes: '' } }))
  expect(forecastProgression(hold, exercise)).toMatchObject({ recommendation: { proposed: { seconds: 33 } }, canAutoApply: false })
})

it('P11: правка и удаление меняют прогноз, черновик и дополнительные подходы не меняют базу', () => {
  const { session, exercise } = fixture([15, 15, 15])
  exercise.sets[0]!.draft.reps = '2'
  exercise.sets.push({ ...newSet(plan, 'work', 'extra'), status: 'done', endedAt: start + 1200,
    actual: { weight: 50, reps: 30, pain: false, notes: '' } })
  expect(forecastProgression(session, exercise)).toMatchObject({ recommendation: { proposed: { workSets: 4, reps: [15, 15, 15, 15] } },
    originalPerformance: { extras: [{ id: 'extra' }], actual: 45 } })
  exercise.sets[0]!.actual!.reps = 8
  expect(forecastProgression(session, exercise).recommendation.proposed.workGoals?.map(goal => goal.weight)).toEqual([7, 8, 8, 50])
  const removed = exercise.sets.shift()!
  expect(forecastProgression(session, exercise)).toMatchObject({
    recommendation: { kind: 'reps' }, originalPerformance: { completed: 2, plan: 36, actual: 30 },
  })
  expect(exercise.origin?.required[0]?.id).toBe(removed.id)
})

it('P18/P19: 3 прямых подхода, 1,5 распределённых при двух мышцах, тоннаж по каждому весу', () => {
  const { session, exercise } = fixture([10, 10, 10], { weight: 40 }, { ...plan, weightBasis: 'total' }, true)
  exercise.sets[1]!.actual!.weight = 50
  const result = () => trainingProfile([session], [], '2026-12-01', 'all').groups.chest
  expect(result()).toMatchObject({ direct: 3, directSets: 3 })
  exercise.primaryMuscles = ['chest', 'frontDelts']
  expect(result()).toMatchObject({ direct: 1.5, directSets: 3 })
  expect(exerciseVolume({ ...exercise, sets: exercise.sets.slice(0, 2) })).toBe(900)
})

it('P12/P13: абсолютная цель применяется один раз, индивидуальный план сохранён, исправление помечает пересмотр', async () => {
  const db = new AtlasDatabase('oracle-atomic')
  const repo = new AtlasRepository(db)
  const nextDay = dayString(dayNumber(todayDate()) + 1)
  const later = dayString(dayNumber(nextDay) + 1)
  const period = dayString(dayNumber(later) + 1)
  const next = { id: 'next', templateId: workout.id, date: nextDay, status: 'planned', source: 'manual', manual: true } as const
  const pinned = { ...next, id: 'pinned', date: later, overrides: { prescriptions: [
    { key: plannedPositionKey(workout.items[0]!.id), exerciseId: press.id, value: { ...plan, baseWeight: 7 } },
  ] } }
  try {
    await db.exercises.add({ ...press, prescription: plan })
    await db.templates.add(workout)
    const cycle = { ...cyclePlan, id: 'oracle-cycle', start: period, end: dayString(dayNumber(period) + 7),
      weekMode: 'start' as const, sequence: ['light' as const], overrides: {} }
    await db.cycles.add(cycle)
    const light = { ...next, id: 'light', date: period, cycleId: cycle.id }
    await db.planned.bulkAdd([next, pinned, light])
    const original = await repo.startSession(workout.id, Date.now(), true)
    const result = finishSession({
      ...original,
      exercises: original.exercises.map((exercise) => ({ ...exercise, sets: exercise.sets.map((set) => ({
        ...set, status: 'done' as const, endedAt: original.startedAt + 500,
        actual: { weight: 8, reps: 15, pain: false, notes: '' },
      })) })),
    }, original.startedAt + 1000)
    const saved = await repo.saveSession(result, original.revision)
    const reference = (await repo.getProgression(saved))[0]!
    expect(reference.planned).toMatchObject({ projected: true, load: { weight: 9, reps: [12, 12, 12] } })
    const record = reference.record!
    await repo.decideProgression([{ id: record.id, action: 'accept' }])
    await expect(repo.decideProgression([{ id: record.id, action: 'accept' }])).resolves.toBeUndefined()
    expect(await db.progressionHistory.count()).toBe(1)
    expect((await repo.previewPlanned(pinned.id))?.exercises[0]?.sets[0]?.target.weight).toBe(7)
    const lightGoal = await repo.previewPlanned(light.id)
    expect(lightGoal?.week?.type).toBe('light')
    expect(lightGoal?.exercises[0]?.sets.map((set) => set.target)).toMatchObject([
      { weight: 6.75, goalReps: 12 }, { weight: 6.75, goalReps: 12 },
    ])
    const correction = structuredClone(saved)
    correction.exercises[0]!.sets[0]!.actual!.reps = 14
    const corrected = await repo.saveSession(correction, saved.revision)
    expect((await repo.getProgression(corrected))[0]?.record).toMatchObject({ status: 'accepted', needsReview: true, applied: { weight: 9 } })
    expect(corrected.exercises[0]?.origin?.required[0]?.target.weight).toBe(8)
    const begun = await repo.startSession(workout.id, new Date(next.date + 'T12:00:00').getTime(), true, next.date, next.id)
    expect(begun.exercises[0]?.sets.map((set) => set.target)).toMatchObject(
      Array.from({ length: 3 }, () => ({ weight: 9, goalReps: 12 })))
    await expect(repo.savePlanned({ date: period, templateId: workout.id }, undefined, { requireIdle: true }))
      .rejects.toThrow('Завершите текущую тренировку')
    expect(await db.planned.count()).toBe(3)
  } finally { await db.delete() }
})

it('U10: повторное подтверждение не дублирует упражнение, резервная копия сохраняет индивидуальные цели и факты', async () => {
  const db = new AtlasDatabase('oracle-transfer')
  const restored = new AtlasDatabase('oracle-restored-transfer')
  const repo = new AtlasRepository(db)
  const destination = new AtlasRepository(restored)
  const date = dayString(dayNumber(todayDate()) + 1)
  const slot = { id: 'later', templateId: 'target', date, status: 'planned', source: 'manual', manual: true } as const
  const entry = { ...press, prescription: plan }
  const { session, exercise } = fixture([12, 13, 14], { weight: 10 })
  delete exercise.origin
  try {
    await db.exercises.add(entry)
    await db.templates.bulkAdd([workout, { ...workout, id: slot.templateId, items: [],
      stages: { warmup: [{ id: 'warmup', name: 'Разминка', kind: 'check' }] } }])
    await db.planned.add(slot)
    await db.sessions.add(session)
    const saved = await repo.saveSession(finishSession(session, start + 2000), session.revision)
    await repo.transferExerciseGoal(saved.id, saved.revision, exercise.id, 'next', slot.id)
    await expect(repo.transferExerciseGoal(saved.id, saved.revision, exercise.id, 'next', slot.id)).rejects.toThrow()
    expect(await db.progressionHistory.count()).toBe(1)
    await destination.importBackup(await repo.exportBackup())
    const preview = await destination.previewPlanned(slot.id)
    expect(preview?.exercises[0]?.sets.map((set) => set.target)).toMatchObject([
      { weight: 10, goalReps: 13 }, { weight: 10, goalReps: 14 }, { weight: 10, goalReps: 15 },
    ])
    expect((await destination.getLastExerciseGoal(entry))?.plan.workGoals?.map(goal => goal.reps)).toEqual([13, 14, 15])
    expect((await destination.getSession(saved.id))?.exercises).toEqual(saved.exercises)
  } finally { await Promise.all([db.delete(), restored.delete()]) }
})
