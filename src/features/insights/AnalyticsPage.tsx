import { HorizontalBrowse } from '../../components/HorizontalBrowse'
import { CycleComparison } from './CycleComparison'
import { ExerciseMenu } from '../passport/ExerciseMenu'
import { ExerciseIndex } from '../passport/ExerciseIndex'
import { PassportLink } from '../passport/PassportLink'
import { PersonalizedCards } from '../../components/PersonalizedCards'
import { useCardLayout } from '../../components/useCardLayout'
import { useNutrition } from '../nutrition/useNutrition'
import { calculateNutrition } from '../../domain/nutrition'
import { NutritionPeriodPanel } from './NutritionPeriodPanel'
import { workoutDate } from '../../domain/sessions'
import { TrainingProfilePanel } from './TrainingProfilePanel'
import { useLocation, useSearchParams } from 'react-router-dom'
import { useEffect, useMemo, useState } from 'react'
import { CalendarCheck, Clock3, Dumbbell, Flame, HeartPulse, Repeat2, Scale, Timer, Trophy } from 'lucide-react'
import { PageHeading } from '../../components/ui'
import { recordLabels, trainingStatistics } from '../../domain/analytics'
import { dayNumber, dayString, formatDay, todayDate } from '../../domain/dates'
import { activeCycle, dailyWeights, weightTrend } from '../../domain/measurements'
import { volumeLabel, weightLabel } from '../sessions/sessionLabels'
import { muscles } from '../../domain/workouts'
import { Choices, Field } from '../formFields'
import { useScheduleData } from '../calendar/PlannedWorkout'
import { useMeasurements } from '../measurements/MeasurementsPage'
import { Stat } from './Stat'
import './analytics.css'
import { InsightChart, insightNumber as fmt, signedNumber } from './InsightChart'

const periods = { week: 'Неделя', month: 'Месяц', cycle: 'Текущий цикл', all: 'Всё время' }
const kilogramsPerPound = 0.45359237

function duration(seconds: number) {
  const minutes = Math.round(seconds / 60)
  return <>{minutes >= 60 && <>{Math.floor(minutes / 60)} <small>ч</small> </>}
    {(minutes < 60 || minutes % 60 > 0) && <>{minutes % 60} <small>мин</small></>}</>
}

export function AnalyticsPage() {
  const layout = useCardLayout('analytics')
  const nutrition = useNutrition().data
  const { hash } = useLocation()
  useEffect(() => { if (hash === "#training-profile" || hash === "#cycle-comparison") document.getElementById(hash.slice(1))?.scrollIntoView() }, [hash])
  const { data, error } = useScheduleData()
  const { data: measurements } = useMeasurements()
  const [search, setSearch] = useSearchParams()
  const requestedPeriod = search.get('period') ?? 'cycle'
  const period = Object.hasOwn(periods, requestedPeriod) ? requestedPeriod as keyof typeof periods : 'cycle'
  const cycleId = search.get('cycle') ?? ''
  const updateFilter = (key: 'period' | 'cycle', value: string) => setSearch(current => {
    const next = new URLSearchParams(current)
    if (value) next.set(key, value)
    else next.delete(key)
    return next
  }, { replace: true, preventScrollReset: true })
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
  const metrics = Object.entries(stats[muscleMode]).filter(([, value]) => value > 0).sort((a, b) => b[1] - a[1])
  const weights = dailyWeights(measurements?.measurements ?? [], today)
  const trend = weightTrend(weights, today)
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
  const lastWeight = weights.at(-1)
  const cards = [
    { label: 'Тренировок', value: stats.done, icon: CalendarCheck },
    { label: 'Время в зале', value: duration(stats.seconds), icon: Clock3 },
    { label: 'В среднем', value: stats.done ? duration(stats.average) : '—', icon: Timer },
    { label: 'Рабочих подходов', value: stats.work, icon: Dumbbell },
    { label: 'Рабочих повторений', value: stats.reps - stats.warmupReps, icon: Repeat2 },
    { label: 'Личных рекордов', value: stats.records.length, icon: Trophy },
  ]
  return <>
    <PageHeading title="Аналитика" action={<div className="exercise-tools"><ExerciseMenu data={data} />{layout.action}</div>} />
    {error && <p className="storage-error" role="alert">{error}</p>}
    <div className="insight-filters atlas-fields">
      <Field label="Период аналитики"><Choices options={periods} value={period} onChange={(event) => updateFilter('period', event.target.value)} /></Field>
      <Field label="Тренировочный цикл"><Choices options={{ '': 'Автоматически', ...Object.fromEntries(cycles.map(({ id, name }) => [id, name])) }}
        value={cycleId} onChange={(event) => updateFilter('cycle', event.target.value)} /></Field>
    </div>
    <div className="panel-stack analytics-panels">
    <CycleComparison data={data} measurements={measurements} nutrition={nutrition} />
    <PersonalizedCards layout={layout} stackBeforeWideCard={!layout.positions.length} cards={[
      { id: 'profile', title: 'Тренировочный профиль', optional: true, content: <TrainingProfilePanel data={data} /> },
      { id: 'food', title: 'Питание за период', optional: true, content: foodDays.length
        ? <NutritionPeriodPanel days={foodDays} trainingDays={periodTrainingDays} weightChange={weightChange} /> : null },
      { id: 'training', title: 'Тренировочный план', content:
<section className="surface atlas-panel insight-panel training-overview" aria-label="Тренировочная статистика">
        <h2>Тренировочный план</h2>
        <div className="insight-kpis">
          <dl className="analytics-numbers">{cards.map(({ label, value, icon }) =>
            <Stat key={label} label={label} icon={icon}>{value}</Stat>)}</dl>
          <div className="training-extras">
            <div className="warmup-mark"><span><Flame size={16} aria-hidden />Разминка</span>{' '}
              <span><b>{stats.warmup}</b> подх. · <b>{stats.warmupReps}</b> повт.</span></div>
            <div><span><HeartPulse size={16} aria-hidden />Кардио</span>
              <b>{duration(stats.cardio)}</b></div>
          </div>
        </div>
        {stats.percent === undefined ? <p className="data-description">В выбранном периоде нет плана.</p> :
          <dl className="training-schedule">
            <div><dt>Выполнено</dt><dd>{stats.percent}%</dd></div>
            <div><dt>В плане</dt><dd>{stats.planned}</dd></div>
            <div><dt>Ожидают</dt><dd>{stats.waiting}</dd></div>
            <div><dt>Пропущено</dt><dd>{stats.skipped}</dd></div>
            <div><dt>Отменено</dt><dd>{stats.cancelled}</dd></div>
          </dl>}
        {completedSets > 0 && <details className="workout-disclosure">
          <summary>Итоги за период</summary>
          <p className="data-description">Личные рекорды учитывают только сопоставимые результаты.</p>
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
          {lastWeight && <div className="analytics-weight">
            <div><span><Scale size={16} aria-hidden />Вес · {formatDay(lastWeight.date)}</span>
              <strong>{fmt.format(lastWeight.value)} кг</strong>
              {trend.rate !== undefined && <b>{signedNumber.format(trend.rate)} кг/нед.</b>}
            </div>
            {periodWeights.length > 1 && <div><InsightChart compact label="Масса тела за период"
              lines={[{ name: 'Масса тела', tone: 'accent', points: periodWeights }]} />
              <span>{formatDay(periodWeights[0]!.date)} – {formatDay(periodWeights.at(-1)!.date)}</span></div>}
          </div>}
          {stats.records.length > 0 && <details className="workout-disclosure"><summary>Последние личные рекорды</summary>
            <HorizontalBrowse label="Недавние рекорды" className="record-browse">
              {stats.records.slice(-8).reverse().map(({ result, kind, value }) =>
                <article key={JSON.stringify([result.session.id, result.exercise.id, kind])}>
                  <p className="data-description">{formatDay(result.date)} · {recordLabels[kind]}</p>
                  <strong>{kind === 'volume' ? volumeLabel(result.exercise, value) :
                    fmt.format(value) + ' ' + (kind === 'reps' ? 'повт.' : kind === 'seconds' ? 'с' : weightLabel(result.exercise.base))}</strong>
                  <PassportLink id={result.exercise.exerciseId}>{result.exercise.name}</PassportLink>
                </article>)}
            </HorizontalBrowse>
          </details>}
        </div>}
      </section> },
      { id: 'strength', sizes: ['M', 'L'], defaultSize: 'L', title: 'Выполненные упражнения', content: <ExerciseIndex data={data} /> },
    ]} />
    </div>
  </>
}
