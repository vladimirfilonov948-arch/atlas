import { useId, useMemo, useRef, useState } from 'react'
import { ChevronDown, Search } from 'lucide-react'
import { performedExercises } from '../../domain/exercisePassport'
import { normalizeExerciseQuery } from '../../domain/exerciseCatalog'
import type { loadSchedule } from '../calendar/PlannedWorkout'
import { PassportFilters, usePassportPeriod } from './PassportFilters'
import { ExercisePreview } from './ExerciseMenu'

const pageSize = 24

export function ExerciseIndex({ data }: { data: Awaited<ReturnType<typeof loadSchedule>> | undefined }) {
  const period = usePassportPeriod()
  const [pages, setPages] = useState(1)
  const [open, setOpen] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const listId = useId()
  const query = period.params.get('exerciseQuery') ?? ''
  const name = normalizeExerciseQuery(query)
  const entries = useMemo(() => data ? performedExercises(data.sessions, data.exercises, data.planned) : [], [data])
  const matches = entries.flatMap(entry => {
    if (name && ![entry.name, ...entry.aliases].some(alias => normalizeExerciseQuery(alias).includes(name))) return []
    const rows = entry.rows.filter(period.includes)
    return rows.length ? [{ ...entry, rows }] : []
  })
  if (open) matches.sort((a, b) => b.rows.at(-1)!.date.localeCompare(a.rows.at(-1)!.date) ||
    b.rows.at(-1)!.session.startedAt - a.rows.at(-1)!.session.startedAt)
  return <section className="surface atlas-panel insight-panel passport-panel exercise-index" aria-label="Выполненные упражнения">
    <h2>Выполненные упражнения</h2>
    <details className="workout-disclosure exercise-filters" open={period.query ? true : undefined}>
      <summary>Цикл и даты</summary>
      <PassportFilters period={period} cycles={data?.cycles ?? []} />
      {period.query && <button className="return-link" onClick={period.reset}>Сбросить период</button>}
    </details>
    <div className="exercise-search" data-open={open} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
    }} onKeyDown={event => {
      if (event.key === 'Escape' && open) {
        event.preventDefault()
        toggle.current?.focus({ preventScroll: true })
        setOpen(false)
        return
      }
      const links = Array.from(list.current?.querySelectorAll('a') ?? [])
      const i = links.findIndex(link => link === event.target)
      if (event.target === input.current && event.key === 'Enter' && !event.nativeEvent.isComposing) {
        links[0]?.click()
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        setOpen(true)
        if (event.key === 'ArrowUp' && i === 0) input.current?.focus()
        else links[event.key === 'ArrowDown' ? Math.min(i + 1, links.length - 1) : i < 0 ? links.length - 1 : i - 1]?.focus()
      }
    }}>
      <div className="exercise-search-input">
        <Search size={18} aria-hidden />
        <input ref={input} type="search" aria-label="Поиск по истории" placeholder="Поиск по истории"
          value={query} aria-controls={listId} autoComplete="off" onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)} onChange={event => {
            setPages(1)
            setOpen(true)
            if (list.current) list.current.scrollTop = 0
            period.update('exerciseQuery', event.target.value)
          }} />
        <button ref={toggle} type="button" aria-controls={listId} aria-expanded={open}
          aria-label={open ? 'Свернуть список упражнений' : 'Раскрыть список упражнений'}
          onClick={() => setOpen(!open)}><ChevronDown size={18} aria-hidden /></button>
      </div>
      <div className="exercise-results" id={listId} ref={list}>
        {!matches.length ? <p className="data-description">{!data ? 'Загружаем историю…' : name ?
          'Совпадений нет. Попробуйте другое название.' : 'За этот период упражнения не найдены.'}</p> :
          matches.slice(0, pageSize * pages).map(entry =>
            <ExercisePreview key={entry.id} entry={entry} query={period.query} includeCount />)}
        {matches.length > pageSize * pages && <button className="data-button" type="button" onClick={() => setPages(pages + 1)}>Показать ещё</button>}
      </div>
    </div>
  </section>
}
