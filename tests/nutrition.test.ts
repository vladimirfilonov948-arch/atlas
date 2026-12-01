import { describe, expect, it } from 'vitest'
import { AtlasDatabase } from '../src/data/database'
import { AtlasRepository } from '../src/data/repository'
import { createBackup, validateBackup } from '../src/data/backup'
import { calculateNutrition, cycleNutritionGoal, defaultNutrition, distributeCalories, macroTargets,
  maintenanceEstimate, nutritionDayStatuses, parseNutritionSettings, restingEnergy } from '../src/domain/nutrition'
import type { NutritionInput } from '../src/domain/nutrition'
import type { PlannedWorkout } from '../src/domain/schedule'
import { createSession, finishSession } from '../src/domain/sessions'
import type { TrainingCycle } from '../src/domain/training'
import { plank, press, template } from './session-fixtures'
import { plan, profile } from './training-fixtures'

const today = '2026-11-23'
const bulk: TrainingCycle = { ...plan, id: 'bulk', start: today, end: '2027-01-15', overrides: {} }
const manual = { ...defaultNutrition, mode: 'manual' as const, manualMaintenance: 3000, dayDifference: 350 }
const base: NutritionInput = { profile, settings: manual, today, cycles: [], planned: [], sessions: [] }
const slot = (id: string, date: string, status: PlannedWorkout['status'] = 'planned'): PlannedWorkout =>
  ({ id, date, templateId: template.id, source: 'manual', status, manual: true })

function result(input: NutritionInput, date = today, preview?: 'training' | 'rest') {
  const result = calculateNutrition(input, date, preview)
  if ('problem' in result) throw new Error(result.problem)
  return result
}

describe('Расчёт питания', () => {
  it('использует мужскую и женскую формулы Миффлина и одну поправку на активность', () => {
    expect(restingEnergy(profile)).toBe(1792.5)
    expect(restingEnergy({ ...profile, sex: 'female' })).toBe(1626.5)
    expect(maintenanceEstimate(profile, defaultNutrition).maintenance).toBe(2599)
    expect(maintenanceEstimate(profile, { ...defaultNutrition, activityFactor: 1.6 }).maintenance).toBe(2868)
    expect(maintenanceEstimate(profile, manual).maintenance).toBe(3000)
    const active = result({ ...base, planned: [slot('one', today)] })
    expect(active.energy.maintenance).toBe(3000)
    expect(active.budget).toBe(21000)
    expect(active.day.calories).toBe(3300)
  })

  it('сохраняет недельный бюджет дней с тренировкой и отдыхом при профиле 195 см и 94 кг', () => {
    const tall = { ...profile, height: 195, weight: 94 }
    const settings = { ...defaultNutrition, activityFactor: 1.45, surplusPercent: 8, dayDifference: 250 }
    const input = { ...base, profile: tall, settings, planned: [slot('one', today)] }
    const maintenance = result(input)
    expect(maintenance.energy).toMatchObject({ resting: 2013.75, maintenance: 2920 })
    expect(maintenance.day.goal.adjustment).toBe(0)
    expect(maintenance.day.calories).toBe(3134)
    expect(maintenance.days[1]?.calories).toBe(2885)
    expect(maintenance.budget).toBe(20440)
    const gain = result({ ...input, cycles: [{ ...bulk, startWeight: 94, targetWeight: 96 }] })
    expect(gain.day.goal.adjustment).toBe(8)
    expect(gain.day.average).toBe(3154)
    expect(gain.days.reduce((sum, day) => sum + day.calories!, 0)).toBe(gain.day.average * 7)
    expect(result({ ...input, settings: { ...settings, mode: 'manual', manualMaintenance: 3000 } }).budget).toBe(21000)
  })

  it.each([5, 10, 15, 20])('применяет ручные %i%% и сохраняет их в копии', (surplusPercent) => {
    const settings = parseNutritionSettings({ ...manual, surplusPercent })
    expect(validateBackup(createBackup({ settings: { theme: 'system' }, nutrition: settings })).data.nutrition).toEqual(settings)
    const input = { ...base, settings, cycles: [{ ...bulk, startWeight: 80, targetWeight: 81 }], planned: [slot('one', today)] }
    const gain = result(input)
    expect(gain.day.average).toBe(3000 + surplusPercent * 30)
    expect(gain.budget).toBe(gain.day.average * 7)
    expect(Object.values(gain.day.macros!.energy).reduce((a, b) => a + b)).toBeCloseTo(gain.day.calories!)
    expect(result({ ...input, cycles: [] }).day.issues.join()).toMatch(/не применён/)
  })

  it('сохраняет ограничения при несовместимом ручном профиците', () => {
    for (const surplusPercent of [4, 21]) expect(() => parseNutritionSettings({ ...manual, surplusPercent })).toThrow()
    const urgent = cycleNutritionGoal({ ...bulk, end: '2026-11-25', startWeight: 80, targetWeight: 82 }, 80, today,
      { ...manual, surplusPercent: 20 })
    expect(urgent.adjustment).toBe(5)
    expect(urgent.warnings.join()).toMatch(/не применён/)
  })

  it('различает цели четырёх циклов и берёт актуальный вес', () => {
    const options: TrainingCycle[] = [
      bulk, { ...bulk, type: 'cut', targetWeight: 77 },
      { ...bulk, type: 'recomp', targetWeight: 80 }, { ...bulk, type: 'maintain', targetWeight: 80 },
    ]
    const [up, down, recomp, maintenance] = options.map((cycle) => result({ ...base, cycles: [cycle] }))
    expect(up!.day.goal.adjustment).toBeGreaterThanOrEqual(5)
    expect(down!.day.goal.adjustment).toBeLessThanOrEqual(-10)
    expect(recomp!.day.goal.adjustment).toBe(0)
    expect(maintenance!.day.goal.adjustment).toBe(0)
    expect(result({ ...base, latestMass: { kg: 85, measuredOn: today } }).profile.weight).toBe(85)
    expect(result({ ...base, latestMass: { kg: 86, measuredOn: '2026-12-01' } }).profile.weight).toBe(80)
    expect(result(base).day.calories).toBe(3000)
  })

  it('объясняет противоречивую и агрессивную цель и не повышает дефицит автоматически', () => {
    const bad = cycleNutritionGoal({ ...bulk, targetWeight: 75 }, 80, today, manual)
    expect(bad.adjustment).toBe(0)
    expect(bad.warnings.join()).toMatch(/расходится/)
    const urgent = cycleNutritionGoal({ ...bulk, type: 'cut', targetWeight: 65, end: '2026-11-25' }, 80, today, manual)
    expect(urgent.adjustment).toBe(-10)
    expect(urgent.warnings.join()).toMatch(/продли цикл/)
  })

  it('проверяет профиль и настройки, отключает расчёт для несовершеннолетних и особых потребностей', () => {
    expect(calculateNutrition({ ...base, profile: undefined }, today)).toMatchObject({ profileMissing: true })
    expect(calculateNutrition({ ...base, profile: { ...profile, age: 16 } }, today)).toMatchObject({ problem: expect.any(String) })
    expect(calculateNutrition({ ...base, settings: { ...manual, pauseRecommendations: true } }, today)).toMatchObject({ problem: expect.any(String) })
    expect(calculateNutrition(base, '2026-02-30')).toMatchObject({ problem: expect.any(String) })
    expect(() => parseNutritionSettings({ ...manual, fatPerKg: 0.3 })).toThrow(/Жиры/)
    expect(() => parseNutritionSettings({ ...defaultNutrition, mode: 'manual' })).toThrow(/Поддержание/)
    expect(() => parseNutritionSettings({ ...manual, showOnHome: 'false' })).toThrow(/переключатель/)
    expect(result({ ...base, settings: { ...manual, manualMaintenance: 1200 } }).day.macros).toBeUndefined()
  })

  it('проверяет энергию БЖУ и не получает отрицательных углеводов', () => {
    const targets = macroTargets(2833, 82.5, 1.8, 0.8)!
    expect(Object.values(targets.energy).reduce((sum, kcal) => sum + kcal, 0)).toBeCloseTo(2833, 6)
    expect(targets.carbs).toBeGreaterThan(0)
    expect(macroTargets(200, 100, 2, 0.8)).toBeUndefined()
    const incompatible = result({ ...base, profile: { ...profile, weight: 200 },
      settings: { ...manual, manualMaintenance: 3200, fatPerKg: 1.5 } })
    expect(incompatible.day.issues.join()).toMatch(/заданные белки и жиры/)
  })

  it('распределяет ровно 21 000 ккал, сохраняя белки и жиры, и обрабатывает режим без перераспределения', () => {
    expect(distributeCalories(3000, [true, false, true, false, true, false, false], 350)).toEqual([3200, 2850, 3200, 2850, 3200, 2850, 2850])
    const a = [true, false, false, false, false, false, false]
    expect(distributeCalories(3001, a, 333).reduce((sum, kcal) => sum + kcal, 0)).toBe(21007)
    expect(distributeCalories(1800, a, 350, 1790).every((kcal) => kcal >= 1790)).toBe(true)
    const data = { ...base, planned: [slot('a', today), slot('b', '2026-11-25'), slot('c', '2026-11-27')] }
    const week = result(data)
    expect(week.days[0]?.macros?.protein).toBe(week.days[1]?.macros?.protein)
    expect(week.days[0]?.macros?.fat).toBe(week.days[1]?.macros?.fat)
    expect(week.days[0]?.macros?.carbs).toBeGreaterThan(week.days[1]!.macros!.carbs)
    expect(result({ ...data, settings: { ...manual, varyByDay: false } }).days.every(({ calories }) => calories === 3000)).toBe(true)
    expect(result(data, today, 'rest').day.calories).toBe(2900)
    expect(result(data, today, 'rest').budget).toBe(21000)
  })

  it('пересчитывает перенос, отмену и пропуск, а выполненную тренировку оставляет тренировочным днём', () => {
    const now = new Date(2026, 10, 23, 12).getTime()
    let id = 0
    const session = createSession(template, [press, plank], [], now, () => String(id++), [], true, today)
    const performed = finishSession(session, now + 1000)
    const data = { ...base, planned: [slot('a', today), slot('b', today), slot('c', '2026-11-24', 'skipped'), slot('d', '2026-11-25', 'cancelled')] }
    expect(nutritionDayStatuses(data).size).toBe(1)
    expect(result(data).dayIsTraining).toBe(true)
    expect(result({ ...data, planned: [slot('a', '2026-11-26')] }).dayIsTraining).toBe(false)
    expect(result({ ...data, planned: [], sessions: [performed] }).day.status).toBe('completed')
    expect(result({ ...data, settings: { ...manual, trainingWater: 0.5 } }).water).toEqual({ base: 2.5, extra: 0.5 })
    expect(result({ ...base, profile: { ...profile, sex: 'female' }, planned: [] }).water).toEqual({ base: 2, extra: undefined })
  })

  it('разбивает неполные недели на цели до и после начала нового цикла', () => {
    const first = { ...bulk, end: '2026-11-25' }
    const cut = { ...bulk, id: 'cut', type: 'cut' as const, start: '2026-11-26', targetWeight: 76 }
    const data = { ...base, cycles: [first, cut], planned: [slot('a', today), slot('b', '2026-11-27')] }
    const week = result(data)
    expect(week.days.slice(0, 3).map(({ cycle }) => cycle?.id)).toEqual(['bulk', 'bulk', 'bulk'])
    expect(week.days.slice(3).every(({ cycle }) => cycle?.id === 'cut')).toBe(true)
    const total = week.days.slice(0, 3).reduce((sum, day) => sum + day.calories!, 0)
    expect(total).toBe(3 * week.day.average)
    expect(result(data, '2026-11-26').day.goal.adjustment).toBeLessThan(0)
  })
})

it('сохраняет, сбрасывает и восстанавливает настройки питания через JSON без потери профиля', async () => {
  const db = new AtlasDatabase('nutrition-storage')
  try {
    const repo = new AtlasRepository(db)
    await repo.importBackup(createBackup({ settings: {}, profile }))
    await repo.saveNutrition({ ...manual, proteinPerKg: 1.9, showOnHome: false })
    expect((await repo.getNutritionData()).settings).toMatchObject({ manualMaintenance: 3000, proteinPerKg: 1.9, showOnHome: false })
    const saved = validateBackup(await repo.exportBackup())
    expect(saved.version).toBe(8)
    await repo.resetNutrition()
    expect((await repo.getNutritionData()).settings).toEqual(defaultNutrition)
    await repo.importBackup(saved)
    expect((await repo.getNutritionData()).profile).toEqual(profile)
    expect((await repo.getNutritionData()).settings.showOnHome).toBe(false)
    await repo.clearUserData()
    expect((await repo.getNutritionData()).settings).toEqual(defaultNutrition)
  } finally { await db.delete() }
})

it('сохраняет доступный контекст питания при отсутствии профиля и использует проверенный замер', () => {
  const latestMass = { kg: 81, measuredOn: today }
  expect(calculateNutrition({ ...base, profile: undefined, latestMass, planned: [slot('today', today)] }, today))
    .toMatchObject({ profileMissing: true, partial: { dayStatus: 'planned', latestWeight: 81, manualMaintenance: 3000 } })
  expect(result({ ...base, profile: { ...profile, weight: NaN }, latestMass }).profile.weight).toBe(81)
})
