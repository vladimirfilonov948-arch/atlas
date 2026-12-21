import { useCallback, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Clock3, Dumbbell, Layers, MoreHorizontal, Pencil, TrendingUp, Trophy } from 'lucide-react'
import { atlasRepository } from '../../data/repository'
import { exerciseHistory, personalRecords, previousExerciseResult } from '../../domain/analytics'
import { formatDay, todayDate } from '../../domain/dates'
import { comparePerformance } from '../../domain/guidedProgression'
import { trainingRoles } from '../../domain/programPresets'
import { nextPlanned } from '../../domain/schedule'
import { sessionDuration, sessionStats, workoutDate } from '../../domain/sessions'
import type { SessionExercise, SessionSet, WorkoutSession } from '../../domain/sessions'
import { PageHeading } from '../../components/ui'
import { Field } from '../formFields'
import { SavedTargets, SetSummary } from './SetSummary'
import { SessionRecommendations } from '../progression/SessionRecommendations'
import { useStoredData } from '../useStoredData'
import { actualLabel, assistantWorkoutName, workoutClock } from './sessionLabels'

const loadHistory = () => atlasRepository.getSessionHistory()

interface Props {
  session: WorkoutSession
  committed: WorkoutSession
  blocked: boolean
  error?: string | undefined
  retry: () => void
  manualGoals: boolean
  focusExercise?: string | null
  openedSet?: string | undefined
  scheduleRevision: number
  onGoalsChanged: () => void
  onEditSet: (exercise: SessionExercise, set: SessionSet) => void
  renderSet: (exercise: SessionExercise, set: SessionSet, index: number) => ReactNode
  change: (update: (session: WorkoutSession) => WorkoutSession) => void
  remove: () => void
}

export function AssistantResults({ session, committed, blocked, error, retry, manualGoals, focusExercise, openedSet,
  scheduleRevision, onGoalsChanged, onEditSet, renderSet, change, remove }: Props) {
  const [field, setField] = useState<'date' | 'time'>()
  const load = useCallback(async () => {
    const [goals, schedule] = await Promise.all([atlasRepository.getProgression(committed), atlasRepository.nextWorkoutFor(committed)])
    return { goals, schedule, scheduleRevision }
  }, [committed, scheduleRevision])
  const { data, error: loadError } = useStoredData(load)
  const { data: history } = useStoredData(loadHistory)
  const date = workoutDate(session)
  const stat = sessionStats(session)
  const time = session.manualDurationSeconds === undefined ? sessionDuration(session, session.endedAt ?? session.startedAt) : session.manualDurationSeconds * 1000
  const recordedTime = workoutClock(time)
  const facts = history ? exerciseHistory(history) : []
  const rows = session.exercises.map(exercise => ({ exercise, comparison: history && comparePerformance(session, exercise, history),
    previous: previousExerciseResult(facts, session, exercise.exerciseId) }))
  const improvements = rows.filter(({ comparison }) => comparison && comparison.delta > 0).length
  const records = new Set(personalRecords(facts).filter(({ result }) => result.session.id === session.id).map(({ result }) => result.exercise.id)).size
  const next = data && nextPlanned(data.schedule.planned, undefined, date)
  const nextName = next && data.schedule.templates.find(template => template.id === next.templateId)?.name
  const goals = data?.goals.flatMap(row => {
    const exercise = session.exercises.find(item => item.id === row.exerciseId)
    if (!exercise) return []
    const accepted = 'record' in row && row.record?.status === 'accepted' && !row.record.needsReview
    const saved = accepted ? row.record?.applied : undefined
    const warning = row.recommendation.warnings[0]
    return saved || warning ? [{ exercise, saved, warning }] : []
  })
  const needsGoalDecision = data?.goals.some(row => row.record?.status === 'pending' && row.available &&
    ['reps', 'increase', 'manual'].includes(row.recommendation.kind) &&
    session.exercises.some(exercise => exercise.id === row.exerciseId && exercise.origin?.programBasis !== undefined))
  return <>
    <PageHeading title="Итоги тренировки" action={<details className="atlas-card-menu assistant-summary-actions">
      <summary aria-label="Действия с тренировкой"><MoreHorizontal size={20} aria-hidden /></summary>
      <div><button type="button" className="data-button data-button-danger" disabled={blocked} onClick={remove}>Удалить тренировку</button></div>
    </details>} />
    <div className="assistant-result-heading">
      <strong>{assistantWorkoutName(session.name, session.templateId)}</strong>
      <button type="button" className="data-button" aria-label={'Изменить дату · ' + formatDay(date)}
        aria-expanded={field === 'date'} disabled={blocked} onClick={() => setField(field === 'date' ? undefined : 'date')}>{formatDay(date)}</button>
    </div>
    {field === 'date' && <form className="atlas-form assistant-result-editor" onSubmit={event => {
      event.preventDefault()
      const nextDate = String(new FormData(event.currentTarget).get('date'))
      change(latest => workoutDate(latest) === nextDate ? latest : { ...latest, date: nextDate })
      setField(undefined)
    }}><Field label="Дата проведения"><input name="date" type="date" defaultValue={date} min="1900-01-01" max={todayDate()} required /></Field>
      <div className="data-actions"><button className="data-button" disabled={blocked}>Сохранить дату тренировки</button>
        <button type="button" className="data-button" onClick={() => setField(undefined)}>Отмена</button></div>
    </form>}
    <div className="panel-stack assistant-results">
      <section className="surface atlas-panel" aria-label="Сводка тренировки">
        <dl className="assistant-result-metrics">
          <div className="assistant-result-time"><dt><Clock3 size={16} aria-hidden />Общее время</dt><dd>{recordedTime}
            <button type="button" className="assistant-result-time-trigger" aria-label={'Изменить продолжительность · ' + recordedTime}
              aria-expanded={field === 'time'} onClick={() => setField(field === 'time' ? undefined : 'time')} disabled={blocked}><Pencil size={12} aria-hidden /></button>
          </dd></div>
          <div><dt><Dumbbell size={16} aria-hidden />Упражнения</dt><dd>{stat.exercises}</dd></div>
          <div><dt><Layers size={16} aria-hidden />Рабочие подходы</dt><dd>{stat.work}</dd></div>
          {improvements > 0 && <div><dt><TrendingUp size={16} aria-hidden />Упражнений с ростом</dt><dd>{improvements}</dd></div>}
          {records > 0 && <div><dt><Trophy size={16} aria-hidden />Личные рекорды</dt><dd>{records}</dd></div>}
        </dl>
        {field === 'time' && <form className="atlas-form assistant-result-editor" onSubmit={event => {
          event.preventDefault()
          const value = new FormData(event.currentTarget).get('minutes')
          const seconds = value === '' ? undefined : Math.round(Number(value) * 60)
          if (seconds !== undefined && (!Number.isFinite(seconds) || seconds < 0 || seconds > 86400)) return
          change(({ manualDurationSeconds: _prior, ...latest }) => seconds === undefined ? latest : { ...latest, manualDurationSeconds: seconds })
          setField(undefined)
        }}><Field label="Фактическая продолжительность, мин"><input name="minutes" type="number" min={0} max={1440} step="any"
          defaultValue={session.manualDurationSeconds === undefined ? undefined : session.manualDurationSeconds / 60} placeholder="По таймеру" /></Field>
          <div className="data-actions"><button className="data-button" disabled={blocked}>Сохранить время</button>
            <button type="button" className="data-button" onClick={() => setField(undefined)}>Отмена</button></div>
        </form>}
      </section>
      {!!rows.length && <section className="surface atlas-panel" aria-label="Результаты по упражнениям">
        <h2>Результаты по упражнениям</h2>
        {rows.map(({ exercise, previous }) => <details className="assistant-result-exercise" key={exercise.id}
          open={focusExercise === exercise.id ? true : undefined}>
          <summary><span><b>{exercise.name}</b>{exercise.role && <small className="assistant-exercise-role">{trainingRoles[exercise.role]}</small>}<SetSummary exercise={exercise} /></span></summary>
          {previous && <p className="data-description">Прошлый результат · {formatDay(previous.date)} · {previous.sets.map(value =>
            actualLabel(previous.exercise.adjusted, value)).join(' / ')}
            {!previous.exercise.equipment && exercise.equipment && ' · оборудование не указано'}</p>}
          <div className="assistant-result-facts">{exercise.sets.filter(set => set.actual).map(set => {
            const index = exercise.sets.filter(row => row.kind === set.kind).indexOf(set) + 1
            return openedSet === set.id ? <div key={set.id}>{renderSet(exercise, set, index)}</div>
              : <button className="data-button fact-row" type="button" key={set.id} data-kind={set.kind} onClick={() => onEditSet(exercise, set)}>
                <span>{set.kind === 'warmup' ? 'Разминка' : 'Подход'} {index}</span><strong>{actualLabel(exercise.adjusted, set.actual!)}</strong>
              </button>
          })}</div>
          <Link className="data-button" to={`/workouts/session/${encodeURIComponent(session.id)}?edit=1&exercise=${encodeURIComponent(exercise.id)}`}>Детали упражнения</Link>
        </details>)}
      </section>}
      {manualGoals || needsGoalDecision ? <section className="surface atlas-panel"><h2 id="session-goals-title">Цели следующих тренировок</h2>
        <SessionRecommendations session={committed} compact scheduleRevision={scheduleRevision} onChanged={onGoalsChanged} /></section>
        : !!goals?.length && <section className="surface atlas-panel">
          <h2>Цели следующих тренировок</h2><ul className="assistant-next-goals">{goals.map(({ exercise, saved, warning }) =>
            <li key={exercise.id}><b>{exercise.name}</b>{saved && <SavedTargets load={saved} exercise={exercise} />}
              {warning && <span role="alert">{warning}</span>}</li>)}</ul>
        </section>}
      {next && <section className="surface atlas-panel assistant-next-session">
        <h2>Ближайшее занятие</h2>
        <Link className="data-button" to={'/calendar?date=' + next.date}>{assistantWorkoutName(nextName ?? 'Тренировка', next.templateId)} · {formatDay(next.date)}</Link>
      </section>}
      <details className="surface atlas-panel">
        <summary>Заметки</summary><Field label="Заметки к тренировке"><textarea rows={2} maxLength={4000} disabled={blocked}
          value={session.notes} onChange={event => {
            const notes = event.currentTarget.value
            change(latest => ({ ...latest, notes }))
          }} /></Field>
      </details>
      {(error || loadError) && <p className="storage-error" role="alert">{error ?? loadError}
        {error && <button className="data-button" type="button" onClick={retry}>Повторить сохранение</button>}
      </p>}
      <Link to="/" className="data-button data-button-accent atlas-primary">Вернуться в Ассистент</Link>
    </div>
  </>
}
