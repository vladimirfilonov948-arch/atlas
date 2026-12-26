import { SetTargets } from '../workouts/SetTargets'
import { useRef, useState } from 'react'
import { CheckCircle2, ChevronRight, Minus, Plus } from 'lucide-react'
import { ExerciseDialog } from '../../components/ExerciseDialog'
import { atlasRepository } from '../../data/repository'
import { formatDay } from '../../domain/dates'
import { trainingRoles } from '../../domain/programPresets'
import type { PlannedWorkout } from '../../domain/schedule'
import type { SessionExercise } from '../../domain/sessions'
import { parsePrescription, withWorkSetCount, workGoalsFor } from '../../domain/workouts'
import type { WorkoutTemplate } from '../../domain/workouts'
import { errorMessage, formNumber } from '../formFields'
import { weightLabel } from '../sessions/sessionLabels'
import { sessionPlanMetrics } from '../workouts/ExercisePlanMatrix'

type Field = 'sets' | 'weight' | 'reps' | 'seconds' | 'rir' | 'rest'
const labels: Record<Field, string> = {
  sets: 'Подходы', weight: 'Нагрузка', reps: 'Повторы', seconds: 'Время', rir: 'RIR', rest: 'Отдых',
}
export type DayTarget = {
  exercise: SessionExercise
  field: Field
  position: string
  plan: PlannedWorkout
  template: WorkoutTemplate
}

export function targetValues(exercise: SessionExercise) {
  const work = exercise.sets.filter(set => set.kind === 'work')
  const reps = work.map(set => set.target.goalReps)
  const base = exercise.adjusted
  const value = 'baseWeight' in base && exercise.workingWeight !== undefined
    ? { ...base, baseWeight: exercise.workingWeight } : base
  return { value, reps: !base.workGoals && reps.every(n => n !== undefined) ? reps : undefined }
}

export function AssistantRow({ index, exercise, detailed, saved, edit, change }: {
  index: number; exercise: SessionExercise; detailed: boolean; saved: boolean; edit: () => void; change: (field: Field) => void
}) {
  const metrics = sessionPlanMetrics(exercise)
  const warmup = metrics.find(item => item.warmup)
  const plan = exercise.adjusted
  const fields: Field[] = ['sets']
  if ('baseWeight' in plan) fields.push('weight')
  fields.push(plan.kind === 'timed' ? 'seconds' : 'reps')
  if (detailed && plan.kind !== 'timed') fields.push('rir')
  if (detailed) fields.push('rest')
  return <div className="day-exercise" data-detailed={detailed} data-saved={saved}>
    <button type="button" className="day-name" aria-label={exercise.name} aria-haspopup="dialog" onClick={edit}>
      <span className="day-order" aria-hidden>{String(index + 1).padStart(2, '0')}</span>
      <strong>{exercise.name}</strong>
      {detailed && exercise.role && <small>{trainingRoles[exercise.role]}</small>}
      {saved ? <CheckCircle2 size={18} aria-hidden /> : <ChevronRight size={16} aria-hidden />}
    </button>
    <div className="plan-position-metrics" data-count={fields.length}>
      {fields.map(field => {
        const label = labels[field]
        const shown = field === 'rest' ? plan.restSeconds + ' с' : field === 'weight' && exercise.starterPositionId
          ? 'Указать' : metrics.find(item => item.label === label)?.value
        const parts = !detailed && shown?.match(/^([0-9.,/–−-]+)[\s\u00a0](.+)$/)
        return <span key={field} data-metric={field}><button type="button" aria-haspopup="dialog" onClick={() => change(field)}
          aria-label={label + ' · ' + exercise.name + ' · ' + shown}>
          {detailed && <small>{label}</small>}<b>{parts ? <>{parts[1]}<em>{' ' + parts[2]}</em></> : shown}{!detailed && field === 'sets' && <em> подх.</em>}</b>
        </button></span>
      })}
      {detailed && warmup && <span data-kind="warmup"><button type="button" onClick={edit} aria-haspopup="dialog">
        <small>{warmup.label}</small><b>{warmup.value}</b></button></span>}
    </div>
  </div>
}

function controls({ exercise, field }: DayTarget) {
  const { value: plan, reps } = targetValues(exercise)
  const limits = { sets: [1, 50], weight: [0, 2000], reps: [1, 1000], seconds: [1, 3600], rir: [0, 10], rest: [0, 3600] } as const
  const [min, max] = limits[field]
  const step = field === 'weight' && 'weightStep' in plan ? plan.weightStep : field === 'rest' ? 15 : 1
  const values = field === 'sets' ? [plan.workSets] : field === 'rest' ? [plan.restSeconds]
    : field === 'rir' ? ['rir' in plan ? plan.rir : 0]
    : workGoalsFor(plan, reps).map(goal => goal[field])
  const unit = field === 'weight' ? weightLabel(plan) : field === 'seconds' || field === 'rest' ? 'с' : ''
  return { step, min, max, values, unit }
}

export function DayGoalDialog({ target, close, saved }: {
  target: DayTarget; close: () => void; saved: (plan: PlannedWorkout) => void
}) {
  const { plan, template, position, field, exercise } = target
  const { value, reps } = targetValues(exercise)
  const { step, min, max, values, unit } = controls(target)
  const [separate, setSeparate] = useState(new Set(values).size > 1)
  const [inputs, setInputs] = useState(() => values.map(v => exercise.starterPositionId && field === 'weight' ? '' : String(v).replace('.', ',')))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)
  const label = [labels[field], unit].filter(Boolean).join(', ')
  const count = separate ? inputs.length : 1
  const needsWeight = exercise.starterPositionId && field !== 'weight'
  function change(index: number, text: string) {
    setInputs(current => current.map((raw, i) => i === index ? text : raw))
    setError('')
  }
  async function save(form: FormData) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    try {
      if (form.has('invalidSet')) throw new Error('Проверьте подход № ' + form.get('invalidSet'))
      const numbers = inputs.slice(0, count).map(v => Number(v.replace(',', '.')))
      const first = numbers[0]!
      if (inputs.slice(0, count).some(v => !/^\d+([.,]\d{1,3})?$/.test(v.trim())) ||
        numbers.some(v => v < min || v > max || field !== 'weight' && !Number.isInteger(v))) {
        throw new Error('Введи ' + (field === 'weight' ? 'число' : 'целое число') + ' от ' + min + ' до ' + max + '.')
      }
      const each = (i: number) => numbers[i] ?? first
      const next = field === 'sets' ? withWorkSetCount(value, first) : { ...value }
      let goals = reps
      if (needsWeight && 'baseWeight' in next) next.baseWeight = formNumber(form, 'initialWeight')
      if (field === 'rest') next.restSeconds = first
      if (field === 'rir' && 'rir' in next) next.rir = first
      if (field === 'weight' && 'baseWeight' in next) next.baseWeight = first
      if (field === 'seconds' && next.kind === 'timed') next.durationSeconds = first
      if (field === 'reps' && next.kind !== 'timed') {
        next.minReps = Math.min(next.minReps, ...numbers)
        next.maxReps = Math.max(next.maxReps, ...numbers)
        goals = Array.from({ length: next.workSets }, (_, i) => each(i))
      }
      if (field === 'sets' && reps && next.kind !== 'timed') {
        goals = Array.from({ length: first }, (_, i) => reps[i] ?? next.minReps)
      }
      if ((field === 'weight' || field === 'seconds' || field === 'reps') &&
        (next.workGoals || separate && field !== 'reps')) {
        next.workGoals = workGoalsFor(next, goals).map((goal, i) => ({ ...goal, [field]: each(i) }))
        goals = undefined
      }
      const previous = plan.overrides?.prescriptions?.find(entry => entry.key === position)
      const prescriptions = (plan.overrides?.prescriptions ?? []).filter(entry => entry.key !== position)
      prescriptions.push({ key: position, exerciseId: exercise.exerciseId, value: parsePrescription(next), fixedTarget: true,
        ...(goals ? { reps: goals } : {}), ...(field === 'sets' || previous?.carryWorkSets ? { carryWorkSets: true } : {}) })
      const updated = await atlasRepository.savePlanned({ ...plan, overrides: { ...plan.overrides, prescriptions } }, plan,
        { expectedTemplate: template, requireIdle: true, ...(exercise.nextGoalToken ? { goalEdits: [{ key: position, token: exercise.nextGoalToken }] } : {}) })
      saved(updated)
    } catch (cause) { setError(errorMessage(cause)) }
    finally { lock.current = false; setBusy(false) }
  }
  return <ExerciseDialog compact title={exercise.name} scope={'Только это занятие · ' + formatDay(plan.date)} onClose={() => !busy && close()}>
    <form className="day-goal" data-separate={separate} onSubmit={event => { event.preventDefault(); void save(new FormData(event.currentTarget)) }}>
      <fieldset disabled={busy}>
        {inputs.length > 1 && <div className="day-mode">
          <button type="button" aria-pressed={!separate} onClick={() => setSeparate(false)}>Для всех</button>
          <button type="button" aria-pressed={separate} onClick={() => setSeparate(true)}>По подходам</button>
        </div>}
        {separate ? <SetTargets count={count} base={{ [field]: inputs[0] }} step={step} unit={unit}
          controlled={{ values:inputs, onChange: next => { setInputs(next); setError('') } }} />
          : inputs.slice(0, 1).map((v, i) => {
          const caption = label
          const adjust = (sign: number) => {
            const n = Number(v.replace(',', '.')) || 0
            change(i, String(Math.max(min, Math.min(max, Number((n + sign * step).toFixed(3))))).replace('.', ','))
          }
          return <div className="day-input" key={i}>
            <label htmlFor={'goal-' + i} aria-label={caption}>{caption}</label>
            <button type="button" aria-label={'Уменьшить · ' + caption} onClick={() => adjust(-1)}><Minus aria-hidden /></button>
            <input id={'goal-' + i} inputMode={field === 'weight' ? 'decimal' : 'numeric'} value={v} required
              onFocus={event => event.currentTarget.select()} onChange={event => change(i, event.currentTarget.value)} />
            <button type="button" aria-label={'Увеличить · ' + caption} onClick={() => adjust(1)}><Plus aria-hidden /></button>
          </div>
        })}
        {needsWeight && <label className="atlas-field">Стартовый вес, {weightLabel(value)}
          <input required name="initialWeight" inputMode="decimal" pattern="[0-9]+([.,][0-9]+)?" /></label>}
        {error && <p role="alert" className="storage-error">{error}</p>}
      </fieldset>
      <div className="day-actions">
        <button type="button" className="data-button" disabled={busy} onClick={close}>Отмена</button>
        <button type="submit" className="data-button data-button-accent" disabled={busy}>Сохранить</button>
      </div>
    </form>
  </ExerciseDialog>
}
