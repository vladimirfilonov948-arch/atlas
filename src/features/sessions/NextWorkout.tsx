import { useCallback, useRef, useState } from 'react'
import { atlasRepository, newRecordId } from '../../data/repository'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { formatDay, todayDate } from '../../domain/dates'
import { canRun, rotationLabels } from '../../domain/schedule'
import type { WorkoutSession } from '../../domain/sessions'
import { weekOnDate, weekTypes } from '../../domain/training'
import type { Exercise, Muscle, WorkoutDraft, WorkoutTemplate } from '../../domain/workouts'
import { Choices, Field, errorMessage } from '../formFields'
import { useStoredData } from '../useStoredData'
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

export function NextWorkout({ session }: { session: WorkoutSession }) {
  const load = useCallback(() => atlasRepository.nextWorkoutFor(session), [session])
  const { data, error, reload } = useStoredData(load)
  if (error) return <p className="storage-error" role="alert">{error}</p>
  if (!data?.cycle || !data.suggestion) return null
  return <NextWorkoutForm key={session.id} sessionId={session.id} data={data} reload={reload} />
}

function NextWorkoutForm({ data, sessionId, reload }: { data: NextData; sessionId: string; reload: () => void }) {
  const cycle = data.cycle!
  const suggestion = data.suggestion!
  const [day, setDay] = useState(suggestion.date)
  const [templateId, setTemplate] = useState(suggestion.templateId ?? '')
  const [newTemplate, setNewTemplate] = useState<WorkoutTemplate>()
  const [editor, setEditor] = useState<ReturnType<typeof makeDraft>>()
  const [exerciseEditor, setExerciseEditor] = useState(false)
  const [discard, setDiscard] = useState<(() => void) | undefined>()
  const [editState, setEditState] = useState({ dirty: false, busy: false })
  const [closed, setClosed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const lock = useRef(false)
  const reportEdit = useCallback((dirty: boolean, busy: boolean) => setEditState({ dirty, busy }), [])
  const templates = [...data.templates.filter((item) => item.id !== newTemplate?.id), ...(newTemplate ? [newTemplate] : [])].filter(canRun)
  const missingCategory = 'category' in suggestion ? suggestion.category : undefined
  const week = weekOnDate(cycle, day)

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
      setClosed(true)
    } catch (cause) { setError(errorMessage(cause)) }
    finally { lock.current = false; setBusy(false) }
  }

  if (closed) return null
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
        <button className="data-button" type="button" disabled={busy} onClick={() => setClosed(true)}>Пропустить предложение</button>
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
        onSave={(saved) => { setNewTemplate(saved); setTemplate(saved.id); setEditor(undefined); setExerciseEditor(false); reload() }} />
      {!exerciseEditor && <button type="button" className="data-button" onClick={() => setExerciseEditor(true)}>Создать упражнение для шаблона</button>}
      {exerciseEditor && <ExerciseEditor onEditState={reportEdit} onClose={() => requestExit(() => setExerciseEditor(false))}
        onSave={() => { setExerciseEditor(false); reload() }} />}
    </>}
    <ConfirmDialog open={!!discard} title="Сбросить изменения?" confirmLabel="Сбросить"
      busy={editState.busy} danger error={undefined} onCancel={() => setDiscard(undefined)}
      onConfirm={() => { discard?.(); setDiscard(undefined) }}>
      <p>Черновик шаблона или упражнения будет закрыт.</p>
    </ConfirmDialog>
  </section>
}
