import { parseSchedule } from './schedule'
import type { CycleSchedule } from './schedule'
import { dayNumber, dayString, isDate, monday } from './dates'
import { number, option, record, string } from './validation'

export const activities = {
  low: 'Низкая', moderate: 'Умеренная', high: 'Высокая', veryHigh: 'Очень высокая',
} as const
export const sexes = { female: 'Женский', male: 'Мужской' } as const
export const cycleTypes = {
  bulk: 'Массонабор', cut: 'Сушка', recomp: 'Рекомпозиция', maintain: 'Поддержание',
} as const
export const weekTypes = { heavy: 'Тяжёлая', medium: 'Средняя', light: 'Лёгкая' } as const
export type Activity = keyof typeof activities
export type WeekType = keyof typeof weekTypes

export interface AthleteProfile {
  name: string
  age: number
  sex: keyof typeof sexes
  height: number
  weight: number
  activity: Activity
  experience?: number | undefined
  frequency: number
}

export interface LoadFactors {
  weightFactor: number
  setFactor: number
  rir: number
}

export interface CyclePlan {
  weekMode?: 'start' | 'calendar'
  alignedFrom?: string
  name: string
  type: keyof typeof cycleTypes
  start: string
  end: string
  startWeight?: number | undefined
  targetWeight?: number | undefined
  activity?: Activity | undefined
  frequency: number
  schedule?: CycleSchedule
  notes: string
  sequence: WeekType[]
  factors: Record<WeekType, LoadFactors>
}

export interface TrainingCycle extends CyclePlan {
  id: string
  overrides: Record<string, WeekType>
  baseline?: Pick<CyclePlan, 'start' | 'end' | 'startWeight' | 'targetWeight'>
}

export interface TrainingWeek {
  monday: string
  start: string
  end: string
  number: number
  type: WeekType
  manual: boolean
}

export const defaultSequence: WeekType[] = ['heavy', 'medium', 'heavy', 'light']
export const defaultFactors: CyclePlan['factors'] = {
  heavy: { weightFactor: 1, setFactor: 1, rir: 1 },
  medium: { weightFactor: 0.9, setFactor: 0.85, rir: 2 },
  light: { weightFactor: 0.75, setFactor: 0.65, rir: 4 },
}

export function parseProfile(value: unknown): AthleteProfile {
  const p = record(value)
  return {
    name: string(p.name, 'Имя', 80, true),
    age: number(p.age, 'Возраст', 1, 120, true),
    sex: option(p.sex, sexes, 'Пол'),
    height: number(p.height, 'Рост', 50, 260),
    weight: number(p.weight, 'Текущий вес', 20, 500),
    activity: option(p.activity, activities, 'Активность'),
    ...(p.experience === undefined ? {} : { experience: number(p.experience, 'Стаж', 0, 100) }),
    frequency: number(p.frequency, 'Тренировок в неделю', 1, 14, true),
  }
}

export function parseLoad(value: unknown): LoadFactors {
  const load = record(value)
  return {
    weightFactor: number(load.weightFactor, 'Коэффициент рабочих весов', 0.1, 3),
    setFactor: number(load.setFactor, 'Коэффициент подходов', 0.1, 3),
    rir: number(load.rir, 'Целевой RIR', 0, 10, true),
  }
}

export function parsePlan(value: unknown): CyclePlan {
  const c = record(value)
  if (!isDate(c.start) || !isDate(c.end) || c.start > c.end) throw new Error('Укажите действительные даты. Окончание не может быть раньше начала.')
  if (dayNumber(c.end) - dayNumber(c.start) >= 3660) throw new Error('Цикл может длиться не более 3660 дней.')
  if (!Array.isArray(c.sequence) || c.sequence.length < 1 || c.sequence.length > 12) {
    throw new Error('Последовательность должна содержать от 1 до 12 шагов.')
  }
  if (c.alignedFrom !== undefined && (c.weekMode !== 'start' || !isDate(c.alignedFrom) || c.alignedFrom < c.start || c.alignedFrom > c.end))
    throw new Error('Переход должен попадать в тренировочный цикл.')
  const factors = record(c.factors)
  return {
    ...(c.weekMode === undefined ? {} : { weekMode: option(c.weekMode, { start: 'От начала', calendar: 'Календарная' }, 'Границы недели') }),
    ...(c.alignedFrom === undefined ? {} : { alignedFrom: c.alignedFrom as string }),
    name: string(c.name, 'Название', 120),
    type: option(c.type, cycleTypes, 'Тип цикла'),
    start: c.start,
    end: c.end,
    ...(c.startWeight === undefined ? {} : { startWeight: number(c.startWeight, 'Стартовый вес', 20, 500) }),
    ...(c.targetWeight === undefined ? {} : { targetWeight: number(c.targetWeight, 'Целевой вес', 20, 500) }),
    ...(c.activity === undefined ? {} : { activity: option(c.activity, activities, 'Активность') }),
    frequency: number(c.frequency, 'Тренировок в неделю', 1, 14, true),
    ...(c.schedule === undefined ? {} : { schedule: parseSchedule(c.schedule) }),
    notes: string(c.notes, 'Заметки', 4000, true),
    sequence: Array.from(c.sequence, (type: unknown) => option(type, weekTypes, 'Тип недели')),
    factors: { heavy: parseLoad(factors.heavy), medium: parseLoad(factors.medium), light: parseLoad(factors.light) },
  }
}

export function parseCycle(value: unknown): TrainingCycle {
  const c = record(value)
  const id = string(c.id, 'Идентификатор цикла', 100)
  const overrides = Object.fromEntries(Object.entries(record(c.overrides)).map(([date, type]) => {
    if (!isDate(date) || (c.weekMode !== 'start' && monday(dayNumber(date)) !== dayNumber(date))) throw new Error('Ручная правка должна относиться к понедельнику.')
    return [date, option(type, weekTypes, 'Ручной тип недели')]
  }))
  const original = c.baseline === undefined ? undefined : record(c.baseline)
  const baseline = original ? {
    start: original.start, end: original.end,
    ...(original.startWeight === undefined ? {} : { startWeight: number(original.startWeight, 'Стартовый вес', 20, 500) }),
    ...(original.targetWeight === undefined ? {} : { targetWeight: number(original.targetWeight, 'Целевой вес', 20, 500) }),
  } : undefined
  if (baseline && isDate(baseline.start) && isDate(baseline.end) && baseline.start <= baseline.end) {
    return { ...parsePlan(c), id, overrides, baseline: { ...baseline, start: baseline.start, end: baseline.end } }
  }
  if (baseline) throw new Error('Некорректные даты исходного плана.')
  return { ...parsePlan(c), id, overrides }
}

export function cycleWeeks(cycle: TrainingCycle): TrainingWeek[] {
  const first = dayNumber(cycle.start)
  const last = dayNumber(cycle.end)
  const weeks: TrainingWeek[] = []
  const transition = cycle.weekMode === 'start' && cycle.alignedFrom ? dayNumber(cycle.alignedFrom) : undefined
  for (let start = cycle.weekMode === 'start' && (transition === undefined || transition <= first) ? first : monday(first); start <= last;) {
    const legacy = cycle.weekMode !== 'start' || (transition !== undefined && start < transition)
    const end = legacy ? Math.min(start + 6, (transition ?? Infinity) - 1) :
      start + 6 - ((start - first) % 7)
    const date = dayString(start)
    const sequenceIndex = legacy ? weeks.length : Math.floor((start - first) / 7)
    const automatic = cycle.sequence[sequenceIndex % cycle.sequence.length] ?? 'heavy'
    const override = cycle.overrides[date]
    weeks.push({
      monday: date, start: dayString(Math.max(start, first)), end: dayString(Math.min(end, last)),
      number: weeks.length + 1, type: override ?? automatic, manual: override !== undefined,
    })
    start = end + 1
  }
  return weeks
}

export function alignFutureWeeks(cycle: TrainingCycle, today: string): TrainingCycle {
  if (cycle.weekMode === 'start' || cycle.end <= today) return cycle
  const alignedFrom = today < cycle.start ? cycle.start : dayString(monday(dayNumber(today))+7)
  if (alignedFrom > cycle.end) return cycle
  const aligned: TrainingCycle = {...cycle, weekMode:'start', alignedFrom, overrides:{}}
  const oldWeeks = cycleWeeks(cycle)
  for (const week of cycleWeeks(aligned)) {
    const old = weekOnDate(cycle,week.start,oldWeeks)
    if (old?.manual) aligned.overrides[week.monday] = old.type
  }
  return aligned
}

export function weekOnDate(cycle: TrainingCycle, date: string, weeks = cycleWeeks(cycle)) {
  return weeks.find(week => week.start <= date && date <= week.end)
}

export function cycleProgress(cycle: TrainingCycle, today: string) {
  const first = dayNumber(cycle.start)
  const last = dayNumber(cycle.end)
  const current = dayNumber(today)
  const total = last - first + 1
  const elapsed = Math.min(total, Math.max(0, current - first))
  const active = current >= first && current <= last
  return {
    total, elapsed, remaining: total - elapsed, percent: Math.floor(elapsed / total * 100),
    week: active ? weekOnDate(cycle, today)?.number : undefined,
  }
}
