import { useMemo, useState } from 'react'
import { performedExercises } from '../../domain/exercisePassport'
import { normalizeExerciseQuery } from '../../domain/exerciseCatalog'
import type { loadSchedule } from '../calendar/PlannedWorkout'
import { Field } from '../formFields'
import { PassportFilters, usePassportPeriod } from './PassportFilters'
import { PassportLink } from './PassportLink'

const pageSize = 24

export function ExerciseIndex({ data }: { data: Awaited<ReturnType<typeof loadSchedule>> | undefined }) {
  const period = usePassportPeriod()
  const [pages, setPages] = useState(1)
  const query = period.params.get('exerciseQuery') ?? ''
  const name = normalizeExerciseQuery(query)
  const entries = useMemo(() => data ? performedExercises(data.sessions, data.exercises, data.planned) : [], [data])
  const matches = entries.flatMap(entry => {
    if (name && ![entry.name, ...entry.aliases].some(alias => normalizeExerciseQuery(alias).includes(name))) return []
    const count = entry.rows.filter(period.includes).length
    return count ? [{ entry, count }] : []
  })
  return <section className="surface atlas-panel insight-panel passport-panel" aria-label="Выполненные упражнения">
    <h2>Выполненные упражнения</h2>
    <Field label="Поиск по истории"><input type="search" value={query} onChange={event => {
      setPages(1)
      period.update('exerciseQuery', event.target.value)
    }} /></Field>
    <PassportFilters period={period} cycles={data?.cycles ?? []} />
    {!matches.length ? <p className="data-description">{data ? 'За этот период упражнения не найдены.' : 'Загружаем историю…'}</p> :
      <ul className="passport-list">{matches.slice(0, pageSize * pages).map(({ entry, count }) => <li key={entry.id}>
        <PassportLink id={entry.id} query={period.query}>{entry.name}</PassportLink>
        <span className="data-description">{entry.archived && 'Архив · '}{count} выполн.</span>
      </li>)}</ul>}
    {matches.length > pageSize * pages && <button className="data-button" type="button" onClick={() => setPages(pages + 1)}>Показать ещё</button>}
  </section>
}
