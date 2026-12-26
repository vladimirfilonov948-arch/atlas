import { ControlGoals } from '../progression/ControlGoals'
import { useCallback, useMemo, useState } from 'react'
import { ChevronLeft, Settings2, Trophy, History, Target, ChartNoAxesCombined } from 'lucide-react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { PageHeading } from '../../components/ui'
import { atlasRepository } from '../../data/repository'
import { recordLabels, strengthForecast } from '../../domain/analytics'
import { isDate, todayDate } from '../../domain/dates'
import { catalogById, equipmentNames } from '../../domain/exerciseCatalog'
import { passportComparison, passportContext, passportGoalValue, passportValue, performedExercises, passportForecast, passportRecords } from '../../domain/exercisePassport'
import type { PassportRow } from '../../domain/exercisePassport'
import { plannedExerciseGoal } from '../../domain/guidedProgression'
import { cycleWeeks } from '../../domain/training'
import { baseLoad, progressionBasis } from '../../domain/progression'
import { loadKinds } from '../../domain/workouts'
import { useScheduleData } from '../calendar/PlannedWorkout'
import { ExerciseGoalChange } from '../insights/ExerciseGoalChange'
import { InsightChart, insightNumber as fmt } from '../insights/InsightChart'
import type { ChartLine, ChartMarker } from '../insights/InsightChart'
import { loadLabel } from '../progression/LoadFields'
import { actualLabel, volumeLabel, weightLabel } from '../sessions/sessionLabels'
import { useStoredData } from '../useStoredData'
import { useUnsavedChanges } from '../useUnsavedChanges'
import { LibraryExerciseDialog } from '../workouts/LibraryExerciseDialog'
import { PassportFilters, usePassportPeriod } from './PassportFilters'
import { passportPath } from './PassportLink'
import { ExerciseProgress, PeriodChange, SessionDetails, SessionSource, rowContext } from './ExerciseProgress'
import { ProgressMenu } from './ProgressMenu'
import { dateLabel, progressSeries, unitFor } from './progress'

const pageSize = 15

function SeriesCaption({ row }: { row: PassportRow }) {
  const { base, equipment } = row.exercise
  return <>{[loadKinds[base.kind], weightLabel(base), equipment && equipmentNames[equipment]].filter(Boolean).join(' · ')}</>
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
  const { data: nextGoal, error: planError, reload: reloadPlan } = useStoredData(loadPlan)
  const readJournal = useCallback(async () => (await atlasRepository.getProgressionHistory())
    .filter(change => change.exerciseId === exerciseId), [exerciseId, data])
  const { data: journal, error: journalError } = useStoredData(readJournal)
  const visible = rows.filter(period.includes)
  const current = visible.at(-1)
  const sourceRow = visible.find(row => row.key === period.params.get('chartRow'))
  const query = new URLSearchParams(period.params)
  if (sourceRow?.fact) query.set('series', passportContext(sourceRow.exercise))
  const model = progressSeries(visible, query)
  const { groups, series, seriesRows, metric } = model
  const seriesLast = seriesRows.at(-1)
  const unit = seriesLast ? unitFor(seriesLast, metric) : ''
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
      breakBefore: !previous || !passportComparison(row, previous, metric) }]
  })
  const sources = new Map(seriesRows.map(row => [row.key, row]))
  const confirmed = (memory?.recordedGoals ?? []).filter(goal => visible.some(row => row.session.id === goal.sessionId && row.exercise.id === goal.sessionExerciseId))
  const recordedIds = new Set(memory?.recordedGoals.map(({ id }) => id))
  const otherDecisions = memory?.decisions.filter(({ id }) => !recordedIds.has(id)) ?? []
  const goalPoints = confirmed.flatMap(goal => {
    if (!sources.has(JSON.stringify([goal.sessionId, goal.sessionExerciseId]))) return []
    const value = passportGoalValue(goal.load, goal.plan, metric)
    return value === undefined ? [] : [{ date: goal.date, value, note: loadLabel(goal.load, goal.plan), breakBefore: true }]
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
  const back = passportPath(location.state?.passportFrom)
  const hasOverlay = !!goalPoints.length || !!orientation
  const warmup = sourceRow && !sourceRow.fact ? sourceRow :
    !sourceRow && !current?.fact && !period.params.has('series') ? current : undefined
  const equipment = seriesLast?.exercise.equipment
  const filtered = !!period.query
  const dateRange = [isDate(period.from) && 'с ' + dateLabel(period.from), isDate(period.through) && 'по ' + dateLabel(period.through)]
    .filter(Boolean).join(' ')
  const selectedCycle = period.cycle && (cycleNames.get(period.cycle) ?? 'Цикл из истории')
  const workingSets = visible.reduce((n, row) => n + (row.fact?.sets.length ?? 0), 0)

  return <div className="passport-page">
    <div className="progress-toolbar">
      <Link className="return-link" aria-label={back ? 'Назад к источнику' : 'К аналитике'} to={back ?? '/analytics'}>
        <ChevronLeft size={18} aria-hidden />{!back || back.startsWith('/analytics') ? 'Аналитика' : 'Назад'}</Link>
      {!!rows.length && <ProgressMenu title="Период и цикл" label={filtered ? 'Период' : 'Всё время'}>
        {close => <>
          <PassportFilters period={period} cycles={cycles} />
          <div className="progress-actions">
            <button type="button" className="data-button" onClick={period.reset}>Сбросить</button>
            <button type="button" className="data-button atlas-primary data-button-accent" onClick={close}>Готово</button>
          </div>
        </>}
      </ProgressMenu>}
      {exercise && <button type="button" className="icon-button" aria-label="Настройки в библиотеке" title="Настройки в библиотеке"
        aria-haspopup="dialog" onClick={() => setEditingLibrary(true)}><Settings2 size={18} aria-hidden /></button>}
    </div>
    <PageHeading title={name ?? 'Паспорт упражнения'} />
    {editingLibrary && exercise && <LibraryExerciseDialog exercise={exercise}
      onClose={() => setEditingLibrary(false)} onSaved={() => setEditingLibrary(false)} onEditState={reportEdit} />}
    {leaving.dialog}
    {(error || memoryError || planError || journalError) && <p role="alert" className="storage-error">{error ?? memoryError ?? planError ?? journalError}</p>}
    {data && !name && <p>Упражнение не найдено. <Link className="return-link" to="/workouts?view=exercises">Открыть библиотеку</Link></p>}
    {name && <section className="panel-stack exercise-passport" aria-label="Паспорт упражнения">
      {filtered && <div className="progress-row progress-filtered">
        <span>{[selectedCycle, dateRange].filter(Boolean).join(' · ')}</span>
        <button type="button" className="return-link" onClick={period.reset}>Сбросить период</button>
      </div>}
      {groups.size > 1 && <div className="progress-series">
        <label className="progress-select">
          <span>{seriesLast && <SeriesCaption row={seriesLast} />}</span>
          <select aria-label="Серия нагрузки" value={series} onChange={event => period.update('series', event.target.value)}>
            {[...groups.entries()].map(([key, row], index) => <option key={key} value={key}>
              {index + 1}. <SeriesCaption row={row} /> · {dateLabel(row.date)}
            </option>)}
          </select>
        </label>
        <p className="data-description">Серии сравниваются отдельно. Все тренировки есть в истории.</p>
      </div>}
      {!current ? <div className="surface atlas-panel progress-empty">
        {rows.length ? <><p>За этот период выполнений нет.</p>
          <button type="button" className="data-button" onClick={period.reset}>Показать всю историю</button></> :
          <><p>Подтверждённых выполнений пока нет.</p><Link className="return-link" to="/workouts">К тренировкам</Link></>}
      </div> : <>
        {warmup && <SessionDetails row={warmup} rows={visible} cycles={cycleNames} />}
        {model.available.length > 0 && <ExerciseProgress model={model} period={period} cycles={cycleNames} markers={markers} rows={visible} />}
        {seriesLast && !model.available.length && <SessionDetails row={seriesLast} rows={visible} cycles={cycleNames} />}
        <section className="surface atlas-panel progress-overview">
          <div className="progress-row"><h2>Сводка{filtered ? ' за период' : ''}</h2>
            <span>{filtered ? 'Выбранный период' : 'За всё время'}</span>
          </div>
          <PeriodChange model={model} />
          <dl>
            <div><dt>Записей</dt><dd>{visible.length}{entry?.archived ? ' · архив' : ''}</dd></div>
            <div><dt>Рабочих подходов</dt><dd>{workingSets}</dd></div>
            <div><dt>Разминочных</dt><dd>{visible.reduce((n, row) => n + row.sets.filter(set => set.kind === 'warmup').length, 0)}</dd></div>
            <div><dt>Рекордов{groups.size > 1 ? ' в серии' : ''}</dt><dd>{records.length}</dd></div>
          </dl>
          {(filtered || groups.size > 1 || !seriesLast) && <p className="data-description">Всего записей {rows.length} · {dateLabel(rows[0]!.date)} – {dateLabel(rows.at(-1)!.date)}</p>}
        </section>
      </>}
    </section>}
    <div className="panel-stack progress-more">
    {seriesLast && <ControlGoals key={seriesLast.exercise.id} session={seriesLast.session} exercise={seriesLast.exercise} onChanged={reloadPlan} />}
    {nextGoal && <details className="surface atlas-panel workout-disclosure passport-panel">
      <summary><Target size={18} aria-hidden />{nextGoal.date ? 'Цель занятия · ' + dateLabel(nextGoal.date) : 'Цель из шаблона'}</summary>
      <p className="analytics-next-goal"><strong>{loadLabel(nextGoal.load, nextGoal.plan)} · {nextGoal.count} подх.</strong></p>
    </details>}
    {!!seriesRows.length && <details className="surface atlas-panel workout-disclosure passport-panel">
      <summary><Trophy size={18} aria-hidden />Личные рекорды{equipment && ' · ' + equipmentNames[equipment]}</summary>
      {records.length ? <ul className="passport-list">{records.slice().reverse().map(({ result, kind, value }, i) => <li key={i}>
        <span>{dateLabel(result.date)} · {recordLabels[kind]}</span><strong>{kind === 'volume' ?
          volumeLabel(result.exercise, value) : fmt.format(value) + ' ' +
          (kind === 'reps' ? 'повт.' : kind === 'seconds' ? 'с' : weightLabel(result.exercise.base))}</strong>
      </li>)}</ul> : <p className="data-description">В этой серии пока нет обновлённых рекордов.</p>}
    </details>}
    {!!visible.length && <details className="surface atlas-panel workout-disclosure passport-panel">
      <summary><History size={18} aria-hidden />История подходов · {visible.length}</summary>
      <ul className="passport-list passport-log">{visible.slice().reverse().slice(0, page * pageSize).map(row => <li key={row.key}>
        <div><strong>{dateLabel(row.date)} · {row.session.name}</strong><p className="data-description">{rowContext(row, cycleNames)} · <SeriesCaption row={row} /></p></div>
        <ol>{row.sets.map(set => <li key={set.id}><span>{set.kind === 'warmup' ? 'Разминка' : 'Рабочий'}</span>
          <strong>{actualLabel(row.exercise.base, set.actual!) || 'Подтверждён'}</strong></li>)}</ol>
        <SessionSource row={row} />
      </li>)}</ul>
      {visible.length > page * pageSize && <button type="button" className="data-button" onClick={() => setPage(page + 1)}>Показать ещё подходы</button>}
    </details>}
    {(hasOverlay || !!confirmed.length || !!future || !!otherDecisions.length || !!journal?.length) && <details className="surface atlas-panel workout-disclosure passport-panel">
      <summary><ChartNoAxesCombined size={18} aria-hidden />Цели ORACLE и прогноз</summary>
      {hasOverlay && <InsightChart key={JSON.stringify([series, metric, period.query])} label="Факт, подтверждённая цель и прогноз"
        lines={graph} markers={markers} selectByDate unit={unit} initialDate={selectedDate} />}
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
  </div>
}
