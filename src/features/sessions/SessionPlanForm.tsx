import { useState } from 'react'
import type { FormEvent } from 'react'
import { newRecordId } from '../../data/repository'
import { activeWorkWeight } from '../../domain/sessionChanges'
import { changeExercisePlan } from '../../domain/sessions'
import type { SessionExercise } from '../../domain/sessions'
import { number } from '../../domain/validation'
import { Field, errorMessage, formNumber, formText } from '../formFields'
import { weightLabel } from './sessionLabels'

export function SessionPlanForm({ exercise, onSave, onClose, onDirty }: {
  exercise: SessionExercise; onSave: (next: SessionExercise) => void; onClose: () => void; onDirty: () => void
}) {
  const [error, setError] = useState<string>()
  const plan = exercise.adjusted
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    try {
      const count = number(formNumber(data, 'sets'), 'Рабочие подходы', 1, 50, true)
      const restSeconds = formNumber(data, 'rest')
      const next = plan.kind === 'timed'
        ? { ...plan, restSeconds, durationSeconds: formNumber(data, 'seconds') }
        : { ...plan, restSeconds, minReps: formNumber(data, 'min'), maxReps: formNumber(data, 'max'),
          rir: formNumber(data, 'rir'), ...('baseWeight' in plan ? { baseWeight: formNumber(data, 'weight') } : {}) }
      const goal = formText(data, 'goal').trim()
      onSave(changeExercisePlan(exercise, next, count, newRecordId, goal ? formNumber(data, 'goal') : undefined))
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }
  return (
    <form className="atlas-form session-plan" onChange={onDirty} onSubmit={submit}>
      <div className="atlas-fields session-facts">
        <Field label="Рабочих подходов"><input type="number" name="sets" min={1} max={50} required
          defaultValue={Math.max(1, exercise.sets.filter((set) => set.kind === 'work').length)} /></Field>
        <Field label="Отдых, с"><input type="number" name="rest" min={0} max={3600} required defaultValue={plan.restSeconds} /></Field>
        {'baseWeight' in plan && <Field label={`Плановый вес, ${weightLabel(plan)}`}>
          <input type="number" name="weight" min={0} max={2000} step="any" required defaultValue={activeWorkWeight(exercise)} />
        </Field>}
        {plan.kind === 'timed' ? <Field label="Длительность подхода, с">
          <input type="number" name="seconds" min={1} max={3600} required defaultValue={plan.durationSeconds} />
        </Field> : <>
          <Field label="Минимум повторений"><input type="number" name="min" min={1} max={1000} required defaultValue={plan.minReps} /></Field>
          <Field label="Максимум повторений"><input type="number" name="max" min={1} max={1000} required defaultValue={plan.maxReps} /></Field>
          <Field label="Цель оставшихся подходов, повт.">
            <input type="number" name="goal" min={1} max={1000} />
          </Field>
          <Field label="Целевой RIR"><input type="number" name="rir" min={0} max={10} required defaultValue={plan.rir} /></Field>
        </>}
      </div>
      {error && <p role="alert" className="storage-error">{error}</p>}
      <div className="data-actions">
        <button className="data-button data-button-accent">Сохранить план упражнения</button>
        <button type="button" className="data-button" onClick={onClose}>Отмена</button>
      </div>
    </form>
  )
}
