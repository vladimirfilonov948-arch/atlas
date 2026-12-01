import type { SaveBeforeLeave } from '../useUnsavedChanges'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { atlasRepository, newRecordId } from '../../data/repository'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { dayNumber, dayString, formatDay, todayDate } from '../../domain/dates'
import { canRun, nextPlanned, rotationLabels } from '../../domain/schedule'
import type { WorkoutSession } from '../../domain/sessions'
import { weekOnDate, weekTypes } from '../../domain/training'
import type { Exercise, Muscle, WorkoutDraft, WorkoutTemplate } from '../../domain/workouts'
import { Choices, Field, errorMessage } from '../formFields'
import { PlanForm } from '../calendar/PlannedWorkout'
import { TemplateEditor } from '../workouts/TemplateEditor'
import { ExerciseEditor } from '../workouts/ExerciseEditor'

type NextData = Awaited<ReturnType<typeof atlasRepository.nextWorkoutFor>>
type Category = WorkoutTemplate['category']

const starterExercises: Record<Category, [string, Muscle[]][]> = {
  upper: [['Отжимания', ['chest', 'triceps']], ['Подтягивания', ['lats', 'biceps']]],
  lower: [['Приседания с собственным весом', ['quads', 'glutes']], ['Ягодичный мост', ['glutes', 'hamstrings']], ['Подъёмы на носки', ['calves']]],
}

function makeDraft(category: Category, starter: boolean, library: Exercise[]) {
  const additions: Exercise[] = []
  const items = starter ? starterExercises[category].map(([name, primaryMuscles]) => {
    const existing = library.find((item) => !item.archived && item.prescription.kind === 'bodyweight' && item.name.toLowerCase() === name.toLowerCase())
    const exercise: Exercise = existing ?? {
      id: newRecordId(), name, primaryMuscles, secondaryMuscles: [], notes: '', archived: false,
      prescription: { kind: 'bodyweight', workSets: 2, warmupSets: 0, restSeconds: 60, minReps: 6, maxReps: 10,
        secondsPerRep: 3, rir: 3, progression: 'manual' },
    }
    if (!existing) additions.push(exercise)
    return { id: newRecordId(), exerciseId: exercise.id, prescription: exercise.prescription }
  }) : []
  const draft: WorkoutDraft = { name: rotationLabels[category], category, notes: '', warmupSeconds: 0, transitionSeconds: 60, items }
  return { draft, additions }
}

interface NextWorkoutProps {
  session: WorkoutSession
  onPlanSaved: () => void
  onEditState: (dirty: boolean, busy: boolean, save?: SaveBeforeLeave) => void
  requestExit: (action: () => void) => void
}

export function NextWorkout({ session, onPlanSaved, onEditState, requestExit }: NextWorkoutProps) {
  const [{ data, error }, setState] = useState<{ data?: NextData; error?: string }>({})
  useEffect(() => atlasRepository.watchNextWorkout(session,
    (data) => setState({ data }), (cause) => setState({ error: errorMessage(cause) })), [session])
  if (error) return <p className="storage-error" role="alert">{error}</p>
  if (!data || data.sessions.some(({ endedAt }) => endedAt === null)) return null
  if (data.cycle && data.suggestion) return <CyclePlanInAssistant key={session.id} sessionId={session.id} data={data} onPlanSaved={onPlanSaved} onEditState={onEditState} />
  return session.flow ? <PlanInAssistant data={data} templateId={session.templateId}
    onPlanSaved={onPlanSaved} onEditState={onEditState} requestExit={requestExit} /> : null
}

function CyclePlanInAssistant({ data, sessionId, onPlanSaved, onEditState }: {
  data: NextData; sessionId: string; onPlanSaved: () => void; onEditState: NextWorkoutProps['onEditState']
}) {
  const [editing, setEditing] = useState(false)
  const [saved, setSaved] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const editor = useRef<HTMLDivElement>(null)
  const restoreFocus = useRef(false)
  useLayoutEffect(() => {
    if (editing) editor.current?.focus()
    else if (restoreFocus.current) trigger.current?.focus()
  }, [editing])
  const suggestion = data.suggestion!
  const template = data.templates.find((entry) => entry.id === suggestion.templateId)
  function close() {
    restoreFocus.current = true
    setEditing(false)
  }

  return <section className="assistant-next-plan" aria-label="План следующего занятия">
    <div>
      <h2>План следующего занятия</h2>
      <p>{formatDay(suggestion.date)}{template && ' · ' + template.name}</p>
    </div>
    {!editing && <button ref={trigger} className="data-button" type="button" onClick={() => {
      setSaved(false)
      setEditing(true)
    }}>{'plan' in suggestion ? 'Изменить занятие' : 'Запланировать занятие'}</button>}
    {saved && <p role="status">Занятие сохранено.</p>}
    {editing && <div ref={editor} tabIndex={-1} className="assistant-next-editor">
      <NextWorkoutForm sessionId={sessionId} data={data} onClose={close} onEditState={onEditState} onPlanSaved={() => {
        close()
        setSaved(true)
        onPlanSaved()
      }} />
    </div>}
  </section>
}

function PlanInAssistant({ data, templateId, onPlanSaved, onEditState, requestExit }: {
  data: NextData; templateId: string; onPlanSaved: () => void; onEditState: NextWorkoutProps['onEditState']; requestExit: NextWorkoutProps['requestExit']
}) {
  type Schedule = Awaited<ReturnType<typeof atlasRepository.getScheduleData>>
  const [editing, setEditing] = useState<{ plan?: Schedule['planned'][number] | undefined; date: string; schedule: Schedule }>()
  const [notice, setNotice] = useState('')
  const [error, setError] = useState<string>()
  const [opening, setOpening] = useState(false)
  const editor = useRef<HTMLElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const returnFocus = useRef(false)
  const lock = useRef(false)
  const today = todayDate()
  const dayBefore = dayString(dayNumber(today) - 1)
  const next = nextPlanned(data.planned, undefined, dayBefore)
  const template = data.templates.find((entry) => entry.id === next?.templateId)
  useLayoutEffect(() => {
    if (editing) editor.current?.focus()
    else if (returnFocus.current) trigger.current?.focus()
  }, [editing])

  async function open() {
    if (lock.current) return
    if (editing) { editor.current?.focus(); return }
    lock.current = true
    setOpening(true)
    setNotice('')
    setError(undefined)
    try {
      const schedule = await atlasRepository.getScheduleData()
      if (schedule.sessions.some(({ endedAt }) => endedAt === null)) {
        setError('Завершите текущую тренировку, чтобы запланировать следующую.')
        return
      }
      const plan = nextPlanned(schedule.planned, undefined, dayBefore)
      returnFocus.current = true
      setEditing({ plan, date: plan?.date ?? dayString(dayNumber(today) + 1), schedule })
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      lock.current = false
      setOpening(false)
    }
  }

  if (!editing && !next && !data.templates.some(canRun)) return null
  return <section className="assistant-next-plan" aria-label="План следующего занятия">
    <div>
      <h2>План следующего занятия</h2>
      {next && <p>{formatDay(next.date)} · {template?.name ?? 'Тренировка'}</p>}
    </div>
    <button ref={trigger} className="data-button" type="button" disabled={opening} aria-expanded={!!editing}
      onClick={() => void open()}>{next ? 'Изменить занятие' : 'Запланировать занятие'}</button>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert" className="storage-error">{error}</p>}
    {editing && <section ref={editor} tabIndex={-1} aria-label="Редактор следующего занятия">
      <PlanForm requireIdle key={editing.plan?.id ?? 'new'} plan={editing.plan} date={editing.date}
        initialTemplateId={editing.schedule.templates.find((entry) => entry.id === templateId && canRun(entry))?.id}
        cycle={editing.schedule.cycles.find((entry) => entry.id === editing.plan?.cycleId)}
        templates={editing.schedule.templates} exercises={editing.schedule.exercises} onEditState={onEditState}
        onClose={() => requestExit(() => setEditing(undefined))} onSaved={() => {
          setEditing(undefined)
          setNotice('Занятие сохранено.')
          onPlanSaved()
        }} />
    </section>}
  </section>
}

function NextWorkoutForm({ data, sessionId, onClose, onPlanSaved, onEditState }: {
  data: NextData; sessionId: string; onClose: () => void; onPlanSaved: () => void; onEditState: NextWorkoutProps['onEditState']
}) {
  const cycle = data.cycle!
  const suggestion = data.suggestion!
  const [initial] = useState({ day: suggestion.date, templateId: suggestion.templateId ?? '' })
  const [day, setDay] = useState(initial.day)
  const [templateId, setTemplate] = useState(initial.templateId)
  const [newTemplate, setNewTemplate] = useState<WorkoutTemplate>()
  const [editor, setEditor] = useState<ReturnType<typeof makeDraft>>()
  const [exerciseEditor, setExerciseEditor] = useState(false)
  const [discard, setDiscard] = useState<(() => void) | undefined>()
  const [editState, setEditState] = useState({ dirty: false, busy: false })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const lock = useRef(false)
  const reportEdit = useCallback((dirty: boolean, busy: boolean) => setEditState({ dirty, busy }), [])
  const templates = [...data.templates.filter((item) => item.id !== newTemplate?.id), ...(newTemplate ? [newTemplate] : [])].filter(canRun)
  const missingCategory = 'category' in suggestion ? suggestion.category : undefined
  const week = weekOnDate(cycle, day)
  const dirty = day !== initial.day || templateId !== initial.templateId || editState.dirty
  useLayoutEffect(() => onEditState(dirty, busy || editState.busy), [onEditState, dirty, busy, editState.busy])
  useLayoutEffect(() => () => onEditState(false, false), [onEditState])

  function requestExit(action: () => void) {
    if (editState.busy) return
    if (editState.dirty) setDiscard(() => action)
    else action()
  }

  async function confirm() {
    if (!templateId || lock.current) return
    lock.current = true
    setBusy(true)
    setError(undefined)
    try {
      const plan = 'plan' in suggestion ? suggestion.plan : undefined
      const key = 'id' in suggestion ? suggestion.id : undefined
      await atlasRepository.confirmNextWorkout(sessionId, cycle.id, day, templateId, plan, key)
      onPlanSaved()
    } catch (cause) { setError(errorMessage(cause)) }
    finally { lock.current = false; setBusy(false) }
  }

  return <section className="atlas-next" aria-labelledby="next-session-title">
    <p className="atlas-kicker">Продолжаем цикл {cycle.name}</p>
    <h2 id="next-session-title">Следующая тренировка</h2>
    <p className="next-session-date">{formatDay(day)}</p>
    <form className="atlas-form" onSubmit={(event) => { event.preventDefault(); void confirm() }}>
      <Field label="Дата следующего занятия"><input type="date" required min={cycle.start > todayDate() ? cycle.start : todayDate()}
        max={cycle.end} value={day} disabled={busy || !!editor} onChange={(event) => setDay(event.currentTarget.value)} /></Field>
      <Field label="Тренировочная программа"><Choices required value={templateId} disabled={busy || !!editor}
        options={{ '': 'Выберите шаблон', ...Object.fromEntries(templates.map(({ id, name }) => [id, name])) }}
        onChange={(event) => setTemplate(event.currentTarget.value)} /></Field>
      {week && <p className="atlas-next-week">{weekTypes[week.type]} неделя</p>}
      {!templateId && !editor && <>
        <p>{missingCategory ? `${rotationLabels[missingCategory]}. У тебя пока нет такой программы.` : 'Выбери или создай программу для следующего занятия.'}</p>
        <div className="atlas-split-actions">
          <button type="button" className="data-button" onClick={() => setEditor(makeDraft(missingCategory ?? newTemplate?.category ?? 'upper', false, data.exercises))}>
            Создать собственный шаблон
          </button>
          <button type="button" className="data-button" onClick={() => setEditor(makeDraft(missingCategory ?? newTemplate?.category ?? 'upper', true, data.exercises))}>
            Использовать заготовку
          </button>
        </div>
      </>}
      {error && <p className="storage-error" role="alert">{error}</p>}
      {!editor && <div className="atlas-next-actions">
        <button className="data-button data-button-accent atlas-primary" disabled={!templateId || busy}>Подтвердить тренировку</button>
        <button className="data-button" type="button" disabled={busy} onClick={onClose}>Пропустить предложение</button>
      </div>}
    </form>
    {editor && <>
      <TemplateEditor draft={editor.draft} exercises={[...data.exercises, ...editor.additions]}
        saveDraft={(draft) => {
          if (!canRun({ ...draft, id: 'draft' })) throw new Error('Добавьте упражнения или хотя бы один этап тренировки.')
          return atlasRepository.saveWorkoutDraftWithExercises(draft, editor.additions)
        }}
        onEditState={exerciseEditor ? () => undefined : reportEdit} requestExit={requestExit}
        onClose={() => requestExit(() => { setEditor(undefined); setExerciseEditor(false) })}
        onSave={(saved) => { setNewTemplate(saved); setTemplate(saved.id); setEditor(undefined); setExerciseEditor(false) }} />
      {!exerciseEditor && <button type="button" className="data-button" onClick={() => setExerciseEditor(true)}>Создать упражнение для шаблона</button>}
      {exerciseEditor && <ExerciseEditor onEditState={reportEdit} onClose={() => requestExit(() => setExerciseEditor(false))}
        onSave={() => { setExerciseEditor(false) }} />}
    </>}
    <ConfirmDialog open={!!discard} title="Сбросить изменения?" confirmLabel="Сбросить"
      busy={editState.busy} danger error={undefined} onCancel={() => setDiscard(undefined)}
      onConfirm={() => { discard?.(); setDiscard(undefined) }}>
      <p>Черновик шаблона или упражнения будет закрыт.</p>
    </ConfirmDialog>
  </section>
}
