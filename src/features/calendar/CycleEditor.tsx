import { useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { atlasRepository } from '../../data/repository'
import { activities, cycleTypes, defaultFactors, defaultSequence, parsePlan } from '../../domain/training'
import type { TrainingCycle } from '../../domain/training'
import { Choices, Field, errorMessage, formNumber, formText } from '../formFields'

import { builtInScenarios } from '../../domain/libraryPreferences'
import { PeriodFields, readPeriod } from '../library/PeriodFields'
import { useLibraryPreferences } from '../library/useLibraryPreferences'

interface Props {
  cycle: TrainingCycle | undefined
  day: string
  onCancel: () => void
  onSaved: (cycle: TrainingCycle) => void
  onEditState: (dirty: boolean, busy: boolean) => void
}

export function CycleEditor({ cycle, day, onCancel, onSaved, onEditState }: Props) {
  const { data } = useLibraryPreferences()
  const scenarios = [...builtInScenarios, ...data.scenarios]
  const [scenario, setScenario] = useState('')
  const selected = scenarios.find((item) => item.id === scenario)
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const [dirty, setDirty] = useState(false)
  useLayoutEffect(() => onEditState(dirty, busy), [dirty, busy, onEditState])
  const [error, setError] = useState<string>()

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lock.current) return
    const data = new FormData(event.currentTarget)
    lock.current = true
    setBusy(true)
    setError(undefined)
    try {
      const plan = parsePlan({
        name: formText(data, 'name'), type: formText(data, 'type'),
        start: formText(data, 'start'), end: formText(data, 'end'),
        startWeight: formText(data, 'startWeight') ? formNumber(data, 'startWeight') : undefined,
        targetWeight: formText(data, 'targetWeight') ? formNumber(data, 'targetWeight') : undefined,
        activity: formText(data, 'activity') || undefined, frequency: formNumber(data, 'frequency'),
        notes: formText(data, 'notes'),
        ...readPeriod(data),
      })
      onSaved(await atlasRepository.saveCycle(plan, cycle?.id))
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  return (
    <section className="surface calendar-panel" aria-labelledby="cycle-editor-title">
      <h2 id="cycle-editor-title">{cycle ? 'Редактирование цикла' : 'Новый тренировочный цикл'}</h2>
      <form className="atlas-form" onChange={() => setDirty(true)} onSubmit={(event) => void submit(event)}>
        <fieldset disabled={busy}>
          <div className="atlas-fields">
            <Field label="Название"><input name="name" defaultValue={cycle?.name} required maxLength={120} /></Field>
            <Field label="Тип цикла"><Choices name="type" options={cycleTypes} defaultValue={cycle?.type ?? 'bulk'} /></Field>
            <Field label="Дата начала"><input name="start" type="date" defaultValue={cycle?.start ?? day} required /></Field>
            <Field label="Дата окончания"><input name="end" type="date" defaultValue={cycle?.end ?? day} required /></Field>
            <Field label="Стартовый вес, кг"><input name="startWeight" type="number" min={20} max={500} step="any" defaultValue={cycle?.startWeight} /></Field>
            <Field label="Целевой вес, кг"><input name="targetWeight" type="number" min={20} max={500} step="any" defaultValue={cycle?.targetWeight} /></Field>
            <Field label="Физическая активность"><Choices name="activity" options={{ '': 'Не указана', ...activities }} defaultValue={cycle?.activity ?? ''} /></Field>
            <Field label="Тренировок в неделю"><input name="frequency" type="number" min={1} max={14} defaultValue={cycle?.frequency ?? 3} required /></Field>
          </div>
          <div className="cycle-notes">
            <Field label="Заметки"><textarea name="notes" rows={2} maxLength={4000} defaultValue={cycle?.notes} /></Field>
          </div>
          {!cycle && <Field label="Сценарий периодизации">
            <select value={scenario} onChange={(event) => setScenario(event.target.value)}>
              <option value="">Своя последовательность</option>
              {scenarios.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </Field>}
          <PeriodFields key={scenario} initial={selected ?? cycle ?? { sequence: defaultSequence, factors: defaultFactors }} onEdit={() => setDirty(true)} />
          {cycle && <p className="data-description">Ручные типы недель сохранятся за датами начала соответствующих недель, даже если временно выйдут за границы цикла.</p>}
          <div className="data-actions">
            <button className="data-button data-button-accent">Сохранить цикл</button>
            <button className="data-button" type="button" onClick={onCancel}>Отмена</button>
          </div>
        </fieldset>
        {error && <p className="storage-error" role="alert">{error}</p>}
      </form>
    </section>
  )
}
