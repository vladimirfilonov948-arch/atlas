import { passportPath, PassportLink } from '../passport/PassportLink'
import { ExerciseResultSettings } from '../workouts/ExerciseResultSettings'
import { LinkCompletedWorkout } from './LinkCompletedWorkout'
import { AdaptiveCards } from '../../components/AdaptiveCards'
import { SessionChangesSummary } from "./SessionChangesSummary"
import { useWellness } from '../wellness/useWellness'
import { periodOn } from '../../domain/wellness'
import { catalogById } from '../../domain/exerciseCatalog'
import { todayDate } from '../../domain/dates'
import { NextWorkout } from './NextWorkout'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { PageHeading } from '../../components/ui'
import { atlasRepository, newRecordId } from '../../data/repository'
import { confirmActual } from '../../domain/sessionValidation'
import {
  draftFromActual, clearSetResult, exerciseVolume, finishSession, newSet, pauseSession, removeExercise, resumeSession,
  sessionDuration, sessionStats, sessionWeekLabel, snapshotExercise, startRest, updateExercise, updateSet, workoutDate,
} from '../../domain/sessions'
import type { SetDraft, SessionExercise, SessionSet, WorkoutSession } from '../../domain/sessions'
import { newFlow } from '../../domain/workoutStages'
import { followSetWeight } from '../../domain/sessionChanges'
import { moveWorkoutItem } from '../../domain/workouts'
import { Choices, Field, errorMessage } from '../formFields'
import { useStoredData } from '../useStoredData'
import type { SaveBeforeLeave } from '../useUnsavedChanges'
import { useUnsavedChanges } from '../useUnsavedChanges'
import { prescriptionLabel } from '../workouts/labels'
import { sessionDate, timeLabel, volumeLabel } from './sessionLabels'
import { SessionRecommendations } from '../progression/SessionRecommendations'
import { GuidedWorkout } from './GuidedWorkout'
import { ProgressionPreview } from './ProgressionPreview'
import { SessionPlanForm } from './SessionPlanForm'
import { SessionRest } from './SessionRest'
import { SessionResults } from './SessionResults'
import { AssistantResults } from './AssistantResults'
import { SessionSetCard } from './SessionSetCard'
import { useSessionEditor } from './useSessionEditor'

type Action = { kind: 'finish' | 'delete' } | { kind: 'exercise'; id: string } |
  { kind: 'set'; exerciseId: string; id: string }

const library = () => atlasRepository.getWorkoutLibrary()

function useClock() {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const tick = () => setNow(Date.now())
    const interval = window.setInterval(tick, 500)
    document.addEventListener('visibilitychange', tick)
    window.addEventListener('focus', tick)
    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', tick)
      window.removeEventListener('focus', tick)
    }
  }, [])
  return now
}

export function SessionPage() {
  const id = useParams().sessionId ?? ''
  const load = useCallback(async () => (await atlasRepository.getSession(id)) ?? null, [id])
  const { data, error, reload } = useStoredData(load)
  if (data && data.id === id) return <SessionScreen key={id} initial={data} />
  return <>
    <PageHeading title="Тренировка" />
    {error ? <>
      <p className="storage-error" role="alert">{error}</p>
      <button className="data-button" type="button" onClick={reload}>Повторить загрузку</button>
    </> : <p>{data === null ? 'Тренировка не найдена.' : 'Загрузка тренировки…'}</p>}
    <Link className="data-button" to="/workouts">К тренировкам</Link>
  </>
}

function SessionScreen({ initial }: { initial: WorkoutSession }) {
  const { session, committed, busy, error, dirty, change, retry } = useSessionEditor(initial.endedAt === null && !initial.flow
    ? { ...initial, flow: { ...newFlow(undefined, 0, initial.exercises.length > 0), exerciseAt: sessionDuration(initial, Date.now()) } } : initial)
  const location = useLocation()
  const passportBack = passportPath(location.state?.fromPassport)
  const [parameters, setParameters] = useSearchParams()
  const advanced = parameters.get('edit') === '1'
  function setAdvanced(value: boolean) {
    if (!value && location.state?.atlasAdvancedFrom === session.id) {
      void navigate(-1)
      return
    }
    setParameters((previous) => {
      const next = new URLSearchParams(previous)
      if (value) next.set('edit', '1')
      else next.delete('edit')
      return next
    }, { replace: !value, preventScrollReset: true, state: value ? { atlasAdvancedFrom: session.id } : null })
  }
  const [openedSet, setOpenedSet] = useState<string>()
  const [setError, setSetError] = useState<string>()
  const [planOpen, setPlanOpen] = useState(false)
  const [planDirty, setPlanDirty] = useState(false)
  const [guideDirty, setGuideDirty] = useState(false)
  const [scheduleRevision, setScheduleRevision] = useState(0)
  const goalsPanel = useRef<HTMLDetailsElement>(null)
  const [plannedEdit, setPlannedEdit] = useState<{ dirty: boolean; busy: boolean; save: SaveBeforeLeave | undefined }>({
    dirty: false, busy: false, save: undefined,
  })
  const reportPlannedEdit = useCallback((dirty: boolean, busy: boolean, save?: SaveBeforeLeave) => setPlannedEdit({ dirty, busy, save }), [])
  const [libraryEdit, setLibraryEdit] = useState({ dirty: false, busy: false })
  const reportLibraryEdit = useCallback((dirty: boolean, busy: boolean) => setLibraryEdit({ dirty, busy }), [])
  const refreshGoals = useCallback(() => setScheduleRevision((value) => value + 1), [])
  const [pick, setPick] = useState('')
  const [action, setAction] = useState<Action>()
  const [actionError, setActionError] = useState<string>()
  const [deleting, setDeleting] = useState(false)
  const [deleted, setDeleted] = useState(false)
  const deleteLock = useRef(false)
  const navigate = useNavigate()
  const now = useClock()
  const { data, error: libraryError } = useStoredData(library)
  const leaving = useUnsavedChanges(!deleted && (dirty || planDirty || guideDirty || plannedEdit.dirty || libraryEdit.dirty),
    !deleted && (busy || deleting || plannedEdit.busy || libraryEdit.busy), plannedEdit.dirty ? plannedEdit.save : undefined)
  const history = committed.endedAt !== null
  useEffect(() => {
    if (!deleted) return
    // Navigate after the deletion state has committed and the blocker has been updated.
    void navigate(history ? '/workouts?view=history' : '/', { replace: true,
      state: { sessionNotice: history ? 'Тренировка удалена из истории.' : 'Тренировка отменена и удалена.' } })
  }, [deleted, history, navigate])
  const paused = session.pausedAt !== null
  const finishing = !history && session.endedAt !== null
  const canChange = !history && !paused && !finishing && !deleting
  const wellness = useWellness().data
  const date = workoutDate(session)
  const period = wellness && periodOn(wellness.periods, wellness.settings, date)
  const feeling = wellness?.settings.periods && wellness.periods.find((entry) => entry.checkedOn === date && entry.feeling !== undefined)?.feeling
  const stats = sessionStats(session)
  const current = session.exercises.find((exercise) => exercise.id === session.selectedId)
  const activeIndex = current ? session.exercises.indexOf(current) : -1
  const options = data?.exercises.filter((item) => !item.archived && !catalogById.has(item.id)) ?? []
  const early = session.exercises.some((item) => !item.skipped && item.sets.some((set) => set.status === 'pending'))

  useEffect(() => {
    if (!advanced) { setPlanOpen(false); setPlanDirty(false); setOpenedSet(undefined) }
  }, [advanced])

  function closePlan() { setPlanOpen(false); setPlanDirty(false) }

  function switchExercise(id: string) {
    const switchTo = () => {
      closePlan()
      setOpenedSet(undefined)
      setSetError(undefined)
      change((latest) => ({ ...latest, selectedId: id }))
    }
    if (planDirty) leaving.request(switchTo)
    else switchTo()
  }

  function addExercise() {
    const source = options.find((item) => item.id === pick)
    if (!source || !canChange || session.exercises.length >= 100) return
    const add = () => {
      const exercise = snapshotExercise(source, source.prescription, newRecordId(), newRecordId, session.week)
      closePlan()
      setPick('')
      setOpenedSet(undefined)
      change((latest) => ({ ...latest, exercises: [...latest.exercises, exercise], selectedId: exercise.id }))
    }
    if (planDirty) leaving.request(add)
    else add()
  }

  function confirmSet(exercise: SessionExercise, set: SessionSet) {
    try {
      const weight = set.draft.weight || (set.status === 'pending' ? String(set.target.weight ?? '') : '')
      const actual = confirmActual(exercise.adjusted, { ...set.draft, weight })
      const at = Date.now()
      change((latest) => {
        const currentSet = latest.exercises.find((entry) => entry.id === exercise.id)?.sets.find((entry) => entry.id === set.id)
        if (!currentSet || (!history && currentSet.status === 'skipped')) return latest
        const base = latest.flow?.setRun?.id === set.id ? clearGuidedSet(latest) : latest
        const adjusted = !history ? updateExercise(base, exercise.id, (entry) => followSetWeight(entry, currentSet, actual.weight)) : base
        const updated = updateSet(adjusted, exercise.id, set.id, (entry) => ({
          ...entry, actual, status: 'done', endedAt: entry.endedAt ?? latest.endedAt ?? at,
        }))
        return !history && currentSet.status !== 'done'
          ? { ...updated, rest: startRest(exercise.adjusted.restSeconds, at, set.id) } : updated
      })
      setOpenedSet(undefined)
      setSetError(undefined)
    } catch (cause) {
      setSetError(errorMessage(cause))
    }
  }

  function queueAction(next: Action) {
    const open = () => { setActionError(undefined); setAction(next) }
    if (planDirty) leaving.request(() => { closePlan(); open() })
    else open()
  }

  async function applyAction() {
    if (!action || deleteLock.current) return
    if (action.kind === 'delete') {
      deleteLock.current = true
      setDeleting(true)
      setActionError(undefined)
      try {
        await atlasRepository.deleteSession(committed.id, committed.revision)
        setAction(undefined)
        setDeleted(true)
      } catch (cause) {
        setActionError(errorMessage(cause))
      } finally {
        deleteLock.current = false
        setDeleting(false)
      }
      return
    }
    setAction(undefined)
    setOpenedSet(undefined)
    if (action.kind === 'finish') change((latest) => finishSession(latest, Date.now(), true))
    if (action.kind === 'exercise') change((latest) => removeExercise(latest, action.id))
    if (action.kind === 'set') change((original) => {
      const latest = original.flow?.setRun?.id === action.id ? clearGuidedSet(original) : original
      return {
      ...updateExercise(latest, action.exerciseId, (exercise) => ({
        ...exercise, sets: exercise.sets.filter((set) => set.id !== action.id),
      })),
      rest: latest.rest?.setId === action.id ? null : latest.rest,
      }
    })
  }

  function clearGuidedSet(latest: WorkoutSession) {
    if (!latest.flow?.setRun) return latest
    const { setRun: _removed, ...flow } = latest.flow
    return { ...latest, flow }
  }

  function openSet(exercise: SessionExercise, set: SessionSet) {
    const opening = openedSet !== set.id
    if (opening && set.status === 'done' && set.actual) {
      const draft = draftFromActual(set.actual)
      if (Object.entries(draft).some(([key, value]) => set.draft[key as keyof SetDraft] !== value)) {
        change(latest => updateSet(latest, exercise.id, set.id, entry => ({ ...entry, draft })))
      }
    }
    setOpenedSet(opening ? set.id : undefined)
    setSetError(undefined)
  }

  function renderSet(exercise:SessionExercise,set:SessionSet,index:number,disabled:boolean, inline = false) {
    return <SessionSetCard key={set.id} exercise={exercise} set={set}
            index={index} history={history}
            inline={inline} allowInlineRemove={inline}
            disabled={disabled}
            open={openedSet === set.id} error={openedSet === set.id ? setError : undefined}
            onOpen={() => openSet(exercise, set)}
            onDraft={(patch) => change((latest) => updateSet(latest, exercise.id, set.id, (entry) => ({
              ...entry, draft: { ...entry.draft, ...patch },
            })))}
            onTargetWeight={weight => change(latest => updateSet(latest,exercise.id,set.id,row => row.status === 'pending' ?
              {...row,target:{...row.target,weight},draft:{...row.draft,onlyThisSet:true}} : row))}
            onConfirm={() => confirmSet(exercise, set)}
            onUndo={() => change((latest) => ({
              ...updateSet(latest, exercise.id, set.id, (entry) => clearSetResult(entry, 'pending')),
              rest: latest.rest?.setId === set.id ? null : latest.rest,
            }))}
            onSkip={() => change((latest) => updateSet(
              latest.flow?.setRun?.id === set.id ? clearGuidedSet(latest) : latest,
              exercise.id, set.id, (entry) => clearSetResult(entry, 'skipped', Date.now()),
            ))}
            onRemove={() => queueAction({ kind: 'set', exerciseId: exercise.id, id: set.id })} />
  }

  function renderExercise(exercise: SessionExercise) {
    let warmup = 0
    let work = 0
    const volume = history ? exerciseVolume(exercise) : undefined
    const savedExercise = !history && committed.exercises.find(({ id }) => id === exercise.id)
    const editable = canChange && !exercise.skipped && !planOpen
    return (
      <section className="surface calendar-panel session-exercise" aria-label={exercise.name}>
        <div className="session-line">
          <h2>{exercise.name}</h2>
          {exercise.skipped && <span className="session-state">Пропущено</span>}
        </div>
        <p className="data-description">База · {prescriptionLabel(exercise.base)}</p>
        <p className="data-description">План · {prescriptionLabel({
          ...exercise.adjusted, workSets: exercise.sets.filter((entry) => entry.kind === 'work').length,
        })}{'rir' in exercise.adjusted && ` · целевой RIR ${exercise.adjusted.rir}`}</p>
        {volume !== undefined && <p className="data-description">Объём рабочих подходов · {volumeLabel(exercise, volume)}</p>}
        {!history && <>
          <div className="data-actions">
            <button className="data-button" type="button" disabled={!canChange || planOpen} onClick={() => setPlanOpen(true)}>Изменить план упражнения</button>
            <button className="data-button" type="button" disabled={!canChange || planOpen} onClick={() => {
              setOpenedSet(undefined)
              change((latest) => updateExercise(
                exercise.sets.some((set) => set.id === latest.flow?.setRun?.id) ? clearGuidedSet(latest) : latest,
                exercise.id, (entry) => ({ ...entry, skipped: !entry.skipped }),
              ))
            }}>{exercise.skipped ? 'Вернуть упражнение' : 'Пропустить упражнение'}</button>
            <button className="data-button data-button-danger" type="button" disabled={!canChange}
              onClick={() => queueAction({ kind: 'exercise', id: exercise.id })}>Удалить упражнение</button>
          </div>
          {planOpen && <SessionPlanForm key={exercise.id} exercise={exercise} onDirty={() => setPlanDirty(true)}
            onClose={() => planDirty ? leaving.request(closePlan) : closePlan()} onSave={(next) => {
              change((latest) => updateExercise(next.sets.some((set) => set.id === latest.flow?.setRun?.id)
                ? latest : clearGuidedSet(latest), exercise.id, () => next))
              closePlan()
            }} />}
        </>}
        {history && <ExerciseResultSettings name={exercise.name} exerciseId={exercise.exerciseId} onEditState={reportLibraryEdit}>
          <p>Записано подходов: {exercise.sets.filter(({ actual }) => actual).length}</p>
          {volume !== undefined && <p>Объём рабочих подходов · {volumeLabel(exercise, volume)}</p>}
        </ExerciseResultSettings>}
        {savedExercise && <ProgressionPreview session={committed} exercise={savedExercise} />}
        <div className="session-sets">
          {exercise.sets.map((set) => renderSet(exercise,set,set.kind === 'warmup' ? ++warmup : ++work,history ? deleting : !editable))}
        </div>
        <div className="data-actions">
          {(['warmup', 'work'] as const).map((kind) => (
            <button key={kind} type="button" className="data-button" disabled={(history ? busy || deleting : !editable) || exercise.sets.length >= 120}
              onClick={() => {
                const added = newSet(exercise.adjusted, kind, newRecordId())
                change((latest) => updateExercise(latest, exercise.id, (entry) => ({
                  ...entry, sets: [...entry.sets, latest.endedAt === null ? added : clearSetResult(added, 'skipped', latest.endedAt)],
                })))
                if (history) setOpenedSet(added.id)
              }}>{kind === 'work' ? '+ Рабочий подход' : '+ Разминочный подход'}</button>
          ))}
        </div>
        <PassportLink id={exercise.exerciseId} query={history ? new URLSearchParams({
          chartDate: workoutDate(session), chartRow: JSON.stringify([session.id, exercise.id]),
        }).toString() : ''} />
      </section>
    )
  }

  const title = action?.kind === 'delete' ? (history ? 'Удалить тренировку из истории?' : 'Отменить и удалить тренировку?')
    : action?.kind === 'finish' ? (early ? 'Завершить досрочно?' : 'Завершить тренировку?')
    : action?.kind === 'exercise' ? 'Удалить упражнение из тренировки?' : 'Удалить подход?'

  const confirmation = <ConfirmDialog open={action !== undefined} title={title}
    confirmLabel={action?.kind === 'finish' ? 'Завершить' : 'Удалить'}
    busy={deleting || (action?.kind === 'delete' && busy)} danger={action?.kind !== 'finish'}
    error={actionError} onCancel={() => setAction(undefined)} onConfirm={() => void applyAction()}>
    <p>{action?.kind === 'finish' ? (early ? 'Оставшиеся подходы будут отмечены пропущенными.' : 'Итоги будут сохранены в истории.')
      : action?.kind === 'delete' ? 'Запись тренировки и её результаты будут удалены.'
      : 'Будут удалены выбранная позиция и её результаты в этой тренировке.'}</p>
  </ConfirmDialog>

  if (session.flow && !history && !advanced) return <>
    <GuidedWorkout committed={committed} session={{ ...session, flow: session.flow }} now={now} busy={busy} error={error} retry={retry} onDraftDirty={setGuideDirty}
      renderSet={(exercise,set)=>renderSet(exercise,set,exercise.sets.filter(s=>s.kind===set.kind).indexOf(set)+1,busy || paused)} change={change} wellness={wellness?.settings} feeling={feeling || undefined} suggestGentle={period?.kind === 'actual' || feeling === 'discomfort'} library={data?.exercises.filter((item) => !item.archived) ?? []} onCancel={() => queueAction({ kind: 'delete' })} onFinish={() => {
        if (early) queueAction({ kind: 'finish' })
        else change((latest) => finishSession(latest, Date.now()))
      }} />
    {leaving.dialog}
    {confirmation}
  </>

  if (history && !advanced) return <>
    {passportBack && <Link className="return-link" to={passportBack} state={{ passportFrom: passportPath(location.state?.passportOrigin) }}>Вернуться в паспорт</Link>}
    <AssistantResults session={session} committed={committed} blocked={busy || deleting}
      error={error} retry={() => void retry()} manualGoals={wellness?.settings.assistantManualGoals === true}
      focusExercise={parameters.get('exercise')} openedSet={openedSet} scheduleRevision={scheduleRevision}
      onGoalsChanged={refreshGoals} onEditSet={openSet} renderSet={(exercise, set, index) => renderSet(exercise, set, index, busy || deleting, true)}
      change={change} remove={() => queueAction({ kind: 'delete' })} />
    {leaving.dialog}{confirmation}
  </>

  const exerciseDetails = history && advanced && session.exercises.find(exercise => exercise.id === parameters.get('exercise'))
  if (exerciseDetails) return <>
    <PageHeading title="Детали упражнения" />
    {renderExercise(exerciseDetails)}
    {error && <p className="storage-error" role="alert">{error}</p>}
    <Link className="data-button" to={`/workouts/session/${encodeURIComponent(session.id)}?exercise=${encodeURIComponent(exerciseDetails.id)}`}>
      К итогам тренировки
    </Link>
    {leaving.dialog}{confirmation}
  </>

  return (
    <>
      {passportBack && <Link className="return-link" to={passportBack} state={{ passportFrom: passportPath(location.state?.passportOrigin) }}>Вернуться в паспорт</Link>}
      <PageHeading title={history ? "Тренировка завершена" : session.name} description={`${history ? session.name+" · " : ""}${sessionDate(session.startedAt, session.date)} · ${sessionWeekLabel(session.week)}`} />
      <AdaptiveCards className={history ? 'finished-layout' : 'session-control-layout'}>
      {history && <SessionResults session={session} onShowGoals={(exerciseId) => {
        const panel = goalsPanel.current
        if (!panel) return
        panel.open = true
        const exercise = exerciseId ? panel.querySelector<HTMLDetailsElement>('[data-exercise-id="' + CSS.escape(exerciseId) + '"]') : null
        if (exercise) exercise.open = true
        const target = exercise ?? panel
        target.querySelector('summary')?.focus({ preventScroll: true })
        target.scrollIntoView({ block: 'start' })
      }} />}
      {history && <details ref={goalsPanel} className="finished-progression session-result-group" open>
        <summary><span id="session-goals-title">Цели следующих тренировок</span><small>{session.exercises.length} упр.</small></summary>
        <SessionRecommendations compact={!!session.flow} session={committed}
          scheduleRevision={scheduleRevision} onChanged={refreshGoals} />
      </details>}
      {history && <aside className="surface atlas-panel finished-next"><NextWorkout session={committed}
        onPlanSaved={refreshGoals} onEditState={reportPlannedEdit} requestExit={leaving.request} /><LinkCompletedWorkout session={committed} /></aside>}
      {history && <SessionChangesSummary session={committed} />}
      <section className="surface calendar-panel session-header" aria-label="Сводка тренировки">
        <h2>{history ? (session.early ? 'Итоги · завершена досрочно' : 'Параметры занятия') : paused ? 'Тренировка на паузе' : 'Активная тренировка'}</h2>
        {!history && <p className="session-summary">
          <span>Время {timeLabel(sessionDuration(session, now))}</span>
          <span>Упражнения {history ? stats.exercises : `${stats.resolved}/${session.exercises.length}`}</span>
          <span>Рабочие подходы {stats.work}/{stats.planned}</span>

        </p>}
        {history && <form className="week-form" key={workoutDate(session)} onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          const date = String(form.get('workout-date'))
          change((latest) => workoutDate(latest) === date ? latest : { ...latest, date })
        }}>
          <Field label="Дата проведения"><input name="workout-date" type="date" defaultValue={workoutDate(session)}
            min="1900-01-01" max={todayDate()} required disabled={busy || deleting} /></Field>
          <button className="data-button" disabled={busy || deleting}>Сохранить дату тренировки</button>
        </form>}
        {history && <details className="workout-disclosure"><summary>Уточнить фактическую продолжительность</summary>
          <form className="week-form" onSubmit={(event) => {
            event.preventDefault()
            const form = new FormData(event.currentTarget)
            const raw = String(form.get('minutes') ?? '')
            change((latest) => {
              const { manualDurationSeconds, ...rest } = latest
              if (!raw) return rest
              const seconds = Math.round(Number(raw) * 60)
              return Number.isFinite(seconds) && seconds >= 0 && seconds <= 86400 ? { ...rest, manualDurationSeconds: seconds } : latest
            })
          }}>
            <Field label="Фактическая продолжительность, мин"><input name="minutes" type="number" min={0} max={1440} step="any"
              placeholder="По таймеру" defaultValue={session.manualDurationSeconds === undefined ? undefined : session.manualDurationSeconds / 60} /></Field>
            <button className="data-button" disabled={busy}>Сохранить время</button>
          </form>
        </details>}
        {session.templateNotes && <p className="data-description cycle-notes-text">{session.templateNotes}</p>}
        <p className="data-feedback" role="status">
          {error ? 'Ошибка сохранения' : busy ? 'Сохранение…' : planDirty ? 'Есть несохранённые изменения плана' : 'Сохранено'}
        </p>
        {error && <>
          <p className="storage-error" role="alert">{error}</p>
          <button type="button" className="data-button" onClick={() => void retry()}>Повторить сохранение</button>
        </>}
        <div className="data-actions">
          {!history && <button className="data-button" type="button" onClick={() => {
            const back = () => {
              closePlan()
              if (!session.flow) change((latest) => ({ ...latest, flow: { ...newFlow(undefined, 0, latest.exercises.length > 0), exerciseAt: sessionDuration(latest, Date.now()) } }))
              if (advanced) setAdvanced(false)
            }
            if (planDirty) leaving.request(back)
            else back()
          }}>Вернуться к тренировке</button>}
          <Link to={history ? '/workouts?view=history' : '/'} className="data-button">{history ? 'К истории' : 'Свернуть тренировку'}</Link>
          {!history && <button className="data-button" type="button" disabled={finishing || planOpen}
            onClick={() => change((latest) => paused ? resumeSession(latest, Date.now()) : pauseSession(latest, Date.now()))}>
            {paused ? 'Продолжить тренировку' : 'Пауза тренировки'}
          </button>}
          {!history && <button className="data-button data-button-accent" type="button" disabled={finishing}
            onClick={() => queueAction({ kind: 'finish' })}>{early ? 'Завершить досрочно' : 'Завершить тренировку'}</button>}
          <button className="data-button data-button-danger" type="button" disabled={dirty || deleting}
            onClick={() => queueAction({ kind: 'delete' })}>{history ? 'Удалить тренировку' : 'Отменить и удалить'}</button>
        </div>
      </section>
      </AdaptiveCards>
      {!history && session.rest && <SessionRest rest={session.rest} now={now} paused={paused || finishing}
        onChange={(rest) => change((latest) => ({ ...latest, rest }))} />}
      <div className="panel-stack session-details-stack">
      <section className="surface calendar-panel session-notes">
        <Field label="Заметки к тренировке"><textarea rows={2} maxLength={4000} disabled={finishing || deleting}
          value={session.notes} onChange={(event) => {
            const notes = event.currentTarget.value
            change((draft) => ({ ...draft, notes }))
          }} /></Field>
      </section>

      {history && <details className="surface atlas-panel session-result-group" open>
          <summary><span>Подходы и результаты</span><small>{session.exercises.length} упр.</small></summary>
          <div className="panel-stack session-result-list">
          {session.exercises.some((exercise) => exerciseVolume(exercise) !== undefined) &&
            <p className="data-description">Объём считается по рабочим подходам с внешним или дополнительным весом. Значения для разных единиц и способов учёта показаны отдельно по упражнениям.</p>}
          {session.exercises.map((exercise) => <details className="surface atlas-panel session-history-exercise" key={exercise.id}
            open={parameters.get('exercise') === exercise.id || !session.flow ? true : undefined}>
            <summary>{exercise.name} · подходы и результаты</summary>{renderExercise(exercise)}</details>)}
          </div>
        </details>}
      </div>
      {!history && <div className="session-workspace">
          <section className="surface calendar-panel session-navigation" aria-label="Упражнения тренировки">
            <h2>Упражнения</h2>
            <ol className="session-exercise-order">
              {session.exercises.map((exercise, index) => (
                <li key={exercise.id}>
                  <button type="button" className="data-button" aria-pressed={exercise.id === session.selectedId} disabled={finishing}
                    onClick={() => switchExercise(exercise.id)}>
                    {index + 1}. {exercise.name}{exercise.skipped ? ' · Пропущено' : ''}
                  </button>
                </li>
              ))}
            </ol>
            {current && <div className="data-actions">
              {([-1, 1] as const).map((direction) => (
                <button type="button" className="data-button workout-arrow" key={direction}
                  aria-label={direction === -1 ? 'Переместить упражнение выше' : 'Переместить упражнение ниже'}
                  disabled={!canChange || !session.exercises[activeIndex + direction]}
                  onClick={() => change((latest) => ({ ...latest, exercises: moveWorkoutItem(latest.exercises, activeIndex, direction) }))}>
                  {direction === -1 ? <ArrowUp size={16} aria-hidden="true" /> : <ArrowDown size={16} aria-hidden="true" />}
                </button>
              ))}
            </div>}
            <div className="atlas-form">
              <Field label="Добавить из библиотеки">
                <Choices options={{ '': 'Выберите упражнение', ...Object.fromEntries(options.map((item) => [item.id, item.name])) }}
                  value={pick} disabled={!canChange || session.exercises.length >= 100} onChange={(event) => setPick(event.currentTarget.value)} />
              </Field>
              {libraryError && <p className="storage-error" role="alert">{libraryError}</p>}
              <div className="data-actions">
                <button type="button" className="data-button" disabled={!canChange || !pick || session.exercises.length >= 100}
                  onClick={addExercise}>Добавить упражнение</button>
              </div>
            </div>
          </section>
          {current ? renderExercise(current) : <p className="data-description">Добавьте упражнение из библиотеки.</p>}
        </div>
      }
      {leaving.dialog}
      {confirmation}
    </>
  )
}
