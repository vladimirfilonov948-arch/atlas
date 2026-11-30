import { DurationField } from '../DurationField'
import { useState } from 'react'
import { newRecordId } from '../../data/repository'
import { parseStages } from '../../domain/workoutStages'
import type { CardioPlan, WarmupItem } from '../../domain/workoutStages'
import { exerciseCatalog, stageNames, stageReference } from '../../domain/exerciseCatalog'
import { useLibraryPreferences } from '../library/useLibraryPreferences'
import type { ActivityReference } from '../../domain/exerciseMetadata'
import type { Phase } from '../../domain/workoutStages'
import { Choices, Field, formNumber, formText } from '../formFields'

const modes = { check: 'Отметка', reps: 'Повторения', timer: 'Таймер' }
type ChecklistPhase = 'warmup' | 'cooldown'

export function readStages(form: FormData) {
  const reference = (key: string) => form.has(key) ? { reference: JSON.parse(formText(form, key)) as unknown } : {}
  const checklist = (phase: ChecklistPhase) => form.getAll(phase + 'Id').map((entry) => {
    const id = String(entry)
    const kind = formText(form, id + '-kind')
    return { id, kind, name: formText(form, id + '-name'), ...reference(id + '-reference'),
      ...(kind !== 'check' ? { amount: formNumber(form, id + '-amount') } : {}) }
  })
  const cardio = form.has('cardioName') ? {
    name: formText(form, 'cardioName'), seconds: formNumber(form, 'cardioSeconds'), ...reference('cardioReference'),
    ...Object.fromEntries(['speed', 'incline', 'distance'].filter((key) => formText(form, key))
      .map((key) => [key, formNumber(form, key)])),
  } : undefined
  return parseStages({ warmup: checklist('warmup'), cardio, cooldown: checklist('cooldown') })
}

function StagePicker({ phase, disabled, select }: { phase: Phase; disabled?: boolean; select: (row: ActivityReference) => void }) {
  const { data } = useLibraryPreferences()
  const rows = [...exerciseCatalog.flatMap((row) =>
    row.stage === phase && !data.hiddenCatalog.includes(row.id) ? stageReference(row) ?? [] : []),
    ...data.activities.filter((row) => row.stage === phase)]
  return rows.length > 0 && <Field label="Выбрать из каталога"><Choices aria-label={`Каталог: ${stageNames[phase]}`} disabled={disabled ?? false} value=""
    options={{ '': 'Выбрать пункт', ...Object.fromEntries(rows.map(({ id, name }) => [id, name])) }}
    onChange={(event) => {
      const row = rows.find(({ id }) => id === event.target.value)
      if (row) select(row)
    }} /></Field>
}

export function ChecklistFields({ phase, initial = [], onChange }: {
  phase: ChecklistPhase; initial?: WarmupItem[] | undefined; onChange: () => void
}) {
  const [items, setItems] = useState(initial)
  const warmup = phase === 'warmup'
  function move(index: number, offset: number) {
    const next = [...items]
    const [item] = next.splice(index, 1)
    next.splice(index + offset, 0, item!)
    setItems(next)
    onChange()
  }
  return <section className="workout-stage" onChange={onChange}>
    <h3>{warmup ? 'I. Разминка' : 'IV. Заминка'}</h3>
    {!items.length && <p className="data-description">{warmup ? 'Разминка' : 'Заминка'} не добавлена</p>}
    {items.map((item, index) => <div key={item.id} className="atlas-fields">
      <input type="hidden" name={phase + 'Id'} value={item.id} />
      {item.reference && <input type="hidden" name={item.id + '-reference'} value={JSON.stringify(item.reference)} />}
      <Field label={`Пункт ${warmup ? 'разминки' : 'заминки'} ${index + 1}`}><input name={item.id + '-name'}
        defaultValue={item.name} maxLength={120} required /></Field>
      <Field label="Выполнение"><Choices name={item.id + '-kind'} options={modes} value={item.kind}
        onChange={(event) => {
          const kind = event.currentTarget.value as WarmupItem['kind']
          setItems((current) => current.map((row) => row.id === item.id ? { ...row, kind } : row))
        }} /></Field>
      {item.kind === 'timer' ? <DurationField name={item.id + '-amount'} label="Время" initial={item.amount} max={3600} />
        : item.kind === 'reps' && <Field label="Повторения">
          <input type="number" inputMode="numeric" min={1} max={1000} name={item.id + '-amount'} defaultValue={item.amount} required />
        </Field>}
      <div className="data-actions">
        <button className="data-button" type="button" disabled={index === 0} onClick={() => move(index, -1)}>Выше</button>
        <button className="data-button" type="button" disabled={index === items.length - 1} onClick={() => move(index, 1)}>Ниже</button>
        <button className="data-button" type="button" onClick={() => {
          setItems((current) => current.filter((row) => row.id !== item.id))
          onChange()
        }}>Убрать пункт {index + 1}</button>
      </div>
    </div>)}
    <StagePicker phase={phase} disabled={items.length >= 30} select={(reference) => {
      setItems((current) => [...current, { id: newRecordId(), name: reference.name, reference, kind: 'check' }])
      onChange()
    }} />
    <button className="data-button" type="button" disabled={items.length >= 30} onClick={() => {
      setItems((current) => [...current, { id: newRecordId(), name: '', kind: 'check' }])
      onChange()
    }}>{warmup ? 'Добавить в разминку' : 'Добавить заминку'}</button>
  </section>
}

export function CardioFields({ initial, selected, onChange }: { initial?: CardioPlan | undefined; selected?: ActivityReference | undefined; onChange: () => void }) {
  const [enabled, setEnabled] = useState(!!initial || !!selected)
  const [catalogSelection, setCatalogSelection] = useState(selected)
  const [defaults, setDefaults] = useState(initial)
  return <section className="workout-stage" onChange={onChange}>
    <h3>III. Кардио</h3>
    {enabled ? <>
      <div className="atlas-fields">
        {(catalogSelection ?? defaults?.reference) && <input type="hidden" name="cardioReference" value={JSON.stringify(catalogSelection ?? defaults?.reference)} />}
        <Field label="Активность"><input name="cardioName" maxLength={120} defaultValue={catalogSelection?.name ?? defaults?.name} required /></Field>
        <DurationField name="cardioSeconds" label="Время кардио" initial={catalogSelection ? undefined : defaults?.seconds ?? 1200}
          max={36000} defaultUnit="minutes" />
        <Field label="Скорость, км/ч"><input type="number" name="speed" step="any" inputMode="decimal" defaultValue={catalogSelection ? undefined : defaults?.speed} /></Field>
        <Field label="Наклон, %"><input type="number" name="incline" step="any" inputMode="decimal" defaultValue={catalogSelection ? undefined : defaults?.incline} /></Field>
        <Field label="Дистанция, км"><input type="number" name="distance" step="any" inputMode="decimal" defaultValue={catalogSelection ? undefined : defaults?.distance} /></Field>
      </div>
      <button className="data-button" type="button" onClick={() => {
        setDefaults(undefined)
        setCatalogSelection(undefined)
        setEnabled(false)
        onChange()
      }}>Убрать кардио</button>
    </> : <>
      <p className="data-description">Кардио не добавлено</p>
      <StagePicker phase="cardio" select={(reference) => { setCatalogSelection(reference); setEnabled(true); onChange() }} />
      <button className="data-button" type="button" onClick={() => { setEnabled(true); onChange() }}>Добавить кардио</button>
    </>}
  </section>
}
