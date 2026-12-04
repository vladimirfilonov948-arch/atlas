import { useCallback, useMemo, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { PageHeading } from '../../components/ui'
import { atlasRepository } from '../../data/repository'
import { recordLabels, strengthForecast } from '../../domain/analytics'
import { formatDay, todayDate } from '../../domain/dates'
import { catalogById, equipmentNames } from '../../domain/exerciseCatalog'
import { passportComparison, passportContext, passportMetrics, passportValue, performedExercises, passportForecast, passportRecords } from '../../domain/exercisePassport'
import type { PassportMetric, PassportRow } from '../../domain/exercisePassport'
import { forecastProgression, plannedExerciseGoal } from '../../domain/guidedProgression'
import { cycleWeeks, weekTypes } from '../../domain/training'
import { baseLoad, progressionBasis } from '../../domain/progression'
import { loadKinds, weightUnits } from '../../domain/workouts'
import { useScheduleData } from '../calendar/PlannedWorkout'
import { ExerciseGoalChange } from '../insights/ExerciseGoalChange'
import { Field } from '../formFields'
import { InsightChart, insightNumber as fmt, signedNumber } from '../insights/InsightChart'
import type { ChartLine, ChartMarker } from '../insights/InsightChart'
import { loadLabel } from '../progression/LoadFields'
import { actualLabel, weightLabel } from '../sessions/sessionLabels'
import { useStoredData } from '../useStoredData'
import { useUnsavedChanges } from '../useUnsavedChanges'
import { LibraryExerciseDialog } from '../workouts/LibraryExerciseDialog'
import { PassportFilters, usePassportPeriod } from './PassportFilters'
import { passportPath } from './PassportLink'

const dateLabel = (date: string) => formatDay(date) + ' ' + date.slice(0, 4)
const metrics = Object.keys(passportMetrics) as PassportMetric[]
const pageSize = 15

function rowContext(row: PassportRow, cycles: Map<string, string>) {
  const week = row.session.week
  return row.membership.conflict ? 'Принадлежность к циклу не согласована' : row.membership.id
    ? [cycles.get(row.membership.id) ?? week?.cycleName ?? 'Сохранённый цикл',
      week && (week.type === 'light' ? 'Разгрузочная неделя' : weekTypes[week.type] + ' неделя') + ' № ' + week.number].filter(Boolean).join(' · ')
    : 'Вне цикла'
}

function SeriesCaption({ row }: { row: PassportRow }) {
  const { base, equipment } = row.exercise
  return <>{[loadKinds[base.kind], weightLabel(base), equipment && equipmentNames[equipment]].filter(Boolean).join(' · ')}</>
}

function SessionSource({ row }: { row: PassportRow }) {
  const { pathname, search, state } = useLocation()
  return <Link className="return-link" to={'/workouts/session/' + encodeURIComponent(row.session.id)}
    state={{ fromPassport: pathname + search, passportOrigin: state?.passportFrom }}>Открыть тренировку</Link>
}

export function ExercisePassportPage() {
  const { exerciseId = '' } = useParams()
  const location = useLocation()
  const period = usePassportPeriod()
  const { data, error } = useScheduleData()
  const [page, setPage] = useState(1)
  const [editingLibrary, setEditingLibrary] = useState(false)
  const [libraryEdit, setLibraryEdit] = useState({ dirty: false, busy: false })
  const reportEdit = useCallback((dirty: boolean, busy: boolean) => setLibraryEdit({ dirty, busy }), [])
  const leaving = useUnsavedChanges(libraryEdit.dirty, libraryEdit.busy)
  const selectedDate = period.params.get('chartDate') ?? ''
  const entries = useMemo(() => data ? performedExercises(data.sessions, data.exercises, data.planned) : [], [data])
  const entry = entries.find(value => value.id === exerciseId)
  const exercise = data?.exercises.find(value => value.id === exerciseId)
  const name = exercise?.name ?? entry?.name ?? catalogById.get(exerciseId)?.name
  const rows = entry?.rows ?? []
  const prescription = rows.at(-1)?.exercise.base ?? exercise?.prescription
  const readMemory = useCallback(async () => prescription && (await atlasRepository.getExerciseMemory([
    { key: exerciseId, exerciseId, prescription },
  ]))[0]?.view, [exerciseId, prescription, data])
  const { data: memory, error: memoryError } = useStoredData(readMemory)
  const today = todayDate()
  const loadPlan = useCallback(async () => {
    if (!data) return
    const plans = data.planned.filter(plan => plan.status === 'planned' && plan.date >= today)
      .sort((left, right) => left.date.localeCompare(right.date) || left.id.localeCompare(right.id))
    const next = plans.find(plan => plan.extras?.includes(exerciseId) ||
      data.templates.some(template => template.id === plan.templateId && template.items.some(position =>
        position.exerciseId === exerciseId && (!plan.positions || plan.positions.includes(position.id)))))
    if (next) {
      const session = await atlasRepository.previewPlanned(next.id)
      const position = session?.exercises.find(row => row.exerciseId === exerciseId)
      if (position) return { ...plannedExerciseGoal(position), plan: position.adjusted, date: next.date }
    }
    const templates = [...data.templates]
    const latestTemplate = rows.at(-1)?.session.templateId
    const template = templates.find(row => row.id === latestTemplate && row.items.some(item => item.exerciseId === exerciseId)) ??
      templates.find(row => row.items.some(item => item.exerciseId === exerciseId))
    const position = template?.items.find(row => row.exerciseId === exerciseId)
    if (!template || !position) return
    const { state } = await atlasRepository.getPositionProgression(template.id, position.id)
    return { plan: position.prescription, count: position.prescription.workSets, date: undefined,
      load: baseLoad(position.prescription, state?.basis === progressionBasis(position.prescription) ? state.reps : undefined) }
  }, [data, exerciseId, rows.at(-1)?.session.templateId, today])
  const { data: nextGoal, error: planError } = useStoredData(loadPlan)
  const readJournal = useCallback(async () => (await atlasRepository.getProgressionHistory())
    .filter(change => change.exerciseId === exerciseId), [exerciseId, data])
  const { data: journal, error: journalError } = useStoredData(readJournal)
  const visible = rows.filter(period.includes)
  const current = visible.at(-1)
  const groups = new Map(visible.flatMap(row => row.fact ? [[passportContext(row.exercise), row] as const] : []))
  const seriesParam = period.params.get('series')
  const series = seriesParam && groups.has(seriesParam) ? seriesParam : [...groups.keys()].at(-1)
  const seriesRows = visible.filter(row => row.fact && passportContext(row.exercise) === series)
  const available = metrics.filter(metric => seriesRows.some(row => passportValue(row.fact!, metric) !== undefined))
  const metric = available.find(value => value === period.params.get('metric')) ??
    (available.includes('weight') ? 'weight' : available[0]) ?? 'reps'
  const seriesLast = seriesRows.at(-1)
  const base = seriesLast?.exercise.base
  const unit = metric === 'reps' ? 'повт.' : metric === 'time' ? 'с' : metric === 'weight' && base ? weightLabel(base) :
    base && 'unit' in base ? weightUnits[base.unit] + '·повт.' + (base.weightBasis === 'perDumbbell' ? ' на гантель' : '') : ''
  const cycles = data?.cycles ?? []
  const cycleNames = new Map(cycles.map(cycle => [cycle.id, cycle.name]))
  const markers: ChartMarker[] = cycles.flatMap<ChartMarker>(cycle => [
    { date: cycle.start, label: 'Начало · ' + cycle.name },
    { date: cycle.end, label: 'Конец · ' + cycle.name },
    ...cycleWeeks(cycle).filter(week => week.type === 'light').map(week =>
      ({ date: week.start, end: week.end, label: cycle.name + ' · Разгрузочная неделя ' + week.number })),
  ])
  const factPoints = seriesRows.flatMap((row, index) => {
    const value = passportValue(row.fact!, metric)
    const previous = seriesRows[index - 1]
    return value === undefined ? [] : [{ date: row.date, value, note: rowContext(row, cycleNames),
      breakBefore: !previous || passportValue(previous.fact!, metric) === undefined || !passportComparison(row, previous) }]
  })
  const sources = new Map(seriesRows.map(row => [row.key, row]))
  const confirmed = (memory?.recordedGoals ?? []).filter(goal => visible.some(row => row.session.id === goal.sessionId && row.exercise.id === goal.sessionExerciseId))
  const recordedIds = new Set(memory?.recordedGoals.map(({ id }) => id))
  const otherDecisions = memory?.decisions.filter(({ id }) => !recordedIds.has(id)) ?? []
  const goalPoints = confirmed.flatMap(goal => {
    if (!sources.has(JSON.stringify([goal.sessionId, goal.sessionExerciseId]))) return []
    const value = metric === 'weight' ? goal.load.weight : metric === 'time' ? goal.load.seconds :
      metric === 'reps' && goal.load.reps?.length ? goal.load.reps.reduce((sum, reps) => sum + reps, 0) : undefined
    return value === undefined ? [] : [{ date: goal.date, value, breakBefore: true }]
  })
  const future = seriesLast && passportForecast(seriesLast)
  const orientation = data && metric === 'weight' ? strengthForecast(seriesRows.map(row => row.fact!), data.planned, cycles, today) : undefined
  const graph: ChartLine[] = [
    { name: 'Факт', tone: 'accent', points: factPoints, interactive: true },
    { name: 'Подтверждённая цель', tone: 'green', points: goalPoints, dashed: true, interactive: true },
    { name: 'Прогноз нагрузки', tone: 'gold', points: orientation?.scenarios[1] ?? [], dashed: true, interactive: true },
  ]
  const visibleKeys = new Set(seriesRows.map(row => row.key))
  const records = passportRecords(rows.filter(row => row.fact && passportContext(row.exercise) === series))
    .filter(({ result }) => visibleKeys.has(JSON.stringify([result.session.id, result.exercise.id])))
  const comparison = current && [...visible].reverse().find(row => row !== current && passportComparison(current, row))
  const delta = current && comparison ? passportComparison(current, comparison) : undefined
  const back = passportPath(location.state?.passportFrom)
  const plans = current?.fact && forecastProgression(current.session, current.exercise).analysis.comparisons
  const originalPlan = plans && plans.fullOriginalPlan
  const actualPlan = plans && plans.fullCurrentPlan
  const samePlan = originalPlan && actualPlan && originalPlan.reference === actualPlan.reference &&
    originalPlan.referenceSets === actualPlan.referenceSets
  const comparisonUnit = current?.exercise.base.kind === 'timed' ? 'с' : 'повт.'
  const workAmount = current?.fact?.sets.length
  const lastResult = current?.fact

  return <div className="passport-page">
    <Link className="return-link" to={back ?? '/analytics'}>{back ? 'Назад к источнику' : 'К аналитике'}</Link>
    <PageHeading title={name ?? 'Паспорт упражнения'} action={exercise && <button type="button" className="data-button"
      aria-haspopup="dialog" onClick={() => setEditingLibrary(true)}>Настройки в библиотеке</button>} />
    {editingLibrary && exercise && <LibraryExerciseDialog exercise={exercise}
      onClose={() => setEditingLibrary(false)} onSaved={() => setEditingLibrary(false)} onEditState={reportEdit} />}
    {leaving.dialog}
    {(error || memoryError || planError || journalError) && <p role="alert" className="storage-error">{error ?? memoryError ?? planError ?? journalError}</p>}
    {data && !name && <p>Упражнение не найдено. <Link className="return-link" to="/workouts?view=exercises">Открыть библиотеку</Link></p>}
    {name && <section className="surface atlas-panel insight-panel passport-panel" aria-label="Паспорт упражнения">
      {rows.length ? <>
        <dl className="passport-summary">
          <div><dt>Первое выполнение</dt><dd>{dateLabel(rows[0]!.date)}</dd></div>
          <div><dt>Последнее выполнение</dt><dd>{dateLabel(rows.at(-1)!.date)}</dd></div>
          <div><dt>Записей в истории</dt><dd>{rows.length}{entry?.archived ? ' · архив' : ''}</dd></div>
        </dl>
        <PassportFilters period={period} cycles={cycles} />
        {current ? <div className="passport-latest">
          <div><h2>Последний факт за период</h2><p>{dateLabel(current.date)} · {rowContext(current, cycleNames)}</p></div>
          <strong>{workAmount === undefined ? 'Разминка' : workAmount + ' раб. подх.'}
            {lastResult?.seconds !== undefined && ' · ' + fmt.format(lastResult.seconds) + ' с (лучший)'}
            {lastResult && current.exercise.base.kind !== 'timed' && ' · ' + fmt.format(lastResult.reps) + ' повт.'}</strong>
          {(plans || delta) && <div className="passport-plan-line">
            {originalPlan && <span>{samePlan ? 'Факт к обоим планам' : 'Факт к исходному плану'} {originalPlan.actual}/{originalPlan.reference} {comparisonUnit}
              {originalPlan.actualSets !== originalPlan.referenceSets && ` · ${originalPlan.actualSets}/${originalPlan.referenceSets} подх.`}</span>}
            {actualPlan && !samePlan && <span>Факт к актуальному плану {actualPlan.actual}/{actualPlan.reference} {comparisonUnit}
              {actualPlan.actualSets !== actualPlan.referenceSets && ` · ${actualPlan.actualSets}/${actualPlan.referenceSets} подх.`}</span>}
            {delta && comparison && <span>К {dateLabel(comparison.date)} {signedNumber.format(delta.delta)} {comparisonUnit}
              {delta.percent === undefined ? '' : ' · ' + signedNumber.format(delta.percent) + '%'}</span>}
          </div>}
          {lastResult?.load !== undefined && <strong>{fmt.format(lastResult.load)} {weightLabel(current.exercise.base)}</strong>}
          <SessionSource row={current} />
        </div> : <p className="data-description">За этот период выполнений нет.</p>}
      </> : <p className="data-description">Подтверждённых выполнений пока нет.</p>}
    </section>}
    {nextGoal && <details className="surface atlas-panel workout-disclosure passport-panel">
      <summary>{nextGoal.date ? 'Цель занятия · ' + dateLabel(nextGoal.date) : 'Цель из шаблона'}</summary>
      <p className="analytics-next-goal"><strong>{loadLabel(nextGoal.load, nextGoal.plan)} · {nextGoal.count} подх.</strong></p>
    </details>}
    {!!seriesRows.length && <details className="surface atlas-panel workout-disclosure passport-panel" open={selectedDate ? true : undefined}>
      <summary>График и рекорды</summary>
      <div className="atlas-fields passport-filters">
        {groups.size > 1 && <Field label="Серия нагрузки"><select value={series} onChange={event => {
          period.update('series', event.target.value)
        }}>{[...groups.entries()].map(([key, row], index) => <option key={key} value={key}>
          {index + 1}. <SeriesCaption row={row} /> · {dateLabel(row.date)}
        </option>)}</select></Field>}
        <Field label="Показатель"><select value={metric} onChange={event => period.update('metric', event.target.value)}>
          {available.map(metric => <option key={metric} value={metric}>{passportMetrics[metric]}</option>)}
        </select></Field>
      </div>
      <InsightChart key={JSON.stringify([series, metric, period.query])} label="Фактические результаты упражнения" lines={graph}
        markers={markers} selectByDate unit={unit} initialDate={selectedDate} onDateChange={date => period.update('chartDate', date)} />
      {markers.some(marker => marker.end && factPoints.some(point => point.date >= marker.date && point.date <= marker.end!)) &&
        <p className="data-description">Затенение — разгрузочные недели. Вертикальные линии — границы циклов.</p>}
      {selectedDate && seriesRows.filter(row => row.date === selectedDate).map(row =>
        <div className="passport-chart-source" key={row.key}><span>{row.session.name}</span><SessionSource row={row} /></div>)}
      <h3>Личные рекорды</h3>
      {records.length ? <ul className="passport-list">{records.slice().reverse().map(({ result, kind, value }, i) => <li key={i}>
        <span>{dateLabel(result.date)} · {recordLabels[kind]}</span><strong>{fmt.format(value)} {kind === 'reps' ? 'повт.' :
          kind === 'seconds' ? 'с' : kind === 'volume' && 'unit' in result.exercise.base ? weightUnits[result.exercise.base.unit] + '·повт.' : weightLabel(result.exercise.base)}</strong>
      </li>)}</ul> : <p className="data-description">В этой серии пока нет обновлённых рекордов.</p>}
    </details>}
    {!!visible.length && <details className="surface atlas-panel workout-disclosure passport-panel">
      <summary>История подходов · {visible.length}</summary>
      <ul className="passport-list passport-log">{visible.slice().reverse().slice(0, page * pageSize).map(row => <li key={row.key}>
        <div><strong>{dateLabel(row.date)} · {row.session.name}</strong><p className="data-description">{rowContext(row, cycleNames)} · <SeriesCaption row={row} /></p></div>
        <ol>{row.sets.map(set => <li key={set.id}><span>{set.kind === 'warmup' ? 'Разминка' : 'Рабочий'}</span>
          <strong>{actualLabel(row.exercise.base, set.actual!) || 'Подтверждён'}</strong></li>)}</ol>
        <SessionSource row={row} />
      </li>)}</ul>
      {visible.length > page * pageSize && <button type="button" className="data-button" onClick={() => setPage(page + 1)}>Показать ещё подходы</button>}
    </details>}
    {(!!confirmed.length || !!future || !!otherDecisions.length || !!journal?.length) && <details className="surface atlas-panel workout-disclosure passport-panel">
      <summary>Цели ORACLE и прогноз</summary>
      {!!confirmed.length && <><h3>Подтверждённые цели</h3><ul className="passport-list">
        {confirmed.slice().sort((a, b) => b.date.localeCompare(a.date)).map(goal => <li key={goal.id}>
          <span>{dateLabel(goal.date)} · {goal.program}</span><strong>{loadLabel(goal.load, goal.plan)}</strong>
        </li>)}</ul></>}
      {future && seriesLast && <div><h3>Прогноз следующей цели</h3><p><strong>{loadLabel(future.recommendation.proposed, seriesLast.exercise.base)}</strong></p>
        <p className="data-description">По факту от {dateLabel(seriesLast.date)}. {future.recommendation.reason}</p></div>}
      {!!journal?.length && <details className="workout-disclosure insight-goal-history"><summary>Изменения цели</summary>
        <div className="insight-goal-entries">{journal.map(entry => <ExerciseGoalChange key={entry.id} entry={entry} />)}</div>
      </details>}
      {!!otherDecisions.length && <details className="workout-disclosure"><summary>Журнал решений</summary>
        <ul className="passport-list">{otherDecisions.map(decision => <li key={decision.id}>
          <span>{decision.program} · {decision.status}</span>{decision.load && <strong>{loadLabel(decision.load)}</strong>}
        </li>)}</ul></details>}
    </details>}
  </div>
}
