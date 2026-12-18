import { useLocation, useSearchParams } from 'react-router-dom'
import { isDate } from '../../domain/dates'
import type { PassportRow } from '../../domain/exercisePassport'
import type { TrainingCycle } from '../../domain/training'
import { Field } from '../formFields'

export function usePassportPeriod() {
  const [params, setParams] = useSearchParams()
  const { state } = useLocation()
  const cycle = params.get('exerciseCycle') ?? ''
  const from = params.get('from') ?? ''
  const through = params.get('through') ?? ''
  const change = (patch: Record<string, string>) => setParams(current => {
    const next = new URLSearchParams(current)
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    return next
  }, { replace: true, preventScrollReset: true, state })
  const selection = { chartDate: '', chartRow: '' }
  const update = (key: string, value: string) => change({ ...(key === 'metric' ? {} : selection), [key]: value })
  const selectRow = (row: PassportRow) => change({ chartDate: row.date, chartRow: row.key })
  const reset = () => change({ ...selection, exerciseCycle: '', from: '', through: '' })
  const includes = (row: PassportRow) => (!cycle || row.membership.id === cycle) &&
    (!isDate(from) || row.date >= from) && (!isDate(through) || row.date <= through)
  const query = new URLSearchParams([...params].filter(([key]) => ['exerciseCycle', 'from', 'through'].includes(key))).toString()
  return { params, update, selectRow, reset, cycle, from, through, includes, query }
}

export function PassportFilters({ period, cycles }: { period: ReturnType<typeof usePassportPeriod>; cycles: TrainingCycle[] }) {
  return <div className="atlas-fields passport-filters">
    <Field label="Цикл упражнения"><select value={period.cycle} onChange={event => period.update('exerciseCycle', event.target.value)}>
      <option value="">Все циклы</option>
      {cycles.map(cycle => <option key={cycle.id} value={cycle.id}>{cycle.name}</option>)}
    </select></Field>
    <div className="atlas-fields">
      <Field label="С даты"><input type="date" value={period.from} max={period.through || undefined} onChange={event => period.update('from', event.target.value)} /></Field>
      <Field label="По дату"><input type="date" value={period.through} min={period.from || undefined} onChange={event => period.update('through', event.target.value)} /></Field>
    </div>
  </div>
}
