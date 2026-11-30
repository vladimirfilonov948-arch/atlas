import { useLayoutEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { atlasRepository } from '../../data/repository'
import { activityStages, equipmentNames, loadKinds, muscles, parseActivityReference, weightBases } from '../../domain/exerciseMetadata'
import type { ActivityReference } from '../../domain/exerciseMetadata'
import { Choices, Field, errorMessage, formText } from '../formFields'

export function ActivityEditor({ source, existing, onClose, onSave, onEditState }: {
  source: ActivityReference; existing: boolean; onClose: () => void; onSave: () => void
  onEditState: (dirty: boolean, busy: boolean) => void
}) {
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  useLayoutEffect(() => onEditState(dirty, busy), [dirty, busy, onEditState])
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setError(undefined)
    try {
      await atlasRepository.saveActivity(parseActivityReference({
        ...Object.fromEntries(form), id: source.id, primaryMuscles: form.getAll('primary'), secondaryMuscles: form.getAll('secondary'),
        notes: formText(form, 'notes'),
      }), existing ? source.id : undefined)
      onSave()
    } catch (cause) { setError(errorMessage(cause)) } finally { setBusy(false) }
  }

  return <section className="surface atlas-panel" aria-label={existing ? 'Редактировать активность' : 'Копия активности'}>
    <h2>{existing ? 'Редактировать активность' : 'Копия активности'}</h2>
    <form className="atlas-form" onChange={() => setDirty(true)} onSubmit={(event) => void save(event)}>
      <fieldset disabled={busy}>
        <div className="atlas-fields">
          <Field label="Название активности"><input name="name" required maxLength={120} defaultValue={source.name} /></Field>
          <Field label="Альтернативные названия"><input name="aliases" maxLength={240} defaultValue={source.aliases} /></Field>
          <Field label="Этап"><Choices name="stage" options={activityStages} defaultValue={source.stage} /></Field>
          <Field label="Оборудование"><Choices name="equipment" options={equipmentNames} defaultValue={source.equipment} /></Field>
          <Field label="Тип нагрузки"><Choices name="kind" options={loadKinds} defaultValue={source.kind} /></Field>
          <Field label="Способ учёта веса"><Choices name="weightBasis" options={weightBases} defaultValue={source.weightBasis} /></Field>
        </div>
        <div className="workout-muscles">
          {([['primary', 'Основные группы мышц', source.primaryMuscles],
            ['secondary', 'Дополнительные группы мышц', source.secondaryMuscles]] as const).map(([name, title, selected]) =>
            <details key={name} className="workout-disclosure"><summary>{title}</summary>
              <div className="workout-muscle-options">{Object.entries(muscles).map(([id, text]) =>
                <label key={id}><input type="checkbox" name={name} value={id} defaultChecked={selected.some((item) => item === id)} />{text}</label>)}</div>
            </details>)}
        </div>
        <Field label="Описание"><textarea name="notes" rows={2} maxLength={4000} defaultValue={source.notes} /></Field>
        <div className="data-actions">
          <button className="data-button data-button-accent">Сохранить активность</button>
          <button type="button" className="data-button" onClick={onClose}>Отмена</button>
        </div>
      </fieldset>
      {error && <p role="alert" className="storage-error">{error}</p>}
    </form>
  </section>
}
