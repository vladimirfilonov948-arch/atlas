import { useMemo } from 'react'
import { CalendarDays, CalendarCheck, Repeat2, Target, Dumbbell, CalendarRange } from 'lucide-react'
import { Stat } from './Stat'
import { Link, useSearchParams } from 'react-router-dom'
import { cycleExerciseChanges, cycleObservation } from '../../domain/cycleComparison'
import type { CycleObservation } from '../../domain/cycleComparison'
import { formatDay, todayDate } from '../../domain/dates'
import { recordLabels } from '../../domain/analytics'
import { cycleWeeks } from '../../domain/training'
import { intakeNames } from '../../domain/wellness'
import { loadKinds, muscles, weightUnits } from '../../domain/workouts'
import { PassportLink } from '../passport/PassportLink'
import { Field } from '../formFields'
import type { loadSchedule } from '../calendar/PlannedWorkout'
import type { useMeasurements } from '../measurements/MeasurementsPage'
import type { useNutrition } from '../nutrition/useNutrition'
import { InsightChart, insightNumber as fmt, signedNumber } from './InsightChart'

const dateLabel = (date: string) => formatDay(date) + ' ' + date.slice(0, 4)
const number = (value: number | undefined, unit = '') => value === undefined ? '—' : fmt.format(value) + unit

function CycleTotals({ result }: { result: CycleObservation }) {
  const { counts, cycle } = result
  const today = todayDate()
  const status = result.shortened ? (today <= cycle.end ? 'Даты сокращены' : 'Завершён досрочно') :
    today < cycle.start ? 'Запланирован' : today <= cycle.end ? 'Идёт' : 'Завершён'
  return <article className="passport-cycle" aria-label={cycle.name}>
    <h3>{cycle.name}</h3>
    <p className="data-description">{status} · {dateLabel(result.start)} — {dateLabel(result.selectedEnd)}</p>
    <dl className="passport-summary">
      <Stat icon={CalendarDays} label="Наблюдаемые дни">{result.days}</Stat>
      <Stat icon={CalendarCheck} label="Тренировки">{result.days ? counts.done : '—'}</Stat>
      <Stat icon={Repeat2} label="Частота">{number(result.frequency, ' / нед.')}</Stat>
      <Stat icon={Target} label="Выполнение плана">{counts.planned ? `${result.completed}/${counts.planned} · ${fmt.format(result.completed * 100 / counts.planned)}%` : '—'}</Stat>
      <Stat icon={Dumbbell} label="Рабочие подходы">{result.days ? counts.work : '—'}</Stat>
      <Stat icon={CalendarRange} label="Подходы в неделю">{number(result.workPerWeek)}</Stat>
    </dl>
    {result.days > 0 && <>
      <p className="data-description">По {dateLabel(result.end)}</p>
      <dl className="training-schedule">
        <div><dt>Вне плана</dt><dd>{result.unscheduled}</dd></div>
        <div><dt>Пропущено</dt><dd>{counts.skipped}</dd></div>
        <div><dt>Отменено</dt><dd>{counts.cancelled}</dd></div>
      </dl>
    </>}
    {!!result.conflicts && <p className="data-description">Несогласованная принадлежность · {result.conflicts} сесс. за период</p>}
  </article>
}

export function CycleComparison({ data, measurements, nutrition }: {
  data: Awaited<ReturnType<typeof loadSchedule>> | undefined
  measurements: ReturnType<typeof useMeasurements>['data']
  nutrition: ReturnType<typeof useNutrition>['data']
}) {
  const [params, setParams] = useSearchParams()
  const cycles = data?.cycles ?? []
  const ordered = useMemo(() => [...cycles].sort((a, b) => b.start.localeCompare(a.start) || a.id.localeCompare(b.id)), [cycles])
  const primary = ordered.find(cycle => cycle.id === params.get('cycleA')) ?? ordered[1]
  const secondary = ordered.find(cycle => cycle.id === params.get('cycleB')) ?? ordered.find(cycle => cycle.id !== primary?.id)
  const maxWeeks = primary && secondary ? Math.min(cycleWeeks(primary).length, cycleWeeks(secondary).length) : 0
  const weeks = Number(params.get('compareWeeks')) || undefined
  const chosenWeeks = weeks && weeks > 0 && weeks <= maxWeeks ? weeks : undefined
  const update = (key: string, value: string) => setParams(current => {
    const next = new URLSearchParams(current)
    if (value) next.set(key, value)
    else next.delete(key)
    next.set('compare', '1')
    return next
  }, { replace: true, preventScrollReset: true })
  const results = useMemo(() => data && primary && secondary && primary.id !== secondary.id
    ? [cycleObservation(primary, chosenWeeks, data, measurements?.measurements ?? [], nutrition),
      cycleObservation(secondary, chosenWeeks, data, measurements?.measurements ?? [], nutrition)] as const : undefined,
  [primary, secondary, chosenWeeks, data, measurements, nutrition])
  const changes = results ? cycleExerciseChanges(...results) : []
  const measurementIds = new Set(results?.flatMap(result => result.measurements.map(metric => metric.key)))
  const metricNames = new Map(measurements?.metrics.map(metric => [metric.id, metric]))
  const volumeKeys = new Set(results?.flatMap(result => Object.keys(result.counts.volume)))

  return <details className="surface atlas-panel workout-disclosure passport-panel atlas-centered-disclosure cycle-comparison" id="cycle-comparison"
    open={params.get('compare') === '1' ? true : undefined}>
    <summary>Сравнение циклов</summary>
    {ordered.length < 2 ? <p className="data-description">Для сравнения нужны два тренировочных цикла.</p> : <>
      <div className="atlas-fields passport-filters">
        <Field label="Первый цикл"><select value={primary?.id} onChange={event => update('cycleA', event.target.value)}>
          {ordered.map(cycle => <option key={cycle.id} value={cycle.id}>{cycle.name}</option>)}
        </select></Field>
        <Field label="Второй цикл"><select value={secondary?.id} onChange={event => update('cycleB', event.target.value)}>
          {ordered.map(cycle => <option key={cycle.id} value={cycle.id}>{cycle.name}</option>)}
        </select></Field>
        <Field label="Сопоставимый отрезок"><select value={chosenWeeks ?? ''} onChange={event => update('compareWeeks', event.target.value)}>
          <option value="">Весь цикл</option>
          {Array.from({ length: maxWeeks }, (_, index) => <option key={index + 1} value={index + 1}>Первые {index + 1} нед.</option>)}
        </select></Field>
      </div>
      {!results ? <p className="data-description">Выберите разные циклы.</p> : <>
        <div className="passport-compare-grid passport-cycle-totals">{results.map(result => <CycleTotals key={result.cycle.id} result={result} />)}</div>
        <details className="workout-disclosure">
          <summary>Объём и упражнения</summary>
          <div className="passport-compare-grid">{results.map(result => <article key={result.cycle.id}>
            <h3>{result.cycle.name}</h3>
            <p>{[result.reps !== undefined && number(result.reps, ' повт.'), result.timedSeconds !== undefined && number(result.timedSeconds, ' с рабочего времени')].filter(Boolean).join(' · ') || 'Нет данных о повторах или времени.'}</p>
            <ul className="passport-list">{[...volumeKeys].map(key => {
              const [kind, unit, basis] = key.split(':')
              return <li key={key}><span>{loadKinds[kind as keyof typeof loadKinds]}</span>
                <strong>{number(result.counts.volume[key], ' ' + weightUnits[unit as keyof typeof weightUnits] + '·повт.' + (basis === 'perDumbbell' ? ' на гантель' : ''))}</strong></li>
            })}</ul>
            <details className="workout-disclosure"><summary>Распределённая нагрузка</summary>
              <ul className="passport-list">{Object.entries(result.counts.direct).map(([muscle, value]) => <li key={muscle}>
                <span>{muscles[muscle as keyof typeof muscles]}</span><strong>{fmt.format(value)} экв. подх.</strong></li>)}</ul>
            </details>
            <details className="workout-disclosure"><summary>Личные рекорды · {result.records.length}</summary>
              <ul className="passport-list">{result.records.map(({ result: record, kind, value }, i) => <li key={i}>
                <PassportLink id={record.exercise.exerciseId}>{record.exercise.name}</PassportLink>
                <span>{recordLabels[kind]} · {fmt.format(value)} · {dateLabel(record.date)}</span>
              </li>)}</ul>
            </details>
          </article>)}</div>
          <h3>Динамика упражнений</h3>
          {!changes.length && <p className="data-description">За эти отрезки нет выполненных упражнений.</p>}
          <ul className="passport-list">{changes.map(change => <li key={change.id}>
            <PassportLink id={change.id} query={change.state === 'Новое' ? new URLSearchParams({ exerciseCycle: results[1].cycle.id }).toString() : ''}>{change.name}</PassportLink>
            {change.state === 'Сопоставимо' ? <div>
              <strong>{signedNumber.format(change.comparison.delta)} {change.current.exercise.base.kind === 'timed' ? 'с' : 'повт.'}
                {change.comparison.percent === undefined ? '' : ' · ' + signedNumber.format(change.comparison.percent) + '%'}</strong>
              <p className="data-description"><b>{change.comparison.previous} → {change.comparison.current}</b> · {dateLabel(change.previous.date)} – {dateLabel(change.current.date)} · {change.leftCount}/{change.rightCount} наблюд.</p>
            </div> : <span className="data-description">{change.state}</span>}
          </li>)}</ul>
        </details>
        <details className="workout-disclosure">
          <summary>Масса тела и замеры</summary>
          {!measurementIds.size && <p className="data-description">Записей за эти отрезки нет.</p>}
          {[...measurementIds].map(id => {
            const label = id === 'weight' ? 'Масса тела' : metricNames.get(id)?.name ?? id
            const unit = id === 'weight' ? 'кг' : metricNames.get(id)?.unit ?? ''
            return <div key={id} className="insight-block">
              <h3>{label}</h3>
              <InsightChart label={label} unit={unit} selectByDate lines={results.map((result, index) => ({
                name: (index + 1) + '. ' + result.cycle.name, tone: index ? 'accent' : 'gold', interactive: true,
                points: result.measurements.find(metric => metric.key === id)?.rows ?? [],
              }))} />
              <ul className="passport-list">{results.map(result => {
                const metric = result.measurements.find(row => row.key === id)
                return <li key={result.cycle.id}><span>{result.cycle.name}</span>{metric
                  ? <span>{fmt.format(metric.rows[0]!.value)} {unit}{metric.delta !== undefined && ` → ${fmt.format(metric.rows.at(-1)!.value)} ${unit} · ${signedNumber.format(metric.delta)} ${unit}`} · {metric.rows.length} запис.</span>
                  : <span>—</span>}</li>
              })}</ul>
              <Link className="return-link" to="/measurements">Открыть замеры</Link>
            </div>
          })}
        </details>
        <details className="workout-disclosure">
          <summary>Выполнение целей питания</summary>
          <div className="passport-compare-grid">{results.map(result => <article key={result.cycle.id}>
            <h3>{result.cycle.name}</h3>
            <p className="data-description">Заполнено <b>{result.daysWithIntake} из {result.days}</b> дней</p>
            <ul className="passport-list">{result.nutrition.map(item => <li key={item.key}><span>{intakeNames[item.key]}</span>
              {item.count ? <div><strong>{number(item.actual, item.key === 'kcal' ? ' ккал' : ' г')}</strong>
                <span className="data-description"> · {signedNumber.format(item.delta!)} к расчётной цели · {item.count} дн.</span>
              </div> : <span>—</span>}</li>)}</ul>
            <Link className="return-link" to={'/nutrition?date=' + result.end}>Открыть дневник питания</Link>
          </article>)}</div>
        </details>
      </>}
    </>}
  </details>
}
