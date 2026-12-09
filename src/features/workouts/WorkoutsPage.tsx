import { ContextHelp } from '../wellness/ContextHelp'
import { PassportLink } from '../passport/PassportLink'
import type { MemoryChoice } from '../../domain/memory'
import { MemoryPanel, templateMemoryPositions } from '../memory/MemoryPanel'
import { ExerciseDialog } from '../../components/ExerciseDialog'
import { ExercisePlanMatrix, prescriptionMetrics } from './ExercisePlanMatrix'
import { LibraryExerciseDialog } from './LibraryExerciseDialog'
import { AdaptiveCards } from '../../components/AdaptiveCards'
import { ProgramLibrary } from '../starter/ProgramLibrary'
import { StarterWeights } from '../starter/StarterWeights'
import { ActivityEditor } from './ActivityEditor'
import { useLibraryPreferences } from '../library/useLibraryPreferences'
import type { ActivityReference } from '../../domain/exerciseMetadata'
import { activityStages, equipmentNames } from '../../domain/exerciseMetadata'
import { CatalogList } from './CatalogList'
import { catalogById, normalizeExerciseQuery, stageReference } from '../../domain/exerciseCatalog'
import type { CatalogExercise } from '../../domain/exerciseCatalog'
import { todayDate } from '../../domain/dates'
import { canRun, calendarPath, loadSchedule } from '../calendar/PlannedWorkout'
import { ProgressionHistory } from '../progression/ProgressionHistory'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { SessionHistory } from '../sessions/SessionHistory'
import { useCallback, useRef, useState } from 'react'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { PageHeading } from '../../components/ui'
import { atlasRepository, newRecordId } from '../../data/repository'
import { estimateWorkoutDuration, loadKinds, muscles, workoutCategories } from '../../domain/workouts'
import type { Exercise, WorkoutTemplate } from '../../domain/workouts'
import { Choices, Field, errorMessage } from '../formFields'
import { useUnsavedChanges } from '../useUnsavedChanges'
import { useStoredData } from '../useStoredData'
import { ExerciseEditor } from './ExerciseEditor'
import { durationLabel, prescriptionDetails, prescriptionLabel } from './labels'
import { TemplateEditor } from './TemplateEditor'

const loadActive = () => atlasRepository.getActiveSession()
const loadLibrary = () => atlasRepository.getWorkoutLibrary()

type Deletion = { kind: 'exercise'; record: Exercise; linked: WorkoutTemplate[] } |
  { kind: 'template'; record: WorkoutTemplate }

type CopyDraft = { template: WorkoutTemplate; id: string }

type Editor = { kind: 'activity'; source: ActivityReference; existing: boolean } | { kind: 'exercise'; existing?: Exercise; source?: CatalogExercise } | { kind: 'template'; existing?: WorkoutTemplate; catalogSelection?: string[]; positionId?: string }

export function WorkoutsPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const params = new URLSearchParams(location.search)
  const [weights, setWeights] = useState<string | undefined>(() => params.get('weights') ?? undefined)
  const [section, setSection] = useState<'programs' | 'exercises' | 'history' | 'ready'>(
    () => params.get('view') === 'history' ? 'history' : params.get('view') === 'ready' ? 'ready' : params.get('view') === 'exercises' ? 'exercises' : 'programs',
  )
  const { data: active } = useStoredData(loadActive)
  const [chosenLibrary, setLibraryView] = useState<'catalog' | 'mine' | undefined>(() => params.get('library') === 'mine' ? 'mine' : params.get('library') === 'catalog' ? 'catalog' : undefined)
  const [picked, setPicked] = useState<string[]>([])
  const [destination, setDestination] = useState('')
  const [search, setSearch] = useState(() => params.get('q') ?? '')
  const [archive, setArchive] = useState(() => params.get('archive') === '1')
  const [copy, setCopy] = useState<CopyDraft>()
  const [copyChoices, setCopyChoices] = useState<MemoryChoice[]>([])
  const [editorRevision, setEditorRevision] = useState(0)
  const [editor, setEditor] = useState<Editor | undefined>(() => params.get('create') === 'program' ? { kind: 'template' } : undefined)
  const [libraryExercise, setLibraryExercise] = useState<Exercise>()
  const positionOnly = editor?.kind === 'template' && !!editor.positionId
  const inlineEditor = !!editor && !positionOnly
  const [launchDates, setLaunchDates] = useState<Record<string, string>>({})
  const [replacement, setReplacement] = useState('')
  const { data: schedule } = useStoredData(loadSchedule)
  const { data: preferences } = useLibraryPreferences()
  const [deleteActivity, setDeleteActivity] = useState<ActivityReference>()
  const [deleting, setDeleting] = useState<Deletion>()
  const [busy, setBusy] = useState(false)
  const [editState, setEditState] = useState({ dirty: false, busy: false })
  const reportEditState = useCallback((dirty: boolean, busy: boolean) => setEditState({ dirty, busy }), [])
  const [notice, setNotice] = useState<string | undefined>(() => {
    const state: unknown = location.state
    if (state && typeof state === 'object' && 'sessionNotice' in state && typeof state.sessionNotice === 'string') return state.sessionNotice
    return undefined
  })
  const actionLock = useRef(false)
  const { request, dialog } = useUnsavedChanges(editState.dirty, editState.busy)
  const [actionError, setActionError] = useState<string>()
  const [deleteError, setDeleteError] = useState<string>()
  const editorAnchor = useRef<HTMLDivElement>(null)
  const { data, error, reload, updateData } = useStoredData(loadLibrary)

  const libraryView = chosenLibrary ?? (preferences.activities.length || data?.exercises.some((exercise) => !catalogById.has(exercise.id)) ? 'mine' : 'catalog')
  const query = normalizeExerciseQuery(search)
  const visibleExercises = data?.exercises.filter((exercise) => !catalogById.has(exercise.id) && exercise.archived === archive &&
    [exercise.name, exercise.aliases ?? '', loadKinds[exercise.prescription.kind], ...exercise.primaryMuscles.map((id) => muscles[id]),
      ...exercise.secondaryMuscles.map((id) => muscles[id])].some((text) => normalizeExerciseQuery(text).includes(query)))
  const visibleActivities = archive ? [] : preferences.activities.filter((item) =>
    normalizeExerciseQuery([item.name, item.aliases, equipmentNames[item.equipment], activityStages[item.stage],
      ...item.primaryMuscles.map((muscle) => muscles[muscle])].join(' ')).includes(query))
  const library = new Map(data?.exercises.map((exercise) => [exercise.id, exercise]))
  function openEditor(next: Editor) {
    request(() => {
      setEditState({ dirty: false, busy: false })
      setEditorRevision((value) => value + 1)
      setEditor(next)
      setNotice(undefined)
      if (next.kind !== 'template' || !next.positionId) requestAnimationFrame(() => editorAnchor.current?.focus())
    })
  }

  function closeEditor() {
    setEditor(undefined)
    setEditState({ dirty: false, busy: false })
    if (!positionOnly) document.getElementById('workout-actions')?.focus()
  }

  function savedExercise() {
    reload()
    setLibraryView('mine')
    setArchive(false)
    closeEditor()
    setNotice('Упражнение сохранено.')
  }

  function addCreatedExercise(exercise: Exercise) {
    updateData((current) => ({
      ...current,
      exercises: [...current.exercises.filter(({ id }) => id !== exercise.id), exercise]
        .sort((a, b) => a.name.localeCompare(b.name, 'ru')),
    }))
  }

  function savedTemplate(template: WorkoutTemplate, close: boolean) {
    updateData((current) => ({
      ...current, templates: [...current.templates.filter(({ id }) => id !== template.id), template]
        .sort((a, b) => a.name.localeCompare(b.name, 'ru')),
    }))
    if (template.items.some((item) => catalogById.has(item.exerciseId))) reload()
    if (close) {
      setPicked([])
      closeEditor()
      setNotice('Шаблон сохранён.')
    }
  }

  async function requestCopy(template: WorkoutTemplate) {
    try {
      const entries = await atlasRepository.getExerciseMemory(templateMemoryPositions([template]))
      if (entries.some(({ view }) => view.history.length || view.decisions.length)) {
        setCopyChoices([])
        setCopy({ template, id: newRecordId() })
      } else {
        await perform(() => atlasRepository.copyTemplate(template.id), 'Копия шаблона сохранена.')
      }
    } catch (cause) {
      setActionError(errorMessage(cause))
    }
  }

  async function perform(action: () => Promise<unknown>, message: string) {
    if (actionLock.current) return
    actionLock.current = true
    setBusy(true)
    setActionError(undefined)
    setNotice(undefined)
    try {
      await action()
      reload()
      setNotice(message)
    } catch (cause) {
      setActionError(errorMessage(cause))
    } finally {
      actionLock.current = false
      setBusy(false)
    }
  }

  function startWorkout(id: string, guided = true) {
    request(() => {
      closeEditor()
      void perform(async () => {
        const date = launchDates[id] || todayDate()
        const matching = (await atlasRepository.getScheduleData()).planned.find((row) =>
          row.date === date && row.templateId === id && row.status === 'planned')
        if (date > todayDate()) {
          const cycle = schedule?.cycles.filter((item) => item.start <= date && date <= item.end)
            .sort((a, b) => b.start.localeCompare(a.start))[0]
          if (!matching) await atlasRepository.savePlanned({ date, templateId: id, ...(cycle ? { cycleId: cycle.id } : {}) })
          void navigate(calendarPath(date))
          return
        }
        const session = await atlasRepository.startSession(id, Date.now(), guided, date, matching?.id)
        void navigate(`/workouts/session/${encodeURIComponent(session.id)}`)
      }, '')
    })
  }

  function startDeletion(target: Deletion) {
    request(() => {
      if (editor) closeEditor()
      setNotice(undefined)
      setDeleteError(undefined)
      setReplacement('')
      setDeleting(target)
    })
  }

  async function resolveDeletion(archiveExercise = false) {
    if (!deleting || actionLock.current) return
    actionLock.current = true
    setBusy(true)
    setDeleteError(undefined)
    try {
      const { id } = deleting.record
      if (deleting.kind === 'template') {
        await atlasRepository.deleteTemplate(id, replacement || undefined)
        updateData((current) => ({ ...current, templates: current.templates.filter((item) => item.id !== id) }))
        setNotice('Шаблон удалён.')
      } else if (archiveExercise) {
        await atlasRepository.setExerciseArchived(id, true)
        updateData((current) => ({
          ...current, exercises: current.exercises.map((item) => item.id === id ? { ...item, archived: true } : item),
        }))
        setNotice('Упражнение в архиве. Состав шаблонов сохранён.')
      } else {
        await atlasRepository.deleteExercise(id, deleting.linked.map((template) => template.id))
        updateData((current) => ({
          exercises: current.exercises.filter((item) => item.id !== id),
          templates: current.templates.map((template) => ({
            ...template, items: template.items.filter((item) => item.exerciseId !== id),
          })),
        }))
        setNotice('Упражнение удалено.')
      }
      setDeleting(undefined)
      reload()
    } catch (cause) {
      setDeleteError(errorMessage(cause))
      reload()
    } finally {
      actionLock.current = false
      setBusy(false)
    }
  }

  const linked = deleting?.kind === 'exercise' ? deleting.linked : []

  return (
    <>
      <PageHeading title={editor?.kind === "template" ? "Программы" : "Тренировки"} {...(editor?.kind === "template" ? { description: "Конструктор тренировочного шаблона" } : section !== "ready" ? { description: "Тренировочные шаблоны и библиотека упражнений" } : {})} />
      <div className="workout-tabs" role="group" aria-label="Разделы тренировок">
        {([['programs', 'Программы'], ['ready', 'Готовые программы'], ['exercises', 'Упражнения'], ['history', 'История']] as const).map(([value, label]) =>
          <button key={value} type="button" className="data-button" aria-pressed={section === value} onClick={() => {
            if (value !== section) request(() => {
              closeEditor()
              setSection(value)
              setActionError(undefined)
              setNotice(undefined)
            })
          }}>{label}</button>,
        )}
      </div>
      {active && <div className="data-actions session-continue">
        <Link className="data-button data-button-accent" to={`/workouts/session/${encodeURIComponent(active.id)}`}>Продолжить тренировку</Link>
        <Link className="data-button" to={`/workouts/session/${encodeURIComponent(active.id)}?edit=1`}>Редактор занятия</Link>
      </div>}
      {section === 'history' && <><SessionHistory /><ProgressionHistory /></>}
      {section !== 'history' && error && <div>
        <p className="storage-error" role="alert">{error}</p>
        <button className="data-button" type="button" onClick={reload}>Повторить загрузку</button>
      </div>}
      {notice && <p className="data-feedback" role="status">{notice}</p>}
      {actionError && <p className="storage-error" role="alert">{actionError}</p>}
      {section !== 'history' && !data && !error && <p className="data-description">Загрузка тренировок…</p>}
      {section === 'ready' && <ProgramLibrary onCopied={() => { reload(); setSection('programs') }} onCreate={() => {
        setSection('programs'); openEditor({ kind: 'template' })
      }} />}
      {section !== 'history' && section !== 'ready' && data && (
        <>
          {!inlineEditor && <div className="workout-toolbar">
            {section === 'exercises' && libraryView === 'mine' && <Field label="Поиск упражнений">
              <input type="search" value={search} placeholder="Название или мышцы"
                onChange={(event) => setSearch(event.currentTarget.value)} />
            </Field>}
            {section === 'exercises' && libraryView === 'mine' && <button type="button" className="data-button" aria-pressed={archive}
              onClick={() => setArchive(!archive)}>Архив</button>}
            <button id="workout-actions" className="data-button data-button-accent" type="button"
              onClick={() => openEditor(section === 'programs' ? { kind: 'template' } : { kind: 'exercise' })}>
              {section === 'programs' ? 'Новый шаблон' : 'Новое упражнение'}
            </button>
          </div>}
          <div ref={editorAnchor} tabIndex={-1} className="cycle-editor-anchor">
            {editor?.kind === 'exercise' && <ExerciseEditor key={editorRevision}
              {...(editor.existing ? { exercise: editor.existing } : {})} {...(editor.source ? { source: editor.source } : {})} onClose={() => request(closeEditor)} onSave={savedExercise} onEditState={reportEditState} />}
            {editor?.kind === 'activity' && <ActivityEditor key={editorRevision} {...editor} onClose={() => request(closeEditor)}
              onSave={savedExercise} onEditState={reportEditState} />}
            {editor?.kind === 'template' && <TemplateEditor key={editorRevision} initialPositionId={editor.positionId}
              {...(editor.existing ? { template: editor.existing } : {})} exercises={data.exercises} {...(editor.catalogSelection ? { catalogSelection: editor.catalogSelection } : {})} onClose={() => request(closeEditor)} onSave={savedTemplate}
              onExerciseCreated={addCreatedExercise} onEditState={reportEditState} requestExit={request} />}
          </div>
          {!inlineEditor && section === 'exercises' && <div className="catalog-chips" role="group" aria-label="Библиотеки упражнений">
            <button type="button" aria-pressed={libraryView === 'catalog'} onClick={() => setLibraryView('catalog')}>Каталог АТЛАСА</button>
            <button type="button" aria-pressed={libraryView === 'mine'} onClick={() => setLibraryView('mine')}>Мои упражнения</button>
          </div>}
          {inlineEditor ? null : section === 'exercises' ? libraryView === 'catalog' ? (
            <section className="surface atlas-panel catalog-panel" aria-label="Библиотека АТЛАСА">
              <h2>Библиотека АТЛАСА</h2>
              {picked.length > 0 && <div className="workout-toolbar">
                <Field label="Шаблон для выбранных"><Choices value={destination}
                  options={{ '': 'Новый шаблон', ...Object.fromEntries(data.templates.map(({ id, name }) => [id, name])) }}
                  onChange={(event) => setDestination(event.target.value)} /></Field>
                <button type="button" className="data-button data-button-accent" onClick={() => {
                  const existing = data.templates.find(({ id }) => id === destination)
                  openEditor({ kind: 'template', ...(existing ? { existing } : {}), catalogSelection: picked })
                }}>Добавить выбранные ({picked.length})</button>
                <button type="button" className="data-button" onClick={() => setPicked([])}>Очистить выбор</button>
              </div>}
              <CatalogList passport selected={picked} onToggle={(row) => setPicked((current) => current.includes(row.id)
                ? current.filter((id) => id !== row.id)
                : [...current.filter((id) => row.stage !== 'cardio' || catalogById.get(id)?.stage !== 'cardio'), row.id])}
                canEdit={(source) => library.has(source.id)}
                onEdit={(source) => setLibraryExercise(library.get(source.id))}
                onCopy={(source) => {
                  const activity = stageReference(source)
                  openEditor(activity ? { kind: 'activity', source: activity, existing: false } : { kind: 'exercise', source })
                }} />
              <button type="button" className="data-button catalog-create" onClick={() => openEditor({ kind: 'exercise' })}>Создать своё упражнение</button>
            </section>
          ) : (
            <AdaptiveCards className="workout-cards">
              {!visibleExercises?.length && !visibleActivities.length && <p className="data-description atlas-center">
                {query ? 'Упражнения не найдены.' : archive ? 'В архиве пока пусто.' : 'Упражнений пока нет.'}
              </p>}
              {visibleActivities.map((item) => <article className="surface calendar-panel workout-card" key={item.id} aria-label={item.name}>
                <h2>{item.name}</h2><p className="data-description">{activityStages[item.stage]} · {equipmentNames[item.equipment]}</p>
                <p className="data-description">{item.notes}</p>
                <div className="data-actions">
                  <button type="button" className="data-button" onClick={() => openEditor({ kind: 'activity', source: item, existing: true })}>Редактировать</button>
                  <button type="button" className="data-button" onClick={() => request(() => setDeleteActivity(item))}>Удалить</button>
                </div>
              </article>)}
              {visibleExercises?.map((exercise) => (
                <article key={exercise.id} className="surface calendar-panel workout-card" aria-label={exercise.name}>
                  <h2><button className="data-button exercise-position-link" type="button" aria-haspopup="dialog"
                    onClick={() => setLibraryExercise(exercise)}>{exercise.name}</button></h2>
                  <p className="data-description">{exercise.primaryMuscles.map((id) => muscles[id]).join(', ')}</p>
                  <PassportLink id={exercise.id} from={'/workouts?' + new URLSearchParams({ view: 'exercises', library: 'mine', archive: archive ? '1' : '0', q: search })} />
                  <p className="data-description">{prescriptionLabel(exercise.prescription)}</p>
                  {exercise.prescription.warmupSets > 0 && <p className="data-description">
                    <span className="warmup-mark">Разминка · {exercise.prescription.warmupSets} подх.
                      {exercise.prescription.warmupSetSeconds && ` по ${exercise.prescription.warmupSetSeconds} с`}
                    </span>
                  </p>}
                  <details className="workout-disclosure">
                    <summary>Параметры упражнения</summary>
                    {exercise.secondaryMuscles.length > 0 && (
                      <p className="data-description">Дополнительно: {exercise.secondaryMuscles.map((id) => muscles[id]).join(', ')}</p>
                    )}
                    <ul className="workout-facts">{prescriptionDetails(exercise.prescription).map((text) => <li key={text}>{text}</li>)}</ul>
                    {exercise.notes && <p className="data-description cycle-notes-text">{exercise.notes}</p>}
                  </details>
                  <div className="data-actions">
                    <button type="button" className="data-button" onClick={() => openEditor({ kind: 'exercise', existing: exercise })}>
                      Редактировать
                    </button>
                    <button type="button" className="data-button" disabled={busy || editState.busy}
                      onClick={() => void perform(() => atlasRepository.setExerciseArchived(exercise.id, !exercise.archived),
                        exercise.archived ? 'Упражнение возвращено из архива.' : 'Упражнение в архиве.')}>
                      {exercise.archived ? 'Вернуть из архива' : 'В архив'}
                    </button>
                    <button type="button" className="data-button data-button-danger" disabled={busy || editState.busy} onClick={() => startDeletion({
                      kind: 'exercise', record: exercise,
                      linked: data.templates.filter((template) => [...template.items, ...(template.pendingWeights ?? [])].some((item) => item.exerciseId === exercise.id)),
                    })}>Удалить</button>
                  </div>
                </article>
              ))}
            </AdaptiveCards>
          ) : (
            <AdaptiveCards className="workout-cards">
              {data.templates.length === 0 && <p className="data-description atlas-center">Шаблонов пока нет.</p>}
              {data.templates.map((template) => {
                const duration = estimateWorkoutDuration(template)
                const launchDate = launchDates[template.id] ?? todayDate()
                const ready = canRun(template)
                const needWeights = !!template.pendingWeights?.length
                const exerciseCount = template.items.length + (template.pendingWeights?.length ?? 0)
                return (
                  <article key={template.id} className="surface calendar-panel workout-card" aria-label={template.name}>
                    <h2>{template.name}</h2>
                    {copy?.template.id === template.id && <ExerciseDialog title="Копировать программу"
                      scope={template.name} onClose={() => setCopy(undefined)}>
                      <MemoryPanel positions={templateMemoryPositions([copy.template],
                        Object.fromEntries([...library.values()].map(item => [item.id, item.name])) )}
                        choices={copyChoices} onChange={setCopyChoices} />
                      <div className="data-actions">
                        <button className="data-button" type="button" onClick={() => setCopy(undefined)}>Отмена</button>
                        <button className="data-button data-button-accent" type="button" onClick={() => void perform(async () => {
                          await atlasRepository.copyTemplate(template.id, copyChoices, copy.template, copy.id)
                          setCopy(undefined)
                        }, 'Копия шаблона сохранена.')}>Сохранить копию</button>
                      </div>
                    </ExerciseDialog>}
                    <p className="data-description">{!template.id.startsWith('starter:') && workoutCategories[template.category] + ' · '}Упражнений: {exerciseCount}</p>
                    <p className="data-description">Рабочих подходов: {duration.workSets + (template.pendingWeights?.reduce((sum, row) => sum + row.prescription.workSets, 0) ?? 0)} · {needWeights ? 'Рабочие веса уточняются' : durationLabel(duration.minSeconds, duration.maxSeconds)}</p>
                    {(exerciseCount > 0 || template.notes) && <details className="workout-disclosure" open={params.get('template') === template.id ? true : undefined}>
                      <summary>Состав шаблона</summary>
                      <ol className="plan-position-list">
                        {template.items.map((item, index) => <li key={item.id}>
                          <ExercisePlanMatrix name={`${index + 1}. ${library.get(item.exerciseId)?.name ?? 'Упражнение удалено'}`}
                            metrics={prescriptionMetrics(item.prescription)}
                            onEdit={() => openEditor({ kind: 'template', existing: template, positionId: item.id })} />
                          <PassportLink id={item.exerciseId} from={'/workouts?template=' + encodeURIComponent(template.id)} label={'Паспорт · ' + (library.get(item.exerciseId)?.name ?? 'упражнение')} />
                        </li>)}
                        {template.pendingWeights?.map(({ id, exerciseId, prescription }, index) => <li key={id}>
                          <ExercisePlanMatrix name={`${template.items.length + index + 1}. ${library.get(exerciseId)?.name ?? catalogById.get(exerciseId)?.name ?? 'Упражнение'}`}
                            metrics={prescriptionMetrics({ ...prescription, baseWeight: 0 }, true)}
                            onEdit={() => openEditor({ kind: 'template', existing: template, positionId: id })} />
                        </li>)}
                      </ol>
                      {template.notes && <p className="data-description cycle-notes-text">{template.notes}</p>}
                    </details>}
                    {template.items.length > 0 && <details className="workout-disclosure">
                      <summary>Прогрессия позиций</summary>
                      <div className="data-actions">
                        {template.items.map((item, index) => <Link key={item.id} className="data-button"
                          to={`/workouts/progression/${encodeURIComponent(template.id)}/${encodeURIComponent(item.id)}`}>
                          {index + 1}. {library.get(item.exerciseId)?.name ?? 'Упражнение'}
                        </Link>)}
                      </div>
                    </details>}
                    {!active && ready && !needWeights && <details className="workout-disclosure">
                      <summary>Другая дата или режим</summary>
                      <div className="workout-launch-options">
                        <Field label="Дата тренировки"><input type="date" value={launchDate} min="1900-01-01" max="9998-12-31"
                          onChange={(event) => {
                            const date = event.currentTarget.value
                            setLaunchDates((current) => ({ ...current, [template.id]: date }))
                          }} /></Field>
                        <button type="button" className="data-button" disabled={busy || editState.busy || !launchDate || launchDate > todayDate() || !template.items.length}
                          onClick={() => startWorkout(template.id)}>Начать в выбранную дату</button>
                      </div>
                    </details>}
                    {needWeights && (weights === template.id ? <StarterWeights template={template} exercises={data.exercises} onSave={(saved) => {
                      setWeights(undefined)
                      savedTemplate(saved, false)
                      setNotice('Стартовые веса сохранены.')
                    }} /> : <button type="button" className="data-button data-button-accent" onClick={() => setWeights(template.id)}>Указать стартовые веса</button>)}
                    <div className="data-actions workout-template-actions">
                      {!active && <button type="button" className="data-button data-button-accent"
                        disabled={busy || editState.busy || !launchDate || !ready || needWeights} onClick={() => startWorkout(template.id)}>{launchDate > todayDate() ? 'Запланировать тренировку' : 'Начать тренировку'}</button>}
                      <button type="button" className="data-button" onClick={() => openEditor({ kind: 'template', existing: template })}>Редактировать</button>
                      <button type="button" className="data-button" disabled={busy || editState.busy}
                        onClick={() => void requestCopy(template)}>Копировать</button>
                      <button type="button" className="data-button data-button-danger" disabled={busy || editState.busy}
                        onClick={() => startDeletion({ kind: 'template', record: template })}>Удалить</button>
                    </div>
                  </article>
                )
              })}
            </AdaptiveCards>
          )}
        </>
      )}
      {section !== 'ready' && <ContextHelp path="/workouts" />}
      {libraryExercise && <LibraryExerciseDialog exercise={libraryExercise} onEditState={reportEditState} onClose={() => setLibraryExercise(undefined)} onSaved={(saved) => {
        addCreatedExercise(saved)
        setLibraryExercise(undefined)
        setNotice('Упражнение сохранено.')
      }} />}
      {dialog}
      {deleteActivity && <ConfirmDialog open title="Удалить активность?" danger confirmLabel="Удалить активность" busy={busy}
        error={actionError} onCancel={() => setDeleteActivity(undefined)} onConfirm={() => {
          if (deleteActivity) void perform(async () => {
            await atlasRepository.deleteActivity(deleteActivity.id)
            setDeleteActivity(undefined)
          }, 'Активность удалена.')
        }}>
        <p>{deleteActivity?.name}. Добавленные в шаблоны параметры сохранятся.</p>
      </ConfirmDialog>}
      <ConfirmDialog open={deleting !== undefined}
        title={deleting?.kind === 'template' ? 'Удалить тренировочный шаблон?' : 'Удалить упражнение?'}
        confirmLabel={linked.length ? 'Удалить из библиотеки и шаблонов' : 'Удалить'}
        busy={busy} danger error={deleteError} onCancel={() => setDeleting(undefined)} onConfirm={() => void resolveDeletion()}
        extraActions={linked.length > 0 && deleting?.kind === 'exercise'
          ? <button type="button" className="data-button" disabled={busy || deleting.record.archived} onClick={() => void resolveDeletion(true)}>
            {deleting.record.archived ? 'Уже в архиве' : 'Архивировать упражнение'}
          </button> : undefined}>
        {deleting?.kind === 'template'
          ? <>
            <p>Шаблон «{deleting.record.name}» будет удалён. Упражнения и выполненные тренировки сохранятся.</p>
            {schedule?.planned.some((row) => row.templateId === deleting.record.id && row.status === 'planned') &&
              <Field label="Будущие занятия"><Choices options={{ '': 'Удалить занятия', ...Object.fromEntries(
                (data?.templates ?? []).filter((item) => item.id !== deleting.record.id && canRun(item)).map((item) => [item.id, item.name])) }}
                disabled={busy} value={replacement} onChange={(event) => setReplacement(event.currentTarget.value)} /></Field>}
          </>
          : <p>«{deleting?.record.name}» будет удалено из библиотеки{linked.length ? ' и следующих шаблонов' : ''}.</p>}
        {linked.length > 0 && <ul className="workout-facts">
          {linked.map((template) => <li key={template.id}>{template.name}</li>)}
        </ul>}
      </ConfirmDialog>
    </>
  )
}
