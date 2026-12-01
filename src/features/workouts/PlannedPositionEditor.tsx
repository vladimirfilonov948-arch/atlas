import { useCallback, useState } from 'react'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { ExerciseDialog } from '../../components/ExerciseDialog'
import { atlasRepository } from '../../data/repository'
import type { CatalogExercise } from '../../domain/exerciseCatalog'
import { baseLoad } from '../../domain/progression'
import type { Exercise, Prescription } from '../../domain/workouts'
import { errorMessage } from '../formFields'
import { loadLabel } from '../progression/LoadFields'
import { useStoredData } from '../useStoredData'
import { PrescriptionFields, readPrescription } from './PrescriptionFields'

export function PlannedPositionEditor({ name, value, source, exercise, onApply, onClose }: {
  name: string; value?: Prescription; source?: CatalogExercise; exercise?: Exercise
  onApply: (value: Prescription, reps?: number[]) => void | Promise<void>; onClose: () => void
}) {
  const [dirty, setDirty] = useState(false)
  const [discard, setDiscard] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const load = useCallback(async () => exercise && atlasRepository.getLastExerciseGoal(exercise), [exercise])
  const { data: goal, error: loadError } = useStoredData(load)
  const close = () => { if (!busy) { if (dirty) setDiscard(true); else onClose() } }
  async function apply(read: () => Prescription, reps?: number[]) {
    if (busy) return
    setError(undefined)
    setBusy(true)
    try { await onApply(read(), reps) }
    catch (cause) { setError(errorMessage(cause)) }
    finally { setBusy(false) }
  }
  return <ExerciseDialog title={name} scope="Параметры позиции в этом занятии" onClose={close}>
    {goal && <div className="analytics-next-goal">
      <span className="atlas-kicker">Последняя подтверждённая цель</span>
      <strong>{loadLabel(baseLoad(goal.plan, goal.reps), goal.plan)} · {goal.plan.workSets} подх.</strong>
      <button className="data-button" type="button" disabled={busy}
        onClick={() => void apply(() => goal.plan, goal.reps)}>Использовать последнюю цель</button>
    </div>}
    <form className="atlas-form position-prescription" onInput={() => setDirty(true)} onChange={() => setDirty(true)} onSubmit={(event) => {
      event.preventDefault()
      const input = new FormData(event.currentTarget)
      void apply(() => readPrescription(input))
    }}>
      <PrescriptionFields compact fixed {...(value ? { value } : source ? { source } : {})} />
      {(error || loadError) && <p className="storage-error" role="alert">{error ?? loadError}</p>}
      <div className="data-actions">
        <button className="data-button data-button-accent" disabled={busy}>Применить к занятию</button>
        <button className="data-button" type="button" disabled={busy} onClick={close}>Отмена</button>
      </div>
    </form>
    <ConfirmDialog open={discard} title="Отменить правку позиции?" confirmLabel="Не сохранять"
      busy={false} danger error={undefined} onCancel={() => setDiscard(false)} onConfirm={onClose}>
      <p>Изменения в этом окне будут потеряны. Остальной черновик занятия сохранится.</p>
    </ConfirmDialog>
  </ExerciseDialog>
}
