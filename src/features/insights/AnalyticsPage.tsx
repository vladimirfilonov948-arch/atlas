import { HorizontalBrowse } from '../../components/HorizontalBrowse'
import { CycleComparison } from './CycleComparison'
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
import { CalendarCheck, Dumbbell, Timer, Trophy } from 'lucide-react'
import { PageHeading } from '../../components/ui'
import { recordLabels, trainingStatistics } from '../../domain/analytics'
import { dayNumber, dayString, formatDay, todayDate } from '../../domain/dates'
import { activeCycle, dailyWeights, weightTrend } from '../../domain/measurements'
import { muscles } from '../../domain/workouts'
import { Choices, Field } from '../formFields'
import { useScheduleData } from '../calendar/PlannedWorkout'
import { useMeasurements } from '../measurements/MeasurementsPage'
import { insightNumber as fmt, signedNumber } from './InsightChart'

const periods = { week: 'Неделя', month: 'Месяц', cycle: 'Текущий цикл', all: 'Всё время' }
const kilogramsPerPound = 0.45359237

function duration(seconds: number) {
  const minutes = Math.round(seconds / 60)
  return minutes >= 60 ? `${Math.floor(minutes / 60)} ч ${minutes % 60} мин` : `${minutes} мин`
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
    <PageHeading title="Аналитика" action={layout.action} />
    {error && <p className="storage-error" role="alert">{error}</p>}
    <div className="insight-filters atlas-fields">
      <Field label="Период аналитики"><Choices options={periods} value={period} onChange={(event) => updateFilter('period', event.target.value)} /></Field>
      <Field label="Тренировочный цикл"><Choices options={{ '': 'Автоматически', ...Object.fromEntries(cycles.map(({ id, name }) => [id, name])) }}
        value={cycleId} onChange={(event) => updateFilter('cycle', event.target.value)} /></Field>
    </div>
    <div className="panel-stack">
    <CycleComparison data={data} measurements={measurements} nutrition={nutrition} />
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
            <HorizontalBrowse label="Недавние рекорды" className="record-browse">
              {stats.records.slice(-8).reverse().map(({ result, kind, value }) =>
                <article key={JSON.stringify([result.session.id, result.exercise.id, kind])}>
                  <p className="data-description">{formatDay(result.date)} · {recordLabels[kind]}</p>
                  <strong>{fmt.format(value)}</strong>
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
