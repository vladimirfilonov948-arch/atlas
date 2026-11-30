import { useState } from 'react'
import { remainingRest, startRest } from '../../domain/sessions'
import type { RestTimer } from '../../domain/sessions'
import { Field } from '../formFields'
import { timeLabel } from './sessionLabels'

export function SessionRest({ rest, now, paused, onChange, compact=false }: {
  compact?:boolean; rest: RestTimer; now: number; paused: boolean; onChange: (next: RestTimer | null) => void
}) {
  const [duration, setDuration] = useState<string>()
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

  const custom = duration === undefined ? rest.durationMs / 1000 : Number(duration)
  return (
    <section className="surface calendar-panel session-rest" aria-label="Таймер отдыха">
      {!compact && <div className="session-line">
        <h2>Отдых</h2><strong className="session-clock" aria-label="Осталось отдыха">{timeLabel(left)}</strong>
      </div>}
      <p className="data-description">{left === 0 ? 'Отдых завершён' : running ? 'Идёт отсчёт' : 'На паузе'}</p>
      <div className="rest-controls">
        {compact && <button className="data-button" type="button" disabled={paused} onClick={()=>adjust(-30)}>−30 с</button>}
        <button className="data-button" type="button" disabled={paused || !left} onClick={() => {
          const at = Date.now()
          const remainingMs = remainingRest(rest, at)
          onChange({ ...rest, remainingMs, deadline: running ? null : at + remainingMs, resumeWithSession: false })
        }}>{running ? 'Пауза отдыха' : 'Продолжить отдых'}</button>
        {compact && <button className="data-button" type="button" disabled={paused} onClick={()=>adjust(30)}>+30 с</button>}
      </div>
      <button className="data-button skip-rest" type="button" onClick={() => onChange(null)}>Пропустить отдых</button>
      <div className="data-actions">
        {(compact ? [] : [-30, -15, 15, 30]).map((seconds) => (
          <button className="data-button" type="button" disabled={paused} key={seconds}
            onClick={() => { setDuration(undefined); adjust(seconds) }}>{seconds > 0 ? '+' : '−'}{Math.abs(seconds)} с</button>
        ))}
      </div>
      <details><summary>Точная настройка отдыха</summary>
        <button className="data-button" type="button" disabled={paused} onClick={() => {
          setDuration(undefined)
          onChange(startRest(rest.durationMs / 1000, Date.now(), rest.setId))
        }}>Сбросить отсчёт</button>

      <form className="week-form" onSubmit={(event) => {
        event.preventDefault()
        if (!paused && Number.isInteger(custom) && custom >= 0 && custom <= 3600) {
          const next = startRest(custom, Date.now(), rest.setId)
          onChange(running ? next : { ...next, deadline: null })
          setDuration(undefined)
        }
      }}>
        <Field label="Длительность отдыха, с"><input type="number" min={0} max={3600} required
          disabled={paused} value={duration ?? String(rest.durationMs / 1000)}
          onChange={(event) => setDuration(event.currentTarget.value)} /></Field>
        <button className="data-button" disabled={paused}>Установить</button>
      </form></details>
    </section>
  )
}
