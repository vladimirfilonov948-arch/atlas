import type { TrainingCycle } from './training'
import type { WorkoutSession } from './sessions'
import { sessionStats, workoutDate } from './sessions'
import type { Exercise, Prescription, WorkoutTemplate } from './workouts'
import { parseExerciseDraft, parsePrescription } from './workouts'
import { catalogById } from './exerciseCatalog'
import type { CardioPlan, WarmupItem } from './workoutStages'
import { parseStages, presentPhases, workoutStages } from './workoutStages'
import { dayNumber, dayString, isDate, monday } from './dates'
import { number, option, record, string } from './validation'

export const scheduleModes = { automatic: 'По частоте', weekdays: 'По дням недели', interval: 'Через заданное число дней' } as const
export const plannedStatuses = {
  planned: 'Запланирована', active: 'Выполняется', completed: 'Выполнена', skipped: 'Пропущена', cancelled: 'Отменена',
} as const

export interface CycleSchedule {
  first: string
  templates: string[]
  mode: keyof typeof scheduleModes
  rotation?: 'upper-lower'
  weekdays?: number[]
  interval?: number
}

export interface PlannedWorkout {
  id: string
  cycleId?: string
  date: string
  templateId: string
  status: keyof typeof plannedStatuses
  source: 'automatic' | 'manual'
  manual: boolean
  sessionId?: string
  positions?: string[]
  extras?: string[]
  overrides?: PlannedOverrides
  hidden?: boolean
  trialWeights?: { sourceId: string; positions: { id: string; weight: number }[] }
}

export interface PlannedOverrides {
  order?: string[]
  prescriptions?: { key: string; exerciseId: string; value: Prescription; reps?: number[]; fixedTarget?: true; carryWorkSets?: true;
    oracle?: { sessionId: string; revision: number; basis: string } }[]
  warmup?: WarmupItem[]
  cardio?: CardioPlan | null
  cooldown?: WarmupItem[]
}

export type PlannedInput = Pick<PlannedWorkout, 'date' | 'cycleId' | 'templateId' | 'positions' | 'extras' | 'overrides'>

export const plannedPositionKey = (id: string) => 'position:' + id
export const plannedExtraKey = (id: string) => 'exercise:' + id

function parseOverrides(value: unknown): PlannedOverrides | undefined {
  const row = record(value)
  const key = (input: unknown) => {
    const result = string(input, 'Позиция занятия', 109)
    if (!/^(position|exercise):.+$/.test(result)) throw new Error('Некорректная позиция занятия.')
    return result
  }
  function unique<T>(input: unknown, parse: (entry: unknown) => T, identify: (entry: T) => string) {
    if (!Array.isArray(input) || input.length > 100) throw new Error('Некорректный состав занятия.')
    const entries = Array.from(input, parse)
    if (new Set(entries.map(identify)).size !== entries.length) throw new Error('Позиция занятия повторяется.')
    return entries
  }
  const stages = parseStages({ warmup: row.warmup === undefined ? [] : row.warmup, cooldown: row.cooldown,
    cardio: row.cardio === null ? undefined : row.cardio })
  const prescriptions = row.prescriptions === undefined ? [] : unique(row.prescriptions, (raw) => {
    const entry = record(raw)
    const value = parsePrescription(entry.value)
    if (entry.reps !== undefined && (value.kind === 'timed' || !Array.isArray(entry.reps) ||
      entry.reps.length !== value.workSets || Array.from(entry.reps).some((rep) =>
        !Number.isInteger(rep) || rep < value.minReps || rep > value.maxReps))) {
      throw new Error('Проверьте цели повторений для рабочих подходов.')
    }
    const oracle = entry.oracle === undefined ? undefined : record(entry.oracle)
    return { key: key(entry.key), exerciseId: string(entry.exerciseId, 'Упражнение', 100), value,
      ...(Array.isArray(entry.reps) ? { reps: [...entry.reps] as number[] } : {}),
      ...(entry.fixedTarget === true && !oracle ? { fixedTarget: true as const } : {}),
      ...(entry.carryWorkSets === true ? { carryWorkSets: true as const } : {}),
      ...(oracle ? { oracle: { sessionId: string(oracle.sessionId, 'Исходная тренировка', 100),
        revision: number(oracle.revision, 'Ревизия тренировки', 0, Number.MAX_SAFE_INTEGER, true),
        basis: string(oracle.basis, 'Параметры позиции', 6000) } } : {}) }
  }, (entry) => entry.key)
  const overrides: PlannedOverrides = {
    ...(row.order !== undefined ? { order: unique(row.order, key, (id) => id) } : {}),
    ...(prescriptions.length ? { prescriptions } : {}),
    ...(row.warmup !== undefined ? { warmup: stages.warmup } : {}),
    ...(row.cooldown !== undefined ? { cooldown: stages.cooldown ?? [] } : {}),
    ...(row.cardio !== undefined ? { cardio: stages.cardio ?? null } : {}),
  }
  return Object.keys(overrides).length ? overrides : undefined
}

export function plannedStages(template: WorkoutTemplate, overrides?: PlannedOverrides) {
  const inherited = workoutStages(template.stages, template.warmupSeconds)
  if (!overrides) return inherited
  return parseStages({
    warmup: overrides.warmup ?? inherited.warmup,
    cardio: overrides.cardio === null ? undefined : overrides.cardio ?? inherited.cardio,
    cooldown: overrides.cooldown ?? inherited.cooldown,
  })
}

export function plannedCatalogExercise(id: string, prescription?: Prescription): Exercise | undefined {
  const source = catalogById.get(id)
  if (source?.stage !== 'strength' || !prescription || source.kind !== prescription.kind) return
  const draft = parseExerciseDraft({ ...source, prescription })
  return { ...draft, id, archived: false }
}

// Only for composing a preview. An unassigned weight stays hidden until explicit input.
export function includePendingPositions(template: WorkoutTemplate): WorkoutTemplate {
  if (!template.pendingWeights?.length) return template
  const items = [...template.items]
  for (const { order, prescription, ...row } of [...template.pendingWeights].sort((a, b) => a.order - b.order)) {
    items.splice(order, 0, { ...row, prescription: parsePrescription({ ...prescription, baseWeight: 0 }) })
  }
  return { ...template, items }
}

export function plannedComposition(template: WorkoutTemplate, plan?: PlannedInput) {
  const byPosition = new Map(template.items.map((item) => [item.id, item]))
  const items = (plan?.positions ?? template.items.map(({ id }) => id)).flatMap((id) => {
    const item = byPosition.get(id)
    return item ? [{ key: plannedPositionKey(id), position: item, exerciseId: item.exerciseId }] : []
  })
  const rows: { key: string; exerciseId: string; position?: WorkoutTemplate['items'][number] }[] = [
    ...items, ...(plan?.extras ?? []).map((exerciseId) => ({ key: plannedExtraKey(exerciseId), exerciseId })),
  ]
  const byKey = new Map(rows.map((row) => [row.key, row]))
  const order = plan?.overrides?.order ?? []
  const ordered = new Set(order)
  return [...order.flatMap((id) => byKey.get(id) ?? []), ...rows.filter((row) => !ordered.has(row.key))]
}

export function parseSchedule(value: unknown): CycleSchedule {
  const row = record(value)
  const mode = option(row.mode, scheduleModes, 'Способ распределения')
  if (!isDate(row.first)) throw new Error('Укажите дату первой тренировки.')
  const rotation = row.rotation === undefined ? undefined : option(row.rotation, { 'upper-lower': true }, 'Последовательность')
  if (!Array.isArray(row.templates) || (!row.templates.length && !rotation) || row.templates.length > 24) {
    throw new Error('Выберите от 1 до 24 шаблонов.')
  }
  const templates = Array.from(row.templates, (id: unknown) => string(id, 'Шаблон', 100))
  const base = { first: row.first, templates, mode, ...(rotation ? { rotation } : {}) }
  if (mode === 'weekdays') {
    if (!Array.isArray(row.weekdays) || !row.weekdays.length || row.weekdays.length > 7) throw new Error('Выберите дни недели.')
    const weekdays = [...new Set(Array.from(row.weekdays, (day: unknown) => number(day, 'День недели', 0, 6, true)))]
    return { ...base, weekdays }
  }
  if (mode === 'interval') return { ...base, interval: number(row.interval, 'Интервал', 1, 365, true) }
  return base
}

export function parsePlanned(value: unknown): PlannedWorkout {
  const row = record(value)
  if (!isDate(row.date)) throw new Error('Укажите дату тренировки.')
  const status = option(row.status, plannedStatuses, 'Статус тренировки')
  if ((status === 'completed' || status === 'active') !== (row.sessionId !== undefined)) throw new Error('Неверная связь с результатом.')
  if (typeof row.manual !== 'boolean') throw new Error('Неверная отметка о ручной правке.')
  function ids(value: unknown) {
    if (!Array.isArray(value) || value.length > 100) throw new Error('Некорректный состав занятия.')
    const entries = Array.from(value, (entry: unknown) => string(entry, 'Позиция занятия', 100))
    if (new Set(entries).size !== entries.length) throw new Error('Позиция занятия повторяется.')
    return entries
  }
  const overrides = row.overrides === undefined ? undefined : parseOverrides(row.overrides)
  const positions = row.positions === undefined ? undefined : ids(row.positions)
  const extras = row.extras === undefined ? undefined : ids(row.extras)
  const trial = row.trialWeights === undefined ? undefined : record(row.trialWeights)
  const trialPositions = trial && Array.isArray(trial.positions) ? Array.from(trial.positions, (input: unknown) => {
    const position = record(input)
    return { id: string(position.id, 'Позиция', 100), weight: number(position.weight, 'Вес', 0, 2000) }
  }) : undefined
  if (trial && (!trialPositions?.length || trialPositions.length > 100 ||
    new Set(trialPositions.map(({ id }) => id)).size !== trialPositions.length)) throw new Error('Некорректные цели следующего занятия.')
  return {
    ...(trial && trialPositions ? { trialWeights: { sourceId: string(trial.sourceId, 'Источник', 100), positions: trialPositions } } : {}),
    id: string(row.id, 'ID занятия', 180), date: row.date, status,
    templateId: string(row.templateId, 'Шаблон', 100),
    source: option(row.source, { automatic: true, manual: true }, 'Источник'), manual: row.manual,
    ...(row.cycleId !== undefined ? { cycleId: string(row.cycleId, 'Цикл', 100) } : {}),
    ...(row.sessionId !== undefined ? { sessionId: string(row.sessionId, 'Результат', 100) } : {}),
    ...(positions !== undefined ? { positions } : {}),
    ...(overrides ? { overrides } : {}),
    ...(extras?.length ? { extras } : {}),
    ...(row.hidden === true ? { hidden: true } : {}),
  }
}

export function canRun(template: WorkoutTemplate) {
  return !!template.pendingWeights?.length || presentPhases(workoutStages(template.stages, template.warmupSeconds), !!template.items.length).length > 0
}

type CycleRange = Pick<TrainingCycle, 'id' | 'start' | 'end' | 'frequency'>
export const rotationLabels = { upper: 'Верх тела', lower: 'Низ тела' } as const

export function scheduleSlots(cycle: CycleRange, settings: CycleSchedule, today: string, templates: WorkoutTemplate[] = []) {
  const first = dayNumber(settings.first)
  const end = dayNumber(cycle.end)
  const earliest = Math.max(dayNumber(cycle.start), dayNumber(today))
  const rows: { id: string; date: string; templateId?: string; category?: WorkoutTemplate['category'] }[] = []
  const byCategory = settings.rotation ? {
    upper: templates.find((item) => item.category === 'upper' && canRun(item)),
    lower: templates.find((item) => item.category === 'lower' && canRun(item)),
  } : undefined
  let index = 0
  const daySlots = new Map<string, number>()
  function add(day: number) {
    const occurrence = index++
    if (day < earliest) return
    const category = byCategory ? (occurrence % 2 ? 'lower' : 'upper') : undefined
    const templateId = category ? byCategory?.[category]?.id : settings.templates[occurrence % settings.templates.length]
    const date = dayString(day)
    const ordinal = daySlots.get(date) ?? 0
    daySlots.set(date, ordinal + 1)
    rows.push({ id: `auto:${cycle.id}:${date}${ordinal ? ':' + ordinal : ''}`, date,
      ...(templateId ? { templateId } : {}), ...(category ? { category } : {}) })
  }
  if (settings.mode === 'weekdays') {
    for (let day = first; day <= end; day++) {
      if (settings.weekdays?.includes(day - monday(day))) add(day)
    }
  } else {
    for (let occurrence = 0; ; occurrence++) {
      const offset = settings.mode === 'interval' ? occurrence * (settings.interval ?? 1) : Math.floor(occurrence * 7 / cycle.frequency)
      if (first + offset > end) break
      add(first + offset)
    }
  }
  return rows
}

export function generateSchedule(cycle: CycleRange, settings: CycleSchedule, today: string, templates?: WorkoutTemplate[]): PlannedWorkout[] {
  return scheduleSlots(cycle, settings, today, templates).flatMap(({ id, date, templateId }) => templateId
    ? [{ id, cycleId: cycle.id, date, templateId, status: 'planned', source: 'automatic', manual: false }] : [])
}

export function suggestedWorkout(cycle: TrainingCycle, session: WorkoutSession, rows: PlannedWorkout[], templates: WorkoutTemplate[], today: string) {
  const later = dayString(dayNumber(workoutDate(session)) + 1)
  const earliest = later < today ? today : later
  const existing = rows.filter((row) => row.cycleId === cycle.id && row.status === 'planned' && !row.hidden &&
    row.date >= today && row.date >= workoutDate(session) && row.date <= cycle.end).sort((a, b) => a.date.localeCompare(b.date))[0]
  if (cycle.schedule) {
    const occupied = new Set(rows.filter((row) => row.cycleId === cycle.id).map((row) => row.id))
    const reserved = new Set(rows.filter((row) => row.cycleId === cycle.id && row.manual && !row.hidden).map((row) => row.date))
    const slot = scheduleSlots(cycle, cycle.schedule, earliest, templates).find((row) => !occupied.has(row.id) && !reserved.has(row.date))
    if (existing && (!slot || existing.date <= slot.date)) return { date: existing.date, templateId: existing.templateId, plan: existing }
    return slot
  }
  if (existing) return { date: existing.date, templateId: existing.templateId, plan: existing }
  const occupied = new Set(rows.filter((row) => row.cycleId === cycle.id).map((row) => row.date))
  let date = dayString(Math.max(dayNumber(earliest), dayNumber(workoutDate(session)) + Math.max(1, Math.floor(7 / cycle.frequency))))
  while (occupied.has(date) && date <= cycle.end) date = dayString(dayNumber(date) + 1)
  if (date > cycle.end || date < cycle.start) return
  const templateId = templates.find((item) => item.id === session.templateId && canRun(item))?.id
  return { date, ...(templateId ? { templateId } : {}) }
}

export function cycleWorkoutProgress(cycleId: string, plans: PlannedWorkout[], sessions: WorkoutSession[]) {
  const rows = plans.filter((row) => row.cycleId === cycleId && !row.hidden)
  const linked = new Set(rows.flatMap((row) => row.sessionId ? [row.sessionId] : []))
  const completed = rows.filter((row) => row.status === 'completed').length
  const waiting = rows.filter((row) => row.status === 'planned').length
  const active = rows.filter((row) => row.status === 'active').length
  const skipped = rows.filter((row) => row.status === 'skipped').length
  const cancelled = rows.filter((row) => row.status === 'cancelled').length
  const unscheduled = sessions.filter((session) => session.week?.cycleId === cycleId && session.endedAt !== null && !linked.has(session.id)).length
  const { work, warmup } = sessions.filter((session) => session.endedAt !== null && (linked.has(session.id) || session.week?.cycleId === cycleId))
    .reduce((count, session) => {
      const stats = sessionStats(session)
      return { work: count.work + stats.work, warmup: count.warmup + stats.warmup }
    }, { work: 0, warmup: 0 })
  return { completed, waiting, active, skipped, cancelled, total: rows.length, unscheduled, sets: work + warmup, work, warmup,
    percent: rows.length ? Math.floor(completed * 100 / rows.length) : 0 }
}

export function nextPlanned(rows: PlannedWorkout[], cycleId: string | undefined, after: string) {
  return rows.filter((row) => row.status === 'planned' && (!cycleId || row.cycleId === cycleId) && row.date > after)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))[0]
}
