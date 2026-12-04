import { loadFromWorkGoals } from '../../domain/progression'
import type { ProgressionLoad } from '../../domain/progression'
import { weightUnits } from '../../domain/workouts'
import type { Prescription } from '../../domain/workouts'
import { Field, formText } from '../formFields'
import { weightLabel } from '../sessions/sessionLabels'

export function loadLabel(load: ProgressionLoad, plan?: Prescription) {
  const unit = load.unit ? `${weightUnits[load.unit]}${load.weightBasis === 'perDumbbell' ? ' на гантель' : ''}` : ''
  const weights = load.workGoals?.flatMap(goal => goal.weight === undefined ? [] : [goal.weight])
  const seconds = load.workGoals?.flatMap(goal => goal.seconds === undefined ? [] : [goal.seconds])
  const reps = load.reps ?? load.workGoals?.flatMap(goal => goal.reps === undefined ? [] : [goal.reps])
  const decimal = (weight: number) => weight.toLocaleString('ru-RU', { maximumFractionDigits: 9 })
  const weightText = load.weight !== undefined ? decimal(load.weight) : weights?.map(decimal).join('/')
  const weightUnit = plan ? weightLabel(plan) : unit
  return [
    weightText && (weightUnit ? `${weightText} ${weightUnit}` : weightText),
    load.seconds !== undefined ? `${load.seconds} с` : seconds?.length ? `${seconds.join('/')} с` : undefined,
    reps?.length && `${reps.join('/')} повт.`,
  ].filter(Boolean).join(' · ')
}

export function readRepGoals(raw: string, count: number) {
  const tokens = raw.trim().split(/[\s/]+/)
  if (tokens.some((token) => !/^\d+$/.test(token))) throw new Error('Введите повторения через косую черту.')
  return tokens.length === 1 ? Array.from({ length: count }, () => Number(tokens[0])) : tokens.map(Number)
}

export function readLoad(data: FormData, plan: Prescription): ProgressionLoad {
  const numbers = (name: string, integer: boolean) => {
    const parts = formText(data, name).trim().split(/[\s/]+/)
    if (parts.some(text => !(integer ? /^\d+$/ : /^\d+(?:[.,]\d+)?$/).test(text))) throw new Error('Введите число или цели через косую черту.')
    if (parts.length !== 1 && parts.length !== plan.workSets) throw new Error('Нужна цель для каждого рабочего подхода.')
    return parts.map(text => Number(text.replace(',', '.')))
  }
  if (plan.kind === 'timed') {
    const seconds = numbers('progressSeconds', true)
    return seconds.length === 1 && !plan.workGoals ? { seconds: seconds[0]! } : loadFromWorkGoals(plan,
      Array.from({ length: plan.workSets }, (_, index) => ({ seconds: seconds[index] ?? seconds[0]! })))
  }
  const reps = readRepGoals(formText(data, 'progressReps'), plan.workSets)
  if (reps.length !== plan.workSets) throw new Error('Нужна цель повторений для каждого рабочего подхода.')
  const weights = 'baseWeight' in plan ? numbers('progressWeight', false) : []
  if (!plan.workGoals && weights.length <= 1) return { reps, ...(weights.length ? { weight: weights[0]! } : {}) }
  return loadFromWorkGoals(plan, reps.map((reps, index) => ({ reps, ...(weights.length ? { weight: weights[index] ?? weights[0]! } : {}) })))
}

export function LoadFields({ plan, initial }: { plan: Prescription; initial: ProgressionLoad }) {
  return <div className="atlas-fields">
    {'baseWeight' in plan && <Field label={`Базовый вес, ${weightLabel(plan)}`}>
      <input name="progressWeight" inputMode="text" defaultValue={initial.weight ?? initial.workGoals?.map(goal => goal.weight).join('/')} required />
    </Field>}
    {plan.kind === 'timed' ? <Field label="Базовая длительность, с">
      <input name="progressSeconds" inputMode="text" defaultValue={initial.seconds ?? initial.workGoals?.map(goal => goal.seconds).join('/')} required />
    </Field> : <Field label="Цели повторений по подходам">
      <input name="progressReps" inputMode="text" defaultValue={initial.reps?.join('/')} maxLength={250} required />
    </Field>}
  </div>
}
