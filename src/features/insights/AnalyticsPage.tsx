import { useUnsavedChanges } from '../useUnsavedChanges'
import { ExerciseResultSettings } from '../workouts/ExerciseResultSettings'
import { PersonalizedCards } from '../../components/PersonalizedCards'
import { useCardLayout } from '../../components/useCardLayout'
import { useNutrition } from '../nutrition/useNutrition'
import { calculateNutrition } from '../../domain/nutrition'
import { NutritionPeriodPanel } from './NutritionPeriodPanel'
import { workoutDate } from '../../domain/sessions'
import { TrainingProfilePanel } from './TrainingProfilePanel'
import { useLocation } from 'react-router-dom'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { CalendarCheck, Dumbbell, Timer, Trophy } from 'lucide-react'
import { PageHeading } from '../../components/ui'
import { atlasRepository } from '../../data/repository'
import { exerciseHistory, recordLabels, strengthForecast, trainingStatistics } from '../../domain/analytics'
import { dayNumber, dayString, formatDay, todayDate } from '../../domain/dates'
import { baseLoad, progressionBasis } from '../../domain/progression'
import { comparableWorkingFacts, exercisePerformance, plannedExerciseGoal } from '../../domain/guidedProgression'
import { loadLabel } from '../progression/LoadFields'
import { WarmupDetails, warmupFacts } from '../sessions/WarmupDetails'
import { useStoredData } from '../useStoredData'
import { activeCycle, dailyWeights, weightTrend } from '../../domain/measurements'
import { weekTypes } from '../../domain/training'
import { loadKinds, muscles, weightUnits } from '../../domain/workouts'
import { Choices, Field, errorMessage } from '../formFields'
import { useScheduleData } from '../calendar/PlannedWorkout'
import { useMeasurements } from '../measurements/MeasurementsPage'
import { InsightChart, insightNumber as fmt, signedNumber } from './InsightChart'
import type { ChartLine } from './InsightChart'
import { ExerciseGoalChange } from './ExerciseGoalChange'

const periods = { week: 'Неделя', month: 'Месяц', cycle: 'Текущий цикл', all: 'Всё время' }
const scenarios = ['Консервативный', 'Базовый', 'Оптимистичный']
const tones = ['gold', 'accent', 'green'] as const
const kilogramsPerPound = 0.45359237

function duration(seconds: number) {
  const minutes = Math.round(seconds / 60)
  return minutes >= 60 ? `${Math.floor(minutes / 60)} ч ${minutes % 60} мин` : `${minutes} мин`
}

function groupTitle(key: string) {
  const [kind, unit, basis] = key.split(':')
  return [loadKinds[kind as keyof typeof loadKinds] ?? kind, unit && weightUnits[unit as keyof typeof weightUnits],
    basis === 'perDumbbell' ? 'на одну гантель' : undefined].filter(Boolean).join(' · ')
}

export function AnalyticsPage() {
  const [libraryEdit, setLibraryEdit] = useState({ dirty: false, busy: false })
  const reportLibraryEdit = useCallback((dirty: boolean, busy: boolean) => setLibraryEdit({ dirty, busy }), [])
  const leaving = useUnsavedChanges(libraryEdit.dirty, libraryEdit.busy)
  const layout = useCardLayout('analytics')
  const nutrition = useNutrition().data
  const { hash } = useLocation()
  useEffect(() => { if (hash === "#training-profile") document.getElementById("training-profile")?.scrollIntoView() }, [hash])
  const { data, error } = useScheduleData()
  const { data: measurements } = useMeasurements()
  const [journal, setJournal] = useState<Awaited<ReturnType<typeof atlasRepository.getProgressionHistory>>>([])
  const [journalError, setJournalError] = useState<string>()
  useEffect(() => {
    let active = true
    void atlasRepository.getProgressionHistory().then((rows) => { if (active) setJournal(rows) },
      (cause: unknown) => { if (active) setJournalError(errorMessage(cause)) })
    return () => { active = false }
  }, [data])
  const [period, setPeriod] = useState<keyof typeof periods>('cycle')
  const [cycleId, setCycle] = useState('')
  const [exerciseId, setExercise] = useState('')
  const [method, setMethod] = useState('')
  const [muscleMode, setMuscleMode] = useState<'direct' | 'indirect'>('direct')
  const today = todayDate()
  const cycles = data?.cycles ?? []
  const cycle = cycles.find(({ id }) => id === cycleId) ?? (period === 'cycle' ? activeCycle(cycles, today) : undefined)
  const start = period === 'all' ? '1900-01-01' : period === 'cycle' && cycle ? cycle.start :
    dayString(dayNumber(today) - (period === 'week' ? 6 : 29))
  const end = period === 'cycle' && cycle ? cycle.end : today
  const stats = useMemo(() => trainingStatistics(data?.sessions ?? [], data?.planned ?? [], start, end, cycle?.id),
    [data, start, end, cycle?.id])
  const completedSets = stats.work + stats.warmup
  const recordedVolumes = Object.entries(stats.volume)
  const liftedKilograms = recordedVolumes.reduce((total, [key, volume]) => {
    const [, unit] = key.split(':')
    return total + volume * (unit === 'lb' ? kilogramsPerPound : 1)
  }, 0)
  const workouts = useMemo(() => exerciseHistory(data?.sessions ?? []), [data])
  const exercises = new Map([...(data?.exercises.map(({ id, name }) => [id, name] as const) ?? []),
    ...workouts.map(({ exercise }) => [exercise.exerciseId, exercise.name] as const)])
  const selected = exerciseId || workouts.at(-1)?.exercise.exerciseId || data?.templates.find((template) => template.items.length)?.items[0]?.exerciseId || ''
  const nearest = data?.planned.filter((plan) => !plan.hidden && plan.status === 'planned' && plan.date >= today && (
    plan.extras?.includes(selected) || data.templates.some((template) => template.id === plan.templateId &&
      template.items.some((item) => item.exerciseId === selected && (!plan.positions || plan.positions.includes(item.id))))
  )).sort((a, b) => a.date.localeCompare(b.date))[0]
  const candidates = data?.templates.flatMap((template) => template.items.filter((item) => item.exerciseId === selected)
    .map((item) => ({ templateId: template.id, item }))) ?? []
  const fallback = candidates.find((item) => item.templateId === workouts.at(-1)?.session.templateId) ?? candidates[0]
  const fallbackTemplate = fallback?.templateId
  const fallbackPosition = fallback?.item.id
  const loadGoal = useCallback(async () => {
    const preview = nearest ? await atlasRepository.previewPlanned(nearest.id) : undefined
    const exercise = preview?.exercises.find((row) => row.exerciseId === selected)
    if (exercise) {
      const { load, count } = plannedExerciseGoal(exercise)
      const independent = !exercise.origin || exercise.workingWeight !== undefined
      return { load, plan: exercise.adjusted, count, date: nearest?.date,
        context: independent ? 'Действуют индивидуальные настройки занятия.' :
          preview?.week ? `${weekTypes[preview.week.type]} неделя · учтены параметры периода.` : undefined }
    }
    if (!fallbackTemplate || !fallbackPosition) return
    const { item, state } = await atlasRepository.getPositionProgression(fallbackTemplate, fallbackPosition)
    if (item) {
      const target = baseLoad(item.prescription, state?.basis === progressionBasis(item.prescription) ? state.reps : undefined)
      return { load: target, plan: item.prescription, count: item.prescription.workSets, date: undefined, context: undefined }
    }
  }, [nearest, selected, fallbackTemplate, fallbackPosition, data])
  const { data: nextGoal, error: goalError } = useStoredData(loadGoal)
  const exerciseRows = workouts.filter(({ exercise }) => exercise.exerciseId === selected)
  const options = [...new Set(exerciseRows.map(({ key }) => key))]
  const comparable = exerciseRows.filter(({ key }) => key === (options.includes(method) ? method : options[0]))
  const visible = comparable.filter((row) => row.date >= start && row.date <= end &&
    (!cycle || row.session.week?.cycleId === cycle.id || data?.planned.some((plan) => plan.sessionId === row.session.id && plan.cycleId === cycle.id)))
  const recent = visible.slice(-12)
  const top = recent.at(-1)
  const warmupOnly = (data?.sessions ?? []).flatMap((session) => {
    const date = workoutDate(session)
    if (session.endedAt === null || date < start || date > end || (cycle && session.week?.cycleId !== cycle.id &&
      !data?.planned.some((plan) => plan.sessionId === session.id && plan.cycleId === cycle.id))) return []
    return session.exercises.flatMap((exercise) => {
      if (exercise.exerciseId !== selected || exercise.sets.some(({ kind, status }) => kind === 'work' && status === 'done')) return []
      const facts = warmupFacts(exercise)
      return facts.some(({ note }) => note === 'Выполнен') ? [{ id: exercise.id, date, facts }] : []
    })
  }).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 12)
  const forecastHistory = comparable.filter((row) => row.date <= today && (!cycle ||
    row.session.week?.cycleId === cycle.id || data?.planned.some((plan) => plan.sessionId === row.session.id && plan.cycleId === cycle.id)))
  const prediction = strengthForecast(forecastHistory, data?.planned ?? [], cycles, today)
  const performance = top ? exercisePerformance(top.exercise) : undefined
  const metrics = Object.entries(stats[muscleMode]).filter(([, value]) => value > 0).sort((a, b) => b[1] - a[1])
  const history = journal.filter((row) => row.exerciseId === selected)
  const weights = dailyWeights(measurements?.measurements ?? [], today)
  const trend = weightTrend(weights, today)
  const currentBase = top?.base
  const localComparison = top && (!top.exercise.origin || recent.some((row) => !row.exercise.origin &&
    comparableWorkingFacts(top.exercise, row.exercise)))
  const comparablePoints = top ? recent.filter((row) => row === top || (localComparison
    ? comparableWorkingFacts(top.exercise, row.exercise)
    : !!row.exercise.origin && row.session.week?.type === top.session.week?.type && row.session.templateId === top.session.templateId &&
      row.exercise.origin.positionId === top.exercise.origin?.positionId && row.sets.length === top.sets.length)
  ).filter((row, index, list) => !list.slice(index + 1).some((other) => other.session.id === row.session.id)) : []
  const previous = comparablePoints.at(-2)
  const graphValue = (row: typeof recent[number]) => localComparison ? exercisePerformance(row.exercise).total : row.score
  const delta = top && previous ? graphValue(top) - graphValue(previous) : 0
  const unit = top ? top.seconds !== undefined ? 'с' : 'unit' in top.exercise.base ? weightUnits[top.exercise.base.unit] : 'повт.' : ''
  const graphUnit = localComparison && top?.seconds === undefined ? 'повт.' : unit
  const graphMetric = graphUnit === 'с' ? 'Время' : graphUnit === 'повт.' ? 'Повторения' :
    top?.exercise.base.kind === 'assisted' ? 'Противовес' : top?.exercise.base.kind === 'weighted' ? 'Дополнительный вес' : 'Рабочий вес'
  const perDumbbell = graphUnit !== 'повт.' && top && 'weightBasis' in top.exercise.base && top.exercise.base.weightBasis === 'perDumbbell'
  const showBase = !localComparison && comparablePoints.some(row => row.base !== undefined && row.base !== graphValue(row))
  const goalValue = nextGoal && ('unit' in nextGoal.plan && nextGoal.load.weight !== undefined
    ? loadLabel({ weight: nextGoal.load.weight, unit: nextGoal.plan.unit }) : loadLabel(nextGoal.load, nextGoal.plan))

  const foodDays = useMemo(() => nutrition?.caloriesLog.filter(r => r.complete && r.date >= start && r.date <= end).map(entry => {
    const result = calculateNutrition({...nutrition,today},entry.date)
    return {entry,goal:'problem' in result ? undefined : result.day}
  }) ?? [],[nutrition,start,end,today])
  const periodTrainingDays = new Set((data?.sessions ?? []).flatMap(session => {
    const date = workoutDate(session)
    return session.endedAt !== null && date >= start && date <= end ? [date] : []
  }))
  const periodWeights = weights.filter(({ date }) => date >= start && date <= end)
  const weightChange = periodWeights.length >= 2 ? periodWeights.at(-1)!.value - periodWeights[0]!.value : undefined
  const cards = [
    { label: 'Тренировок', value: stats.done, hint: `В плане ${stats.planned} · ожидают ${stats.waiting}`, icon: CalendarCheck },
    { label: 'Время в зале', value: duration(stats.seconds), hint: `В среднем ${duration(stats.average)}`, icon: Timer },
    { label: 'Рабочих подходов', value: stats.work, hint: <>
      <span className="insight-set-breakdown">
        <span>Рабочих повторений {stats.reps - stats.warmupReps}</span>
        <span className="warmup-mark">Разминка {stats.warmup} подх. · {stats.warmupReps} повт.</span>
      </span>
    </>, icon: Dumbbell },
    { label: 'Личных рекордов', value: stats.records.length, hint: 'По сопоставимым результатам', icon: Trophy },
  ]
  return <>
    <PageHeading title="Аналитика" description={cycle ? '' : 'Тренировки и прогресс'} action={layout.action} />
    {error && <p className="storage-error" role="alert">{error}</p>}
    <div className="insight-filters atlas-fields">
      <Field label="Период аналитики"><Choices options={periods} value={period} onChange={(event) => setPeriod(event.target.value as keyof typeof periods)} /></Field>
      <Field label="Тренировочный цикл"><Choices options={{ '': 'Автоматически', ...Object.fromEntries(cycles.map(({ id, name }) => [id, name])) }}
        value={cycleId} onChange={(event) => setCycle(event.target.value)} /></Field>
    </div>
    <PersonalizedCards layout={layout} stackBeforeWideCard={!layout.positions.length} cards={[
      { id: 'profile', title: 'Тренировочный профиль', optional: true, content: <TrainingProfilePanel data={data} /> },
      { id: 'food', title: 'Питание за период', optional: true, content: foodDays.length
        ? <NutritionPeriodPanel days={foodDays} trainingDays={periodTrainingDays} weightChange={weightChange} /> : null },
      { id: 'training', title: 'Тренировочный план', content:
<section className="surface atlas-panel insight-panel" aria-label="Тренировочная статистика">
        <h2>Тренировочный план</h2>
        <div className="insight-kpis">{cards.map(({ label, value, hint, icon: Icon }) => <div key={label}>
          <Icon size={17} aria-hidden="true" /><span>{label}</span><strong>{value}</strong><small>{hint}</small>
        </div>)}</div>
        <p className="data-description">{stats.percent === undefined ? 'В выбранном периоде нет плана.' : `Выполнено ${stats.percent}% плана`} · пропущено {stats.skipped} · отменено {stats.cancelled}</p>
        <p className="data-description">Кардио {duration(stats.cardio)}</p>
        {completedSets > 0 && <details className="workout-disclosure">
          <summary>Итоги за период</summary>
          <dl className="analytics-training-totals">
            {recordedVolumes.length > 0 && <div>
              <dt>Поднято всего</dt><dd>{fmt.format(liftedKilograms)} кг</dd>
            </div>}
            <div><dt>Подходов сделано</dt><dd>{fmt.format(completedSets)}</dd></div>
          </dl>
        </details>}
        <div className="insight-block">
          <h2>Распределённая нагрузка по мышцам</h2>
          <div className="nutrition-switch">
            <button type="button" className="data-button" aria-pressed={muscleMode === 'direct'} onClick={() => setMuscleMode('direct')}>Основные</button>
            <button type="button" className="data-button" aria-pressed={muscleMode === 'indirect'} onClick={() => setMuscleMode('indirect')}>Дополнительные</button>
          </div>
          {metrics.length === 0 && <p className="data-description">Подтверждённых подходов по этим группам пока нет.</p>}
          <ul className="insight-muscles">{metrics.map(([key, value]) => <li key={key}>
            <span>{muscles[key as keyof typeof muscles]}</span><progress aria-label={muscles[key as keyof typeof muscles]} value={value} max={metrics[0]![1]} />
            <strong>{fmt.format(value)}</strong>
          </li>)}</ul>
        </div>
        {(weights.length > 0 || stats.records.length > 0) && <div className="insight-block">
          {weights.length > 0 && <p>Последний вес <strong>{fmt.format(weights.at(-1)!.value)} кг</strong>
            {trend.rate !== undefined && ' · ' + signedNumber.format(trend.rate) + ' кг/нед.'}</p>}
          {stats.records.length > 0 && <details className="workout-disclosure"><summary>Последние личные рекорды</summary>
            {stats.records.slice(-8).reverse().map(({ result, kind, value }, index) =>
              <p key={index}>{formatDay(result.date)} · {result.exercise.name} · {recordLabels[kind]} {fmt.format(value)}</p>)}</details>}
        </div>}
      </section> },
      { id: 'strength', sizes: ['M','L'], defaultSize: 'L', title: 'Прогресс упражнения', content:
<section className="surface atlas-panel insight-panel analytics-strength" aria-labelledby="analytics-strength-title">
        <h2 id="analytics-strength-title">Прогресс упражнения</h2>
        <Field label="Упражнение"><Choices value={selected} options={{ '': 'Выбери упражнение', ...Object.fromEntries(exercises) }}
          onChange={(event) => { setExercise(event.target.value); setMethod('') }} /></Field>
        {options.length > 1 && <Field label="Способ учёта"><Choices value={options.includes(method) ? method : options[0]}
          options={Object.fromEntries(options.map((key) => [key, groupTitle(key)]))} onChange={(event) => setMethod(event.target.value)} /></Field>}
        {(top || nextGoal) && <div className="analytics-strength-summary">
          {top && <div className="insight-weight-head">
            <span>Факт · {formatDay(top.date)}</span><strong>{fmt.format(graphValue(top))} {graphUnit}</strong>
          </div>}
          {nextGoal && <div className="analytics-next-goal">
            <span>{nextGoal.date ? 'Цель · ' + formatDay(nextGoal.date) : 'Цель из шаблона'}</span>
            <strong>{goalValue || 'По плану'}</strong>
          </div>}
        </div>}
        {nextGoal && <details className="workout-disclosure">
          <summary>Детали цели</summary>
          <p>{loadLabel(nextGoal.load, nextGoal.plan) || 'По плану'} · {nextGoal.count} подх.</p>
          {nextGoal.context && <p className="data-description">{nextGoal.context}</p>}
        </details>}
        {goalError && <p className="data-description">{goalError}</p>}
        {top ? <>
          {comparablePoints.length > 1 ? <>
            <h3 className="analytics-strength-chart-title">{graphMetric} · {graphUnit}{perDumbbell ? ' на гантель' : ''}</h3>
            <InsightChart key={selected + ':' + method + ':' + period} label="Фактические результаты упражнения" lines={[
              { name: 'Фактические результаты', tone: 'accent', interactive: true, points: comparablePoints.map((row) => ({
                date: row.date, value: graphValue(row), note: `${row.sets.length} подх. · ${row.seconds === undefined ? row.reps + ' повт.' : fmt.format(localComparison ? graphValue(row) : row.seconds) + ' с'}${row.session.week ? ' · ' + weekTypes[row.session.week.type] : ''}`,
              })) },
              ...(showBase ? [{ name: 'Базовая нагрузка', tone: 'muted' as const, dashed: true, points: comparablePoints.flatMap((row) =>
                row.base === undefined ? [] : [{ date: row.date, value: row.base }]) }] : []),
            ]} />
          </> : <p className="data-description analytics-strength-empty">Для графика нужно ещё одно сопоставимое занятие.</p>}
          <ExerciseResultSettings key={selected} name={top.exercise.name} exerciseId={top.exercise.exerciseId} onEditState={reportLibraryEdit} compact>
            <p className="exercise-result-date">Последнее занятие · <time dateTime={top.date}>{formatDay(top.date)}</time></p>
            <dl className="exercise-result-metrics">
              <div><dt>Фактический результат</dt><dd>{fmt.format(top.score)} {unit}</dd></div>
              <div><dt>Объём</dt><dd>{top.sets.length} подх. · {top.seconds === undefined ? `${top.reps} повт.` : `${fmt.format(top.seconds)} с`}</dd></div>
            </dl>
            {previous && <p>{signedNumber.format(delta)} {graphUnit} к сопоставимому занятию</p>}
            {top.exercise.base.kind === 'assisted' && <p>Меньший противовес означает меньшую помощь.</p>}
            {!previous && performance?.comparable && <p>Факт {performance.actual} · план {performance.plan} {performance.timed ? 'с' : 'повт.'}</p>}
            {currentBase !== undefined && <p>Базовая нагрузка на последнем занятии: {fmt.format(currentBase)} {unit}</p>}
          </ExerciseResultSettings>
          <details className="workout-disclosure">
            <summary>{top.exercise.base.kind === 'timed' ? 'Подходы и время' : 'Подходы и повторения'}</summary>
            {recent.slice().reverse().map((row, index) => {
              const timed = row.exercise.base.kind === 'timed'
              const durations = timed ? row.sets.flatMap(set => set.seconds === undefined ? [] : [`${fmt.format(set.seconds)} с`]) : []
              return <div className="insight-exercise-log" key={row.exercise.id}>
                <strong>{formatDay(row.date)} · {row.sets.length} подх.
                  {timed ? durations.map((duration, index) => <span key={index}> · {duration}</span>) : ` · ${row.reps} повт.`}
                </strong>
                {!timed && <p>{row.sets.map((set) => [set.weight !== undefined && `${fmt.format(set.weight)} ${unit}`,
                  set.reps !== undefined && `${set.reps} повт.`, set.seconds !== undefined && `${fmt.format(set.seconds)} с`].filter(Boolean).join(' × ')).join(' / ')}</p>}
                <WarmupDetails rows={warmupFacts(row.exercise)} open={index === 0} />
              </div>
            })}
          </details>
          {history.length > 0 && <details className="workout-disclosure insight-goal-history"><summary>Изменения цели</summary>
            <div className="insight-goal-entries">
              {history.slice(0, 12).map(entry => <ExerciseGoalChange key={entry.id} entry={entry} />)}
            </div>
          </details>}
          {journalError && <p className="storage-error">{journalError}</p>}
        </> : <p className="data-description">За выбранный период нет подтверждённых рабочих подходов по этому упражнению.</p>}
        {!!warmupOnly.length && <details className="workout-disclosure">
          <summary>Разминка без рабочих подходов</summary>
          {warmupOnly.map(({ id, date, facts }) => <div className="insight-exercise-log" key={id}>
            <strong>{formatDay(date)}</strong>
            <WarmupDetails rows={facts} />
          </div>)}
        </details>}
        {prediction && <div className="insight-block">
          <h2>Прогноз силовых показателей</h2>
            <p className="data-description">Ориентир до 8 недель · {prediction.count} сопоставимых сессий</p>
            <InsightChart label="Фактическая нагрузка и ориентир" boundary={today} lines={[
              { name: 'Фактическая нагрузка', tone: 'fact', interactive: true,
                points: forecastHistory.slice(-12).flatMap((row) => row.load === undefined ? [] : [{ date: row.date, value: row.load }]) },
              { name: 'Базовый прогноз', tone: 'accent', dashed: true, interactive: true, points: prediction.scenarios[1] ?? [] },
            ]} />
            <details className="workout-disclosure"><summary>Диапазон сценариев</summary>
              <InsightChart label="Три сценария нагрузки" boundary={today} lines={[
                ...prediction.scenarios.map((points, index): ChartLine => ({ name: scenarios[index]!, tone: tones[index]!, dashed: true, points })),
              ]} />
              <p className="data-description">Расчёт использует наблюдавшиеся шаги нагрузки и {prediction.dates} подходящих дней в расписании.</p>
            </details>
        </div>}
      </section> },
    ]} />
    {leaving.dialog}
  </>
}
