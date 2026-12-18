import { useMemo, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { performedExercises } from '../../domain/exercisePassport'
import { normalizeExerciseQuery } from '../../domain/exerciseCatalog'
import { formatDay } from '../../domain/dates'
import type { loadSchedule } from '../calendar/PlannedWorkout'
import { PassportLink } from './PassportLink'
import { ProgressMenu } from './ProgressMenu'
import { lineSegments, number, progressPoints, progressSeries, unitFor } from './progress'
import { usePassportPeriod } from './PassportFilters'

type Data = Awaited<ReturnType<typeof loadSchedule>>
type Entry = ReturnType<typeof performedExercises>[number]

export function ExercisePreview({ entry, query, includeCount }: { entry: Entry; query: string; includeCount?: boolean }) {
  const latest = entry.rows.at(-1)!
  const { seriesRows, metric } = progressSeries(entry.rows, new URLSearchParams())
  const points = progressPoints(seriesRows.slice(-12), metric)
  const value = latest.fact && points.at(-1)?.value
  const values = points.flatMap(point => point.value ?? [])
  const min = Math.min(...values)
  const range = Math.max(...values) - min
  const x = (index: number) => 4 + 72 * index / Math.max(1, points.length - 1)
  const y = (v: number) => range ? 28 - (v - min) * 22 / range : 17
  return <PassportLink id={entry.id} className="exercise-preview" query={query} {...(includeCount && { label: entry.name })}>
    <span><strong>{entry.name}</strong><small>{formatDay(latest.date)}{includeCount && ' · ' + entry.rows.length + ' выполн.'}{entry.archived && ' · архив'}</small></span>
    {value !== undefined && points.length > 1 && <svg viewBox="0 0 80 34" aria-hidden="true">
      {lineSegments(points, x, y).map((line, i) => <polyline key={i} points={line.join(' ')} />)}
      {points.map(({ row, value }, i) => value !== undefined && <circle key={row.key} cx={x(i)} cy={y(value)} r={i === points.length - 1 ? 3 : 1.5} />)}
    </svg>}
    <strong>{value === undefined ? latest.fact ? 'Подходы' : 'Разминка' : number.format(value) + ' ' + unitFor(latest, metric)}</strong>
    <ChevronRight size={16} aria-hidden />
  </PassportLink>
}

function RecentExercises({ data }: { data: Data }) {
  const [query, setQuery] = useState('')
  const period = usePassportPeriod()
  const key = normalizeExerciseQuery(query)
  const entries = useMemo(() => performedExercises(data.sessions, data.exercises, data.planned), [data])
  const matches = entries.flatMap(entry => {
    if (key && ![entry.name, ...entry.aliases].some(alias => normalizeExerciseQuery(alias).includes(key))) return []
    const rows = entry.rows.filter(period.includes)
    return rows.length ? [{ ...entry, rows }] : []
  }).sort((a, b) => b.rows.at(-1)!.date.localeCompare(a.rows.at(-1)!.date) ||
    b.rows.at(-1)!.session.startedAt - a.rows.at(-1)!.session.startedAt)
  return <>
    <input type="search" aria-label="Найти упражнение" placeholder="Найти упражнение" value={query} onChange={e => setQuery(e.target.value)} />
    {period.query && <button className="data-button" onClick={period.reset}>Сбросить период упражнений</button>}
    {matches.length ? <div className="exercise-previews">{matches.slice(0, 8).map(entry =>
      <ExercisePreview key={entry.id} entry={entry} query={period.query} />)}</div> :
      <p className="data-description">{entries.length ? 'По этим условиям упражнений нет.' : 'Здесь появятся упражнения из завершённых тренировок.'}</p>}
    {matches.length > 8 && <p className="data-description">Показаны 8 последних из {matches.length}. Уточните название в поиске.</p>}
  </>
}

export function ExerciseMenu({ data }: { data: Data | undefined }) {
  return <ProgressMenu title="Недавние упражнения" label="Упражнения">
    {() => data ? <RecentExercises data={data} /> : <p>Загружаем историю…</p>}
  </ProgressMenu>
}
