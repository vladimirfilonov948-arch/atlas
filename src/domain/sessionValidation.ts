import { trainingRoles } from './programPresets'
import { isDate } from './dates'
import { parseFlow, parseStages } from './workoutStages'
import { parsePolicy } from './progression'
import type { ProgressionOrigin } from './progression'
import { parseLoad, weekTypes } from './training'
import { number, option, record, string } from './validation'
import { parseExerciseDraft, parsePrescription } from './workouts'
import type { Prescription } from './workouts'
import { maxSessionSets, techniques } from './sessions'
import type { RestTimer, SessionExercise, SessionSet, SetActual, SetDraft, SetStatus, SetTarget, WorkoutSession } from './sessions'

const kinds = { warmup: 'разминочный', work: 'рабочий' }
const statuses: Record<SetStatus, string> = { pending: 'ожидает', done: 'выполнен', skipped: 'пропущен' }

function bool(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new Error('Некорректное логическое значение.')
  return value
}

function time(value: unknown): number {
  return number(value, 'Временная метка', 0, 8.64e15, true)
}

function nullableTime(value: unknown) {
  return value === null ? null : time(value)
}

function id(value: unknown) {
  return string(value, 'Идентификатор', 100)
}

function draftText(value: unknown, label: string, max: number) {
  if (typeof value !== 'string' || value.length > max) throw new Error(`${label}: превышена допустимая длина.`)
  return value
}

function parseDraft(value: unknown): SetDraft {
  const input = record(value)
  return {
    ...(input.onlyThisSet === true ? { onlyThisSet: true } : {}),
    weight: draftText(input.weight, 'Вес', 32), reps: draftText(input.reps, 'Повторения', 32),
    rir: draftText(input.rir, 'RIR', 32), seconds: draftText(input.seconds, 'Время', 32),
    technique: input.technique === '' ? '' : option(input.technique, techniques, 'Техника'),
    pain: bool(input.pain), notes: draftText(input.notes, 'Заметки', 4000),
  }
}

function actualNumber(raw: string) {
  return /^\d+(?:[.,]\d+)?$/.test(raw.trim()) ? Number(raw.trim().replace(',', '.')) : NaN
}

function parseActual(plan: Prescription, value: unknown): SetActual {
  const entry = record(value)
  const shared = {
    pain: bool(entry.pain), notes: draftText(entry.notes, 'Заметки', 4000),
    ...(entry.technique !== undefined ? { technique: option(entry.technique, techniques, 'Техника') } : {}),
  }
  if (plan.kind === 'timed') return { ...shared, seconds: number(entry.seconds, 'Фактическое время', 0.1, 86400) }
  return {
    ...shared, reps: number(entry.reps, 'Фактические повторения', 1, 10000, true),
    ...(entry.rir !== undefined ? { rir: number(entry.rir, 'Фактический RIR', 0, 100, true) } : {}),
    ...('baseWeight' in plan ? { weight: number(entry.weight, 'Фактический вес', 0, 2000) } : {}),
  }
}

export function confirmActual(plan: Prescription, draft: SetDraft): SetActual {
  return parseActual(plan, {
    ...draft, technique: draft.technique || undefined, seconds: actualNumber(draft.seconds),
    reps: actualNumber(draft.reps), rir: draft.rir.trim() ? actualNumber(draft.rir) : undefined,
    weight: actualNumber(draft.weight),
  })
}

function parseTarget(value: unknown): SetTarget {
  const target = record(value)
  const parsed = {
    ...(target.weight !== undefined ? { weight: number(target.weight, 'Плановый вес', 0, 2000) } : {}),
    ...(target.goalReps !== undefined ? { goalReps: number(target.goalReps, 'Цель повторений', 1, 1000, true) } : {}),
    ...(target.minReps !== undefined ? { minReps: number(target.minReps, 'Минимум повторений', 1, 1000, true) } : {}),
    ...(target.maxReps !== undefined ? { maxReps: number(target.maxReps, 'Максимум повторений', 1, 1000, true) } : {}),
    ...(target.rir !== undefined ? { rir: number(target.rir, 'Целевой RIR', 0, 10, true) } : {}),
    ...(target.seconds !== undefined ? { seconds: number(target.seconds, 'Плановое время', 1, 3600, true) } : {}),
  }
  if ((parsed.minReps === undefined) !== (parsed.maxReps === undefined) ||
    (parsed.minReps ?? 0) > (parsed.maxReps ?? 0) || (parsed.goalReps !== undefined &&
      (parsed.goalReps < (parsed.minReps ?? Infinity) || parsed.goalReps > (parsed.maxReps ?? -Infinity)))) throw new Error('Некорректный диапазон повторений.')
  return parsed
}

function uniqueRows<T extends { id: string }>(values: unknown, max: number, parse: (value: unknown) => T) {
  if (!Array.isArray(values) || values.length > max) throw new Error('Некорректный список в тренировке.')
  const rows = Array.from(values, parse)
  if (new Set(rows.map((entry) => entry.id)).size !== rows.length) throw new Error('Повторяются идентификаторы.')
  return rows
}

function parseSet(value: unknown, plan: Prescription, startedAt: number, endedAt: number | null): SessionSet {
  const entry = record(value)
  const status = option(entry.status, statuses, 'Статус подхода')
  if (status === 'pending' && endedAt !== null) throw new Error('В завершённой тренировке есть открытый подход.')
  const timestamp = status === 'pending' ? undefined : number(entry.endedAt, 'Время подхода', startedAt, endedAt ?? 8.64e15, true)
  return {
    id: id(entry.id), kind: option(entry.kind, kinds, 'Вид подхода'), status,
    target: parseTarget(entry.target), draft: parseDraft(entry.draft),
    ...(status === 'done' ? { actual: parseActual(plan, entry.actual) } : {}),
    ...(timestamp !== undefined ? { endedAt: timestamp } : {}),
  }
}

function parseRest(value: unknown): RestTimer | null {
  if (value === null) return null
  const rest = record(value)
  const durationMs = number(rest.durationMs, 'Длительность отдыха', 0, 3_600_000, true)
  return {
    durationMs, deadline: nullableTime(rest.deadline),
    remainingMs: number(rest.remainingMs, 'Остаток отдыха', 0, durationMs, true),
    resumeWithSession: bool(rest.resumeWithSession),
    ...(rest.setId !== undefined ? { setId: id(rest.setId) } : {}),
  }
}

function parseOrigin(value: unknown, plan: Prescription): ProgressionOrigin {
  const origin = record(value)
  const required = uniqueRows(origin.required, 50, (row) => {
    const entry = record(row)
    return { id: id(entry.id), target: parseTarget(entry.target) }
  })
  if (!required.length || required.some(({ target }) => plan.kind === 'timed'
    ? target.seconds === undefined || target.minReps !== undefined : target.minReps === undefined || target.rir === undefined)) {
    throw new Error('Некорректный снимок обязательных подходов.')
  }
  return {
    positionId: id(origin.positionId), policy: parsePolicy(origin.policy), required,
    ...(origin.generation !== undefined ? { generation: id(origin.generation) } : {}),
    ...(origin.programBasis !== undefined ? { programBasis: string(origin.programBasis, 'Параметры позиции программы', 6000) } : {}),
  }
}

export function parseWorkoutSession(value: unknown): WorkoutSession {
  const input = record(value)
  const startedAt = time(input.startedAt)
  const endedAt = nullableTime(input.endedAt)
  const pausedAt = nullableTime(input.pausedAt)
  if ((endedAt !== null && (endedAt < startedAt || pausedAt !== null || input.rest !== null || input.activeKey !== undefined)) ||
    (endedAt === null && input.activeKey !== 'current') ||
    (pausedAt !== null && pausedAt < startedAt)) throw new Error('Несогласованное состояние тренировки.')

  const exercises = uniqueRows(input.exercises, 100, (raw): SessionExercise => {
    const entry = record(raw)
    const { name, equipment, primaryMuscles, secondaryMuscles, prescription: base } = parseExerciseDraft({
      ...entry, notes: '', prescription: entry.base,
    }, true)
    const adjusted = parsePrescription(entry.adjusted)
    if (base.kind !== adjusted.kind || ('unit' in base &&
      (!('unit' in adjusted) || base.unit !== adjusted.unit || base.weightBasis !== adjusted.weightBasis))) {
      throw new Error('Изменился способ учёта нагрузки.')
    }
    return {
      id: id(entry.id), exerciseId: id(entry.exerciseId), name, primaryMuscles, secondaryMuscles, base, adjusted,
      ...(equipment ? { equipment } : {}),
      ...(entry.role === undefined ? {} : { role: option(entry.role, trainingRoles, 'Роль упражнения') }),
      ...(entry.beforeGentle === undefined ? {} : {beforeGentle: (() => {
        const saved = record(entry.beforeGentle)
        if (!Array.isArray(saved.removed) || saved.removed.length > maxSessionSets) throw new Error('Некорректная разгрузка.')
        return {rest:number(saved.rest,'Отдых',0,3600,true), removed:saved.removed.map(id),
          sets:uniqueRows(saved.sets,maxSessionSets,s => parseSet(s,adjusted,startedAt,null)),
          ...(saved.weight === undefined ? {} : {weight:number(saved.weight,'Вес',0,2000)})}
      })()}),
      ...(entry.workingWeight !== undefined && 'unit' in adjusted ? { workingWeight: number(entry.workingWeight, 'Текущий вес', 0, 2000) } : {}),
      ...(entry.nextGoalToken !== undefined ? { nextGoalToken: id(entry.nextGoalToken) } : {}),
      ...(entry.starterPositionId !== undefined && 'unit' in base ? { starterPositionId: id(entry.starterPositionId) } : {}),
      ...(entry.finishedEarly === true ? { finishedEarly: true as const } : {}),
      ...(entry.origin !== undefined ? { origin: parseOrigin(entry.origin, base) } : {}),
      skipped: bool(entry.skipped), sets: uniqueRows(entry.sets, maxSessionSets, (set) => parseSet(set, adjusted, startedAt, endedAt)),
    }
  })
  const ids = exercises.flatMap((exercise) => exercise.sets.map((set) => set.id))
  if (ids.length !== new Set(ids).size) throw new Error('Повторяются идентификаторы подходов.')
  const selectedId = input.selectedId === null ? null : id(input.selectedId)
  if (selectedId === null ? exercises.length !== 0 : !exercises.some((exercise) => exercise.id === selectedId)) {
    throw new Error('Выбранное упражнение отсутствует.')
  }
  const rest = parseRest(input.rest)
  if (rest?.setId && !exercises.some((exercise) => exercise.sets.some((set) => set.id === rest.setId))) {
    throw new Error('Подход для таймера отсутствует.')
  }
  if (pausedAt !== null && rest && rest.deadline !== null) throw new Error('Таймер запущен при паузе тренировки.')
  const date = input.date
  if (date !== undefined && !isDate(date)) throw new Error('Некорректная дата тренировки.')
  const flow = input.flow === undefined ? undefined : parseFlow(input.flow)
  if ((flow?.setRun && !ids.includes(flow.setRun.id)) ||
    (flow?.review && !exercises.some(({ id }) => id === flow.review))) throw new Error('Активный подход или упражнение отсутствует.')
  const week = input.week === undefined ? undefined : record(input.week)
  return {
    id: id(input.id), revision: number(input.revision, 'Ревизия тренировки', 0, Number.MAX_SAFE_INTEGER, true),
    ...(endedAt === null ? { activeKey: 'current' } : {}),
    templateId: id(input.templateId), name: string(input.name, 'Название', 120),
    templateNotes: string(input.templateNotes, 'Заметки шаблона', 4000, true),
    ...(date ? { date } : {}), startedAt, endedAt, pausedAt, pausedMs: time(input.pausedMs), early: bool(input.early),
    ...(week ? { week: {
      cycleId: id(week.cycleId), cycleName: string(week.cycleName, 'Название цикла', 120),
      number: number(week.number, 'Номер недели', 1, 525, true),
      type: option(week.type, weekTypes, 'Тип недели'), factors: parseLoad(week.factors),
    } } : {}),
    ...(input.initialStages !== undefined ? { initialStages: parseStages(input.initialStages) } : {}),
    ...(input.plannedSeconds !== undefined ? { plannedSeconds: number(input.plannedSeconds, 'Плановое время занятия', 60, 86400, true) } : {}),
    ...(input.manualDurationSeconds !== undefined ? { manualDurationSeconds: number(input.manualDurationSeconds, 'Уточнённое время занятия', 0, 86400, true) } : {}),
    ...(input.gentle === true ? { gentle: true } : {}),
    ...(input.carryChanges === false ? { carryChanges: false } : {}),
    ...(flow ? { flow } : {}), exercises, selectedId, rest, notes: draftText(input.notes, 'Заметки', 4000),
  }
}

// Legacy snapshots had no classification. Only use an exact, unique exercise ID.
export function restoreSessionMuscles(value: unknown, unique: ReadonlyMap<string, Pick<SessionExercise, 'primaryMuscles' | 'secondaryMuscles'>>): unknown {
  if (!value || typeof value !== 'object') return value
  const row = value as Record<string, unknown>
  if (!Array.isArray(row.exercises)) return value
  let changed = false
  const exercises = row.exercises.map((entry: unknown) => {
    if (!entry || typeof entry !== 'object') return entry
    const exercise = entry as Record<string, unknown>
    if (exercise.primaryMuscles !== undefined && exercise.secondaryMuscles !== undefined) return entry
    const source = typeof exercise.exerciseId === 'string' ? unique.get(exercise.exerciseId) : undefined
    const primary = Array.isArray(exercise.primaryMuscles) ? exercise.primaryMuscles as unknown[] : []
    const secondary = Array.isArray(exercise.secondaryMuscles) ? exercise.secondaryMuscles as unknown[] : []
    changed = true
    return { ...exercise,
      primaryMuscles: exercise.primaryMuscles !== undefined ? exercise.primaryMuscles : (source?.primaryMuscles.filter((muscle) => !secondary.includes(muscle)) ?? []),
      secondaryMuscles: exercise.secondaryMuscles !== undefined ? exercise.secondaryMuscles : (source?.secondaryMuscles.filter((muscle) => !primary.includes(muscle)) ?? []),
    }
  })
  return changed ? { ...row, exercises } : value
}
