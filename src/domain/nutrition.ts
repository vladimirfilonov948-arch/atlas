import { currentAdjustment } from './adaptation'
import type { NutritionAdjustment } from './adaptation'
import { dailyWeights } from './measurements'
import type { Measurement } from './measurements'
import { dayNumber, dayString, isDate, monday } from './dates'
import { workoutDate } from './sessions'
import type { WorkoutSession } from './sessions'
import type { PlannedWorkout } from './schedule'
import { activities, weekOnDate, sexes } from './training'
import type { Activity, AthleteProfile, TrainingCycle } from './training'
import { number, option, record } from './validation'

export const activityFactors: Record<Activity, number> = { low: 1.2, moderate: 1.45, high: 1.65, veryHigh: 1.85 }
const modes = { automatic: 'Автоматически', manual: 'Вручную' }

export interface NutritionSettings {
  mode: keyof typeof modes
  manualMaintenance?: number
  activityFactor?: number
  varyByDay: boolean
  proteinPerKg?: number
  fatPerKg: number
  surplusPercent?: number
  deficitPercent?: number
  dayDifference: number
  trainingWater?: number
  showOnHome: boolean
  pauseRecommendations: boolean
}

export const defaultNutrition: NutritionSettings = {
  mode: 'automatic', varyByDay: true, fatPerKg: 0.8, dayDifference: 250, showOnHome: true, pauseRecommendations: false,
}

export const nutritionLimits = {
  manualMaintenance: [1200, 7000], activityFactor: [1.15, 2.2], proteinPerKg: [1.2, 2.5],
  fatPerKg: [0.6, 1.5], surplusPercent: [5, 20], deficitPercent: [10, 15], dayDifference: [0, 600], trainingWater: [0, 2],
} as const

const settingLabels = {
  manualMaintenance: 'Поддержание, ккал', activityFactor: 'Коэффициент активности', proteinPerKg: 'Белки, г/кг',
  fatPerKg: 'Жиры, г/кг', surplusPercent: 'Профицит, %', deficitPercent: 'Дефицит, %',
  dayDifference: 'Разница между днями, ккал', trainingWater: 'Дополнительно при тренировке, л',
} as const

export function parseNutritionSettings(value: unknown): NutritionSettings {
  const row = record(value)
  const mode = option(row.mode, modes, 'Режим расчёта')
  const flags = ['varyByDay', 'showOnHome', 'pauseRecommendations'] as const
  for (const flag of flags) if (typeof row[flag] !== 'boolean') throw new Error('Некорректный переключатель питания.')
  const values = Object.fromEntries(Object.entries(nutritionLimits).flatMap(([key, limits]) => {
    const field = key as keyof typeof nutritionLimits
    const required = field === 'fatPerKg' || field === 'dayDifference' || (field === 'manualMaintenance' && mode === 'manual')
    if (!required && row[field] === undefined) return []
    return [[field, number(row[field], settingLabels[field], limits[0], limits[1], field === 'manualMaintenance' || field === 'dayDifference')]]
  }))
  return { ...values, mode, fatPerKg: values.fatPerKg!, dayDifference: values.dayDifference!,
    varyByDay: row.varyByDay as boolean, showOnHome: row.showOnHome as boolean, pauseRecommendations: row.pauseRecommendations as boolean }
}

type NutritionProfile = Pick<AthleteProfile, 'age' | 'sex' | 'height' | 'weight' | 'activity' | 'experience'>

export interface BodyMass {
  kg: number
  measuredOn: string
}

export interface NutritionInput {
  profile: NutritionProfile | undefined
  settings: NutritionSettings
  today: string
  cycles: TrainingCycle[]
  planned: PlannedWorkout[]
  sessions: WorkoutSession[]
  latestMass?: BodyMass
  measurements?: Measurement[]
  adjustments?: NutritionAdjustment[]
}

export const nutritionStatusLabels = {
  rest: 'День отдыха', planned: 'Запланирована тренировка', active: 'Тренировка идёт', completed: 'Тренировка выполнена',
} as const
type DayStatus = keyof typeof nutritionStatusLabels

function profileIssues(profile: NutritionProfile | undefined, settings: NutritionSettings) {
  const issues: string[] = []
  const valid = (value: unknown, min: number, max: number) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
  if (!valid(profile?.age, 1, 120) || !Number.isInteger(profile?.age)) issues.push('возраст')
  if (!profile?.sex || !Object.hasOwn(sexes, profile.sex)) issues.push('пол для расчёта')
  if (!valid(profile?.height, 50, 260)) issues.push('рост')
  if (!valid(profile?.weight, 20, 500)) issues.push('текущий вес')
  if (settings.mode !== 'manual' && settings.activityFactor === undefined &&
    (!profile?.activity || !Object.hasOwn(activities, profile.activity))) issues.push('уровень активности')
  return issues
}

export function restingEnergy(profile: Pick<NutritionProfile, 'weight' | 'height' | 'age' | 'sex'>) {
  return 10 * profile.weight + 6.25 * profile.height - 5 * profile.age + (profile.sex === 'male' ? 5 : -161)
}

export function maintenanceEstimate(profile: NutritionProfile, settings: NutritionSettings) {
  const resting = restingEnergy(profile)
  const factor = settings.activityFactor ?? activityFactors[profile.activity]
  const maintenance = settings.mode === 'manual' ? settings.manualMaintenance! : Math.round(resting * factor)
  return { resting, factor, maintenance }
}

export function cycleNutritionGoal(cycle: TrainingCycle | undefined, weight: number, today: string, settings: NutritionSettings, experience?: number, height?: number) {
  const surplus = settings.surplusPercent
  const warnings: string[] = []
  const unapplied = (reason: string) => {
    if (surplus !== undefined) warnings.push(`Ручной профицит ${surplus}% не применён. ${reason}`)
  }
  if (!cycle || cycle.type !== 'bulk') unapplied('Он доступен только на датах цикла массонабора.')
  if (!cycle || cycle.startWeight === undefined || cycle.targetWeight === undefined) {
    if (cycle?.type === 'bulk') unapplied('Укажи стартовый и целевой вес цикла.')
    return { adjustment: 0, warnings }
  }
  const duration = dayNumber(cycle.end) - dayNumber(cycle.start) + 1
  const upcoming = today < cycle.start
  const remaining = Math.max(1, Math.min(duration, dayNumber(cycle.end) - dayNumber(today) + 1))
  const observed = upcoming ? cycle.startWeight : weight
  const requiredKgPerWeek = (cycle.targetWeight - observed) * 7 / remaining
  const plannedKgPerWeek = (cycle.targetWeight - cycle.startWeight) * 7 / duration
  const requiredPercent = 100 * requiredKgPerWeek / observed
  const plannedPercent = 100 * plannedKgPerWeek / cycle.startWeight
  let adjustment = 0
  const direction = cycle.type === 'bulk' ? 1 : cycle.type === 'cut' ? -1 : 0
  const limit = direction > 0 ? (experience !== undefined && experience >= 3 ? 0.25 : 0.5) : 0.75
  if (direction) {
    const conflicting = direction * plannedPercent < 0
    const lowTarget = direction < 0 && height !== undefined && cycle.targetWeight / (height / 100) ** 2 < 18.5
    const aggressive = direction * requiredPercent > limit || direction * plannedPercent > limit
    if (conflicting) warnings.push('Направление изменения веса расходится с целью цикла. Проверь стартовый и целевой вес.')
    if (lowTarget) warnings.push('Целевой вес ниже порога автоматических рекомендаций АТЛАСА. Пересмотри цель цикла.')
    if (aggressive) warnings.push('Заданный темп выше диапазона АТЛАСА. Пересмотри целевой вес или продли цикл.')
    if (!conflicting && !lowTarget && direction * requiredPercent > 0) {
      const min = direction > 0 ? 5 : 10
      const progress = Math.min(1, Math.abs(requiredPercent) / limit)
      const lockedSurplus = direction > 0 && surplus !== undefined && surplus > 10 && aggressive
      if (lockedSurplus) unapplied('Темп цели выше допустимого диапазона.')
      const manual = direction > 0 ? (lockedSurplus ? undefined : surplus) : settings.deficitPercent
      adjustment = direction * (manual ?? (aggressive ? min : Math.round(min + 5 * progress)))
    } else if (direction > 0) {
      unapplied(conflicting ? 'Цель цикла не соответствует массонабору.' : 'Текущий вес уже достиг цели цикла.')
    }
  } else if (Math.abs(requiredPercent) > 0.5 || Math.abs(plannedPercent) > 0.5) {
    warnings.push('Цель по весу требует заметного изменения массы, а этот цикл рассчитан на калорийность около поддержания.')
  }
  return { adjustment, warnings, requiredKgPerWeek, plannedKgPerWeek, remaining }
}

export function macroTargets(calories: number, weight: number, proteinPerKg: number, fatPerKg: number) {
  const protein = Math.round(weight * proteinPerKg * 10) / 10
  const fat = Math.round(weight * fatPerKg * 10) / 10
  const left = Math.round((calories - protein * 4 - fat * 9) * 10) / 10
  if (left < 0 || !Number.isFinite(left) || protein < 0 || fat < 0) return
  const carbs = left / 4
  return { protein, fat, carbs, energy: { protein: protein * 4, fat: fat * 9, carbs: left } }
}

export function distributeCalories(average: number, training: boolean[], difference: number, minimum = 0) {
  const days = training.length
  const count = training.filter(Boolean).length
  if (!days || !count || count === days) return training.map(() => average)
  const spread = Math.max(0, Math.min(difference, (average - minimum) * days / count))
  const rest = average - spread * count / days
  const rounded = training.map((day, index) => {
    const exact = rest + (day ? spread : 0)
    const calories = Math.floor(exact + 1e-9)
    return { index, calories, fraction: exact - calories }
  })
  const leftovers = average * days - rounded.reduce((sum, row) => sum + row.calories, 0)
  const extra = new Set([...rounded].sort((a, b) => b.fraction - a.fraction || a.index - b.index)
    .slice(0, leftovers).map((row) => row.index))
  return rounded.map(({ index, calories }) => calories + (extra.has(index) ? 1 : 0))
}

export function nutritionDayStatuses(input: Pick<NutritionInput, 'planned' | 'sessions' | 'today'>): Map<string, DayStatus> {
  const result = new Map<string, DayStatus>()
  for (const plan of input.planned) {
    if (!plan.hidden && plan.status === 'planned' && plan.date >= input.today) result.set(plan.date, 'planned')
  }
  for (const session of input.sessions) {
    const date = workoutDate(session)
    if (session.endedAt !== null) result.set(date, 'completed')
    else if (result.get(date) !== 'completed') result.set(date, 'active')
  }
  return result
}

export function calculateNutrition(input: NutritionInput, selected: string, preview?: 'training' | 'rest') {
  if (!isDate(selected)) return { problem: 'Выбери дату расчёта.' } as const
  if (input.settings.pauseRecommendations || (input.profile?.age !== undefined && input.profile.age < 18)) {
    return { problem: 'Стандартные рекомендации отключены. Здесь рассчитываются ориентиры только для здоровых взрослых.' } as const
  }
  const cutoff = selected < input.today ? selected : input.today
  const weights = dailyWeights(input.measurements ?? [], cutoff).reverse()
  const current = input.profile
  function weightAt(date: string) {
    const last = weights.find((row) => row.date <= date)
    const latest = input.latestMass
    if (last) return last.value
    return latest && isDate(latest.measuredOn) && latest.measuredOn <= date && latest.measuredOn <= cutoff &&
      latest.kg >= 20 && latest.kg <= 500 && Number.isFinite(latest.kg) ? latest.kg : undefined
  }
  const latest = weightAt(selected)
  const profileWeight = current?.weight !== undefined && current.weight >= 20 && current.weight <= 500 ? current.weight : undefined
  const profile = current ? { ...current, weight: latest ?? current.weight } : undefined
  const missing = profileIssues(profile, input.settings)
  if (missing.length || !profile) {
    const dayStatus = nutritionDayStatuses(input).get(selected) ?? 'rest'
    return { problem: `Заполни в профиле: ${missing.join(', ')}.`, profileMissing: true,
      partial: { dayStatus, latestWeight: latest, manualMaintenance: input.settings.mode === 'manual' ? input.settings.manualMaintenance : undefined } } as const
  }
  if (profile.weight / (profile.height / 100) ** 2 < 18.5) {
    return { problem: 'Для введённых роста и веса стандартный расчёт отключён. Проверь данные профиля.' } as const
  }
  const energy = maintenanceEstimate(profile, input.settings)
  if (energy.resting <= 0 || !Number.isFinite(energy.maintenance)) return { problem: 'Проверь данные профиля и настройки поддержания.' } as const
  const cycles = [...input.cycles].sort((a, b) => b.start.localeCompare(a.start) || a.id.localeCompare(b.id))
  const statuses = nutritionDayStatuses(input)
  const first = monday(dayNumber(selected))
  const week = Array.from({ length: 7 }, (_, index) => dayString(first + index)).filter(isDate).map((date) => ({
    date, cycle: cycles.find((item) => item.start <= date && date <= item.end), status: statuses.get(date) ?? 'rest' as DayStatus,
  }))
  const groups: (typeof week)[] = []
  // Consecutive days in the same cycle share a budget, even when a cycle starts midweek.
  for (const row of week) {
    const last = groups.at(-1)
    if (last && last[0]?.cycle?.id === row.cycle?.id) last.push(row)
    else groups.push([row])
  }
  const days = groups.flatMap((rows) => {
    const cycle = rows[0]?.cycle
    const difference = input.settings.varyByDay ? input.settings.dayDifference : 0
    const training = rows.map((row) => row.status !== 'rest')
    const info = rows.map((row) => {
      const knownWeight = weightAt(row.date) ?? profileWeight
      const weight = knownWeight ?? profile.weight
      const at = row.date < input.today ? row.date : input.today
      const basis = maintenanceEstimate({ ...profile, weight }, input.settings)
      const goal = cycleNutritionGoal(cycle, weight, at, input.settings, profile.experience, profile.height)
      const oldTarget = Math.round(basis.maintenance * (1 + goal.adjustment / 100))
      const correction = currentAdjustment(input.adjustments ?? [], cycle, row.date)
      const average = oldTarget + (goal.adjustment !== 0 ? correction?.offset ?? 0 : 0)
      const minimum = Math.ceil(Math.max(1200, basis.resting))
      return { weight, knownWeight, goal, average, minimum, oldTarget }
    })
    const margin = Math.floor(Math.max(0, Math.min(...info.map((item) => item.oldTarget - item.minimum))))
    const actual = distributeCalories(margin, training, difference)
    const compare = preview ? distributeCalories(margin, rows.map((row, index) =>
      row.date === selected ? preview === 'training' : training[index]!), difference) : actual
    const proteinPerKg = input.settings.proteinPerKg ?? (cycle?.type === 'cut' ? 2 : 1.8)
    return rows.map((row, index) => {
      const { weight, knownWeight, goal, average, minimum } = info[index]!
      const estimated = average + actual[index]! - margin
      const calories = row.date === selected ? average + compare[index]! - margin : estimated
      const issues = [...goal.warnings]
      const macros = calories >= minimum ? macroTargets(calories, weight, proteinPerKg, input.settings.fatPerKg) : undefined
      const validDay = knownWeight !== undefined && weight / (profile.height / 100) ** 2 >= 18.5 && estimated >= minimum && !!macroTargets(estimated, weight, proteinPerKg, input.settings.fatPerKg)
      if (!macros) issues.push(calories < minimum
        ? 'Расчётная калорийность ниже защитного порога АТЛАСА. Проверь цель цикла и калорийность поддержания.'
        : 'Калорийности не хватает на заданные белки и жиры. Проверь коэффициенты и калорийность поддержания.')
      return { ...row, goal, average, calories: macros ? calories : undefined, chartCalories: validDay ? estimated : undefined,
        issues, macros, proteinPerKg }
    })
  }).sort((a, b) => a.date.localeCompare(b.date))
  const day = days.find((item) => item.date === selected)!
  const dayIsTraining = preview ? preview === 'training' : day.status !== 'rest'
  const complete = days.every((item) => item.chartCalories !== undefined)
  const budget = complete ? days.reduce((total, item) => total + item.chartCalories!, 0) : undefined
  const weekType = day.cycle && weekOnDate(day.cycle, selected)
  return { day, days, weekType, dayIsTraining, energy, budget, profile, usesMeasurement: latest !== undefined, past: selected < input.today,
    water: { base: profile.sex === 'male' ? 2.5 : 2, extra: dayIsTraining ? input.settings.trainingWater : undefined } } as const
}
