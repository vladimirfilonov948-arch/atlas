import { SetTargets } from '../workouts/SetTargets'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { newRecordId } from '../../data/repository'
import { activeWorkWeight } from '../../domain/sessionChanges'
import { changeExercisePlan } from '../../domain/sessions'
import type { SessionExercise } from '../../domain/sessions'
import { number } from '../../domain/validation'
import { Field, errorMessage, formNumber } from '../formFields'
import { weightLabel } from './sessionLabels'

export function SessionPlanForm({ onlyReps = false, exercise, onSave, onClose, onDirty }: {
  onlyReps?: boolean; exercise: SessionExercise; onSave: (next: SessionExercise) => void; onClose: () => void; onDirty: () => void
}) {
  const [error, setError] = useState<string>()
  const plan = exercise.adjusted
  const work = exercise.sets.filter(set => set.kind === 'work')
  const [total, setTotal] = useState(String(Math.max(1, work.length)))
  const [edits, setEdits] = useState<Record<number, string>>({})
  const remaining = Math.min(50, Math.max(0, Math.trunc(Number(total)) || 0)) - work.filter(set => set.status !== 'pending').length
  const pending = work.flatMap((set, index) => set.status === 'pending' ? [{ target: set.target, index }] : [])
  const fields = plan.kind === 'timed' ? [] : Array.from({ length: remaining }, (_, i) => {
    const row = pending[i]
    const initial = row?.target.goalReps ?? row?.target.minReps ?? plan.minReps
    return { index: (row?.index ?? work.length + i - pending.length) + 1, initial, value: edits[i] ?? String(initial) }
  })
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    try {
      if (data.has('invalidSet')) throw new Error('Проверьте подход № ' + data.get('invalidSet'))
      const count = number(formNumber(data, 'sets'), 'Рабочие подходы', 1, 50, true)
      const restSeconds = formNumber(data, 'rest')
      const next = plan.kind === 'timed'
        ? { ...plan, restSeconds, durationSeconds: formNumber(data, 'seconds') }
        : { ...plan, restSeconds, rir: formNumber(data, 'rir'), ...('baseWeight' in plan ? { baseWeight: formNumber(data, 'weight') } : {}) }
      const reps = fields.some(row => Number(row.value) !== row.initial) ? fields.map(row => Number(row.value)) : undefined
      onSave(changeExercisePlan(exercise, next, count, newRecordId, reps))
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }
  return (
    <form className="atlas-form session-plan" onChange={onDirty} onSubmit={submit}>
      {plan.kind !== 'timed' && fields.length > 0 && <fieldset className="remaining-targets">
        <legend>Повторения по подходам · {plan.minReps === plan.maxReps ? plan.minReps : plan.minReps + '–' + plan.maxReps}</legend>
        <SetTargets base={{ reps:String(plan.minReps) }} count={fields.length} min={plan.minReps} max={plan.maxReps}
          controlled={{
            indices:fields.map(row=>row.index),
            labels:fields.map(row=>'Цель подхода '+row.index+', повт.'),
            values:fields.map(row=>row.value),
            onChange:values=>{ setEdits(Object.fromEntries(values.entries())); onDirty() },
          }} />
      </fieldset>}
      <div className="atlas-fields session-facts" hidden={onlyReps}>
        <Field label="Рабочих подходов"><input type="number" name="sets" min={1} max={50} required
          value={total} onChange={event => setTotal(event.currentTarget.value)} /></Field>
        <Field label="Отдых, с"><input type="number" name="rest" min={0} max={3600} required defaultValue={plan.restSeconds} /></Field>
        {'baseWeight' in plan && <Field label={`Плановый вес, ${weightLabel(plan)}`}>
          <input inputMode="decimal" name="weight" pattern="[0-9]+([.,][0-9]+)?" onFocus={e => e.currentTarget.select()} required defaultValue={activeWorkWeight(exercise)} />
        </Field>}
        {plan.kind === 'timed' ? <Field label="Длительность подхода, с">
          <input type="number" name="seconds" min={1} max={3600} required defaultValue={plan.durationSeconds} />
        </Field> : <>
          <Field label="Целевой RIR"><input type="number" name="rir" min={0} max={10} required defaultValue={plan.rir} /></Field>
        </>}
      </div>
      {error && <p role="alert" className="storage-error">{error}</p>}
      <div className="data-actions">
        <button className="data-button data-button-accent" aria-label="Сохранить план упражнения">Сохранить</button>
        <button type="button" className="data-button" onClick={onClose}>Отмена</button>
      </div>
    </form>
  )
}
