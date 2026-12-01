import { catalogById } from '../../domain/exerciseCatalog'
import { useLibraryPreferences } from '../library/useLibraryPreferences'
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { SaveBeforeLeave } from '../useUnsavedChanges'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { atlasRepository, newRecordId } from '../../data/repository'
import { dayNumber, formatDay } from '../../domain/dates'
import { plannedExerciseGoal } from '../../domain/guidedProgression'
import { canRun, plannedComposition, plannedCatalogExercise, plannedExtraKey, plannedStages, plannedStatuses } from '../../domain/schedule'
import type { PlannedInput, PlannedOverrides, PlannedWorkout as Planned } from '../../domain/schedule'
import { weekOnDate, weekTypes } from '../../domain/training'
import type { TrainingCycle } from '../../domain/training'
import { sessionDuration, workoutDate } from '../../domain/sessions'
import type { WorkoutSession } from '../../domain/sessions'
import { phases, presentPhases, workoutStages } from '../../domain/workoutStages'
import { estimateWorkoutDuration, moveWorkoutItem } from '../../domain/workouts'
import type { Exercise, Prescription, WorkoutTemplate } from '../../domain/workouts'
import { MoreHorizontal } from 'lucide-react'
import { calendarPath, sessionPath, WorkoutLaunch } from './WorkoutLaunch'
import { Choices, Field, errorMessage } from '../formFields'
import { loadLabel } from '../progression/LoadFields'
import { actualLabel, targetLabel, timeLabel } from '../sessions/sessionLabels'
import { useStoredData } from '../useStoredData'
import { durationLabel } from '../workouts/labels'
import { PlannedPositionEditor } from '../workouts/PlannedPositionEditor'
import { PrescriptionFields, readPrescription } from '../workouts/PrescriptionFields'
import { CardioFields, ChecklistFields, readStages } from '../workouts/WorkoutStagesFields'
import { exerciseCatalog } from '../../domain/exerciseCatalog'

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

function planInfo(template: WorkoutTemplate, session: WorkoutSession) {
  const items = session.exercises.map(({ id, exerciseId, adjusted }) => ({ id, exerciseId, prescription: adjusted }))
  const stages = workoutStages(session.flow?.plan, template.warmupSeconds)
  const duration = estimateWorkoutDuration({ ...template, items, stages })
  return {
    items: items.length, workSets: duration.workSets, time: durationLabel(duration.minSeconds, duration.maxSeconds),
    stages: presentPhases(stages, !!items.length),
  }
}

export function PlanForm({ plan: currentPlan, date, initialTemplateId, positionRequest, requireIdle, cycle, templates: currentTemplates, exercises, onSaved, onClose, onEditState }: {
  plan?: Planned | undefined; date: string; initialTemplateId?: string | undefined; positionRequest?: { key: string } | undefined; requireIdle?: boolean; cycle?: TrainingCycle | undefined; templates: WorkoutTemplate[];
  exercises: Exercise[]; onEditState?: (dirty: boolean, busy: boolean, save?: SaveBeforeLeave) => void; onSaved: () => void; onClose: () => void
}) {
  const [plan] = useState(currentPlan)
  const [templates] = useState(currentTemplates)
  const [day, setDay] = useState(plan?.date ?? date)
  const [templateId, setTemplate] = useState(plan?.templateId ?? initialTemplateId ?? '')
  const [positions, setPositions] = useState(plan?.positions)
  const [extras, setExtras] = useState(plan?.extras ?? [])
  const [order, setOrder] = useState(plan?.overrides?.order)
  const [fieldsChanged, setFieldsChanged] = useState(false)
  const [preview, setPreview] = useState<WorkoutSession>()
  const { data: libraryPreferences } = useLibraryPreferences()
  const [pickedExtra, setPickedExtra] = useState('')
  const [allowSameDay, setAllowSameDay] = useState(false)
  const [shiftFuture, setShiftFuture] = useState(false)
  const [requestId] = useState(newRecordId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const lock = useRef(false)
  const [positionEditor, setPositionEditor] = useState(positionRequest?.key)
  const positionForm = useRef<HTMLFormElement>(null)
  const [positionEdit, setPositionEdit] = useState({ dirty: false, busy: false })
  const reportPositionEdit = useCallback((dirty: boolean, busy: boolean) => setPositionEdit({ dirty, busy }), [])
  const [positionDrafts, setPositionDrafts] = useState<Record<string, { value: Prescription; reps?: number[] }>>({})
  useEffect(() => { if (positionRequest) setPositionEditor(positionRequest.key) }, [positionRequest])
  const catalogDefaults = useRef(new Map<string, HTMLFormElement>())
  const mainForm = useRef<HTMLFormElement>(null)
  const formId = useId()
  const template = templates.find(({ id }) => id === templateId)
  const items = template?.items ?? []
  const allPositions = items.map(({ id }) => id)
  const originalPositions = plan?.positions ?? allPositions
  const draftPositions = positions ?? allPositions
  const cycleId = plan ? plan.cycleId : cycle?.id
  const composition = template ? plannedComposition(template, {
    date: day, templateId, ...(positions ? { positions } : {}), extras, ...(order ? { overrides: { order } } : {}),
  }) : []
  const library = new Map(exercises.map((exercise) => [exercise.id, exercise]))
  const inherited = template && plannedStages(template)
  const initial = template && plannedStages(template, templateId === plan?.templateId ? plan?.overrides : undefined)
  const originalPrescriptions = new Map(templateId === plan?.templateId
    ? plan?.overrides?.prescriptions?.map((entry) => [entry.key, entry]) : undefined)
  const dirty = positionEdit.dirty || fieldsChanged || day !== (plan?.date ?? date) || templateId !== (plan?.templateId ?? initialTemplateId ?? '') ||
    JSON.stringify(draftPositions) !== JSON.stringify(originalPositions) ||
    JSON.stringify(extras) !== JSON.stringify(plan?.extras ?? []) || order !== plan?.overrides?.order ||
    pickedExtra !== '' || allowSameDay || shiftFuture
  const saveRef = useRef<SaveBeforeLeave | undefined>(undefined)
  const saveBeforeLeave = useCallback(() => saveRef.current?.() ?? Promise.resolve(false), [])
  useLayoutEffect(() => { onEditState?.(dirty, busy || positionEdit.busy, saveBeforeLeave) },
    [onEditState, dirty, busy, positionEdit.busy, saveBeforeLeave])
  useLayoutEffect(() => () => onEditState?.(false, false), [onEditState])

  function edited() {
    setFieldsChanged(true)
    setPreview(undefined)
  }

  function draft(edits = positionDrafts) {
    if (!template || !inherited || !mainForm.current || !mainForm.current.reportValidity()) return
    const stages = readStages(new FormData(mainForm.current))
    const overrides: PlannedOverrides = {}
    if (JSON.stringify(stages.warmup) !== JSON.stringify(inherited.warmup)) overrides.warmup = stages.warmup
    if (JSON.stringify(stages.cooldown) !== JSON.stringify(inherited.cooldown)) overrides.cooldown = stages.cooldown ?? []
    if (JSON.stringify(stages.cardio) !== JSON.stringify(inherited.cardio)) overrides.cardio = stages.cardio ?? null
    if (order) overrides.order = composition.map(({ key }) => key)
    const prescriptions = []
    for (const { key, position, exerciseId } of composition) {
      const baseline = position?.prescription ?? library.get(exerciseId)?.prescription
      const original = originalPrescriptions.get(key)
      const edit = edits[key]
      let value = edit?.value ?? (original?.exerciseId === exerciseId ? original.value : undefined)
      const defaults = catalogDefaults.current.get(key)
      if (!baseline && !value && defaults) {
        if (!defaults.checkValidity()) { setPositionEditor(key); return }
        value = readPrescription(new FormData(defaults))
      }
      if (!value) continue
      const goals = edit?.reps ?? (original?.exerciseId === exerciseId ? original.reps : undefined)
      const reps = value.kind !== 'timed' && goals?.length === value.workSets &&
        goals.every((rep) => rep >= value.minReps && rep <= value.maxReps) ? goals : undefined
      if (reps || JSON.stringify(value) !== JSON.stringify(baseline)) {
        prescriptions.push({ key, exerciseId, value, ...(reps ? { reps } : {}) })
      }
    }
    if (prescriptions.length) overrides.prescriptions = prescriptions
    return { date: day, templateId, ...(cycleId ? { cycleId } : {}), ...(positions ? { positions } : {}),
      ...(extras.length ? { extras } : {}), ...(Object.keys(overrides).length ? { overrides } : {}) } satisfies PlannedInput
  }

  async function submit(save: boolean, edits = positionDrafts) {
    if (lock.current || !template) return false
    setError(undefined)
    try {
      const input = draft(edits)
      if (!input) return false
      lock.current = true
      setBusy(true)
      if (save) {
        await atlasRepository.savePlanned(input, plan, { allowSameDay, shiftFuture, requestId, expectedTemplate: template, ...(requireIdle ? { requireIdle } : {}) })
        onSaved()
      } else setPreview(await atlasRepository.previewPlannedDraft(input, plan))
      return true
    } catch (cause) { setError(errorMessage(cause)); return false }
    finally { lock.current = false; setBusy(false) }
  }

  const available = [...new Map([...exercises, ...exerciseCatalog.filter(({ stage }) => stage === 'strength')]
    .map((entry) => [entry.id, entry])).values()]
    .filter(({ id }) => !library.get(id)?.archived && !libraryPreferences.hiddenCatalog.includes(id) && !extras.includes(id))
    .sort((a, b) => a.name.localeCompare(b.name, 'ru'))
  function positionFields(key: string, exerciseId: string, base?: Prescription) {
    const exercise = library.get(exerciseId)
    const source = catalogById.get(exerciseId)
    const original = originalPrescriptions.get(key)
    const value = positionDrafts[key]?.value ?? (original?.exerciseId === exerciseId ? original.value : undefined) ?? base ?? exercise?.prescription
    return { name: exercise?.name ?? source?.name ?? 'Удалённое упражнение', value, source, exercise }
  }
  const editing = composition.find(({ key }) => key === positionEditor)
  const fields = editing && positionFields(editing.key, editing.exerciseId, editing.position?.prescription)
  useLayoutEffect(() => {
    saveRef.current = async () => {
      if (!editing || !positionEdit.dirty) return submit(true)
      const form = positionForm.current
      if (!form?.reportValidity()) return false
      const value = readPrescription(new FormData(form))
      return submit(true, { ...positionDrafts, [editing.key]: { ...positionDrafts[editing.key], value } })
    }
  })
  return <div className="planned-workout-editor">
    <form className="atlas-form" ref={mainForm} id={formId} onSubmit={(event) => { event.preventDefault(); void submit(true) }}>
      <fieldset disabled={busy}>
        <div className="atlas-fields">
          <Field label="Дата занятия"><input type="date" value={day} min={cycle?.start} max={cycle?.end}
            required onChange={(event) => { setDay(event.currentTarget.value); setPreview(undefined) }} /></Field>
          <Field label="Тренировочная программа"><Choices value={templateId} required
            options={{ '': 'Выберите шаблон', ...Object.fromEntries(templates.filter((row) => row.id === templateId || canRun(row)).map(({ id, name }) => [id, name])) }}
            onChange={(event) => {
              setTemplate(event.currentTarget.value); setPositions(undefined); setExtras([]); setOrder(undefined)
              setPickedExtra(''); setPositionDrafts({}); edited()
            }} /></Field>
        </div>
        {initial && <details className="workout-disclosure" key={templateId}
          onInvalid={(event) => { event.currentTarget.open = true }}>
          <summary>Разминка, кардио и заминка</summary>
          <div className="planned-editor-stages">
            <ChecklistFields phase="warmup" initial={initial.warmup} onChange={edited} />
            <CardioFields initial={initial.cardio} onChange={edited} />
            <ChecklistFields phase="cooldown" initial={initial.cooldown} onChange={edited} />
          </div>
        </details>}
        <details className="workout-disclosure">
          <summary>Дополнительные параметры</summary>
          <label className="progression-check"><input type="checkbox" checked={allowSameDay}
            onChange={(event) => setAllowSameDay(event.currentTarget.checked)} />Разрешить отдельную тренировку в этот день</label>
        </details>
        {plan?.cycleId && plan.date !== day && <label className="progression-check"><input type="checkbox" checked={shiftFuture}
          onChange={(event) => setShiftFuture(event.currentTarget.checked)} />Сдвинуть последующие автоматические занятия</label>}
      </fieldset>
    </form>
    {template && <details className="workout-disclosure" key={templateId} onInvalid={(event) => { event.currentTarget.open = true }}>
      <summary>Состав этого занятия</summary>
      <fieldset className="planned-editor-composition" disabled={busy}>
        {items.map((item) => <label className="progression-check" key={item.id}>
          <input type="checkbox" checked={draftPositions.includes(item.id)} onChange={(event) => {
            const current = new Set(draftPositions)
            if (event.currentTarget.checked) current.add(item.id)
            else current.delete(item.id)
            setPositions([...current])
            edited()
          }} />{library.get(item.exerciseId)?.name ?? 'Упражнение'}</label>)}
        {composition.map(({ key, position, exerciseId }, index) => {
          const { name, value, source } = positionFields(key, exerciseId, position?.prescription)
          return <div className="workout-stage" key={key}>
            {value || source ? <button className="data-button exercise-position-link" type="button" aria-haspopup="dialog"
              aria-label={'Параметры · ' + name} onClick={() => setPositionEditor(key)}>{index + 1}. {name}</button>
              : <strong>{index + 1}. {name} · недоступно</strong>}
            <div className="data-actions">
              <button type="button" className="data-button" disabled={index === 0} onClick={() => {
                setOrder(moveWorkoutItem(composition.map((entry) => entry.key), index, -1))
                edited()
              }}>Выше</button>
              <button type="button" className="data-button" disabled={index === composition.length - 1} onClick={() => {
                setOrder(moveWorkoutItem(composition.map((entry) => entry.key), index, 1))
                edited()
              }}>Ниже</button>
              {!position && <button type="button" className="data-button" onClick={() => {
                setExtras(extras.filter((id) => id !== exerciseId))
                setOrder(order?.filter((id) => id !== plannedExtraKey(exerciseId)))
                setPositionDrafts(({ [key]: _removed, ...rest }) => rest)
                edited()
              }}>Убрать дополнительное</button>}
            </div>
          </div>
        })}
        <div className="week-form">
          <Field label="Дополнительное упражнение"><Choices value={pickedExtra}
            options={{ '': 'Выберите упражнение', ...Object.fromEntries(available.map(({ id, name }) => [id, name])) }}
            onChange={(event) => setPickedExtra(event.currentTarget.value)} /></Field>
          <button type="button" className="data-button" disabled={!pickedExtra || composition.length >= 100}
            onClick={() => { setExtras([...extras, pickedExtra]); setPickedExtra(''); edited() }}>Добавить к занятию</button>
        </div>
        {positions && <button type="button" className="data-button" onClick={() => { setPositions(undefined); edited() }}>Весь шаблон</button>}
      </fieldset>
    </details>}
    {composition.map(({ key, exerciseId, position }) => {
      const source = !position && !library.has(exerciseId) && catalogById.get(exerciseId)
      if (!source || positionDrafts[key] || originalPrescriptions.has(key)) return null
      return <form key={key} hidden ref={(form) => {
        if (form) catalogDefaults.current.set(key, form)
        else catalogDefaults.current.delete(key)
      }}><PrescriptionFields compact fixed source={source} /></form>
    })}
    {editing && fields && (fields.value || fields.source) && <PlannedPositionEditor key={editing.key} name={fields.name}
      {...(fields.value ? { value: fields.value } : fields.source ? { source: fields.source } : {})}
      {...(!editing.position && fields.exercise && !fields.exercise.archived ? { exercise: fields.exercise } : {})}
      onClose={() => setPositionEditor(undefined)} onEditState={reportPositionEdit} formRef={positionForm}
      onApply={(value, reps) => {
        setPositionDrafts((drafts) => {
          const goals = reps ?? drafts[editing.key]?.reps
          return { ...drafts, [editing.key]: { value, ...(goals ? { reps: goals } : {}) } }
        })
        setPositionEditor(undefined)
        edited()
      }} />}
    {error && <p className="storage-error" role="alert">{error}</p>}
    {preview && template && <section aria-label="Предварительный просмотр занятия">
      <p className="data-description">Оценка времени · {planInfo(template, preview).time}</p>
      <PreviewContents session={preview} />
    </section>}
    <div className="data-actions">
      <button className="data-button" type="button" disabled={busy || !template} onClick={() => void submit(false)}>Предпросмотр</button>
      <button className="data-button data-button-accent" form={formId} disabled={busy || !template}>Сохранить занятие</button>
      <button className="data-button" type="button" disabled={busy} onClick={onClose}>Отмена</button>
    </div>
  </div>
}

function PreviewContents({ session, positionKeys, onEditPosition }: {
  session: WorkoutSession; positionKeys?: string[] | undefined; onEditPosition?: ((key: string) => void) | undefined
}) {
  const schedule = session.flow?.plan
  return <div className="atlas-plan-preview">
    {schedule?.warmup.map((item) => <p key={item.id}>Разминка · {item.name}{item.kind !== 'check' && ` · ${item.amount} ${item.kind === 'timer' ? 'с' : 'повт.'}`}</p>)}
    {session.exercises.map((exercise, index) => {
      const key = positionKeys?.[index]
      const work = exercise.sets.filter((set) => set.kind === 'work')
      const target = work.some((set) => set.target.goalReps !== undefined)
        ? loadLabel(plannedExerciseGoal(exercise).load, exercise.adjusted)
        : [...new Set(work.map((set) => targetLabel(exercise.adjusted, set.target)))].join(' / ')
      return <p key={exercise.id}>
        {onEditPosition && key ? <button type="button" className="data-button exercise-position-link" aria-haspopup="dialog"
          onClick={() => onEditPosition(key)}>{exercise.name}</button> : <strong>{exercise.name}</strong>}<br />
        {work.length} подх. · {target}
      </p>
    })}
    {schedule?.cardio && <p>Кардио · {schedule.cardio.name} · {timeLabel(schedule.cardio.seconds * 1000)}</p>}
    {schedule?.cooldown?.map((item) => <p key={item.id}>Заминка · {item.name}{item.kind !== 'check' && ` · ${item.amount} ${item.kind === 'timer' ? 'с' : 'повт.'}`}</p>)}
  </div>
}

export function PlannedCard({ plan, template, onEdit, onEditPosition, onChanged, compact = false, assistant = false, readOnly = false, exercises = [], cycle, onMoved }: {
  plan: Planned; template: WorkoutTemplate | undefined; onEdit?: () => void; onEditPosition?: (key: string) => void; onChanged?: () => void; compact?: boolean; assistant?:boolean; readOnly?: boolean; exercises?: Exercise[]; cycle?: TrainingCycle | undefined; onMoved?: (date: string) => void
}) {
  const [action, setAction] = useState<'skipped' | 'cancelled' | 'delete'>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const lock = useRef(false)
  const load = useCallback(() => plan.status === 'planned' && template && !template.pendingWeights?.length
    ? atlasRepository.previewPlanned(plan.id) : Promise.resolve(undefined), [plan, template, exercises])
  const { data: preview, error: previewError } = useStoredData(load)
  const positionKeys = template && preview && onEditPosition && !readOnly ? (() => {
    // Local overrides intentionally have no ORACLE origin. Resolve the visible rows from the saved plan.
    const positions = plannedComposition(template, plan).filter(({ position, key, exerciseId }) =>
      position || exercises.some(({ id }) => id === exerciseId) ||
      plannedCatalogExercise(exerciseId, plan.overrides?.prescriptions?.find((entry) => entry.key === key && entry.exerciseId === exerciseId)?.value))
    if (positions.length === preview.exercises.length && positions.every(({ exerciseId }, index) => exerciseId === preview.exercises[index]?.exerciseId)) {
      return positions.map(({ key }) => key)
    }
  })() : undefined
  const info = template && preview ? planInfo(template, preview) : undefined
  const pending = template?.pendingWeights
  const pendingItems = pending?.length && template ? [...plannedComposition(template, plan), ...pending] : undefined
  const label = action === 'skipped' ? 'Пропустить занятие' : action === 'cancelled' ? 'Отменить занятие' : 'Удалить занятие'
  const [showProgram, setShowProgram] = useState(assistant)
  const week = cycle && weekOnDate(cycle, plan.date)
  const month = compactDate.format(dayNumber(plan.date) * 86400000).replace(/^\d+\s*/, '')
  return <article className="atlas-workout-card">
    <header className="atlas-workout-heading">
      {compact && <div className="atlas-date-tile" aria-label={formatDay(plan.date)}><strong>{Number(plan.date.slice(-2))}</strong><small>{month}</small></div>}
      <div><h3>{template?.name ?? 'Тренировка'}</h3>
        {info && (week || !assistant) && <p className="data-description">{[week && weekTypes[week.type] + ' неделя', (!assistant && info.time)].filter(Boolean).join(' · ')}</p>}
        {!assistant && info && <p className="data-description">{info.items} упр. · {info.workSets} раб. подх.</p>}
        <p className="atlas-status" data-status={plan.status}>{plannedStatuses[plan.status]}</p>
      </div>
      {!readOnly && onChanged && !plan.sessionId && <details className="atlas-card-menu">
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
    {assistant && (info || pendingItems) && <div className="assistant-metrics">
      <div><span>Упражнения</span><b>{info?.items ?? pendingItems?.length}</b></div>
      <div><span>Подходы</span><b>{info?.workSets ?? pendingItems?.reduce((count, item) => count + ('key' in item ? item.position?.prescription.workSets ?? 0 : item.prescription.workSets), 0)}</b></div>
      <div><span>Время</span><b>{info?.time ?? 'Уточняется'}</b></div>
    </div>}
    {assistant && info && <p className="data-description">{info.stages.map(s => phases[s]).join(' · ')}</p>}
    {plan.status === 'planned' && <>
      {!readOnly && !onChanged && <div className="atlas-split-actions">
        <button className="data-button" type="button" aria-expanded={showProgram} onClick={() => setShowProgram(!showProgram)}>Посмотреть программу</button>
        <Link className="data-button" to={calendarPath(plan.date, plan.id)}>Изменить занятие</Link>
      </div>}
      {!readOnly && (template?.pendingWeights?.length ? <Link className="data-button data-button-accent atlas-primary"
        to={'/workouts?weights=' + encodeURIComponent(template.id)}>Указать стартовые веса</Link> :
        onMoved ? <WorkoutLaunch plan={plan} onMoved={onMoved} /> : <WorkoutLaunch plan={plan} />)}
      {assistant && <button type="button" className="data-button" aria-expanded={showProgram} onClick={() => setShowProgram(!showProgram)}>Состав тренировки</button>}
      {showProgram && (template?.pendingWeights?.length ? <ul className="workout-facts">
        {template.pendingWeights.map(({ id, exerciseId, prescription }) => <li key={id}>{exercises.find(({ id }) => id === exerciseId)?.name ?? catalogById.get(exerciseId)?.name ?? 'Упражнение'} · {prescription.workSets} подхода · вес уточняется</li>)}
      </ul> : previewError ? <p className="storage-error" role="alert">{previewError}</p>
        : preview ? <PreviewContents session={preview} positionKeys={positionKeys} onEditPosition={onEditPosition} /> : <p className="data-description">Загрузка программы…</p>)}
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
