import { useId } from 'react'
import { Link } from 'react-router-dom'
import { Trophy } from 'lucide-react'
import { atlasRepository } from '../../data/repository'
import { exerciseHistory, isEarlierCompleted, personalRecords, previousExerciseResult } from '../../domain/analytics'
import { comparablePerformance, exercisePerformance } from '../../domain/guidedProgression'
import { exerciseVolume, sessionDuration, sessionStats } from '../../domain/sessions'
import type { SessionExercise, WorkoutSession } from '../../domain/sessions'
import { phaseOrder, phases } from '../../domain/workoutStages'
import { useStoredData } from '../useStoredData'
import { actualLabel, sessionDate, timeLabel, volumeLabel, weightLabel, workoutClock } from './sessionLabels'
import { WarmupDetails, warmupFacts } from './WarmupDetails'

const loadHistory = () => atlasRepository.getSessionHistory()
const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 })
const signed = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3, signDisplay: 'exceptZero' })
const percent = new Intl.NumberFormat('ru-RU', { style: 'percent', maximumSignificantDigits: 3, signDisplay: 'exceptZero' })

const workingSets = (exercise: SessionExercise) => exercise.sets.filter(({ kind, status }) => kind === 'work' && status === 'done')

function ResultFacts({ title, exercise, total, date }: {
  title: string; exercise: SessionExercise; total: number; date: string
}) {
  const sets = workingSets(exercise)
  const unit = exercise.base.kind === 'timed' ? 'с' : 'повт.'
  return <section className="result-facts" aria-label={title}>
    <h3>{title}</h3>
    <p>{date} · {sets.length} раб. подх.</p>
    <strong>{number.format(total)} {unit}</strong>
    {sets.length > 0 && <ol className="result-set-list" aria-label="Выполненные рабочие подходы">
      {sets.map(({ id, actual }, index) => {
        const amount = unit === 'с' ? actual?.seconds : actual?.reps
        return <li key={id}><span>Подход {index + 1}</span><b>{[
          actual?.weight !== undefined && `${number.format(actual.weight)} ${weightLabel(exercise.adjusted)}`,
          amount !== undefined && `${number.format(amount)} ${unit}`,
        ].filter(Boolean).join(' · ') || '—'}</b></li>
      })}
    </ol>}
  </section>
}

export function SessionResults({ session, onShowGoals }: { session: WorkoutSession; onShowGoals: (exerciseId?: string) => void }) {
  const group = useId()
  const { data: history, error } = useStoredData(loadHistory)
  const stats = sessionStats(session)
  const facts = history ? exerciseHistory(history) : []
  const recorded = new Set(personalRecords(facts).filter(({ result }) => result.session.id === session.id).map(({ result }) => result.exercise.id))
  const rows = session.exercises.map(exercise => {
    const performance = exercisePerformance(exercise)
    const historical = previousExerciseResult(facts, session, exercise.exerciseId)
    const comparableFacts = facts.flatMap(result => {
      if (!isEarlierCompleted(result.session, session)) return []
      const amounts = comparablePerformance(session, exercise, result.session, result.exercise)
      return amounts ? [{ result, amounts }] : []
    }).at(-1)
    const previous = comparableFacts?.result ?? historical
    const comparable = comparableFacts?.amounts
    const comparison = comparable && { ...comparable, delta: comparable.current - comparable.previous }
    const relative = comparison && comparison.previous > 0 ? comparison.delta / comparison.previous : undefined
    return { exercise, performance, historical, previous, comparison, relative }
  })
  const improvements = rows.filter(({ comparison }) => comparison && comparison.delta > 0).length
  const duration = session.manualDurationSeconds === undefined ? sessionDuration(session, session.endedAt ?? session.startedAt) : session.manualDurationSeconds * 1000
  const volumes = session.exercises.flatMap(exercise => {
    const volume = exerciseVolume(exercise)
    return volume === undefined ? [] : [{ exercise, volume }]
  })
  const showHistoryCount = (value: number) => history ? value : '—'
  const missingHistory = history ? 'Нет данных о сопоставимой тренировке.' : error ? 'История недоступна.' : 'История загружается…'
  return <section className="surface guide guide-summary session-results" aria-label="Итоговый экран ассистента" data-size="L">
    <details className="atlas-centered-disclosure session-results-window" open>
      <summary><h2>Результаты сохранены</h2></summary>
      <div className="session-results-content">
        <dl className="result-metrics">
          <div><dt>{session.manualDurationSeconds === undefined ? 'Общее время' : 'Уточнённое время'}</dt><dd>{workoutClock(duration)}</dd></div>
          <div><dt>Выполнено упражнений</dt><dd>{stats.exercises}/{session.exercises.length}</dd></div>
          <div><dt>Рабочие подходы</dt><dd>{stats.work}</dd></div>
          <div><dt>Упражнений с ростом</dt><dd>{showHistoryCount(improvements)}</dd></div>
          <div><dt>Личные рекорды</dt><dd>{showHistoryCount(recorded.size)}</dd></div>
        </dl>
        {error && <p className="storage-error" role="alert">{error}</p>}
        {!!rows.length && <details className="session-results-list" open>
          <summary><span>Результаты по упражнениям</span><small>{rows.length} упр.</small></summary>
          <ol className="result-exercise-list">
            {rows.map(({ exercise, performance, comparison, historical, previous, relative }) => {
              const unit = performance.timed ? 'с' : 'повт.'
              const trend = relative === undefined ? 'missing' : relative > 0 ? 'up' : relative < 0 ? 'down' : 'equal'
              const warmups = warmupFacts(exercise)
              const completedWarmups = exercise.sets.filter(({ kind, status }) => kind === 'warmup' && status === 'done').length
              return <li key={exercise.id}><details className="result-exercise" name={group}>
                <summary>
                  <span className="result-exercise-name"><b>{exercise.name}</b>
                    <small>{workingSets(exercise).length} раб. подх.
                      {warmups.length > 0 && <span className="warmup-mark">Разминка · {completedWarmups}{completedWarmups !== warmups.length && '/' + warmups.length}</span>}
                      {recorded.has(exercise.id) && <Trophy size={15} role="img" aria-label="Личный рекорд" />}</small></span>
                  <strong className="result-change" data-trend={trend}>{relative === undefined ? history ? 'Нет данных' : '—' : percent.format(relative)}</strong>
                </summary>
                <div className="result-exercise-detail">
                  {performance.goalsChanged && <dl className="result-comparison">
                    {performance.relativeChange !== null && <div><dt>К исходному плану</dt>
                      <dd>{performance.matchedActual}/{performance.matchedPlan} {unit} · {percent.format(performance.relativeChange / 100)}</dd></div>}
                    {performance.liveRelativeChange !== null && <div><dt>К актуальному плану</dt>
                      <dd>{performance.liveActual}/{performance.livePlan} {unit} · {percent.format(performance.liveRelativeChange / 100)}</dd></div>}
                  </dl>}
                  {comparison && <dl className="result-comparison">
                    <div><dt>Показатель</dt><dd>{comparison.local ? (performance.timed ? 'Время при сопоставимой нагрузке' : 'Повторения при сопоставимой нагрузке') :
                      (performance.timed ? 'Время обязательных рабочих подходов' : 'Повторения в обязательных рабочих подходах')}</dd></div>
                    <div><dt>Изменение к прошлому результату</dt><dd>{signed.format(comparison.delta)} {unit}
                      {relative !== undefined && ` · ${percent.format(relative)}`}</dd></div>
                  </dl>}
                  <div className="result-facts-grid">
                    {previous ? <ResultFacts title="Предыдущий результат" exercise={previous.exercise} total={comparison?.previous ?? exercisePerformance(previous.exercise).total}
                      date={sessionDate(previous.session.startedAt, previous.session.date)} /> :
                      <div className="result-facts"><h3>Предыдущий результат</h3><p>{missingHistory}</p></div>}
                    <ResultFacts title="Текущий результат" exercise={exercise} total={comparison?.current ?? performance.total}
                      date={sessionDate(session.startedAt, session.date)} />
                  </div>
                  {historical && historical !== previous && <p className="data-description">Последний факт · {sessionDate(historical.session.startedAt, historical.date)} · {historical.sets.map(value =>
                    actualLabel(historical.exercise.adjusted, value)).join(' / ')}</p>}
                  <WarmupDetails rows={warmups} />
                  {performance.recorded > 0 && <button type="button" className="data-button"
                    onClick={() => onShowGoals(exercise.id)}>Следующая цель ORACLE</button>}
                </div>
              </details></li>
            })}
          </ol>
        </details>}
        <details className="finished-breakdown">
          <summary><span>Разбивка тренировки</span><small><span>{stats.reps}</span> повт.</small></summary>
          <div className="guide-metrics">
            <span data-kind={stats.warmup ? 'warmup' : undefined}>Разминочные<strong>{stats.warmup}</strong></span>
            {session.flow && phaseOrder.filter(phase => session.flow?.times[phase] !== undefined)
              .map(phase => <span key={phase}>{phases[phase]}<strong>{timeLabel(session.flow?.times[phase] ?? 0)}</strong></span>)}
          </div>
          {volumes.map(({ exercise, volume }) => <p key={exercise.id}>{exercise.name} · {volumeLabel(exercise, volume)}</p>)}
        </details>
        <div className="atlas-split-actions result-actions">
          <Link to="/" className="data-button">На главную</Link>
          <button type="button" className="data-button data-button-accent" onClick={() => onShowGoals()}>К целям следующих тренировок</button>
        </div>
      </div>
    </details>
  </section>
}
