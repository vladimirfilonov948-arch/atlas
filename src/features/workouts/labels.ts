import { loadKinds, progressionModes, weightBases, weightUnits } from '../../domain/workouts'
import type { Prescription } from '../../domain/workouts'

const decimal = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 6 })

export function prescriptionLabel(plan: Prescription) {
  if (plan.kind === 'timed') return `${plan.workSets} × ${plan.durationSeconds} с`
  const reps = plan.minReps === plan.maxReps ? plan.minReps : `${plan.minReps}–${plan.maxReps}`
  const weight = 'baseWeight' in plan
    ? ` · ${decimal.format(plan.baseWeight)} ${weightUnits[plan.unit]}${plan.weightBasis === 'perDumbbell' ? ' на гантель' : ''}`
    : ''
  return `${plan.workSets} × ${reps}${weight}`
}

export function prescriptionDetails(plan: Prescription) {
  const rows = [
    loadKinds[plan.kind], prescriptionLabel(plan),
    `Разминочных подходов: ${plan.warmupSets}${plan.warmupSetSeconds ? ` × ${plan.warmupSetSeconds} с` : ''}`,
    `Отдых: ${plan.restSeconds} с`, `Прогрессия: ${progressionModes[plan.progression].toLowerCase()}`,
  ]
  if (plan.kind === 'timed') {
    if (plan.durationStep !== undefined) rows.push(`Шаг времени: ${plan.durationStep} с`)
    return rows
  }
  rows.push(`Темп: ${decimal.format(plan.secondsPerRep)} с/повт.`, `RIR: ${plan.rir}`)
  if ('weightStep' in plan) {
    rows.push(weightBases[plan.weightBasis], `Шаг веса: ${decimal.format(plan.weightStep)} ${weightUnits[plan.unit]}`)
  }
  return rows
}

export function durationLabel(minSeconds: number, maxSeconds: number) {
  const min = Math.round(minSeconds / 60)
  const max = Math.round(maxSeconds / 60)
  if (max === 0 && maxSeconds > 0) return '< 1 мин'
  return min === max ? `≈ ${min} мин` : `≈ ${min}–${max} мин`
}
