import { presetFields, programGoals, trainingRoles } from '../../domain/programPresets'
import type { PresetField, ProgramGoal, TrainingRole } from '../../domain/programPresets'
import { ProgramPresetPreview } from './ProgramPresetControls'
import type { programPreset } from '../../domain/programPresets'
import type { MemoryChoice } from '../../domain/memory'
import { MemoryPanel, templateMemoryPositions } from '../memory/MemoryPanel'
import { ExercisePlanMatrix, prescriptionMetrics } from './ExercisePlanMatrix'
import { ExerciseDialog } from '../../components/ExerciseDialog'
import { ArrowDown, ArrowUp, Clock3, Dumbbell, Ellipsis, Layers, Plus, SlidersHorizontal } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { atlasRepository, newRecordId } from '../../data/repository'
import { estimateWorkoutDuration, moveWorkoutItem, parseWorkoutDraft, workoutCategories } from '../../domain/workouts'
import type { Exercise, PendingWeight, WorkoutDraft, WorkoutItem, WorkoutTemplate } from '../../domain/workouts'
import { Choices, Field, errorMessage, formNumber, formText } from '../formFields'
import { durationLabel } from './labels'
import { CardioFields, ChecklistFields, readStages } from './WorkoutStagesFields'
import { workoutStages } from '../../domain/workoutStages'
import { catalogById, stageReference } from '../../domain/exerciseCatalog'
import { ExercisePicker } from './ExercisePicker'
import { PrescriptionFields, readPrescription } from './PrescriptionFields'

interface Props {
  initialPositionId?: string | undefined
  template?: WorkoutTemplate
  draft?: WorkoutDraft
  saveDraft?: (draft: WorkoutDraft) => Promise<WorkoutTemplate>
  exercises: Exercise[]
  catalogSelection?: string[]
  onExerciseCreated?: (exercise: Exercise) => void
  onClose: () => void
  onSave: (saved: WorkoutTemplate, close: boolean) => void
  onEditState: (dirty: boolean, busy: boolean) => void
  requestExit: (action: () => void) => void
}

import { methods, methodNames } from '../../domain/trainingMethods'
import type { Method } from '../../domain/trainingMethods'

type TemplatePosition = WorkoutItem | PendingWeight

function readPositionContext(form: FormData) {
  const role = formText(form, 'role') as TrainingRole | ''
  const fields = form.getAll('presetField') as PresetField[]
  return { ...(role ? { role } : {}), ...(fields.length ? { presetFields: fields } : {}) }
}

function applyPositionPreset(item: TemplatePosition, values: ReturnType<typeof programPreset>): TemplatePosition {
  if ('order' in item) return { ...item, prescription: { ...item.prescription, ...values } }
  if (item.prescription.kind !== 'timed') return { ...item, prescription: { ...item.prescription, ...values } }
  const { workSets = item.prescription.workSets, restSeconds = item.prescription.restSeconds } = values
  return { ...item, prescription: { ...item.prescription, workSets, restSeconds } }
}

function splitPositions(positions: TemplatePosition[]) {
  const items: WorkoutItem[] = []
  const pendingWeights: PendingWeight[] = []
  positions.forEach((item, order) => {
    if ('order' in item) pendingWeights.push({ ...item, order })
    else items.push(item)
  })
  return { items, pendingWeights }
}

export function TemplateEditor({ initialPositionId, template, draft, saveDraft, exercises, catalogSelection = [], onExerciseCreated, onClose, onSave, onEditState, requestExit }: Props) {
  const initial = template ?? draft
  const [queue, setQueue] = useState(() => catalogSelection.filter((id) => catalogById.get(id)?.stage === 'strength'))
  const [menu, setMenu] = useState<string>()
  const [name, setName] = useState(initial?.name ?? '')
  const [replacing, setReplacing] = useState<string>()
  const [pickerOpen, setPickerOpen] = useState(false)
  const [created, setCreated] = useState<Exercise[]>([])
  const [creatingBusy, setCreatingBusy] = useState(false)
  const [firstStages] = useState(() => {
    const original = workoutStages(initial?.stages, initial?.warmupSeconds ?? 0)
    const selected = catalogSelection.flatMap((id) => {
      const row = catalogById.get(id)
      return row ? stageReference(row) ?? [] : []
    })
    const checklist = (phase: 'warmup' | 'cooldown') => selected.filter((row) => row.stage === phase)
      .map((reference) => ({ name: reference.name, reference, id: newRecordId(), kind: 'check' as const }))
    return { ...original, warmup: [...original.warmup, ...checklist('warmup')].slice(0, 30),
      cooldown: [...(original.cooldown ?? []), ...checklist('cooldown')].slice(0, 30),
      chosenCardio: selected.find((row) => row.stage === 'cardio') }
  })
  const sourceId = queue[0]
  const catalogExercise = sourceId ? catalogById.get(sourceId) : undefined
  const [method,setMethod] = useState<Method | "">(initial?.defaultMethod ?? "")
  const [goal, setGoal] = useState<ProgramGoal | ''>(initial?.goal ?? '')
  const [items, setItems] = useState<TemplatePosition[]>(() => {
    const positions: TemplatePosition[] = [...(initial?.items ?? [])]
    for (const row of [...(initial?.pendingWeights ?? [])].sort((a, b) => a.order - b.order)) positions.splice(row.order, 0, row)
    return positions
  })
  const [inheritance, setInheritance] = useState<MemoryChoice[]>([])
  const [requestId] = useState(newRecordId)
  const itemsRef = useRef(items)
  const persisted = useRef(template)
  const lock = useRef(false)
  const [itemsDirty, setItemsDirty] = useState(false)
  const [fieldsDirty, setFieldsDirty] = useState(catalogSelection.some((id) => catalogById.get(id)?.stage !== 'strength'))
  const [itemDirty, setItemDirty] = useState(false)
  const initialStages = firstStages
  const templateForm = useRef<HTMLFormElement>(null)
  const [stages, setStages] = useState<ReturnType<typeof workoutStages>>(initialStages)
  function updateStages() {
    setFieldsDirty(true)
    requestAnimationFrame(() => {
      if (!templateForm.current) return
      try { setStages(readStages(new FormData(templateForm.current))) } catch { /* Incomplete input remains in the form. */ }
    })
  }
  const [transition, setTransition] = useState(String(initial?.transitionSeconds ?? 60))
  const [editingId, setEditingId] = useState(initialPositionId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [itemError, setItemError] = useState<string>()
  const itemEditor = useRef<HTMLDivElement>(null)
  const library = new Map([...exercises, ...created].map((exercise) => [exercise.id, exercise]))
  const available = [...library.values()].filter((exercise) => !exercise.archived && !catalogById.has(exercise.id))
  const customExercise = sourceId ? library.get(sourceId) : undefined
  const preparing = catalogExercise ?? customExercise
  const preparingPlan = !catalogExercise || customExercise?.prescription.kind === 'timed'
    ? customExercise?.prescription : undefined
  const dirty = itemsDirty || fieldsDirty || itemDirty || queue.length > 0 || inheritance.length > 0
  useLayoutEffect(() => onEditState(dirty, busy || creatingBusy), [dirty, busy, creatingBusy, onEditState])
  const status = busy ? 'Сохранение' : error || itemError ? 'Ошибка сохранения'
    : dirty ? 'Есть несохранённые изменения' : persisted.current ? 'Сохранено' : undefined
  const editing = items.find((item) => item.id === editingId)
  const duration = estimateWorkoutDuration({
    warmupSeconds: 0,
    transitionSeconds: Math.max(0, Number(transition)), items: splitPositions(items).items,
    stages,
  })

  async function write(operation: () => Promise<WorkoutTemplate>, close: boolean) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError(undefined)
    try {
      const saved = await operation()
      persisted.current = saved
      setItemsDirty(false)
      onSave(saved, close)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (editing || queue.length || lock.current) return
    const form = new FormData(event.currentTarget)
    await write(() => {
      const prepared = readStages(form)
      const stages = prepared.warmup.length || prepared.cardio || prepared.cooldown?.length ? prepared : undefined
      const draft = parseWorkoutDraft({
        goal: goal || undefined, defaultMethod:method || undefined, name: formText(form, 'name'), category: formText(form, 'category'), notes: formText(form, 'notes'),
        warmupSeconds: 0, transitionSeconds: formNumber(form, 'transitionSeconds'),
        ...splitPositions(itemsRef.current), stages,
      })
      const previous = persisted.current
      return saveDraft ? saveDraft(draft) : atlasRepository.saveTemplate(draft, previous?.id, previous, inheritance, requestId)
    }, true)
  }

  function updateItems(next: TemplatePosition[], close = false) {
    if (lock.current || next === itemsRef.current) return
    const unchanged = new Set(next.filter(item => itemsRef.current.includes(item)).map(item => item.id))
    setInheritance(choices => choices.filter(choice => choice.request.positionId && unchanged.has(choice.request.positionId)))
    itemsRef.current = next
    setItems(next)
    setItemsDirty(true)
    const previous = persisted.current
    if (previous) {
      const { items, pendingWeights } = splitPositions(next)
      void write(() => atlasRepository.saveTemplateItems(previous.id, items, previous, pendingWeights), close)
    }
  }

  function makePosition(id: string, exerciseId: string, prescription: WorkoutItem['prescription'], needsWeight: boolean, context: Pick<TemplatePosition, 'role' | 'presetFields'>): TemplatePosition {
    if (needsWeight && 'baseWeight' in prescription) {
      const { baseWeight: _unset, ...plan } = prescription
      return { id, exerciseId, order: 0, ...context, prescription: plan }
    }
    return { id, exerciseId, ...context, prescription }
  }

  function addPosition(exerciseId: string, prescription: WorkoutItem['prescription'], needsWeight = false,
    context?: Pick<TemplatePosition, 'role' | 'presetFields'>) {
    const current = itemsRef.current.find(item => item.id === replacing)
    const row = makePosition(replacing ?? newRecordId(), exerciseId, prescription, needsWeight,
      context ?? (current?.role ? { role: current.role } : {}))
    updateItems(replacing ? itemsRef.current.map((item) => item.id === replacing ? row : item) : [...itemsRef.current, row])
    setReplacing(undefined)
  }

  function openPosition(id: string) {
    setItemError(undefined)
    setEditingId(id)
  }

  function closeItem() {
    setItemDirty(false)
    setItemError(undefined)
    setEditingId(undefined)
  }

  function saveItem(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault()
    if (lock.current) return
    try {
      const form = new FormData(event.currentTarget)
      const prescription = readPrescription(form, true)
      const current = itemsRef.current.find((item) => item.id === id)
      if (!current) return
      const position = makePosition(id, current.exerciseId, prescription, !formText(form, 'baseWeight'), readPositionContext(form))
      updateItems(itemsRef.current.map((item) => item.id === id ? position : item), !!initialPositionId)
      if (!initialPositionId) closeItem()
    } catch (cause) {
      setItemError(errorMessage(cause))
    }
  }

  function saveCatalogItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!sourceId || !preparing || lock.current || (!replacing && itemsRef.current.length >= 100)) return
    try {
      const form = new FormData(event.currentTarget)
      const prescription = readPrescription(form, true)
      addPosition(sourceId, prescription, !prescription.workGoals && !formText(form, 'baseWeight'), readPositionContext(form))
      nextCatalogItem()
    } catch (cause) { setItemError(errorMessage(cause)) }
  }
  function nextCatalogItem() {
    setItemError(undefined)
    setItemDirty(false)
    setQueue((current) => current.slice(1))
    setReplacing(undefined)
  }

  const closePosition = () => {
    const close = initialPositionId ? onClose : closeItem
    if (itemDirty) requestExit(close)
    else close()
  }
  const replacingRole = items.find(item => item.id === replacing)?.role
  const positionDialog = editing && <ExerciseDialog
    title={library.get(editing.exerciseId)?.name ?? catalogById.get(editing.exerciseId)?.name ?? 'Упражнение'}
    scope="Параметры позиции в шаблоне" onClose={() => { if (!busy) closePosition() }}>
    <form key={editing.id} className="atlas-form position-prescription" onInput={() => setItemDirty(true)}
      onChange={() => setItemDirty(true)} onSubmit={(event) => saveItem(event, editing.id)}>
      <fieldset disabled={busy}>
        <PrescriptionFields compact optionalWeight weightUnset={'order' in editing}
          builder={{ goal, ...(editing.role ? { role: editing.role } : {}), fields: editing.presetFields ?? [], onEdit: () => setItemDirty(true) }}
          value={'order' in editing ? { ...editing.prescription, baseWeight: 0 } : editing.prescription} />
        {(itemError || error) && <p className="storage-error" role="alert">{itemError ?? error}</p>}
        <div className="data-actions">
          <button className="data-button data-button-accent">Применить параметры</button>
          <button className="data-button" type="button" onClick={closePosition}>Отмена</button>
        </div>
      </fieldset>
    </form>
  </ExerciseDialog>
  if (initialPositionId) return positionDialog || null

  return (
    <section className="surface calendar-panel workout-editor" aria-labelledby="template-editor">
      <h2 id="template-editor">{template ? 'Редактировать шаблон' : 'Новый шаблон'}</h2>
      {pickerOpen && <ExercisePicker exercises={available} limit={replacing ? 1 : 100 - items.length}
        close={() => { if (!creatingBusy) { setItemDirty(false); setPickerOpen(false); setReplacing(undefined) } }}
        choose={(ids) => {
          setPickerOpen(false)
          setQueue(ids)
          requestAnimationFrame(() => itemEditor.current?.focus())
        }}
        create={(exercise, selected) => {
          setCreated((old) => [...old, exercise])
          onExerciseCreated?.(exercise)
          setCreatingBusy(false)
          setItemDirty(false)
          setPickerOpen(false)
          addPosition(exercise.id, exercise.prescription)
          setQueue(selected)
        }}
        onEditState={(dirty, saving) => { setItemDirty(dirty); setCreatingBusy(saving) }} />}
      {preparing && <div className="workout-item-editor" ref={itemEditor} tabIndex={-1}>
        <h3>Параметры в шаблоне · {preparing.name}</h3>
        <form key={sourceId} className="atlas-form" onChange={() => setItemDirty(true)} onSubmit={saveCatalogItem}>
          <fieldset disabled={busy}>
            <PrescriptionFields compact optionalWeight initialMethod={method}
              builder={{ goal, ...(replacingRole ? { role: replacingRole } : {}), fields: catalogExercise && !method && !preparingPlan ? presetFields : [],
                onEdit: () => setItemDirty(true) }}
              {...(catalogExercise ? { source: catalogExercise, fixed: true } : {})}
              {...(preparingPlan ? { value: preparingPlan } : {})} />
            {itemError && <p className="storage-error" role="alert">{itemError}</p>}
            <div className="data-actions">
              <button className="data-button data-button-accent">Добавить в программу</button>
              <button type="button" className="data-button" onClick={() => itemDirty ? requestExit(nextCatalogItem) : nextCatalogItem()}>Пропустить</button>
            </div>
          </fieldset>
        </form>
      </div>}
      <form hidden={!!preparing || !!editing} ref={templateForm} className="atlas-form" onSubmit={(event) => void submit(event)}>
        <fieldset disabled={busy || !!preparing}>
          <header className="template-overview day-cover">
            <div aria-hidden className="day-art"/>
            <h3>{name.trim() || 'Состав программы'}</h3>
            <div className="program-totals">
              <div><b>{items.length}</b> <span><Dumbbell size={15}/>упр.</span></div>
              <div><b>{duration.workSets}</b> <span><Layers size={15}/>раб. подх.</span></div>
              <div><b>{durationLabel(duration.minSeconds,duration.maxSeconds).replace(' мин','').replace('≈ ','≈')}</b> <span><Clock3 size={15}/>мин</span></div>
            </div>
          </header>
          <details className="template-settings" open={!initial || undefined} onInvalidCapture={event=>{event.currentTarget.open=true}}><summary><SlidersHorizontal size={17}/>Параметры программы</summary><div className="atlas-fields" onChange={() => setFieldsDirty(true)}>
            <Field label="Название шаблона"><input name="name" maxLength={120} value={name} onChange={event=>setName(event.currentTarget.value)} required /></Field>
            <Field label="Цель программы"><Choices name="goal" value={goal} options={{ '': 'Без цели', ...programGoals }}
              onChange={event => setGoal(event.currentTarget.value as ProgramGoal | '')} /></Field>
            <Field label="Категория"><Choices name="category" options={workoutCategories} defaultValue={initial?.category ?? 'upper'} /></Field>
            <Field label="Переход между упражнениями, с"><input name="transitionSeconds" type="number" min={0} max={3600} required value={transition}
              onChange={(event) => setTransition(event.currentTarget.value)} /></Field>
          </div>
          <details className="cycle-notes" onChange={() => setFieldsDirty(true)}>
            <summary>Заметки к шаблону</summary><Field label="Заметки к шаблону"><textarea name="notes" rows={2} maxLength={4000} defaultValue={initial?.notes} /></Field>
          </details></details>
          <div className="template-stages">
            <ChecklistFields phase="warmup" initial={initialStages.warmup} onChange={updateStages} />
            <section className="workout-stage strength-stage">
              <h3>II. Силовая тренировка</h3>
              <details><summary>Метод для программы</summary><Field label="Метод новых упражнений"><Choices value={method} options={{'':'Индивидуально',...methodNames}}
                onChange={e=>{setFieldsDirty(true);setMethod(e.currentTarget.value as Method | '')}} /></Field>
                {method && <><p>{methods[method].reps} повторений · {methods[method].rest} отдыха</p>
                  {items.length > 0 && <button className="data-button" type="button" onClick={()=>{
                    const preset=methods[method]
                    updateItems(items.map(item=>'order' in item || item.prescription.kind === 'timed' || item.prescription.workGoals ? item : {...item,presetFields:[],prescription:{...item.prescription,method,tempo:preset.tempo,secondsPerRep:3,
                      minReps:preset.minReps,maxReps:preset.maxReps,workSets:preset.workSets,restSeconds:preset.restSeconds,rir:preset.targetRir}}))
                  }}>Применить к силовым упражнениям шаблона</button>}</>}
              </details>
              <button className="data-button workout-add" type="button" disabled={items.length >= 100}
                onClick={() => setPickerOpen(true)} ><Plus size={18}/>Добавить упражнение</button>
              {items.length >= 100 && <p className="data-description">В шаблоне достигнут предел в 100 упражнений.</p>}
              {goal && <ProgramPresetPreview goal={goal} rows={items.map(item => ({
                item, name: library.get(item.exerciseId)?.name ?? catalogById.get(item.exerciseId)?.name ?? 'Упражнение',
                selectedMemory: inheritance.some(choice => choice.request.positionId === item.id),
              }))} edit={openPosition} apply={rows => updateItems(items.map(item => {
                const values = rows.get(item.id)
                return values ? applyPositionPreset(item, values) : item
              }))} />}
              {!saveDraft && <MemoryPanel positions={templateMemoryPositions([{
                id: template?.id ?? requestId, name: initial?.name ?? 'Новая программа', category: 'upper', notes: '',
                warmupSeconds: 0, transitionSeconds: 0, ...splitPositions(items),
              }], Object.fromEntries(items.map(item => [item.exerciseId, library.get(item.exerciseId)?.name ??
                catalogById.get(item.exerciseId)?.name ?? 'Упражнение'])))} choices={inheritance} onChange={setInheritance} />}
              {items.length > 0 && <ol className="workout-order">
                {items.map((item, index) => {
                  const exercise = library.get(item.exerciseId)
                  return (
                    <li key={item.id} className="workout-order-item">
                      <div>
                        <ExercisePlanMatrix name={`${index + 1}. ${exercise?.name ?? catalogById.get(item.exerciseId)?.name ?? 'Упражнение удалено'}`}
                          shortUnits editLabel="Параметры" metrics={'order' in item ? prescriptionMetrics({ ...item.prescription, baseWeight: 0 }, true) : prescriptionMetrics(item.prescription)}
                          onEdit={() => openPosition(item.id)} />
                        {item.role && <p className="data-description template-position-role">{trainingRoles[item.role]}</p>}
                        {exercise?.archived && <p className="data-description">В архиве</p>}
                      </div>
                      <button type="button" className="position-more" aria-label={'Действия с упражнением ' + (index+1)}
                        aria-expanded={menu === item.id} onClick={()=>setMenu(menu === item.id ? undefined : item.id)}>
                        <Ellipsis size={22} />
                      </button>
                      {menu === item.id && <div className="data-actions template-position-actions">
                        <button type="button" className="data-button workout-arrow" disabled={index === 0}
                          aria-label={`Переместить вверх: ${index + 1}`}
                          onClick={() => updateItems(moveWorkoutItem(itemsRef.current, index, -1))}>
                          <ArrowUp size={16} aria-hidden="true" />
                        </button>
                        <button type="button" className="data-button workout-arrow" disabled={index === items.length - 1}
                          aria-label={`Переместить вниз: ${index + 1}`}
                          onClick={() => updateItems(moveWorkoutItem(itemsRef.current, index, 1))}>
                          <ArrowDown size={16} aria-hidden="true" />
                        </button>
                        <button type="button" className="data-button" onClick={() => {
                          setMenu(undefined)
                          setReplacing(item.id)
                          setPickerOpen(true)
                        }}>Заменить</button>
                        <button type="button" className="data-button" onClick={() => updateItems(itemsRef.current.filter((entry) => entry.id !== item.id))}>Убрать</button>
                      </div>}
                    </li>
                  )
                })}
              </ol>}
            </section>
            <CardioFields initial={initialStages.cardio} selected={initialStages.chosenCardio} onChange={updateStages} />
            <ChecklistFields phase="cooldown" initial={initialStages.cooldown} onChange={updateStages} />

            <div className="data-actions">
              <button className="data-button data-button-accent" disabled={editing !== undefined}>Сохранить шаблон</button>
              <button className="data-button" type="button" onClick={onClose}>Отмена</button>
            </div>
          </div>
        </fieldset>
        {status && <p className="data-feedback" role="status">{status}</p>}
        {error && <p className="storage-error" role="alert">{error}</p>}
      </form>

      {positionDialog}
    </section>
  )
}
