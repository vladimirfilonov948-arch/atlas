import type { MemoryChoice } from '../../domain/memory'
import { catalogById } from '../../domain/exerciseCatalog'
import { useLibraryPreferences } from '../library/useLibraryPreferences'
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { SaveBeforeLeave } from '../useUnsavedChanges'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { atlasRepository, newRecordId } from '../../data/repository'
import { dayNumber, formatDay } from '../../domain/dates'
import { canRun, includePendingPositions, plannedPositionKey, plannedComposition, plannedCatalogExercise, plannedExtraKey, plannedStages, plannedStatuses } from '../../domain/schedule'
import type { PlannedInput, PlannedOverrides, PlannedWorkout as Planned } from '../../domain/schedule'
import { weekOnDate, weekTypes } from '../../domain/training'
import type { TrainingCycle } from '../../domain/training'
import { sessionDuration, sessionStats, workoutDate } from '../../domain/sessions'
import type { SessionExercise, WorkoutSession } from '../../domain/sessions'
import { presentPhases, workoutStages } from '../../domain/workoutStages'
import { estimateWorkoutDuration, moveWorkoutItem } from '../../domain/workouts'
import type { Exercise, Prescription, WorkoutTemplate } from '../../domain/workouts'
import { AssistantRow, DayGoalDialog, targetValues } from './AssistantTargets'
import type { DayTarget } from './AssistantTargets'
import { CalendarDays, CheckCircle2, ChevronDown, ChevronRight, Clock3, Dumbbell, Layers, MoreHorizontal } from 'lucide-react'
import { calendarPath, sessionPath, WorkoutLaunch } from './WorkoutLaunch'
import { Choices, Field, errorMessage } from '../formFields'
import { assistantWorkoutName, actualLabel, timeLabel } from '../sessions/sessionLabels'
import { useStoredData } from '../useStoredData'
import { durationLabel } from '../workouts/labels'
import { SetSummary } from '../sessions/SetSummary'
import { ExercisePlanMatrix, prescriptionMetrics, sessionPlanMetrics } from '../workouts/ExercisePlanMatrix'
import { PlannedPositionEditor, readPlannedTarget } from '../workouts/PlannedPositionEditor'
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

export type PlanStageRequest = { field: string }
export type PositionNotice = { key: string; plan: Planned }

export function PlanForm({ plan: currentPlan, date, initialTemplateId, positionRequest, dayTargets, stageRequest, directPosition = false, compactActions = false, requireIdle, cycle, templates: currentTemplates, exercises, onSaved, onClose, onEditState }: {
  plan?: Planned | undefined; date: string; initialTemplateId?: string | undefined; positionRequest?: { key: string; exercise?: SessionExercise } | undefined; requireIdle?: boolean; cycle?: TrainingCycle | undefined; templates: WorkoutTemplate[];
  dayTargets?: Map<string, SessionExercise> | undefined
  stageRequest?: PlanStageRequest | undefined; directPosition?: boolean; compactActions?: boolean
  exercises: Exercise[]; onEditState?: (dirty: boolean, busy: boolean, save?: SaveBeforeLeave) => void; onSaved: (saved: Planned) => void; onClose: () => void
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
  const [positionDrafts, setPositionDrafts] = useState<Record<string, { value: Prescription; reps?: number[]; inheritance?: MemoryChoice }>>({})
  useEffect(() => { if (positionRequest) setPositionEditor(positionRequest.key) }, [positionRequest])
  const catalogDefaults = useRef(new Map<string, HTMLFormElement>())
  const mainForm = useRef<HTMLFormElement>(null)
  const stagesDisclosure = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    if (!stageRequest || !stagesDisclosure.current) return
    stagesDisclosure.current.open = true
    const field = mainForm.current?.elements.namedItem(stageRequest.field)
    if (field instanceof HTMLElement) field.scrollIntoView({ block: 'center' })
  }, [stageRequest])
  const formId = useId()
  const template = templates.find(({ id }) => id === templateId)
  const complete = template && includePendingPositions(template)
  const items = complete?.items ?? []
  const allPositions = items.map(({ id }) => id)
  const originalPositions = plan?.positions ?? allPositions
  const draftPositions = positions ?? allPositions
  const cycleId = plan ? plan.cycleId : cycle?.id
  const composition = complete ? plannedComposition(complete, {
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

  function dayExercise(key: string) {
    if (positionRequest?.key === key) return positionRequest.exercise
    if (plan?.templateId === templateId && day === plan.date) return dayTargets?.get(key)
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
      const goals = edit ? edit.reps : original?.exerciseId === exerciseId ? original.reps : undefined
      const reps = value.kind !== 'timed' && goals?.length === value.workSets &&
        goals.every((rep) => rep >= value.minReps && rep <= value.maxReps) ? goals : undefined
      const fixedTarget = !edit?.inheritance && (original?.fixedTarget || edit && (dayExercise(key) ||
        template.pendingWeights?.some(item => item.id === position?.id)))
      if (fixedTarget || reps || JSON.stringify(value) !== JSON.stringify(baseline)) {
        const carryWorkSets = position && baseline && value.workSets !== baseline.workSets &&
          (edit || (original?.exerciseId === exerciseId && original.carryWorkSets))
        prescriptions.push({ key, exerciseId, value, ...(fixedTarget ? { fixedTarget: true as const } : {}), ...(reps ? { reps } : {}),
          ...(carryWorkSets ? { carryWorkSets: true as const } : {}),
          ...(!edit && original?.exerciseId === exerciseId && original.oracle ? { oracle: original.oracle } : {}) })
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
      const goalEdits = (input.overrides?.prescriptions ?? []).flatMap(({ key, fixedTarget }) => {
        const token = fixedTarget && edits[key] && dayExercise(key)?.nextGoalToken
        return token ? [{ key, token }] : []
      })
      if (save) {
        const inheritance = Object.values(edits).flatMap(edit => edit.inheritance ? [edit.inheritance] : [])
        const saved = await atlasRepository.savePlanned(input, plan, { allowSameDay, shiftFuture, requestId,
          expectedTemplate: template, inheritance, goalEdits, ...(requireIdle ? { requireIdle } : {}) })
        onSaved(saved)
      } else setPreview(await atlasRepository.previewPlannedDraft(input, plan, goalEdits.map(edit => edit.token)))
      return true
    } catch (cause) {
      if (directPosition) throw cause
      setError(errorMessage(cause))
      return false
    } finally { lock.current = false; setBusy(false) }
  }

  const available = [...new Map([...exercises, ...exerciseCatalog.filter(({ stage }) => stage === 'strength')]
    .map((entry) => [entry.id, entry])).values()]
    .filter(({ id }) => !library.get(id)?.archived && !libraryPreferences.hiddenCatalog.includes(id) && !extras.includes(id))
    .sort((a, b) => a.name.localeCompare(b.name, 'ru'))
  function positionFields(key: string, exerciseId: string, base?: Prescription) {
    const exercise = library.get(exerciseId)
    const source = catalogById.get(exerciseId)
    const original = originalPrescriptions.get(key)
    const snapshot = dayExercise(key)
    const active = snapshot && targetValues(snapshot)
    const value = positionDrafts[key]?.value ?? active?.value ?? (original?.exerciseId === exerciseId ? original.value : undefined) ?? base ?? exercise?.prescription
    const pending = !positionDrafts[key] && !original?.fixedTarget &&
      template?.pendingWeights?.some(item => item.exerciseId === exerciseId && plannedPositionKey(item.id) === key)
    const reps = positionDrafts[key] ? positionDrafts[key]?.reps : active ? active.reps : original?.reps
    return { name: exercise?.name ?? source?.name ?? 'Удалённое упражнение', value, source, exercise, pending, reps }
  }
  const editing = composition.find(({ key }) => key === positionEditor)
  const fields = editing && positionFields(editing.key, editing.exerciseId, editing.position?.prescription)
  useLayoutEffect(() => {
    saveRef.current = async () => {
      if (!editing || !positionEdit.dirty) return submit(true)
      const form = positionForm.current
      if (!form?.reportValidity()) return false
      const { plan: value, reps } = readPlannedTarget(new FormData(form))
      return submit(true, { ...positionDrafts, [editing.key]: { value, ...(reps ? { reps } : {}) } })
    }
  })
  return <div className="planned-workout-editor" data-position-only={directPosition || undefined}>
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
        {initial && <details className="workout-disclosure" key={templateId} ref={stagesDisclosure}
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
          }} />{library.get(item.exerciseId)?.name ?? catalogById.get(item.exerciseId)?.name ?? 'Упражнение'}</label>)}
        {composition.map(({ key, position, exerciseId }, index) => {
          const { name, value, source, pending } = positionFields(key, exerciseId, position?.prescription)
          return <div className="workout-stage" key={key}>
            {value ? <ExercisePlanMatrix name={`${index + 1}. ${name}`} metrics={prescriptionMetrics(value, pending)}
              editLabel={'Параметры · ' + name} onEdit={() => setPositionEditor(key)} />
              : source ? <ExercisePlanMatrix name={`${index + 1}. ${name}`} metrics={[]}
                editLabel={'Параметры · ' + name} onEdit={() => setPositionEditor(key)} /> :
                <strong>{index + 1}. {name} · недоступно</strong>}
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
      repGoals={{ initial: fields.reps }} weightUnset={!!fields.pending}
      {...(fields.value ? { value: fields.value } : fields.source ? { source: fields.source } : {})}
      {...(fields.value && fields.exercise && !fields.exercise.archived ? { memory: {
        key: editing.key, exerciseId: editing.exerciseId, name: fields.name, prescription: fields.value, templateId,
        date: day, ...(cycleId ? { cycleId } : {}), ...(editing.position ? { positionId: editing.position.id } : {}),
        ...(editing.position?.role ? { role: editing.position.role } : {}),
        locked: !!editing.position || originalPrescriptions.has(editing.key) || !!positionDrafts[editing.key],
      } } : {})}
      onClose={directPosition ? onClose : () => setPositionEditor(undefined)} onEditState={reportPositionEdit} formRef={positionForm} navigation={compactActions && directPosition}
      onApply={async (value, reps, inheritance) => {
        const goals = reps
        const edits = { ...positionDrafts, [editing.key]: { value, ...(goals ? { reps: goals } : {}), ...(inheritance ? { inheritance } : {}) } }
        if (directPosition) {
          if (!await submit(true, edits)) throw new Error('Проверь параметры занятия перед сохранением.')
          return
        }
        setPositionDrafts(edits)
        setPositionEditor(undefined)
        edited()
      }} />}
    {error && <p className="storage-error" role="alert">{error}</p>}
    {preview && template && <section aria-label="Предварительный просмотр занятия">
      <p className="data-description">Оценка времени · {planInfo(template, preview).time}</p>
      <PreviewContents session={preview} />
    </section>}
    <div className="data-actions" data-compact-plan-actions={compactActions || undefined}>
      <button className="data-button" type="button" disabled={busy || !template} aria-label="Предпросмотр" onClick={() => void submit(false)}>{compactActions ? 'Просмотр' : 'Предпросмотр'}</button>
      <button className="data-button data-button-accent" aria-label="Сохранить занятие" form={formId}
        disabled={busy || !template}>{compactActions ? 'Сохранить' : 'Сохранить занятие'}</button>
      <button className="data-button" type="button" disabled={busy} onClick={onClose}>Отмена</button>
    </div>
  </div>
}

function PreviewContents({ session, assistant, positionKeys, onEditPosition, positionNotice, onEditStage, detailed, onTarget }: {
  detailed?: boolean; onTarget?: (exercise: SessionExercise, key: string, field: DayTarget['field']) => void
  assistant?: boolean
  session: WorkoutSession; positionKeys?: string[] | undefined; onEditPosition?: ((key: string, exercise?: SessionExercise) => void) | undefined
  positionNotice?: string | undefined; onEditStage?: ((request: PlanStageRequest) => void) | undefined
}) {
  const schedule = session.flow?.plan
  const stage = (key: string, field: string, summary: string) => onEditStage ?
    <button className="data-button plan-stage-tile" key={key} type="button" aria-haspopup="dialog" onClick={() => onEditStage({ field })}>{summary}</button> :
    <p key={key}>{summary}</p>
  return <div className="atlas-plan-preview" data-matrix>
    {schedule?.warmup.map((item) => stage(item.id, item.id + '-name',
      `Разминка · ${item.name}${item.kind === 'check' ? '' : ` · ${item.amount} ${item.kind === 'timer' ? 'с' : 'повт.'}`}`))}
    {session.exercises.map((exercise, index) => {
      const key = positionKeys?.[index]
      return <div className="plan-position" key={key ?? exercise.id}>
        {key && positionNotice === key && <p className={assistant ? "day-confirmed" : "data-feedback"} role="status">Параметры упражнения сохранены.</p>}
        {assistant && key && onEditPosition && onTarget ?
          <AssistantRow index={index} exercise={exercise} saved={positionNotice === key} detailed={!!detailed} change={field => onTarget(exercise, key, field)}
            edit={() => exercise.starterPositionId ? onTarget(exercise, key, 'weight') : onEditPosition(key, exercise)} /> :
          <ExercisePlanMatrix name={exercise.name} metrics={sessionPlanMetrics(exercise)}
            {...(onEditPosition && key ? { onEdit: () => onEditPosition(key) } : {})} />}
      </div>
    })}
    {schedule?.cardio && stage('cardio', 'cardioName', `Кардио · ${schedule.cardio.name} · ${timeLabel(schedule.cardio.seconds * 1000)}`)}
    {schedule?.cooldown?.map((item) => stage(item.id, item.id + '-name',
      `Заминка · ${item.name}${item.kind === 'check' ? '' : ` · ${item.amount} ${item.kind === 'timer' ? 'с' : 'повт.'}`}`))}
  </div>
}

export function PlannedCard({ plan, template, onEdit, onEditPosition, onEditStage, positionNotice, onChanged, compact = false, assistant = false, showAssistantDate = false, readOnly = false, exercises = [], cycle, onMoved }: {
  onEditStage?: (request: PlanStageRequest, targets?: Map<string, SessionExercise>) => void; positionNotice?: PositionNotice | undefined
  showAssistantDate?: boolean
  plan: Planned; template: WorkoutTemplate | undefined; onEdit?: (targets?: Map<string, SessionExercise>) => void; onEditPosition?: (key: string, exercise?: SessionExercise) => void; onChanged?: () => void; compact?: boolean; assistant?:boolean; readOnly?: boolean; exercises?: Exercise[]; cycle?: TrainingCycle | undefined; onMoved?: (date: string) => void
}) {
  const [action, setAction] = useState<'skipped' | 'cancelled' | 'delete'>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const lock = useRef(false)
  const load = useCallback(async () => ({ plan, session: plan.status === 'planned' && template && (assistant || !template.pendingWeights?.length)
    ? await atlasRepository.previewPlanned(plan.id, assistant) : undefined }), [plan, template, assistant])
  const { data: loaded, error: previewError } = useStoredData(load)
  const preview = loaded?.session
  const savedPosition = positionNotice && loaded?.plan === plan && JSON.stringify(plan) === JSON.stringify(positionNotice.plan)
    ? positionNotice.key : undefined
  const positionKeys = template && preview && onEditPosition && !readOnly ? (() => {
    // Local overrides intentionally have no ORACLE origin. Resolve the visible rows from the saved plan.
    const positions = plannedComposition(includePendingPositions(template), plan).filter(({ position, key, exerciseId }) =>
      position || exercises.some(({ id }) => id === exerciseId) ||
      plannedCatalogExercise(exerciseId, plan.overrides?.prescriptions?.find((entry) => entry.key === key && entry.exerciseId === exerciseId)?.value))
    if (positions.length === preview.exercises.length && positions.every(({ exerciseId }, index) => exerciseId === preview.exercises[index]?.exerciseId)) {
      return positions.map(({ key }) => key)
    }
  })() : undefined
  const dayTargets = assistant && preview && positionKeys
    ? new Map(positionKeys.map((key, index) => [key, preview.exercises[index]!])) : undefined
  const info = template && preview ? planInfo(template, preview) : undefined
  const pending = template?.pendingWeights
  const pendingItems = pending?.length && template ? [...plannedComposition(template, plan), ...pending] : undefined
  const label = action === 'skipped' ? 'Пропустить занятие' : action === 'cancelled' ? 'Отменить занятие' : 'Удалить занятие'
  const [showProgram, setShowProgram] = useState(false)
  const [target, setTarget] = useState<DayTarget>()
  const [savedTarget, setSavedTarget] = useState<PositionNotice>()
  useEffect(() => {
    if (!savedTarget) return
    const timer = window.setTimeout(() => setSavedTarget(undefined), 2500)
    return () => window.clearTimeout(timer)
  }, [savedTarget])
  const week = cycle && weekOnDate(cycle, plan.date)
  const month = compactDate.format(dayNumber(plan.date) * 86400000).replace(/^\d+\s*/, '')
  const Summary = assistant ? 'section' : Fragment
  const duration = info?.time?.split(' мин')[0]
  return <article className="atlas-workout-card">
    <Summary {...(assistant ? { className: 'day-cover' } : {})}>
    {assistant && <div className="day-art" aria-hidden="true" />}
    <header className={showAssistantDate ? 'atlas-workout-heading atlas-balanced-heading assistant-next-heading' : 'atlas-workout-heading'}>
      {compact && <div className="atlas-date-tile" aria-label={formatDay(plan.date)}><strong>{Number(plan.date.slice(-2))}</strong><small>{month}</small></div>}
      <div>
        {assistant && <p className="day-date"><CalendarDays size={14} aria-hidden /><time dateTime={plan.date}>{!showAssistantDate && 'Сегодня, '}{formatDay(plan.date)}</time></p>}
        <h3>{assistant && template ? assistantWorkoutName(template.name, template.id) : template?.name ?? 'Тренировка'}</h3>
        {info && (week || !assistant) && <p className="data-description">{[week && weekTypes[week.type] + ' неделя', (!assistant && info.time)].filter(Boolean).join(' · ')}</p>}
        {!assistant && info && <p className="data-description">{info.items} упр. · {info.workSets} раб. подх.</p>}
        {(!assistant || !showAssistantDate && plan.status !== 'planned') && <p className="atlas-status" data-status={plan.status}>{plannedStatuses[plan.status]}</p>}
      </div>
      {!readOnly && onChanged && !plan.sessionId && <details className="atlas-card-menu">
        <summary aria-label="Действия с тренировкой"><MoreHorizontal size={20} aria-hidden="true" /></summary>
        <div>
          {plan.status === 'planned' && <>
            {!assistant && <button type="button" onClick={() => setShowProgram(!showProgram)}>Посмотреть программу</button>}
            <button type="button" onClick={(event) => {
              const menu = event.currentTarget.closest('details')
              if (menu) {
                menu.open = false
                menu.querySelector('summary')?.focus({ preventScroll: true })
              }
              onEdit?.(dayTargets)
            }}>Изменить занятие</button>
            {assistant && <><Link to={calendarPath(plan.date, plan.id)}>{showAssistantDate ? 'Перенести занятие' : 'Расписание'}</Link><Link to="/workouts">Программы и упражнения</Link></>}
            <button type="button" onClick={() => setAction('skipped')}>Пропустить занятие</button>
            <button type="button" onClick={() => setAction('cancelled')}>Отменить занятие</button>
          </>}
          <button type="button" onClick={() => setAction('delete')}>Удалить занятие</button>
        </div>
      </details>}
    </header>
    {assistant && (info || pendingItems) && <div className="assistant-metrics">
      <span><span><Dumbbell size={15} aria-hidden />Упражнения</span><b>{info?.items ?? pendingItems?.length}</b></span>
      <span><span><Layers size={15} aria-hidden />Подходы</span><b>{info?.workSets ?? pendingItems?.reduce((count, item) => count + ('key' in item ? item.position?.prescription.workSets ?? 0 : item.prescription.workSets), 0)}</b></span>
      <span><span><Clock3 size={15} aria-hidden />Время</span><b>{duration ? <>{duration}<small> мин</small></> : 'Уточняется'}</b></span>
    </div>}
      {plan.status === 'planned' && !readOnly && !showAssistantDate && (!assistant && template?.pendingWeights?.length ? <Link className="data-button data-button-accent atlas-primary"
        to={'/workouts?weights=' + encodeURIComponent(template.id)}>Указать стартовые веса</Link> :
        onMoved ? <WorkoutLaunch plan={plan} onMoved={onMoved} /> : <WorkoutLaunch plan={plan} />)}
    </Summary>
    {plan.status === 'planned' && <>
      {!readOnly && !onChanged && <div className="atlas-split-actions">
        <button className="data-button" type="button" aria-expanded={showProgram} onClick={() => setShowProgram(!showProgram)}>Посмотреть программу</button>
        <Link className="data-button" to={calendarPath(plan.date, plan.id)}>Изменить занятие</Link>
      </div>}
      {assistant && preview && <button type="button" className="day-details" aria-expanded={showProgram}
        aria-label="Состав тренировки" onClick={() => setShowProgram(!showProgram)}>
        Состав тренировки<span>{showProgram ? 'Кратко' : 'Подробнее'} <ChevronDown size={16} aria-hidden /></span>
      </button>}
      {target && <DayGoalDialog target={target} close={() => setTarget(undefined)} saved={saved => {
        setSavedTarget({ key: target.position, plan: saved })
        setTarget(undefined)
        onChanged?.()
      }} />}
      {(assistant || showProgram) && (!assistant && template?.pendingWeights?.length ? <ul className="workout-facts">
        {template.pendingWeights.map(({ id, exerciseId, prescription }) => <li key={id}>
          <ExercisePlanMatrix name={exercises.find(({ id }) => id === exerciseId)?.name ?? catalogById.get(exerciseId)?.name ?? 'Упражнение'}
            metrics={prescriptionMetrics({ ...prescription, baseWeight: 0 }, true)} />
        </li>)}
      </ul> : previewError ? <p className="storage-error" role="alert">{previewError}</p>
        : preview ? <PreviewContents session={preview} assistant={assistant} positionKeys={positionKeys} onEditPosition={onEditPosition}
          onEditStage={readOnly || !onEditStage ? undefined : request => onEditStage(request, dayTargets)} detailed={showProgram}
          onTarget={(exercise, position, field) => {
            if (template) setTarget({ exercise, position, field, plan, template })
          }}
          positionNotice={savedTarget && loaded?.plan === plan && JSON.stringify(savedTarget.plan) === JSON.stringify(plan)
            ? savedTarget.key : savedPosition} /> : <p className="data-description">Загрузка программы…</p>)}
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

export function SessionDayResult({ session, assistant = false }: { session: WorkoutSession; assistant?: boolean }) {
  if (assistant && session.endedAt !== null) {
    const stat = sessionStats(session)
    const duration = session.manualDurationSeconds === undefined ? sessionDuration(session, session.endedAt) : session.manualDurationSeconds * 1000
    return <article className="atlas-workout-card day-history">
      <section className="day-cover">
        <div className="day-art" aria-hidden="true" />
        <header className="atlas-workout-heading"><div>
          <p className="day-date"><CheckCircle2 size={16} aria-hidden />Выполнена · {formatDay(workoutDate(session))}</p>
          <h3>{assistantWorkoutName(session.name, session.templateId)}</h3>
        </div></header>
        <div className="assistant-metrics">
          <span><span><Dumbbell size={15} aria-hidden />Упражнения</span><b>{stat.exercises}</b></span>
          <span><span><Layers size={15} aria-hidden />Подходы</span><b>{stat.work}</b></span>
          <span><span><Clock3 size={15} aria-hidden />Время</span><b>{timeLabel(duration)}</b></span>
        </div>
        <Link className="data-button atlas-primary" to={sessionPath(session.id)}>Посмотреть результаты</Link>
      </section>
      {!!session.exercises.length && <h4>Подходы и результаты</h4>}
      {session.exercises.map(exercise => <Link className="day-record" key={exercise.id}
        to={sessionPath(session.id) + '?exercise=' + encodeURIComponent(exercise.id)}>
        <strong>{exercise.name}</strong>
        <SetSummary exercise={exercise} />
        {!exercise.sets.some(row => row.kind === 'work' && row.actual) && <small>Без рабочих подходов</small>}
        <ChevronRight size={18} aria-hidden />
      </Link>)}
    </article>
  }
  return <article className="atlas-workout-card">
    <h3>{assistant ? assistantWorkoutName(session.name, session.templateId) : session.name}</h3>
    <p className="data-description">{formatDay(workoutDate(session))} · {timeLabel(sessionDuration(session, Date.now()))}
      {assistant ? <span className="assistant-complete" aria-label="Выполнена"> ✓</span> : ` · ${session.endedAt === null ? 'Выполняется' : 'Выполнена'}`}</p>
    <details className="workout-disclosure"><summary>Подходы и результаты</summary>
    {session.exercises.map((exercise) => {
      const actual = exercise.sets.flatMap((set) => set.actual ? [actualLabel(exercise.adjusted, set.actual)] : [])
      return assistant ? <Link className="data-button assistant-history-matrix" key={exercise.id}
        to={sessionPath(session.id) + '?exercise=' + encodeURIComponent(exercise.id)}>
        <ExercisePlanMatrix name={exercise.name} role={exercise.role}
          metrics={exercise.sets.filter(set => set.actual).map((set, index) => ({ label: set.kind === 'warmup' ? 'Разминка' : 'Подход', value: actual[index]! }))} />
      </Link> : <p key={exercise.id}>{exercise.name}{actual.length > 0 && ' · ' + actual.join(' / ')}</p>
    })}
    </details>
    <Link className="data-button atlas-primary" to={sessionPath(session.id)}>{session.endedAt === null ? 'Продолжить тренировку' : 'Посмотреть результаты'}</Link>
  </article>
}
