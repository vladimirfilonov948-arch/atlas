import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { atlasRepository } from '../../data/repository'
import { catalogById } from '../../domain/exerciseCatalog'
import { weightUnits } from '../../domain/workouts'
import type { Exercise, WorkoutTemplate } from '../../domain/workouts'
import { Field, errorMessage, formNumber } from '../formFields'

export function StarterWeights({ template, exercises, onSave }: { template: WorkoutTemplate; exercises: Exercise[]; onSave: (template: WorkoutTemplate) => void }) {
  const names = new Map(exercises.map(({ id, name }) => [id, name]))
  const exerciseName = (id: string) => names.get(id) ?? catalogById.get(id)?.name ?? 'Упражнение'
  const [removed, setRemoved] = useState<string[]>([])
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lock.current || !template.pendingWeights) return
    const form = new FormData(event.currentTarget)
    lock.current = true
    setBusy(true)
    setError(undefined)
    try {
      onSave(await atlasRepository.setStarterWeights(template.id,
        template.pendingWeights.filter(({ id }) => !removed.includes(id)).map(({ id }) => ({ id, weight: formNumber(form,id) })), removed))
    } catch (cause) { setError(errorMessage(cause)) }
    finally { lock.current = false; setBusy(false) }
  }

  return <details className="starter-options starter-weights" open>
    <summary>Стартовые веса</summary>
    <p className="data-description">Перед первым запуском укажи вес для каждого движения. Выбирай такой, с которым получается выполнить повторы с контролем и запасом.</p>
    <form className="atlas-form" onSubmit={(event) => void submit(event)}>
      <fieldset disabled={busy}>
        {template.pendingWeights?.map(({ id, exerciseId, prescription }) => !removed.includes(id) ?
          <div className="starter-weight-row" key={id}>
            <Field label={`${exerciseName(exerciseId)} · ${prescription.kind === 'assisted' ? 'противовес, ' + weightUnits[prescription.unit] : prescription.weightBasis === 'perDumbbell' ? weightUnits[prescription.unit] + ' на гантель' : weightUnits[prescription.unit]}`}>
              <input name={id} type="number" inputMode="decimal" min={0} max={2000} step="any" required />
            </Field>
            <button type="button" className="data-button" onClick={() => setRemoved([...removed,id])}>Убрать</button>
          </div> : <button key={id} type="button" className="return-link" onClick={() => setRemoved(removed.filter((key) => key !== id))}>
            Вернуть: {exerciseName(exerciseId)}</button>)}
        <button type="submit" className="data-button data-button-accent">Сохранить стартовые веса</button>
      </fieldset>
      {error && <p className="storage-error" role="alert">{error}</p>}
    </form>
  </details>
}
