import { expect, it } from 'vitest'
import { AtlasDatabase } from '../src/data/database'
import { validateBackup, createBackup } from '../src/data/backup'
import { AtlasRepository } from '../src/data/repository'
import { dayNumber, dayString, todayDate } from '../src/domain/dates'
import { activeWorkWeight, addSessionSet, changeStageLength, followSetWeight, gentleLoad, remainingTraining, withWorkingWeight } from '../src/domain/sessionChanges'
import { createSession, exerciseVolume, finishSession, updateSet, workoutDate } from '../src/domain/sessions'
import { parseWorkoutSession } from '../src/domain/sessionValidation'
import { forecastProgression } from '../src/domain/guidedProgression'
import { buildStarterPlan, defaultAnswers, fullKit, parseOnboarding, rankPrograms } from '../src/domain/starterPrograms'
import { nutritionLogSummary, periodOn, wellnessDefaults } from '../src/domain/wellness'
import { nutritionEvidence } from '../src/domain/nutritionEvidence'
import { defaultNutrition } from '../src/domain/nutrition'
import { press, plank, template } from './session-fixtures'
import { plan, profile } from './training-fixtures'

const date = '2026-11-26'
const now = 1795694400000
const id = (() => { let index = 0; return () => 'test-' + ++index })()
const setup = () => createSession(template, [press, plank], [], now, id, [], true, date)

it('переносит дробный вес на оставшиеся рабочие подходы, сохраняя оригинал и факт каждого подхода', () => {
  const pristine = setup()
  let { exercises: [exercise] } = pristine
  for (const [index, weight] of [20, 20.25, 20.5].entries()) {
    const target = exercise!.sets[index + 1]!
    exercise = followSetWeight(exercise!, target, weight)
    const next = updateSet({ ...pristine, exercises: [exercise] }, exercise.id, target.id, (set) =>
      ({ ...set, status: 'done', actual: { weight, reps: [10, 9, 8][index]!, pain: false, notes: '' }, endedAt: now + index }))
    exercise = next.exercises[0]!
  }
  expect(activeWorkWeight(exercise!)).toBe(20.5)
  expect(exercise!.origin?.required.map((entry) => entry.target.weight)).toEqual([20, 20, 20])
  expect(exercise!.sets.flatMap(({ actual }) => actual ? [actual.weight] : [])).toEqual([20, 20.25, 20.5])
  expect(exerciseVolume(exercise!)).toBe(546.25)
  expect(followSetWeight(exercise!, exercise!.sets[1]!, 50)).toBe(exercise)
  expect(followSetWeight(exercise!, exercise!.sets[0]!, 10)).toBe(exercise)
  const single = { ...exercise!.sets.at(-1)!, status: 'pending' as const, draft: { ...exercise!.sets.at(-1)!.draft, onlyThisSet: true } }
  expect(followSetWeight(exercise!, single, 24)).toBe(exercise)
})

it('пересчитывает остаток по подходам и этапам, сохраняет таймер, щадящий режим и исходный план', () => {
  const session = setup()
  const exercise = session.exercises[0]!
  const scheduled = remainingTraining(session, now)
  let expanded = addSessionSet(session, exercise.id, 'work', id())
  expanded = addSessionSet(expanded, exercise.id, 'warmup', id())
  expanded = changeStageLength(expanded, 'cardio', 120, id())
  const remaining = remainingTraining(expanded, now)
  expect(remaining.work).toBe(scheduled.work + 1)
  expect(remaining.warmup).toBe(scheduled.warmup + 1)
  expect(remaining.seconds).toBeGreaterThan(scheduled.seconds + 120)
  const gentle = gentleLoad(expanded, { sets: 1, percent: 15, rest: 30 })
  expect(gentle.exercises[0]).toMatchObject({ base: { baseWeight: 20 }, workingWeight: 17, adjusted: { restSeconds: 90 } })
  expect(gentle.initialStages).toEqual(session.flow?.plan)
  expect(forecastProgression(gentle, gentle.exercises[0]!).recommendation.kind).toBe('hold')
  expect(parseWorkoutSession(gentle)).toEqual(gentle)

  if (press.prescription.kind !== 'external') throw new Error('Нужен жим с отягощением')
  const assisted = { ...press, prescription: { ...press.prescription, kind: 'assisted' as const, weightBasis: 'total' as const } }
  const move = createSession({ ...template, items: [{ id: 'x', exerciseId: assisted.id, prescription: assisted.prescription }] }, [assisted], [], now, id)
  expect(activeWorkWeight(gentleLoad(move, { sets: 0, percent: 20, rest: 0 }).exercises[0]!)).toBe(25)
})

it('собирает предварительную цель по факту с изменённым весом без повышения базовой нагрузки', () => {
  const session = setup()
  const exercise = withWorkingWeight(session.exercises[0]!, 20.25)
  const set = exercise.sets.find((row) => row.kind === 'work')!
  const updated = updateSet({ ...session, exercises: [exercise, session.exercises[1]!] }, exercise.id, set.id,
    (row) => ({ ...row, status: 'done', actual: { weight: 20.25, reps: 10, pain: false, notes: '' }, endedAt: now + 1 }))
  expect(forecastProgression(updated, updated.exercises[0]!).recommendation).toMatchObject({ kind: 'reps', current: { weight: 20 }, proposed: { workGoals: [{ weight: 20.25, reps: 11 }, { weight: 20.25, reps: 8 }, { weight: 20.25, reps: 8 }] } })
})

it('разрешает перенос проверенного веса на одно занятие или программу после явного выбора', async () => {
  const db = new AtlasDatabase('adjust-120')
  try {
    const repo = new AtlasRepository(db)
    const day = todayDate()
    const nextDay = dayString(dayNumber(day) + 1)
    const upcoming = { id: 'upcoming', date: nextDay, templateId: template.id, status: 'planned', manual: false, source: 'automatic' } as const
    await repo.importBackup(createBackup({ settings: {}, exercises: [press, plank], templates: [template], planned: [upcoming] }))
    const session = await repo.startSession(template.id, Date.now(), true)
    const exercise = withWorkingWeight(session.exercises[0]!, 20.25)
    const result = finishSession({ ...session, exercises: [{ ...exercise, sets: exercise.sets.map((set) => set.kind === 'work'
      ? { ...set, status: 'done', actual: { weight: 20.25, reps: 8, pain: false, notes: '' }, endedAt: session.startedAt + 1 } : set) }, session.exercises[1]!] }, session.startedAt + 2)
    const saved = await repo.saveSession(result, session.revision)
    await repo.carrySessionGoals(saved.id, saved.revision, ['item-press'], 'next')
    const focused = await repo.previewPlanned(upcoming.id)
    expect(focused?.exercises[0]?.sets.filter(set => set.kind === 'work').map(set => set.target)).toMatchObject(Array.from({ length: 3 }, () => ({ weight: 20.25, goalReps: 9 })))
    expect(validateBackup(await repo.exportBackup()).version).toBe(16)
    await repo.carrySessionGoals(saved.id, saved.revision, [], 'cancel-next')
    expect((await repo.previewPlanned(upcoming.id))?.exercises[0]?.workingWeight).toBeUndefined()
    expect((await repo.getScheduleData()).planned.find((row) => row.id === upcoming.id)).toMatchObject({ manual: false })
    expect((await repo.getScheduleData()).planned.find((row) => row.id === upcoming.id)?.overrides).toBeUndefined()
    await repo.carrySessionGoals(saved.id, saved.revision, ['item-press'], 'program')
    expect((await repo.getWorkoutLibrary()).templates[0]?.items[0]?.prescription).toMatchObject({ baseWeight: 20.25 })
    expect((await repo.getSession(saved.id))?.exercises[0]?.base).toMatchObject({ baseWeight: 20 })
    expect(workoutDate(saved)).toBe(day)
  } finally { await db.delete() }
})

it('подбирает до двух программ, сохраняет три акцента и отделяет конфликт целей от режима расписания', () => {
  const answers = { ...defaultAnswers, goal: 'strength', secondaryGoal: 'muscle', experience: 'advanced', basicSkill: true,
    minutes: 90, equipment: fullKit, priorities: ['back','arms','chest'], weekdays: [1,3,5], scheduleMode: 'automatic' } as const
  const parsed = parseOnboarding({ step: 3, answers }).answers
  expect(parsed.priorities).toHaveLength(3)
  expect(rankPrograms(parsed).map((item) => item.id)).toEqual(['hercules','prometheus'])
  const automatic = buildStarterPlan('hercules', parsed, date)
  expect(automatic.cycle.schedule?.mode).toBe('automatic')
  expect(automatic.planned.slice(0, 4).map((row) => row.date)).toEqual(['2026-11-26','2026-11-28','2026-11-30','2026-12-03'])
  const manual = buildStarterPlan('hercules', { ...parsed, scheduleMode: 'weekdays' }, date)
  expect(manual.planned.slice(0, 2).map((row) => row.date)).toEqual(['2026-11-26','2026-11-28'])
  expect(() => buildStarterPlan('hercules', { ...parsed, scheduleMode: 'weekdays', weekdays: [1] }, date)).toThrow(/дней/)
  expect(() => buildStarterPlan('hercules', { ...parsed, goal: 'muscle', secondaryGoal: 'fat' }, date)).toThrow(/питания/)
  expect(buildStarterPlan('hercules', { ...parsed, goal: 'muscle', secondaryGoal: 'fat', energyDirection: 'maintain' }, date).cycle.type).toBe('maintain')
})

it('различает факт календаря и оценку, при нерегулярности не строит прогноз', () => {
  const settings = { ...wellnessDefaults, periods: true, periodLength: 28, bleedingLength: 5 }
  const first = { id: 'a', start: '2026-09-01', end: '2026-09-05', notes: '' }
  expect(periodOn([first], settings, '2026-09-03')?.kind).toBe('actual')
  expect(periodOn([first], settings, '2026-09-30')?.kind).toBe('estimate')
  expect(periodOn([first], { ...settings, periods: false }, '2026-09-03')).toBeUndefined()
  const irregular = [first, { ...first, id: 'b', start: '2026-09-22', end: '2026-09-24' },
    { ...first, id: 'c', start: '2026-10-26', end: '2026-10-29' }]
  expect(periodOn(irregular, settings, '2026-11-23')).toBeUndefined()
})

it('хранит журналы, импортирует новые данные и исключает чувствительные отметки и настройки из копии', async () => {
  const db = new AtlasDatabase('wellness-120')
  try {
    const repo = new AtlasRepository(db)
    await expect(repo.savePeriod({ start: date, notes: '' })).rejects.toThrow(/включи/)
    await repo.saveWellness({ periods: true, periodLength: 31, water: true, calories: true })
    await repo.savePeriod({ id: 'one', start: date, end: date, notes: 'личное', feeling: 'good' })
    await repo.savePeriod({ id: 'one', start: date, end: date, notes: 'обновлено' })
    await repo.saveWater({ id: 'water', date, ml: 200 })
    await repo.saveWater({ id: 'water', date, ml: 250 })
    await repo.saveCalories({ date, kcal: 1200, complete: false }, 'set')
    await Promise.all([repo.saveCalories({ date, kcal: 400, complete: false }, 'add'), repo.saveCalories({ date, kcal: 300, complete: false }, 'add')])
    expect((await repo.getWellness()).caloriesLog).toEqual([{ date, kcal: 1900, complete: false }])
    await repo.saveCalories({ date, kcal: 2150, complete: true }, 'set')
    const full = validateBackup(await repo.exportBackup(true))
    const safe = validateBackup(await repo.exportBackup())
    expect(full.data.periods?.[0]?.notes).toBe('обновлено')
    expect(safe.data.periods).toBeUndefined()
    expect(safe.data.wellness?.periodLength).toBeUndefined()
    expect(safe.data.waterLog?.[0]?.ml).toBe(250)
    await repo.importBackup(full)
    await repo.clearPeriods()
    expect((await repo.getWellness()).periods).toEqual([])
    expect((await repo.getRecoveryBackup(true))?.data.periods).toBeUndefined()
    await repo.deleteWater('water')
    await repo.deleteCalories(date)
    expect(await repo.getWellness()).toMatchObject({ waterLog: [], caloriesLog: [] })
  } finally { await db.delete() }
})

it('сопоставляет средние только по достаточным завершённым дням, учитывает устойчивость тенденции', () => {
  const today = '2024-03-22'
  const data = Array.from({ length: 18 }, (_, index) => ({
    date: dayString(dayNumber(today) - 18 + index), kcal: index % 2 ? 1300 : 2900, complete: index % 2 === 0,
  }))
  expect(nutritionLogSummary(data, today, () => 3000)).toMatchObject({ count: 9, actual: 2900, difference: -100 })
  expect(nutritionLogSummary(data.map((row) => ({ ...row, complete: false })), today, () => 3000)).toBeUndefined()
  const cycle = { ...plan, id: 'proof', overrides: {} }
  const evidence = nutritionEvidence({ today, profile, settings: defaultNutrition, cycles: [cycle], planned: [], sessions: [],
    caloriesLog: data, wellness: { ...wellnessDefaults, calories: true } }, cycle, today)
  expect(evidence.logged?.count).toBe(9)
  expect(evidence.direction).toBe(0)
})
