import { useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { atlasRepository } from '../../data/repository'
import type { CatalogExercise } from '../../domain/exerciseCatalog'
import { equipmentNames, muscles, parseExerciseDraft } from '../../domain/workouts'
import type { Exercise } from '../../domain/workouts'
import { Choices, Field, errorMessage, formText } from '../formFields'
import { PrescriptionFields, readPrescription } from './PrescriptionFields'

export function ExerciseEditor({ exercise, source, compact = false, onClose, onSave, onEditState }: {
  exercise?: Exercise; source?: CatalogExercise; compact?: boolean; onClose: () => void; onSave: (exercise: Exercise) => void; onEditState: (dirty: boolean, busy: boolean) => void
}) {
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  const lock = useRef(false)
  useLayoutEffect(() => onEditState(dirty, busy), [dirty, busy, onEditState])
  const [error, setError] = useState<string>()

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError(undefined)
    try {
      const form = new FormData(event.currentTarget)
      const draft = parseExerciseDraft({
        name: formText(form, 'name'), notes: formText(form, 'notes'),
        equipment: formText(form, 'equipment') || undefined, aliases: formText(form, 'aliases') || undefined,
        primaryMuscles: form.getAll('primary'), secondaryMuscles: form.getAll('secondary'),
        prescription: readPrescription(form),
      })
      onSave(await atlasRepository.saveExercise(draft, exercise?.id))
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  const aliases = <Field label="Альтернативные названия"><input name="aliases" maxLength={240} defaultValue={exercise?.aliases ?? source?.aliases} /></Field>
  return (
    <section className={compact ? "picker-custom-editor" : "surface calendar-panel workout-editor"} aria-labelledby="exercise-editor">
      <h2 id="exercise-editor">{exercise ? 'Редактировать упражнение' : 'Новое упражнение'}</h2>
      <form className="atlas-form" onChange={() => setDirty(true)} onSubmit={(event) => void submit(event)}>
        <fieldset disabled={busy}>
          <div className="atlas-fields">
            <Field label="Название упражнения"><input name="name" maxLength={120} defaultValue={exercise?.name ?? source?.name} required /></Field>
            <Field label="Оборудование"><Choices name="equipment" options={{ '': 'Не указано', ...equipmentNames }}
              defaultValue={exercise?.equipment ?? source?.equipment ?? ''} /></Field>
            {!compact && aliases}
          </div>
          <div className="workout-muscles">
            {([['primary', 'Основные группы мышц', exercise?.primaryMuscles ?? source?.primaryMuscles],
              ['secondary', 'Дополнительные группы мышц', exercise?.secondaryMuscles ?? source?.secondaryMuscles]] as const)
              .map(([name, title, selected]) => (
                <details className="workout-disclosure" key={name}>
                  <summary>{title}</summary>
                  <div className="workout-muscle-options">
                    {Object.entries(muscles).map(([id, text]) => (
                      <label key={id}>
                        <input type="checkbox" name={name} value={id} defaultChecked={selected?.some((item) => item === id) ?? false} />{text}
                      </label>
                    ))}
                  </div>
                </details>
              ))}
          </div>
          <PrescriptionFields compact={compact} {...(exercise ? { value: exercise.prescription } : source ? { source } : {})} />
          {compact && <details className="extra-names"><summary>Другие названия</summary>{aliases}</details>}
          <div className="cycle-notes">
            <Field label="Заметки к упражнению"><textarea name="notes" rows={2} maxLength={4000} defaultValue={exercise?.notes ?? source?.notes} /></Field>
          </div>
          <div className="data-actions">
            <button className="data-button data-button-accent">Сохранить упражнение</button>
            <button className="data-button" type="button" onClick={onClose}>Отмена</button>
          </div>
        </fieldset>
        {error && <p className="storage-error" role="alert">{error}</p>}
      </form>
    </section>
  )
}
