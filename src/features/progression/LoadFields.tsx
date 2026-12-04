import type { ProgressionLoad } from '../../domain/progression'
import { weightUnits } from '../../domain/workouts'
import type { Prescription } from '../../domain/workouts'
import { Field, formText } from '../formFields'
import { weightLabel } from '../sessions/sessionLabels'

export function loadLabel(load: ProgressionLoad, plan?: Prescription) {
  const unit = load.unit ? `${weightUnits[load.unit]}${load.weightBasis === 'perDumbbell' ? ' на гантель' : ''}` : ''
  return [
    load.weight !== undefined && `${load.weight.toLocaleString('ru-RU', { maximumFractionDigits: 9 })}${plan ? ` ${weightLabel(plan)}` : unit ? ` ${unit}` : ''}`,
    load.seconds !== undefined && `${load.seconds} с`,
    load.reps?.length && `${load.reps.join('/')} повт.`,
  ].filter(Boolean).join(' · ')
}

export function readRepGoals(raw: string, count: number) {
  const tokens = raw.trim().split(/[\s/]+/)
  if (tokens.some((token) => !/^\d+$/.test(token))) throw new Error('Введите повторения через косую черту.')
  return tokens.length === 1 ? Array.from({ length: count }, () => Number(tokens[0])) : tokens.map(Number)
}

export function readLoad(data: FormData, plan: Prescription): ProgressionLoad {
  const decimal = (name: string) => {
    const text = formText(data, name).trim()
    if (!/^\d+(?:[.,]\d+)?$/.test(text)) throw new Error('Введите число для нагрузки.')
    return Number(text.replace(',', '.'))
  }
  if (plan.kind === 'timed') return { seconds: decimal('progressSeconds') }
  const reps = readRepGoals(formText(data, 'progressReps'), plan.workSets)
  return { reps, ...('baseWeight' in plan ? { weight: decimal('progressWeight') } : {}) }
}

export function LoadFields({ plan, initial }: { plan: Prescription; initial: ProgressionLoad }) {
  return <div className="atlas-fields">
    {'baseWeight' in plan && <Field label={`Базовый вес, ${weightLabel(plan)}`}>
      <input name="progressWeight" inputMode="decimal" defaultValue={initial.weight} required />
    </Field>}
    {plan.kind === 'timed' ? <Field label="Базовая длительность, с">
      <input name="progressSeconds" type="number" min={1} max={3600} defaultValue={initial.seconds} required />
    </Field> : <Field label="Цели повторений по подходам">
      <input name="progressReps" inputMode="text" defaultValue={initial.reps?.join('/')} maxLength={250} required />
    </Field>}
  </div>
}
