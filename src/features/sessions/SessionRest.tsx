import { SetDial } from './SetDial'
import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Pause, Play } from 'lucide-react'
import { remainingRest, startRest } from '../../domain/sessions'
import type { RestTimer } from '../../domain/sessions'
import { DurationField } from '../DurationField'
import { timeLabel } from './sessionLabels'

export function SessionRest({ rest, now, paused, onChange, compact = false, goalCards, beforeActions, onEditingChange }: {
  goalCards?: ReactNode; beforeActions?: ReactNode; compact?: boolean; rest: RestTimer; now: number; paused: boolean
  onChange: (next: RestTimer | null) => void
  onEditingChange?: (open: boolean) => void
}) {
  const [durationRevision, setDurationRevision] = useState(0)
  const [precise, setPrecise] = useState(false)
  const preciseTrigger = useRef<HTMLButtonElement>(null)
  const left = remainingRest(rest, now)
  const running = rest.deadline !== null && left > 0

  function adjust(seconds: number) {
    const at = Date.now()
    const current = remainingRest(rest, at)
    const next = Math.max(0, Math.min(3_600_000, current + seconds * 1000))
    onChange({
      ...rest, durationMs: Math.max(Math.ceil(next / 1000) * 1000, Math.min(3_600_000, rest.durationMs + seconds * 1000)),
      remainingMs: next, deadline: running && next ? at + next : null,
    })
  }

  const skip = <button className="data-button skip-rest" type="button" onClick={() => onChange(null)}>Пропустить отдых</button>
  const pauseLabel = running ? 'Пауза отдыха' : 'Продолжить отдых'
  function closePrecise() {
    setPrecise(false)
    onEditingChange?.(false)
    preciseTrigger.current?.focus()
  }
  const reset = <button className="data-button rest-reset" type="button" aria-label="Сбросить отсчёт" title="Сбросить отсчёт" disabled={paused} onClick={() => {
    setDurationRevision((revision) => revision + 1)
    onChange(startRest(rest.durationMs / 1000, Date.now(), rest.setId))
    if (compact) closePrecise()
  }}>{compact ? 'Сброс' : 'Сбросить отсчёт'}</button>
  const durationForm = <form className="week-form rest-duration" onSubmit={(event) => {
    event.preventDefault()
    const value = new FormData(event.currentTarget).get('duration')
    const custom = typeof value === 'string' && value !== '' ? Number(value) : NaN
    if (!paused && Number.isInteger(custom) && custom >= 0 && custom <= 3600) {
      const next = startRest(custom, Date.now(), rest.setId)
      onChange(running || (compact && rest.deadline !== null) ? next : { ...next, deadline: null })
      setDurationRevision((revision) => revision + 1)
      if (compact) closePrecise()
    }
  }}>
    <DurationField key={durationRevision} name="duration" label="Длительность отдыха" disabled={paused}
      initial={rest.durationMs / 1000} min={0} max={3600} shortUnits={compact} />
    {compact ? <><button className="data-button data-button-accent" aria-label="Сохранить отдых" disabled={paused}>
      <span className="rest-save-full">Сохранить</span><span className="rest-save-short">Готово</span>
    </button>
      <button className="data-button" type="button" onClick={closePrecise}>Отмена</button>{reset}</>
      : <button className="data-button" disabled={paused}>Установить</button>}
  </form>
  return (
    <section className={compact ? "surface calendar-panel session-rest session-rest-compact" : "surface calendar-panel session-rest"} aria-label="Таймер отдыха">
      {!compact && <div className="session-line">
        <h2>Отдых</h2><strong className="session-clock" aria-label="Осталось отдыха">{timeLabel(left)}</strong>
      </div>}
      {beforeActions}
      {compact ? <div className="guide-approach">
        <button className="guide-hero rest-clock" ref={preciseTrigger} type="button" aria-label="Точная настройка отдыха"
          aria-expanded={precise} onClick={() => {
            if (precise) closePrecise()
            else { setPrecise(true); onEditingChange?.(true) }
          }}><span>{running || !left ? 'Отдых' : 'Пауза'}</span><strong>{timeLabel(left)}</strong>
          <SetDial rest={left / Math.max(1, rest.durationMs)} /></button>{goalCards}
      </div> : <p className="data-description" aria-live="polite">{left === 0 ? 'Отдых завершён' : running ? 'Идёт отсчёт' : 'На паузе'}</p>}
      {!precise && <><div className="rest-controls">
        {compact && <button className="data-button" type="button" disabled={paused} onClick={()=>adjust(-30)}>−30 с</button>}
        <button className="data-button" type="button" aria-label={pauseLabel} disabled={paused || !left} onClick={() => {
          const at = Date.now()
          const remainingMs = remainingRest(rest, at)
          onChange({ ...rest, remainingMs, deadline: running ? null : at + remainingMs, resumeWithSession: false })
        }}>{compact ? running ? <Pause size={18} aria-hidden /> : <Play size={18} aria-hidden /> : pauseLabel}</button>
        {compact && <button className="data-button" type="button" disabled={paused} onClick={()=>adjust(30)}>+30 с</button>}
      </div>
      {skip}</>}
      {!compact && <div className="data-actions">
        {[-30, -15, 15, 30].map((seconds) => (
          <button className="data-button" type="button" disabled={paused} key={seconds}
            onClick={() => { setDurationRevision((revision) => revision + 1); adjust(seconds) }}>{seconds > 0 ? '+' : '−'}{Math.abs(seconds)} с</button>
        ))}
      </div>}
      {compact ? precise && <div className="rest-precise" onKeyDown={event => {
          if (event.key === 'Escape') { event.preventDefault(); closePrecise() }
        }}>{durationForm}</div> : <details><summary>Точная настройка отдыха</summary>{reset}{durationForm}</details>}
    </section>
  )
}
