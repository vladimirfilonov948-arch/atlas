import { dayNumber, dayString, isDate, monday } from './dates'
import { number, option, record, string } from './validation'

export const feelings = { good: 'Хорошее', discomfort: 'Дискомфорт или усталость', severe: 'Выраженные или необычные симптомы' } as const
export interface PeriodEntry {
  id: string
  start: string
  end?: string
  checkedOn?: string
  feeling?: keyof typeof feelings
  notes: string
}
export interface WellnessSettings {
  water: boolean
  waterRest: number
  waterTraining: number
  calories: boolean
  electrolytes: boolean
  hot: boolean
  periods: boolean
  periodLength?: number
  bleedingLength?: number
  gentleSets: number
  gentlePercent: number
  gentleRest: number
  helpDisabled: boolean
  helpSeen: string[]
  assistantManualGoals?: boolean
  assistantDetails?: boolean
}

export const wellnessDefaults: WellnessSettings = {
  water: false, waterRest: 1500, waterTraining: 2000, calories: false, electrolytes: true, hot: false,
  periods: false, gentleSets: 1, gentlePercent: 10, gentleRest: 30, helpDisabled: false, helpSeen: [],
}

function date(value: unknown) { if (!isDate(value)) throw new Error('Укажи дату.'); return value }

export function parseWellness(input: unknown): WellnessSettings {
  const row = record(input)
  const settings = { ...wellnessDefaults }
  for (const field of ['water', 'calories', 'electrolytes', 'hot', 'periods', 'helpDisabled', 'assistantManualGoals', 'assistantDetails'] as const) {
    if (row[field] === undefined) continue
    if (typeof row[field] !== 'boolean') throw new Error('Некорректный переключатель.')
    settings[field] = row[field]
  }
  if (row.waterRest !== undefined) settings.waterRest = number(row.waterRest, 'Вода в день отдыха', 100, 6000, true)
  if (row.waterTraining !== undefined) settings.waterTraining = number(row.waterTraining, 'Вода в тренировочный день', 100, 6000, true)
  if (row.periodLength !== undefined) settings.periodLength = number(row.periodLength, 'Длительность цикла', 15, 120, true)
  if (row.bleedingLength !== undefined) settings.bleedingLength = number(row.bleedingLength, 'Длительность менструации', 1, 21, true)
  if (row.gentleSets !== undefined) settings.gentleSets = number(row.gentleSets, 'Сокращение подходов', 0, 10, true)
  if (row.gentlePercent !== undefined) settings.gentlePercent = number(row.gentlePercent, 'Снижение нагрузки', 0, 50, true)
  if (row.gentleRest !== undefined) settings.gentleRest = number(row.gentleRest, 'Дополнительный отдых', 0, 600, true)
  if (Array.isArray(row.helpSeen) && row.helpSeen.length < 100) settings.helpSeen = [...new Set(row.helpSeen.map((value: unknown) => string(value, 'Раздел', 40)))]
  return settings
}

export function publicWellness(input: WellnessSettings): WellnessSettings {
  const { periodLength, bleedingLength, ...rest } = input
  return { ...rest, periods: false, gentleSets: 1, gentlePercent: 10, gentleRest: 30 }
}

export function parsePeriod(input: unknown): PeriodEntry {
  const row = record(input)
  const start = date(row.start)
  const end = row.end === undefined ? undefined : date(row.end)
  if (end && (end < start || dayNumber(end) - dayNumber(start) > 120)) throw new Error('Проверь даты начала и окончания.')
  return { id: string(row.id, 'Запись', 100), start, ...(end ? { end } : {}),
    ...(row.checkedOn ? { checkedOn: date(row.checkedOn) } : {}),
    ...(row.feeling ? { feeling: option(row.feeling, feelings, 'Самочувствие') } : {}),
    notes: string(row.notes ?? '', 'Заметки', 1000, true) }
}

export interface WaterEntry { id: string; date: string; ml: number; createdAt?:number }
export interface CaloriesEntry { date: string; kcal?: number; protein?: number; fat?: number; carbs?: number; complete: boolean }
export function parseWater(input: unknown): WaterEntry {
  const row = record(input)
  return { id: string(row.id, 'Запись воды', 100), date: date(row.date), ...(row.createdAt === undefined ? {} : {createdAt:number(row.createdAt,'Время записи',0,8.64e15,true)}), ml: number(row.ml, 'Вода, мл', 1, 10000, true) }
}
export const intakeNames = { kcal: 'Калории', protein: 'Белки', fat: 'Жиры', carbs: 'Углеводы' }
export const intakeKeys = ['kcal', 'protein', 'fat', 'carbs'] as const
export type IntakeKey = typeof intakeKeys[number]
export function macroEnergy(entry: CaloriesEntry) {
  return entry.protein === undefined || entry.fat === undefined || entry.carbs === undefined ? undefined :
    Math.round(entry.protein * 4 + entry.fat * 9 + entry.carbs * 4)
}
export function parseCalories(input: unknown): CaloriesEntry {
  const row = record(input)
  if (typeof row.complete !== 'boolean') throw new Error('Укажи завершённость дневного учёта.')
  const entry: CaloriesEntry = { date: date(row.date), complete: row.complete }
  for (const key of intakeKeys) if (row[key] !== undefined) entry[key] = number(row[key], intakeNames[key], 0, key === 'kcal' ? 30000 : 5000, key === 'kcal')
  if (!intakeKeys.some(key => entry[key] !== undefined)) throw new Error('Укажи хотя бы один показатель.')
  return entry
}

export function periodOn(entries: PeriodEntry[], settings: WellnessSettings, day: string) {
  if (!settings.periods) return
  const actual = entries.find((entry) => entry.start <= day && day <= (entry.end ?? entry.start))
  if (actual) return { kind: 'actual' as const, entry: actual }
  const ordered = [...new Set(entries.map(({ start }) => start))].sort()
  const last = ordered.at(-1)
  if (!last || day <= last) return
  const gaps = ordered.slice(1).map((start, index) => dayNumber(start) - dayNumber(ordered[index]!))
  const latest = gaps.slice(-4)
  const irregular = latest.length >= 2 && Math.max(...latest) - Math.min(...latest) > 7
  if (irregular) return
  const interval = settings.periodLength ?? (latest.length >= 2 ? Math.round(latest.reduce((sum, gap) => sum + gap, 0) / latest.length) : undefined)
  const known = entries.filter(({ end }) => end !== undefined).map(({ start, end }) => dayNumber(end!) - dayNumber(start) + 1).sort((a, b) => a - b)
  const length = settings.bleedingLength ?? (known.length ? known[Math.floor(known.length / 2)] : 1)
  if (!interval || interval < 15 || interval > 120 || !length || length >= interval) return
  const next = dayNumber(last) + interval
  if (dayNumber(day) >= next && dayNumber(day) < next + length) return { kind: 'estimate' as const }
}

export function nutritionLogSummary(rows: CaloriesEntry[], today: string, target: (day: string) => number | undefined) {
  const start = dayString(dayNumber(today) - 27)
  const days = rows.filter(({ complete, date }) => complete && date >= start && date < today)
    .flatMap(({ date, kcal }) => {
      const recommended = target(date)
      return kcal === undefined || recommended === undefined ? [] : [{ date, kcal, recommended }]
    })
  if (days.length < 7 || new Set(days.map(({ date }) => monday(dayNumber(date)))).size < 2 ||
      dayNumber(days.reduce((b, a) => a.date > b ? a.date : b, start)) -
      dayNumber(days.reduce((b, a) => a.date < b ? a.date : b, today)) < 7) return
  const actual = Math.round(days.reduce((sum, entry) => sum + entry.kcal, 0) / days.length)
  const recommended = Math.round(days.reduce((sum, entry) => sum + entry.recommended, 0) / days.length)
  return { count: days.length, actual, recommended, difference: actual - recommended }
}

export function electrolyteNote(seconds: number, hot: boolean) {
  return seconds >= 3600 || hot
    ? 'При длительном занятии, жаре или обильном потоотделении учитывай жидкость и электролиты. Натрий можно восполнить с обычной едой или подходящим напитком.'
    : 'На короткой тренировке обычно хватает воды и привычного питания. Ориентируйся на жажду и условия.'
}
