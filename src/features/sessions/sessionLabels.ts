import { formatDay } from '../../domain/dates'
import type { SessionExercise, SetActual, SetTarget } from '../../domain/sessions'
import { techniques } from '../../domain/sessions'
import { weightUnits } from '../../domain/workouts'
import { programs } from '../../domain/starterPrograms'
import type { Prescription } from '../../domain/workouts'

const decimal = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 })
const dateTime = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' })

export function sessionDate(timestamp: number, date?: string) { return date ? formatDay(date) + ' ' + date.slice(0, 4) : dateTime.format(timestamp) }

export function assistantWorkoutName(name: string, templateId: string) {
  const program = programs.find(({ id }) => templateId.startsWith(`starter:${id}:`))
  const prefix = program && program.name + ' · '
  return prefix && name.startsWith(prefix) ? name.slice(prefix.length) : name
}

export function timeLabel(ms: number) {
  const seconds = Math.ceil(ms / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export function workoutClock(ms: number) {
  const seconds = Math.ceil(ms / 1000)
  if (seconds < 3600) return timeLabel(ms)
  const hours = Math.floor(seconds / 3600)
  const rest = timeLabel((seconds % 3600) * 1000).padStart(5, '0')
  return hours + ':' + rest
}

export function weightLabel(plan: Prescription) {
  if (!('unit' in plan)) return ''
  return `${weightUnits[plan.unit]}${plan.weightBasis === 'perDumbbell' ? ' на гантель' : plan.kind === 'assisted' ? ' противовеса' : ''}`
}

export function targetLabel(plan: Prescription, target: SetTarget, includeWeight = true) {
  const weight = !includeWeight || target.weight === undefined ? '' : `${decimal.format(target.weight)} ${weightLabel(plan)}`
  const reps = target.minReps === undefined ? '' : target.minReps === target.maxReps
    ? `${target.minReps} повт.` : `${target.minReps}–${target.maxReps} повт.`
  return [weight, reps, target.goalReps !== undefined && `цель ${target.goalReps}`, target.seconds !== undefined && `${target.seconds} с`,
    target.rir !== undefined && `RIR ${target.rir}`].filter(Boolean).join(' · ')
}

export function actualLabel(plan: Prescription, actual: SetActual) {
  return [
    actual.weight !== undefined && `${decimal.format(actual.weight)} ${weightLabel(plan)}`,
    actual.reps !== undefined && `${actual.reps} повт.`,
    actual.rir !== undefined && `RIR ${actual.rir}`,
    actual.seconds !== undefined && `${decimal.format(actual.seconds)} с`,
    actual.technique && techniques[actual.technique],
    actual.pain && 'Боль или дискомфорт',
  ].filter(Boolean).join(' · ')
}

export function volumeLabel(exercise: SessionExercise, amount: number) {
  const plan = exercise.base
  if (!('unit' in plan)) return '—'
  return `${decimal.format(amount)} ${weightUnits[plan.unit]}·повт.${plan.weightBasis === 'perDumbbell' ? ' на одну гантель' : ''}`
}
