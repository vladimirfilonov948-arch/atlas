import { useCallback, useLayoutEffect, useState } from 'react'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { ExerciseDialog } from '../../components/ExerciseDialog'
import type { Exercise } from '../../domain/workouts'
import { ExerciseEditor } from './ExerciseEditor'

export function LibraryExerciseDialog({ exercise, onClose, onSaved, onEditState }: {
  exercise: Exercise; onClose: () => void; onSaved: (exercise: Exercise) => void
  onEditState?: ((dirty: boolean, busy: boolean) => void) | undefined
}) {
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [discard, setDiscard] = useState(false)
  const reportEdit = useCallback((changed: boolean, saving: boolean) => {
    setDirty(changed)
    setBusy(saving)
    onEditState?.(changed, saving)
  }, [onEditState])
  useLayoutEffect(() => () => onEditState?.(false, false), [onEditState])
  const close = () => { if (!busy) { if (dirty) setDiscard(true); else onClose() } }
  return <ExerciseDialog title={exercise.name}
    scope={exercise.archived ? 'Базовое упражнение в библиотеке · в архиве' : 'Базовое упражнение в библиотеке'} onClose={close}>
    <ExerciseEditor exercise={exercise} onClose={close} onSave={onSaved}
      onEditState={reportEdit} />
    <ConfirmDialog open={discard} title="Отменить правку упражнения?" confirmLabel="Не сохранять"
      busy={false} danger error={undefined} onCancel={() => setDiscard(false)} onConfirm={onClose}>
      <p>Изменения базового упражнения будут потеряны.</p>
    </ConfirmDialog>
  </ExerciseDialog>
}
