import { useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Plus, SearchX, X } from 'lucide-react'
import { equipmentNames, filterCatalog, normalizeExerciseQuery } from '../../domain/exerciseCatalog'
import type { Equipment } from '../../domain/exerciseCatalog'
import { profileAxes, profileGroups } from '../../domain/trainingProfile'
import { muscles } from '../../domain/workouts'
import type { Exercise } from '../../domain/workouts'
import { Choices, Field } from '../formFields'
import { useLibraryPreferences } from '../library/useLibraryPreferences'
import { ExerciseEditor } from './ExerciseEditor'

export function ExercisePicker({ exercises, limit, close, choose, create, onEditState }: {
  exercises: Exercise[]; limit: number; close: () => void; choose: (ids: string[]) => void
  create: (exercise: Exercise, selected: string[]) => void; onEditState: (dirty: boolean, busy: boolean) => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [tab, setTab] = useState<'catalog'|'mine'>('catalog')
  const title = useId()
  const [query, setQuery] = useState('')
  const [equipment, setEquipment] = useState<Equipment | ''>('')
  const [selected, setSelected] = useState<string[]>([])
  const [creating, setCreating] = useState(false)
  const [saveBusy, setSaveBusy] = useState(false)
  const { data } = useLibraryPreferences()
  const words = normalizeExerciseQuery(query)
  const catalog = filterCatalog(query, undefined, equipment || undefined, 'strength').filter(({ id }) => !data.hiddenCatalog.includes(id))
  const custom = exercises.filter((item) => (!equipment || item.equipment === equipment) && normalizeExerciseQuery(
    [item.name, item.aliases, ...item.primaryMuscles.map((id) => muscles[id])].join(' ')).includes(words))
  useLayoutEffect(() => {
    const element = ref.current
    element?.showModal()
    return () => element?.close()
  }, [])

  useLayoutEffect(() => {
    if (creating) ref.current?.scrollTo(0, 0)
  }, [creating])

  function toggle(id: string) {
    setSelected((current) => current.includes(id) ? current.filter((item) => item !== id) :
      current.length < limit ? [...current, id] : current)
  }

  function row(item: { id: string; name: string; equipment?: Equipment }) {
    const picked = selected.includes(item.id)
    return <button type="button" key={item.id} className="picker-result" aria-pressed={picked}
      disabled={!picked && selected.length >= limit} onClick={() => toggle(item.id)}>
      <span><strong>{item.name}</strong>{item.equipment && <small>{equipmentNames[item.equipment]}</small>}</span>
      {picked ? <Check size={17} aria-hidden="true" /> : <Plus size={17} aria-hidden="true" />}
    </button>
  }

  return createPortal(<dialog ref={ref} className="exercise-picker" aria-labelledby={title} onCancel={(event) => {
    event.preventDefault()
    if (!saveBusy) close()
  }}>
    <header className="picker-header atlas-balanced-heading"><h2 id={title}>Добавить упражнение</h2>
      <button className="icon-button" type="button" aria-label="Закрыть окно выбора" disabled={saveBusy} onClick={close}><X size={20} /></button>
    </header>
    {creating ? <ExerciseEditor compact onSave={(exercise) => create(exercise, selected)} onClose={() => { setCreating(false); onEditState(false, false) }}
      onEditState={(dirty, busy) => { setSaveBusy(busy); onEditState(dirty, busy) }} /> : <>
      <div className="picker-body">
        <input className="picker-search" type="search" aria-label="Поиск упражнения" placeholder="Название или мышечная группа"
          value={query} onChange={(event) => {
            setQuery(event.target.value)
          }} />
        <div className="picker-tabs">{(['catalog','mine'] as const).map(t=><button type="button" key={t} aria-pressed={tab===t} onClick={()=>setTab(t)}>{t==='catalog'?'Каталог АТЛАСА':'Мои упражнения'}</button>)}</div>
        <details className="picker-filter"><summary>Оборудование</summary>
          <Field label="Фильтр оборудования"><Choices value={equipment} onChange={(event) => setEquipment(event.target.value as Equipment | '')}
            options={{ '': 'Любое', ...equipmentNames }} /></Field>
        </details>
        {(tab==="catalog" || words) && <div className="picker-section">
          {profileAxes.map((id) => {
            const group = profileGroups[id]
            const matches = catalog.filter((item) => item.primaryMuscles[0] && group.muscles.some((muscle) => muscle === item.primaryMuscles[0]))
            if (!matches.length) return null
            return <details className="picker-category" key={id} open={words ? true : undefined}>
              <summary>{group.name}<small>{matches.length}</small></summary>
              {matches.map(row)}
            </details>
          })}
        </div>}
        {(tab==="mine" || words) && <div className="picker-section">
          {custom.map(row)}
        </div>}
        {!(words ? catalog.length || custom.length : tab === 'catalog' ? catalog.length : custom.length) &&
          <div className="picker-empty">
            <SearchX size={32} strokeWidth={1.5} aria-hidden/>
            <strong role="status">{words || equipment ? 'Совпадений нет.' : tab === 'mine' ? 'Своих упражнений пока нет.' : 'Каталог пуст'}</strong>
            {(words || equipment) && <button type="button" className="data-button" onClick={()=>{
              setEquipment('')
              setQuery('')
              ref.current?.querySelector<HTMLInputElement>('.picker-search')?.focus()
            }}>Сбросить поиск</button>}
          </div>}
        <button className="picker-create" type="button" disabled={selected.length >= limit} onClick={() => setCreating(true)}>
          <Plus size={17} aria-hidden="true" /> Создать своё упражнение
        </button>
      </div>
      {selected.length > 0 && <footer className="picker-footer">
        <button type="button" className="data-button data-button-accent atlas-primary" onClick={() => choose(selected)}>
          Настроить выбранные ({selected.length})
        </button>
      </footer>}
    </>}
  </dialog>, document.body)
}
