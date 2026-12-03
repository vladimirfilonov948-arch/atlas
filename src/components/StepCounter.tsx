import { useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'

interface CounterProps {
  label: string
  value: number | undefined
  minus?: (() => void) | undefined
  plus?: (() => void) | undefined
  note?: string
  disabled?: boolean
  unit?: string
  min?: number
  max?: number
  exact?: (value: number) => void
  exactOnly?: boolean
  decimals?: boolean
  children?: ReactNode
}

export function StepCounter({label,value,minus,plus,note,disabled=false,unit='',min=0,max,exact,exactOnly=false,decimals=false,children}:CounterProps) {
  const [draft,setDraft] = useState<string>()
  const trigger = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  const display = value===undefined ? '—' : value.toLocaleString('ru-RU',{maximumFractionDigits:3})
  const spokenValue = value === undefined ? `нет значения${unit ? ', единица измерения: ' + unit : ''}` : `${display} ${unit}`.trim()

  useLayoutEffect(() => {
    if (draft !== undefined || disabled || !restoreFocus.current) return
    restoreFocus.current = false
    if (document.activeElement === document.body) trigger.current?.focus()
  }, [draft, disabled])

  function closeEditor() {
    restoreFocus.current = true
    setDraft(undefined)
  }

  const readOnly = exactOnly && !exact
  return <div className="step-counter" role={readOnly ? 'group' : undefined} aria-label={readOnly ? label : undefined}>
    <span><strong>{label}</strong>{note && <small>{note}</small>}</span>
    {!exactOnly && <span className="sr-only" aria-live="polite">{label}: {spokenValue}</span>}
    {draft!==undefined && exact ? <form className="counter-editor" onSubmit={event=>{
      event.preventDefault()
      const number=Number(draft.replace(',','.'))
      if(!draft.trim() || !Number.isFinite(number) || (!decimals && !Number.isInteger(number)) || number<min || (max!==undefined && number>max)) return
      exact(number)
      closeEditor()
    }}>
      <input autoFocus aria-label={`Точное значение: ${label}${unit ? ', ' + unit : ''}`} type="number" required min={min} max={max} step={decimals?'any':1}
        value={draft} onChange={e=>setDraft(e.currentTarget.value)} />
      <button className="data-button" disabled={disabled}>Сохранить</button>
      <button type="button" className="data-button" onClick={closeEditor}>Отмена</button>
    </form> : <div className="counter-actions">
      {!exactOnly && <button type="button" className="data-button" aria-label={'Уменьшить: '+label} disabled={disabled || !minus} onClick={minus}>−</button>}
      {exact ? <button type="button" ref={trigger} className={exactOnly ? "data-button" : "counter-value"}
        aria-label={`Изменить: ${label} · ${spokenValue}`} disabled={disabled}
        onClick={()=>setDraft(value===undefined?'':String(value))}>{display} {unit}</button> : <b aria-hidden={!readOnly}>{display} {unit}</b>}
      {!exactOnly && <button type="button" className="data-button" aria-label={'Добавить: '+label} disabled={disabled || !plus} onClick={plus}>+</button>}
    </div>}
    {children}
  </div>
}
