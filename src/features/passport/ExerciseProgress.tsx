import { useMemo, useState } from 'react'
import { ArrowDownRight, ArrowUpRight, ChevronLeft, ChevronRight, ChevronDown, ChevronsRight } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { isEarlierCompleted } from '../../domain/analytics'
import { formatDay } from '../../domain/dates'
import { passportComparison } from '../../domain/exercisePassport'
import type { PassportRow } from '../../domain/exercisePassport'
import { forecastProgression } from '../../domain/guidedProgression'
import { weekTypes } from '../../domain/training'
import { weightLabel } from '../sessions/sessionLabels'
import type { ChartMarker } from '../insights/InsightChart'
import type { usePassportPeriod } from './PassportFilters'
import { ProgressPlot } from './ProgressPlot'
import { dateLabel, metricLabels, metricTitle, number, previousPoint, progressPoints, reading, unitFor } from './progress'
import type { progressSeries } from './progress'

const signedNumber = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3, signDisplay: 'exceptZero' })

export function rowContext(row: PassportRow, cycles: Map<string, string>) {
  const week = row.session.week
  return row.membership.conflict ? 'Принадлежность к циклу не согласована' : row.membership.id
    ? [cycles.get(row.membership.id) ?? week?.cycleName ?? 'Сохранённый цикл',
      week && (week.type === 'light' ? 'Разгрузочная неделя' : weekTypes[week.type] + ' неделя') + ' № ' + week.number].filter(Boolean).join(' · ')
    : 'Вне цикла'
}

export function SessionSource({ row }: { row: PassportRow }) {
  const { pathname, search, state } = useLocation()
  const back = new URLSearchParams(search)
  back.set('chartDate', row.date)
  back.set('chartRow', row.key)
  return <Link className="return-link" to={'/workouts/session/' + encodeURIComponent(row.session.id)}
    state={{ fromPassport: pathname + '?' + back, passportOrigin: state?.passportFrom }}>Открыть тренировку</Link>
}

function SetTable({ row }: { row: PassportRow }) {
  const { base } = row.exercise
  const weighted = row.sets.some(set => set.actual?.weight !== undefined)
  const timed = base.kind === 'timed'
  const rir = row.sets.some(set => set.actual?.rir !== undefined)
  let work = 0
  let warmup = 0
  const cell = (value: number | undefined) => value === undefined ? '—' : number.format(value)
  return <table className="progress-sets" aria-label="Подходы тренировки">
    <thead><tr><th>Подход</th>{weighted && <th>Вес, {weightLabel(base)}</th>}<th>{timed ? 'Время, с' : 'Повторы'}</th>{rir && <th>RIR</th>}</tr></thead>
    <tbody>{row.sets.map(set => {
      const actual = set.actual!
      const warm = set.kind === 'warmup'
      return <tr key={set.id} data-warmup={warm || undefined}>
        <th scope="row">{warm ? 'Разминка ' + ++warmup : ++work}</th>
        {weighted && <td>{cell(actual.weight)}</td>}<td>{cell(timed ? actual.seconds : actual.reps)}</td>
        {rir && <td>{cell(actual.rir)}</td>}
      </tr>
    })}</tbody>
  </table>
}

function PlanLine({ row, rows }: { row: PassportRow; rows: PassportRow[] }) {
  if (!row.fact) return null
  const plans = forecastProgression(row.session, row.exercise).analysis.comparisons
  const original = plans?.fullOriginalPlan
  const current = plans?.fullCurrentPlan
  const same = original && current && original.reference === current.reference && original.referenceSets === current.referenceSets
  const unit = row.exercise.base.kind === 'timed' ? 'с' : 'повт.'
  const prior = rows.slice().reverse().find(other => isEarlierCompleted(other.session, row.session) && passportComparison(row, other))
  const delta = prior && passportComparison(row, prior)
  if (!original && !current && !delta) return null
  return <div className="passport-plan-line">
    {original && <span>{same ? 'Факт к обоим планам' : 'Факт к исходному плану'} {original.actual}/{original.reference} {unit}
      {original.actualSets !== original.referenceSets && ` · ${original.actualSets}/${original.referenceSets} подх.`}</span>}
    {current && !same && <span>Факт к актуальному плану {current.actual}/{current.reference} {unit}
      {current.actualSets !== current.referenceSets && ` · ${current.actualSets}/${current.referenceSets} подх.`}</span>}
    {prior && delta && <span>Всего к {dateLabel(prior.date)} {signedNumber.format(delta.delta)} {unit}
      {delta.percent === undefined ? '' : ' · ' + signedNumber.format(delta.percent) + '%'}</span>}
  </div>
}

export function SessionDetails({ row, rows, cycles }: { row: PassportRow; rows: PassportRow[]; cycles: Map<string, string> }) {
  return <section className="surface atlas-panel progress-session" aria-label="Выбранная тренировка">
    <div>
      <div className="progress-row"><h2>{row.session.name}</h2><span>{dateLabel(row.date)}</span></div>
      <p className="data-description">{rowContext(row, cycles)}</p>
    </div>
    {row.fact ? <p className="progress-totals">Рабочих подходов <b>{row.fact.sets.length}</b>
      {row.exercise.base.kind !== 'timed' && row.fact.sets.every(set => set.reps !== undefined) &&
        <> · Повторений <b>{number.format(row.fact.reps)}</b></>}</p> : <p>Нет подтверждённых рабочих подходов.</p>}
    <SetTable row={row} />
    <PlanLine row={row} rows={rows} />
    <div className="passport-chart-source"><SessionSource row={row} /></div>
  </section>
}

type ProgressProps = {
  model: ReturnType<typeof progressSeries>; period: ReturnType<typeof usePassportPeriod>
  cycles: Map<string, string>; markers: ChartMarker[]; rows: PassportRow[]
}

export function PeriodChange({ model }: { model: ProgressProps['model'] }) {
  const { seriesRows, metric } = model
  const last = seriesRows.at(-1)
  if (!last) return null
  const first = seriesRows.find(row => isEarlierCompleted(row.session, last.session) &&
    reading(row, metric) !== undefined && passportComparison(last, row, metric))
  if (!first) return null
  const from = reading(first, metric)
  const to = reading(last, metric)
  if (from === undefined || to === undefined) return null
  const change = from > 0 ? (to - from) * 100 / from : undefined
  return <div className="progress-change">
    <div><p>{metricTitle(last, metric)}</p>
      <strong>{number.format(from)} → {number.format(to)} {unitFor(last, metric)}</strong>
    </div>
    <div><p>{dateLabel(first.date)} – {dateLabel(last.date)}</p>
      <b>{change === undefined ? signedNumber.format(to - from) + ' ' + unitFor(last, metric) : signedNumber.format(change) + '%'}</b>
    </div>
  </div>
}

export function ExerciseProgress({ model, period, cycles, markers, rows }: ProgressProps) {
  const { seriesRows, metric, available, groups } = model
  const points = useMemo(() => progressPoints(seriesRows, metric), [seriesRows, metric])
  const [preview, setPreview] = useState<number>()
  const key = period.params.get('chartRow')
  const date = period.params.get('chartDate')
  const requested = points.findIndex(p => key ? p.row.key === key : p.row.date === date)
  const latest = points.length - 1
  const index = preview !== undefined && points[preview] ? preview : requested < 0 ? latest : requested
  const { row, value, label } = points[index]!
  const select = (i: number) => period.selectRow(points[i]!.row)
  const unit = unitFor(row, metric)
  const comparison = previousPoint(points, index, metric)
  const delta = comparison?.change
  const missing = value === undefined ? 'Показатель не записан' :
    index === 0 ? (groups.size > 1 ? 'Первый результат в этой серии' : 'Первый результат за период') :
    'Нет сопоставимых подходов за период'
  return <div className="progress-grid-layout">
    <div className="surface atlas-panel progress-chart">
      <div className="progress-metrics" role="group" aria-label="Показатель">
        {available.map(key => {
          const amount = reading(row, key)
          const units = unitFor(row, key)
          return <button key={key} type="button" aria-pressed={key === metric} disabled={available.length === 1}
            aria-label={metricLabels[key]} onClick={() => period.update('metric', key)}>
            <span>{metricLabels[key]}</span>
            <strong data-large={amount !== undefined && number.format(amount).length > 7 || undefined}>{amount === undefined ? '—' : number.format(amount)} <small>{units}</small></strong>
          </button>
        })}
      </div>
      <div className="progress-summary" role="status" aria-atomic="true">
        <span>{metricTitle(row, metric)}</span>
        <span className="sr-only">{label}, {value === undefined ? 'нет значения' : number.format(value) + ' ' + unit}</span>
        <div className="progress-difference">
          {comparison && delta !== undefined ? <>
            <b>{delta > 0 ? <ArrowUpRight size={18} aria-hidden /> : delta < 0 ? <ArrowDownRight size={18} aria-hidden /> : null}
              {delta === 0 ? 'Без изменений' : signedNumber.format(delta) + ' ' + unit}</b>
            <span>к {comparison.prior.row.date === row.date ? comparison.prior.label : formatDay(comparison.prior.row.date) +
              (comparison.prior.row.date.slice(0, 4) !== row.date.slice(0, 4) ? ' ' + comparison.prior.row.date.slice(0, 4) : '')}</span>
          </> : missing}
        </div>
      </div>
      <ProgressPlot points={points} active={index} preview={setPreview} select={select} unit={unit} markers={markers} bars={metric === 'volume'} />
      <div className="progress-cursor">
        <button className="icon-button" disabled={!index} aria-label="Предыдущая тренировка" onClick={() => select(index - 1)}><ChevronLeft size={18} /></button>
        <label className="progress-date">
          <span>{index === latest ? 'Последняя тренировка' : 'Выбранная тренировка'}</span>
          <b>{label}<ChevronDown size={16} aria-hidden /></b>
          <select aria-label="Дата на графике" value={row.key} onChange={event => period.selectRow(seriesRows.find(r => r.key === event.target.value)!)}>
            {points.slice().reverse().map(point => <option value={point.row.key} key={point.row.key}>{point.label}</option>)}
          </select>
        </label>
        <button className="icon-button" disabled={index === latest} aria-label="Следующая тренировка" onClick={() => select(index + 1)}><ChevronRight size={18} /></button>
      </div>
      {index !== latest && preview === undefined && <button className="progress-last" type="button" onClick={() => select(latest)}>К последней тренировке <ChevronsRight size={16} aria-hidden /></button>}
    </div>
    <SessionDetails row={row} rows={rows} cycles={cycles} />
  </div>
}
