import { catalogById } from '../../domain/exerciseCatalog'
import { useLibraryPreferences } from '../library/useLibraryPreferences'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { atlasRepository, newRecordId } from '../../data/repository'
import { dayNumber, formatDay, todayDate } from '../../domain/dates'
import { canRun, plannedStatuses } from '../../domain/schedule'
import type { PlannedWorkout as Planned } from '../../domain/schedule'
import { weekOnDate, weekTypes } from '../../domain/training'
import type { TrainingCycle } from '../../domain/training'
import { sessionDuration, workoutDate } from '../../domain/sessions'
import type { WorkoutSession } from '../../domain/sessions'
import { phases, presentPhases, workoutStages } from '../../domain/workoutStages'
import { estimateWorkoutDuration } from '../../domain/workouts'
import type { Exercise, WorkoutTemplate } from '../../domain/workouts'
import { MoreHorizontal } from 'lucide-react'
import { calendarPath, sessionPath, WorkoutLaunch } from './WorkoutLaunch'
import { Choices, Field, errorMessage } from '../formFields'
import { actualLabel, targetLabel, timeLabel } from '../sessions/sessionLabels'
import { useStoredData } from '../useStoredData'
import { durationLabel } from '../workouts/labels'

export const loadSchedule = () => atlasRepository.getScheduleData()

export function useScheduleData() {
  const [state, setState] = useState<{ data?: Awaited<ReturnType<typeof loadSchedule>>; error?: string }>({})
  const [revision, setRevision] = useState(0)
  useEffect(() => atlasRepository.watchSchedule(
    (data) => setState({ data }),
    (cause) => setState({ error: errorMessage(cause) }),
  ), [revision])
  return { ...state, reload: () => setRevision((value) => value + 1) }
}
export { calendarPath, sessionPath, canRun }
const compactDate = new Intl.DateTimeFormat('ru-RU', { month: 'long', day: 'numeric', timeZone: 'UTC' })

export function planInfo(template: WorkoutTemplate, plan: Planned, library: Exercise[]) {
  const items = plan.positions ? template.items.filter((item) => plan.positions?.includes(item.id)) : [...template.items]
  for (const id of plan.extras ?? []) {
    const exercise = library.find((item) => item.id === id)
    if (exercise) items.push({ id, exerciseId: id, prescription: exercise.prescription })
  }
  const duration = estimateWorkoutDuration({ ...template, items })
  return {
    items: items.length, workSets: duration.workSets, time: durationLabel(duration.minSeconds, duration.maxSeconds),
    stages: presentPhases(workoutStages(template.stages, template.warmupSeconds), !!items.length),
  }
}

export function PlanForm({ plan, date, cycle, templates, exercises, next = false, onSaved, onClose, onEditState }: {
  plan?: Planned | undefined; date: string; cycle?: TrainingCycle | undefined; templates: WorkoutTemplate[];
  exercises: Exercise[]; next?: boolean; onEditState?: (dirty: boolean, busy: boolean) => void; onSaved: () => void; onClose: () => void
}) {
  const [day, setDay] = useState(date)
  const [templateId, setTemplate] = useState(plan?.templateId ?? '')
  const [positions, setPositions] = useState(plan?.positions)
  const [extras, setExtras] = useState(plan?.extras ?? [])
  const { data: libraryPreferences } = useLibraryPreferences()
  const [pickedExtra, setPickedExtra] = useState('')
  const [allowSameDay, setAllowSameDay] = useState(false)
  const [shiftFuture, setShiftFuture] = useState(false)
  const [requestId] = useState(newRecordId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const lock = useRef(false)
  const template = templates.find(({ id }) => id === templateId)
  const items = template?.items ?? []
  const allPositions = items.map(({ id }) => id)
  const originalPositions = plan?.positions ?? allPositions
  const draftPositions = positions ?? allPositions
  const originalExtras = plan?.extras ?? []
  const dirty = day !== date || templateId !== (plan?.templateId ?? '') ||
    draftPositions.length !== originalPositions.length || draftPositions.some(id => !originalPositions.includes(id)) ||
    extras.length !== originalExtras.length || extras.some((id, index) => id !== originalExtras[index]) ||
    pickedExtra !== '' || allowSameDay || shiftFuture
  useLayoutEffect(() => { onEditState?.(dirty, busy) }, [onEditState, dirty, busy])
  useLayoutEffect(() => () => onEditState?.(false, false), [onEditState])
  const minimum = next && (!cycle || cycle.start < todayDate()) ? todayDate() : cycle?.start
  const names = new Map(exercises.map(({ id, name }) => [id, name]))
  async function save() {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError(undefined)
    try {
      const cycleId = plan?.cycleId ?? cycle?.id
      if (!next || !plan || day !== plan.date || templateId !== plan.templateId) {
        await atlasRepository.savePlanned({ date: day, templateId,
          ...(cycleId ? { cycleId } : {}), ...(positions ? { positions } : {}), ...(extras.length ? { extras } : {}) }, plan, { allowSameDay, shiftFuture, requestId })
      }
      onSaved()
    } catch (cause) { setError(errorMessage(cause)) }
    finally { lock.current = false; setBusy(false) }
  }
  return <form className="atlas-form" onSubmit={(event) => { event.preventDefault(); void save() }}>
    <fieldset disabled={busy}>
      <div className="atlas-fields">
        <Field label={next ? 'Дата следующего занятия' : 'Дата занятия'}><input type="date" value={day}
          min={minimum} max={cycle?.end} required onChange={(event) => setDay(event.currentTarget.value)} /></Field>
        <Field label="Тренировочная программа"><Choices value={templateId} required
          options={{ '': 'Выберите шаблон', ...Object.fromEntries(templates.filter(canRun).map(({ id, name }) => [id, name])) }}
          onChange={(event) => { setTemplate(event.currentTarget.value); setPositions(undefined); setExtras([]) }} /></Field>
      </div>
      {!next && template && <details className="workout-disclosure"><summary>Состав этого занятия</summary>
        {items.map((item) => <label className="progression-check" key={item.id}>
          <input type="checkbox" checked={positions?.includes(item.id) ?? true} onChange={(event) => {
            const current = new Set(positions ?? items.map(({ id }) => id))
            if (event.currentTarget.checked) current.add(item.id)
            else current.delete(item.id)
            setPositions([...current])
          }} />{names.get(item.exerciseId) ?? 'Упражнение'}</label>)}
        {extras.map((id) => <div className="data-actions" key={id}>
          <span>{names.get(id) ?? 'Упражнение'}</span>
          <button type="button" className="data-button" onClick={() => setExtras(extras.filter((item) => item !== id))}>Убрать дополнительное</button>
        </div>)}
        <div className="week-form">
          <Field label="Дополнительное упражнение"><Choices value={pickedExtra}
            options={{ '': 'Выберите упражнение', ...Object.fromEntries(exercises.filter((item) => !item.archived && !libraryPreferences.hiddenCatalog.includes(item.id) && !extras.includes(item.id)).map(({ id, name }) => [id, name])) }}
            onChange={(event) => setPickedExtra(event.currentTarget.value)} /></Field>
          <button type="button" className="data-button" disabled={!pickedExtra || (positions?.length ?? items.length) + extras.length >= 100}
            onClick={() => { setExtras([...extras, pickedExtra]); setPickedExtra('') }}>Добавить к занятию</button>
        </div>
        {positions && <button type="button" className="data-button" onClick={() => setPositions(undefined)}>Весь шаблон</button>}
      </details>}
      <details className="workout-disclosure">
        <summary>Дополнительные параметры</summary>
        <label className="progression-check"><input type="checkbox" checked={allowSameDay}
          onChange={(event) => setAllowSameDay(event.currentTarget.checked)} />Разрешить отдельную тренировку в этот день</label>
      </details>
      {plan?.cycleId && plan.date !== day && <label className="progression-check"><input type="checkbox" checked={shiftFuture}
        onChange={(event) => setShiftFuture(event.currentTarget.checked)} />Сдвинуть последующие автоматические занятия</label>}
      {error && <p className="storage-error" role="alert">{error}</p>}
      <div className="data-actions">
        <button className="data-button data-button-accent" disabled={!template}>{next ? 'Подтвердить тренировку' : 'Сохранить занятие'}</button>
        <button className="data-button" type="button" onClick={onClose}>{next ? 'Закрыть предложение' : 'Отмена'}</button>
      </div>
    </fieldset>
  </form>
}

function PlanPreview({ id }: { id: string }) {
  const load = useCallback(() => atlasRepository.previewPlanned(id), [id])
  const { data, error } = useStoredData(load)
  if (error) return <p className="storage-error" role="alert">{error}</p>
  if (!data) return <p className="data-description">Загрузка программы…</p>
  const schedule = data.flow?.plan
  return <div className="atlas-plan-preview">
    {schedule?.warmup.map((item) => <p key={item.id}>Разминка · {item.name}{item.kind !== 'check' && ` · ${item.amount} ${item.kind === 'timer' ? 'с' : 'повт.'}`}</p>)}
    {data.exercises.map((exercise) => <p key={exercise.id}>
      <strong>{exercise.name}</strong><br />
      {exercise.sets.filter((set) => set.kind === 'work').length} подх. · {
        [...new Set(exercise.sets.filter((set) => set.kind === 'work').map((set) => targetLabel(exercise.adjusted, set.target)))].join(' / ')}
    </p>)}
    {schedule?.cardio && <p>Кардио · {schedule.cardio.name} · {timeLabel(schedule.cardio.seconds * 1000)}</p>}
    {schedule?.cooldown?.map((item) => <p key={item.id}>Заминка · {item.name}{item.kind !== 'check' && ` · ${item.amount} ${item.kind === 'timer' ? 'с' : 'повт.'}`}</p>)}
  </div>
}

export function PlannedCard({ plan, template, onEdit, onChanged, compact = false, assistant = false, exercises = [], cycle, onMoved }: {
  plan: Planned; template: WorkoutTemplate | undefined; onEdit?: () => void; onChanged?: () => void; compact?: boolean; assistant?:boolean; exercises?: Exercise[]; cycle?: TrainingCycle | undefined; onMoved?: (date: string) => void
}) {
  const [action, setAction] = useState<'skipped' | 'cancelled' | 'delete'>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const lock = useRef(false)
  const info = template ? planInfo(template, plan, exercises) : undefined
  const label = action === 'skipped' ? 'Пропустить занятие' : action === 'cancelled' ? 'Отменить занятие' : 'Удалить занятие'
  const [showProgram, setShowProgram] = useState(assistant)
  const week = cycle && weekOnDate(cycle, plan.date)
  const month = compactDate.format(dayNumber(plan.date) * 86400000).replace(/^\d+\s*/, '')
  return <article className="atlas-workout-card">
    <header className="atlas-workout-heading">
      {compact && <div className="atlas-date-tile" aria-label={formatDay(plan.date)}><strong>{Number(plan.date.slice(-2))}</strong><small>{month}</small></div>}
      <div><h3>{template?.name ?? 'Тренировка'}</h3>
        {info && <p className="data-description">{[week && weekTypes[week.type] + ' неделя', (!assistant && info.time)].filter(Boolean).join(' · ')}</p>}
        {assistant && info && <div className="assistant-metrics"><div>Упражнения<b>{info.items+(template?.pendingWeights?.length ?? 0)}</b></div>
          <div>Подходы<b>{info.workSets+(template?.pendingWeights?.reduce((n,p)=>n+p.prescription.workSets,0) ?? 0)}</b></div>
          <div>Время<b>{template?.pendingWeights?.length ? 'Уточняется' : info.time}</b></div></div>}
        {assistant && info && <p className="data-description">{info.stages.map(s=>phases[s]).join(' · ')}</p>}
        {!assistant && info && <p className="data-description">{info.items + (template?.pendingWeights?.length ?? 0)} упр. · {info.workSets + (template?.pendingWeights?.reduce((n,p)=>n+p.prescription.workSets,0) ?? 0)} раб. подх.</p>}
        <p className="atlas-status" data-status={plan.status}>{plannedStatuses[plan.status]}</p>
      </div>
      {onChanged && !plan.sessionId && <details className="atlas-card-menu">
        <summary aria-label="Действия с тренировкой"><MoreHorizontal size={20} aria-hidden="true" /></summary>
        <div>
          {plan.status === 'planned' && <>
            {!assistant && <button type="button" onClick={() => setShowProgram(!showProgram)}>Посмотреть программу</button>}
            <button type="button" onClick={onEdit}>Изменить занятие</button>
            <button type="button" onClick={() => setAction('skipped')}>Пропустить занятие</button>
            <button type="button" onClick={() => setAction('cancelled')}>Отменить занятие</button>
          </>}
          <button type="button" onClick={() => setAction('delete')}>Удалить занятие</button>
        </div>
      </details>}
    </header>
    {plan.status === 'planned' && <>
      {!onChanged && <div className="atlas-split-actions">
        <button className="data-button" type="button" aria-expanded={showProgram} onClick={() => setShowProgram(!showProgram)}>Посмотреть программу</button>
        <Link className="data-button" to={calendarPath(plan.date, plan.id)}>Изменить дату</Link>
      </div>}
      {template?.pendingWeights?.length ? <Link className="data-button data-button-accent atlas-primary"
        to={'/workouts?weights=' + encodeURIComponent(template.id)}>Указать стартовые веса</Link> :
        onMoved ? <WorkoutLaunch plan={plan} onMoved={onMoved} /> : <WorkoutLaunch plan={plan} />}
      {assistant && <button type="button" className="data-button" aria-expanded={showProgram} onClick={() => setShowProgram(!showProgram)}>Состав тренировки</button>}
      {showProgram && (template?.pendingWeights?.length ? <ul className="workout-facts">
        {template.pendingWeights.map(({ id, exerciseId, prescription }) => <li key={id}>{exercises.find(({ id }) => id === exerciseId)?.name ?? catalogById.get(exerciseId)?.name ?? 'Упражнение'} · {prescription.workSets} подхода · вес уточняется</li>)}
      </ul> : <PlanPreview id={plan.id} />)}
    </>}
    {plan.sessionId && <Link className="data-button atlas-primary" to={sessionPath(plan.sessionId)}>{plan.status === 'active' ? 'Продолжить тренировку' : 'Посмотреть результаты'}</Link>}
    <ConfirmDialog open={!!action} title={label + '?'} confirmLabel={label} busy={busy} danger error={error}
      onCancel={() => { setError(undefined); setAction(undefined) }} onConfirm={async () => {
        if (!action || lock.current) return
        lock.current = true
        setBusy(true)
        setError(undefined)
        try {
          await atlasRepository.updatePlannedStatus(plan, action)
          setAction(undefined)
          onChanged?.()
        } catch (cause) { setError(errorMessage(cause)) }
        finally { lock.current = false; setBusy(false) }
      }}>
      <p>{formatDay(plan.date)} · {template?.name ?? 'Тренировка'}</p>
    </ConfirmDialog>
  </article>
}

export function SessionDayResult({ session }: { session: WorkoutSession }) {
  return <article className="atlas-workout-card">
    <h3>{session.name}</h3>
    <p className="data-description">{formatDay(workoutDate(session))} · {session.endedAt === null ? 'Выполняется' : 'Выполнена'} · {timeLabel(sessionDuration(session, Date.now()))}</p>
    <details className="workout-disclosure"><summary>Подходы и результаты</summary>
    {session.exercises.map((exercise) => {
      const actual = exercise.sets.flatMap((set) => set.actual ? [actualLabel(exercise.adjusted, set.actual)] : [])
      return <p key={exercise.id}>{exercise.name}{actual.length > 0 && ' · ' + actual.join(' / ')}</p>
    })}
    </details>
    <Link className="data-button atlas-primary" to={sessionPath(session.id)}>{session.endedAt === null ? 'Продолжить тренировку' : 'Посмотреть результаты'}</Link>
  </article>
}
