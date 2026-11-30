import Dexie from 'dexie'
import { describe, expect, it, vi } from 'vitest'
import { nutritionAdaptation } from '../src/domain/adaptation'
import { exerciseHistory, personalRecords, strengthForecast, trainingStatistics } from '../src/domain/analytics'
import { cycleTrajectory, dailyWeights, movingWeight, weightForecast, weightTrend } from '../src/domain/measurements'
import type { Measurement } from '../src/domain/measurements'
import { dayNumber, dayString } from '../src/domain/dates'
import { calculateNutrition, defaultNutrition } from '../src/domain/nutrition'
import { createSession, finishSession } from '../src/domain/sessions'
import { AtlasRepository } from '../src/data/repository'
import { AtlasDatabase } from '../src/data/database'
import { validateBackup } from '../src/data/backup'
import { plan, profile } from './training-fixtures'
import { press, template, plank } from './session-fixtures'

const today = '2026-11-27'
const cycle = { ...plan, id: 'cycle', start: '2026-11-01', end: '2027-02-01', startWeight: 80, targetWeight: 82, overrides: {} }
function offset(days: number) { return dayString(dayNumber(today) + days) }
function weight(days: number, value = 80, suffix = ''): Measurement {
  return { id: String(days) + suffix, metric: 'weight', date: offset(days), value, notes: '', createdAt: 1 + suffix.length }
}
const data = Array.from({ length: 14 }, (_, index) => weight(index - 13))
function actualSession(day: number, reps: number, kg: number, type: 'heavy' | 'light' = 'heavy') {
  let serial = 0
  const date = offset(day)
  const start = new Date(date + 'T12:00:00').getTime()
  const session = createSession(template, [press, plank], [cycle], start, () => day + ':' + ++serial, [], true, date)
  if (session.week) session.week.type = type
  const exercise = session.exercises[0]!
  const work = exercise.sets.find((row) => row.kind === 'work')!
  work.actual = { weight: kg, reps, notes: '', pain: false }
  work.status = 'done'
  work.endedAt = start + 1000
  return finishSession(session, start + 60_000)
}

describe('Замеры и адаптация', () => {
  it('берёт последнюю запись дня и фактические значения внутри календарных окон', () => {
    const rows = [weight(-10, 70), weight(-6, 78), weight(-3, 80), weight(0, 82), weight(0, 81, 'latest'), weight(1, 100)]
    const daily = dailyWeights(rows, today)
    expect(daily.map(({ value }) => value)).toEqual([70, 78, 80, 81])
    expect(movingWeight(daily).at(-1)?.value).toBeCloseTo((78 + 80 + 81) / 3)
    expect(weightTrend(daily, today).rate).toBeUndefined()
    expect(weightForecast(daily, today)).toBeUndefined()
  })

  it('считает темп по средним, сохраняет исходный вес цикла и не подменяет историю будущим замером', () => {
    const rows = Array.from({ length: 21 }, (_, index) => weight(index - 20, 80 + index / 10))
    expect(weightTrend(rows, today).rate).toBeCloseTo(0.7)
    expect(weightForecast(rows, today)?.mid).toBeCloseTo(0.7)
    const input = { settings: defaultNutrition, today, cycles: [], planned: [], sessions: [], profile, measurements: rows }
    expect(calculateNutrition(input, offset(-7))).toMatchObject({ profile: { weight: 81.3 } })
    expect(calculateNutrition(input, today)).toMatchObject({ profile: { weight: 82 } })
    expect(cycleTrajectory(cycle, today, 81)).toMatchObject({ progress: 50, delta: 1 })
  })

  it('предлагает поправку только при достаточном наблюдении и выдерживает паузу после решения', () => {
    expect(nutritionAdaptation([weight(0)], cycle, today, []).direction).toBe(0)
    expect(nutritionAdaptation(data, cycle, today, []).direction).toBe(1)
    expect(nutritionAdaptation(data, cycle, today, [{
      id: 'old', date: offset(-7), cycleId: cycle.id, cycleType: 'bulk', before: 2800, after: 2900, offset: 100, kind: 'applied', reason: 'Темп',
    }]).direction).toBe(0)
  })

  it('сохраняет и удаляет замеры, хранит исходную траекторию и переносит новые записи через JSON', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 10, 27, 12))
    const db = new AtlasDatabase('insights-storage')
    try {
      const repo = new AtlasRepository(db)
      await repo.saveProfile(profile)
      const savedCycle = await repo.saveCycle({...cycle,weekMode:"calendar"})
      const changed = await repo.saveCycle({ ...cycle, targetWeight: 83 }, savedCycle.id)
      expect(changed.baseline?.targetWeight).toBe(82)
      const [saved] = await repo.saveMeasurements([weight(-1, 80.2)].map(({ metric, date, value, notes }) => ({ metric, date, value, notes })))
      await repo.saveMeasurements([{ ...saved!, value: 80.4 }])
      const extra = await repo.saveMeasurementMetric({ name: 'Обхват кисти', unit: 'см', hidden: false })
      await repo.saveMeasurements([{ date: today, metric: extra.id, value: 19, notes: '' }])
      await repo.saveMeasurementMetric({ ...extra, hidden: true })
      const backup = validateBackup(await repo.exportBackup())
      expect(backup.version).toBe(9)
      await repo.importBackup(backup)
      expect((await repo.getNutritionData()).measurements.find(({ metric }) => metric === 'weight')?.value).toBe(80.4)
      await repo.deleteMeasurement(saved!.id)
      expect(dailyWeights((await repo.getNutritionData()).measurements, today)).toEqual([])
      expect(await repo.exportBackup()).toMatchObject({ data: { measurementMetrics: [{ hidden: true }] } })
    } finally { await db.delete(); vi.useRealTimers() }
  })

  it('применяет поправку с завтрашнего дня, сохраняя прошлые даты и другие циклы', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 10, 27, 12))
    const db = new AtlasDatabase('adaptation-storage')
    try {
      const repo = new AtlasRepository(db)
      await repo.saveProfile(profile)
      const saved = await repo.saveCycle({...cycle,weekMode:"calendar"})
      await repo.saveMeasurements(data.map(({ metric, date, value, notes }) => ({ metric, date, value, notes })))
      const original = await repo.getNutritionData()
      const past = calculateNutrition({ ...original, today }, offset(-1))
      await repo.saveNutritionAdjustment(saved.id, 'apply', 50)
      const modified = await repo.getNutritionData()
      expect(modified.adjustments).toMatchObject([{ offset: 50, date: offset(1), cycleId: saved.id }])
      const pastAfter = calculateNutrition({ ...modified, today }, offset(-1))
      if ('problem' in past || 'problem' in pastAfter) throw new Error('Ожидалась рекомендация')
      expect(pastAfter.day).toEqual(past.day)
      expect(pastAfter.budget).toBe(past.budget! + 100)
      await expect(repo.saveNutritionAdjustment(saved.id, 'apply', 50)).rejects.toThrow(/уже сохранено/)
      const cut = { ...saved, type: 'cut' as const, targetWeight: 77 }
      const without = calculateNutrition({ ...modified, cycles: [cut], today, adjustments: [] }, offset(1))
      expect(calculateNutrition({ ...modified, cycles: [cut], today }, offset(1))).toEqual(without)
    } finally { await db.delete(); vi.useRealTimers() }
  })
})

it('открывает IndexedDB 8 с профилем и настройками питания после миграции на 11', async () => {
  const name = 'migration-insights-v8'
  const legacy = new Dexie(name)
  legacy.version(8).stores({
    settings: 'key', recovery: 'key', profiles: 'id', cycles: 'id', exercises: 'id', templates: 'id', sessions: 'id, &activeKey',
    progressionStates: 'id, templateId', progressionRecords: 'id, sourceId, [templateId+positionId]',
    progressionHistory: 'id, [templateId+positionId]', planned: 'id, cycleId, templateId, &sessionId', nutrition: 'key',
  })
  await legacy.table('profiles').add({ ...profile, id: 'athlete' })
  await legacy.table('nutrition').add({ key: 'nutrition', value: { ...defaultNutrition, showOnHome: false } })
  legacy.close()
  const next = new AtlasDatabase(name)
  try {
    const data = await new AtlasRepository(next).getNutritionData()
    expect(next.verno).toBe(11)
    expect(data.profile).toEqual(profile)
    expect(data.settings.showOnHome).toBe(false)
    expect(data.measurements).toEqual([])
  } finally { await next.delete() }
})

describe('Аналитика подтверждённых тренировок', () => {
  it('учитывает факт, рекорды и нагрузку по мышцам, пересчитывает их после удаления', () => {
    const first = actualSession(-2, 8, 20)
    const second = actualSession(-1, 10, 20)
    const light = actualSession(0, 12, 15, 'light')
    const history = exerciseHistory([first, second, light], press.id)
    expect(history.map(({ load }) => load)).toEqual([20, 20, 15])
    expect(history.map(({ base }) => base)).toEqual([20, 20, 20])
    expect(personalRecords(history).map(({ kind }) => kind)).toEqual(expect.arrayContaining(['reps', 'volume']))
    expect(personalRecords(exerciseHistory([second, light]))).toHaveLength(0)
    const stats = trainingStatistics([first, second, light], [], offset(-3), today)
    expect(stats).toMatchObject({ done: 3, work: 3, reps: 30, direct: { chest: 3 }, indirect: { triceps: 3 }, seconds: 180 })
    expect(strengthForecast(history, [], [cycle], today)).toBeUndefined()
  })

  it('строит три сценария по наблюдавшимся шагам только на подходящие дни программы', () => {
    const bases = [20, 20, 21, 21, 21, 22.5, 22.5]
    const samples = bases.map((base, index) => {
      let id = 0
      const date = offset(index - 7)
      const start = new Date(date + 'T12:00:00').getTime()
      const source = { ...template, items: template.items.map((item) => ({
        ...item, prescription: item.prescription.kind === 'external' ? { ...item.prescription, baseWeight: base } : item.prescription,
      })) }
      const session = createSession(source, [press, plank], [], start, () => index + '-' + ++id, [], true, date)
      for (const set of session.exercises[0]!.sets) if (set.kind === 'work') {
        Object.assign(set, { status: 'done', endedAt: start + 1000, actual: { weight: base, reps: 12, pain: false, notes: '' } })
      }
      return finishSession(session, start + 120000)
    })
    const forecast = strengthForecast(exerciseHistory(samples, press.id), [
      { id: 'future', date: offset(2), templateId: template.id, status: 'planned', source: 'manual', manual: true },
      { id: 'another', date: offset(4), templateId: 'other', status: 'planned', source: 'manual', manual: true },
    ], [], today)
    expect(forecast?.dates).toBe(1)
    expect(forecast?.scenarios.map((items) => items.at(-1)?.value)).toEqual([23, 23, 23])
  })

  it('разделяет повторения, время и противовес', () => {
    const session = actualSession(0, 9, 20)
    const exercise = session.exercises[0]!
    const load = press.prescription
    if (load.kind !== 'external') throw new Error('Неверные данные теста')
    const [assisted] = exerciseHistory([{ ...session, exercises: [{ ...exercise, base: { ...load, kind: 'assisted' } }] }])
    expect(assisted).toMatchObject({ key: 'assisted:kg:perDumbbell', load: 20, volume: undefined })
    const body = { ...session, exercises: [{ ...exercise, base: { ...load, kind: 'bodyweight' as const },
      sets: exercise.sets.map((set) => {
        if (!set.actual) return set
        const { weight: _weight, ...actual } = set.actual
        return { ...set, actual }
      }) }] }
    expect(exerciseHistory([body])[0]).toMatchObject({ key: 'bodyweight', score: 9 })
    const timed = session.exercises[1]!
    timed.sets[0] = { ...timed.sets[0]!, status: 'done', actual: { seconds: 38, pain: false, notes: '' } }
    expect(exerciseHistory([session], plank.id)[0]).toMatchObject({ key: 'timed', score: 38 })
  })
})
