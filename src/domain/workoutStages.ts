import { parseActivityReference } from './exerciseMetadata'
import type { ActivityReference } from './exerciseMetadata'
import { number, option, record, string } from './validation'

export interface WarmupItem {
  id: string
  name: string
  kind: 'check' | 'reps' | 'timer'
  amount?: number
  reference?: ActivityReference
}
export interface CardioPlan {
  name: string
  seconds: number
  reference?: ActivityReference
  speed?: number
  incline?: number
  distance?: number
}
export interface WorkoutStages {
  warmup: WarmupItem[]
  cardio?: CardioPlan
  cooldown?: WarmupItem[]
}
export type Phase = keyof typeof phases
export const phases = { warmup: 'Разминка', strength: 'Силовая тренировка', cardio: 'Кардио', cooldown: 'Заминка' } as const

export interface GuidedFlow {
  plan: WorkoutStages
  phase: Phase
  since: number
  times: Partial<Record<Phase, number>>
  transition?: Phase
  warmupDone: string[]
  warmupRun?: { id: string; at: number }
  setRun?: { id: string; at: number; elapsed?: number }
  exerciseAt: number
  exerciseTimes: Record<string, number>
  review?: string
  cardioAt?: number
  cardioMs: number
}
const modes = { check: 'Отметка', reps: 'Повторения', timer: 'Таймер' } as const

function parseChecklist(value: unknown, label: string): WarmupItem[] {
  if (!Array.isArray(value) || value.length > 30) throw new Error(label + ': допустимо до 30 пунктов.')
  return Array.from(value, (raw: unknown): WarmupItem => {
    const row = record(raw)
    const kind = option(row.kind, modes, 'Режим выполнения')
    return { id: string(row.id, 'ID пункта', 100), name: string(row.name, label, 120), kind,
      ...(row.reference !== undefined ? { reference: parseActivityReference(row.reference) } : {}),
      ...(kind !== 'check' ? { amount: number(row.amount, modes[kind], 1, kind === 'timer' ? 3600 : 1000, true) } : {}) }
  })
}

export function parseStages(value: unknown): WorkoutStages {
  const input = record(value)
  const warmup = parseChecklist(input.warmup, 'Разминка')
  const cooldown = input.cooldown === undefined ? [] : parseChecklist(input.cooldown, 'Заминка')
  const checklist = [...warmup, ...cooldown]
  if (new Set(checklist.map(({ id }) => id)).size !== checklist.length) throw new Error('Повторяется ID пункта.')
  const stages = { warmup, ...(cooldown.length ? { cooldown } : {}) }
  if (input.cardio === undefined) return stages
  const row = record(input.cardio)
  const cardio = {
    name: string(row.name, 'Кардио', 120), seconds: number(row.seconds, 'Время кардио', 1, 36000, true),
    ...(row.reference !== undefined ? { reference: parseActivityReference(row.reference) } : {}),
    ...(row.speed !== undefined ? { speed: number(row.speed, 'Скорость', 0, 150) } : {}),
    ...(row.incline !== undefined ? { incline: number(row.incline, 'Наклон', -30, 100) } : {}),
    ...(row.distance !== undefined ? { distance: number(row.distance, 'Дистанция', 0, 500) } : {}),
  }
  return { ...stages, cardio }
}

export function workoutStages(stages: WorkoutStages | undefined, warmupSeconds: number): WorkoutStages {
  return stages ?? { warmup: warmupSeconds
    ? [{ id: 'legacy-warmup', kind: 'timer', name: 'Общая разминка', amount: warmupSeconds }] : [] }
}

export const phaseOrder: Phase[] = ['warmup', 'strength', 'cardio', 'cooldown']

export function presentPhases(plan: WorkoutStages, strength: boolean): Phase[] {
  const present = { warmup: plan.warmup.length, strength, cardio: plan.cardio, cooldown: plan.cooldown?.length }
  return phaseOrder.filter((phase) => present[phase])
}

export function newFlow(stages: WorkoutStages | undefined, warmupSeconds: number, strength: boolean): GuidedFlow {
  const plan = workoutStages(stages, warmupSeconds)
  return { plan, phase: presentPhases(plan, strength)[0] ?? 'strength',
    since: 0, times: {}, warmupDone: [], exerciseAt: 0, exerciseTimes: {}, cardioMs: 0 }
}

export function cardioTime(flow: GuidedFlow, active: number) {
  return flow.cardioMs + (flow.cardioAt === undefined ? 0 : Math.max(0, active - flow.cardioAt))
}

export function phaseTime(flow: GuidedFlow, active: number) {
  if (flow.phase === 'cardio') return cardioTime(flow, active)
  return Math.max(0, active - flow.since)
}

export function advancePhase(flow: GuidedFlow, next: Phase, active: number) {
  const { warmupRun: _warmup, setRun: _set, review: _review, cardioAt: _cardio, ...rest } = flow
  return { ...rest, cardioMs: cardioTime(flow, active), times: { ...flow.times, [flow.phase]: phaseTime(flow, active) }, transition: next }
}

export function enterPhase(flow: GuidedFlow, active: number): GuidedFlow {
  const { transition, ...rest } = flow
  return transition ? { ...rest, phase: transition, since: active, exerciseAt: active } : flow
}

export function closeFlow(flow: GuidedFlow, active: number): GuidedFlow {
  const { transition, setRun: _set, warmupRun: _warmup, cardioAt: _cardio, review: _review, ...rest } = flow
  return { ...rest, cardioMs: cardioTime(flow, active),
    times: transition ? flow.times : { ...flow.times, [flow.phase]: phaseTime(flow, active) } }
}

export function parseFlow(value: unknown): GuidedFlow {
  const row = record(value)
  const plan = parseStages(row.plan)
  const duration = (input: unknown) => number(input, 'Время этапа', 0, 8.64e15, true)
  const id = (input: unknown) => string(input, 'ID', 100)
  const phase = option(row.phase, phases, 'Этап')
  const checklist = [...plan.warmup, ...(plan.cooldown ?? [])]
  if (!Array.isArray(row.warmupDone) || row.warmupDone.length > checklist.length) throw new Error('Некорректная разминка.')
  const warmupDone = Array.from(row.warmupDone, id)
  const workoutIds = new Set(checklist.map((item) => item.id))
  if (new Set(warmupDone).size !== warmupDone.length || warmupDone.some((entry) => !workoutIds.has(entry))) {
    throw new Error('Не найдены завершённые пункты разминки.')
  }
  const timed = row.warmupRun === undefined ? undefined : record(row.warmupRun)
  if (timed && !checklist.some((item) => item.id === timed.id && item.kind === 'timer')) throw new Error('Не найден таймер разминки.')
  const set = row.setRun === undefined ? undefined : record(row.setRun)
  const transition = row.transition === undefined ? undefined : option(row.transition, phases, 'Следующий этап')
  if ((phase === 'cardio' || transition === 'cardio') && !plan.cardio) throw new Error('В плане нет кардио.')
  if ((phase === 'cooldown' || transition === 'cooldown') && !plan.cooldown?.length) throw new Error('В плане нет заминки.')
  return {
    plan, phase, since: duration(row.since), warmupDone, cardioMs: duration(row.cardioMs), exerciseAt: duration(row.exerciseAt),
    times: Object.fromEntries(Object.entries(record(row.times)).map(([key, time]) => [option(key, phases, 'Этап'), duration(time)])),
    exerciseTimes: Object.fromEntries(Object.entries(record(row.exerciseTimes)).map(([key, time]) => [id(key), duration(time)])),
    ...(transition ? { transition } : {}), ...(timed ? { warmupRun: { id: id(timed.id), at: duration(timed.at) } } : {}),
    ...(set ? { setRun: { id: id(set.id), at: duration(set.at), ...(set.elapsed !== undefined ? { elapsed: duration(set.elapsed) } : {}) } } : {}),
    ...(row.review !== undefined ? { review: id(row.review) } : {}),
    ...(row.cardioAt !== undefined ? { cardioAt: duration(row.cardioAt) } : {}),
  }
}
