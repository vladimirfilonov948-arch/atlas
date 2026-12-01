import { useState } from 'react'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { ExerciseDialog } from '../../components/ExerciseDialog'
import type { CatalogExercise } from '../../domain/exerciseCatalog'
import type { Prescription } from '../../domain/workouts'
import { errorMessage } from '../formFields'
import { PrescriptionFields, readPrescription } from './PrescriptionFields'

export function PlannedPositionEditor({ name, value, source, onApply, onClose }: {
  name: string; value?: Prescription; source?: CatalogExercise
  onApply: (value: Prescription) => void; onClose: () => void
}) {
  const [dirty, setDirty] = useState(false)
  const [discard, setDiscard] = useState(false)
  const [error, setError] = useState<string>()
  const close = () => dirty ? setDiscard(true) : onClose()
  return <ExerciseDialog title={name} scope="Параметры позиции в этом занятии" onClose={close}>
    <form className="atlas-form position-prescription" onInput={() => setDirty(true)} onChange={() => setDirty(true)} onSubmit={(event) => {
      event.preventDefault()
      try { onApply(readPrescription(new FormData(event.currentTarget))) }
      catch (cause) { setError(errorMessage(cause)) }
    }}>
      <PrescriptionFields compact fixed {...(value ? { value } : source ? { source } : {})} />
      {error && <p className="storage-error" role="alert">{error}</p>}
      <div className="data-actions">
        <button className="data-button data-button-accent">Применить к занятию</button>
        <button className="data-button" type="button" onClick={close}>Отмена</button>
      </div>
    </form>
    <ConfirmDialog open={discard} title="Отменить правку позиции?" confirmLabel="Не сохранять"
      busy={false} danger error={undefined} onCancel={() => setDiscard(false)} onConfirm={onClose}>
      <p>Изменения в этом окне будут потеряны. Остальной черновик занятия сохранится.</p>
    </ConfirmDialog>
  </ExerciseDialog>
}
