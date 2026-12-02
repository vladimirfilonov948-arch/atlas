import { useState } from 'react'
import type { ReactNode } from 'react'
import { ExerciseDialog } from '../../components/ExerciseDialog'
import { atlasRepository } from '../../data/repository'
import { useStoredData } from '../useStoredData'
import { LibraryExerciseDialog } from './LibraryExerciseDialog'

const loadLibrary = () => atlasRepository.getWorkoutLibrary()

type EditState = ((dirty: boolean, busy: boolean) => void) | undefined

function ResultDialog({ name, exerciseId, children, onClose, onEditState, compact }: {
  name: string; exerciseId: string; children: ReactNode; onClose: () => void; onEditState?: EditState; compact: boolean
}) {
  const { data, error, reload } = useStoredData(loadLibrary)
  const [editing, setEditing] = useState(false)
  const exercise = data?.exercises.find(({ id }) => id === exerciseId)
  return <ExerciseDialog title={name} scope="Результаты упражнения" onClose={onClose} compact={compact}>
    <div className="exercise-result-content">
      {children}
      {error && <p className="storage-error" role="alert">{error}</p>}
      {exercise ? <button type="button" className="data-button" onClick={() => setEditing(true)}>
        Настройки в библиотеке{exercise.archived ? ' · в архиве' : ''}
      </button> : data && <p>Базовое упражнение недоступно в библиотеке. Результаты сохранены.</p>}
      <button type="button" className="data-button" onClick={onClose}>Закрыть</button>
    </div>
    {editing && exercise && <LibraryExerciseDialog exercise={exercise} onEditState={onEditState} onClose={() => setEditing(false)}
      onSaved={() => { setEditing(false); reload() }} />}
  </ExerciseDialog>
}

export function ExerciseResultSettings({ name, exerciseId, children, onEditState, compact = false }: {
  name: string; exerciseId: string; children: ReactNode; onEditState?: EditState; compact?: boolean
}) {
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" className="data-button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      Карточка упражнения
    </button>
    {open && <ResultDialog name={name} exerciseId={exerciseId} compact={compact} onEditState={onEditState} onClose={() => setOpen(false)}>{children}</ResultDialog>}
  </>
}
