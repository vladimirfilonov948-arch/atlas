import { ClipboardCheck, ListOrdered, NotebookPen, BookOpen } from 'lucide-react'
import { ExerciseOrder, SetDetails, WorkoutTool } from './WorkoutTools'
import { SetDial, WarmupIcon } from './SetDial'
import { PassportLink } from '../passport/PassportLink'
import { ContextHelp } from '../wellness/ContextHelp'
import { trainingRoles } from '../../domain/programPresets'
import type { MemoryChoice } from '../../domain/memory'
import { StepCounter } from '../../components/StepCounter'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { SessionSetCard } from './SessionSetCard'
import type { WellnessSettings, feelings } from '../../domain/wellness'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, ChevronRight, Minus, Pause, Pencil, Plus, Shrink, SlidersHorizontal, Timer, Play, Check, Target } from 'lucide-react'
import { newRecordId } from '../../data/repository'
import { confirmActual } from '../../domain/sessionValidation'
import {
  draftFromActual, updateExercise, pauseSession, remainingRest, resumeSession, sessionDuration, sessionStats,
  startRest, updateSet,
} from '../../domain/sessions'
import type { SessionSet, SessionExercise, SetDraft, WorkoutSession } from '../../domain/sessions'
import { advancePhase, cardioTime, enterPhase, presentPhases, phases } from '../../domain/workoutStages'
import type { GuidedFlow } from '../../domain/workoutStages'
import { Field, errorMessage } from '../formFields'
import { actualLabel, timeLabel, weightLabel, workoutClock } from './sessionLabels'
import { LiveSessionTools } from './LiveSessionTools'
import { changeStageLength, draftWeight, followSetWeight, withStarterWeight, withWorkingWeight } from '../../domain/sessionChanges'
import { methodNames } from '../../domain/trainingMethods'
import { muscles, weightUnits } from '../../domain/workouts'
import type { Exercise } from '../../domain/workouts'
import { SessionRest } from './SessionRest'
import { SessionPlanForm } from './SessionPlanForm'
import { ProgressionPreview } from './ProgressionPreview'

function stepWeight(input: string, delta: number) {
  const value = Number(input.trim().replace(',', '.'))
  if (!Number.isFinite(value) || !input.trim()) return input
  return String(Math.max(0, Math.min(2000, Math.round((value + delta) * 1000) / 1000)))
}

const pending = (exercise: SessionExercise) => exercise.skipped ? [] : exercise.sets.filter((set) => set.status === 'pending')

interface Props {
  session: WorkoutSession & { flow: GuidedFlow }
  committed: WorkoutSession
  now: number
  busy: boolean
  error: string | undefined
  retry: () => Promise<void>
  change: (update: (session: WorkoutSession) => WorkoutSession, choice?: MemoryChoice) => void
  onFinish: () => void
  renderSet:(exercise:SessionExercise,set:SessionSet)=>ReactNode
  onCancel: () => void
  onDraftDirty: (dirty: boolean) => void
  library: Exercise[]
  suggestGentle?: boolean | undefined
  wellness?: WellnessSettings | undefined
  feeling?: keyof typeof feelings | undefined
}

function Progress({ value, max, label }: { value: number; max: number; label: string }) {
  return <progress className="guide-progress" aria-label={label} max={Math.max(1, max)} value={Math.min(value, max)} />
}

export function GuidedWorkout({ session, committed, now, busy, error, retry, change, onFinish, onCancel, renderSet, library, suggestGentle, wellness, feeling, onDraftDirty }: Props) {
  const { flow } = session
  const [positionEditor, setPositionEditor] = useState<string>()
  const [onlyReps, setOnlyReps] = useState(false)
  const [positionDirty, setPositionDirty] = useState(false)
  const positionDialog = useRef<HTMLDialogElement>(null)
  const positionTitle = useId()
  const [addedWarmup, setAddedWarmup] = useState<string>()
  useLayoutEffect(() => {
    const dialog = positionDialog.current
    if (positionEditor && dialog && !dialog.open) dialog.showModal()
    if (!positionEditor && dialog?.open) dialog.close()
  }, [positionEditor])
  function closePosition() {
    setPositionDirty(false)
    setPositionEditor(undefined)
  }
  const [removeFact, setRemoveFact] = useState<{ exerciseId: string; setId: string }>()
  const [inspect,setInspect] = useState<string>()
  const [weightEditor,setWeightEditor] = useState<{id:string;raw:string;single:boolean}>()
  const weightTrigger = useRef<HTMLButtonElement>(null)
  const restoreWeightFocus = useRef(false)
  useLayoutEffect(() => {
    if (weightEditor || busy || !restoreWeightFocus.current) return
    restoreWeightFocus.current = false
    if (document.activeElement === document.body) weightTrigger.current?.focus()
  }, [busy, weightEditor])
  function closeWeightEditor() {
    restoreWeightFocus.current = true
    setWeightEditor(undefined)
  }
  const [counts, setCounts] = useState(false)
  const [other, setOther] = useState<string>()
  const [restEditing, setRestEditing] = useState(false)
  const [entryError, setEntryError] = useState<string>()
  const [pastId, setPastId] = useState<string>()
  const [stageEditor, setStageEditor] = useState<string>()
  const elapsed = sessionDuration(session, now)
  const paused = session.pausedAt !== null
  const blocked = busy || !!error || session.endedAt !== null
  const phasesPresent = presentPhases(flow.plan, session.exercises.length > 0 || flow.phase === 'strength')
  const nextPhase = phasesPresent[phasesPresent.indexOf(flow.phase) + 1]
  const stage = Math.max(0, phasesPresent.indexOf(flow.phase)) + 1
  const current = session.exercises.find((item) => pending(item).some((set) => set.id === flow.setRun?.id)) ??
    session.exercises.find((item) => item.id === (flow.review ?? session.selectedId))
  const instructions = current && library.find(item => item.id === current.exerciseId)?.notes.trim()
  const set = current && (pending(current).find((entry) => entry.id === flow.setRun?.id) ?? pending(current)[0])
  const run = set && flow.setRun?.id === set.id ? flow.setRun : undefined
  const index = current ? session.exercises.indexOf(current) : -1
  const [correction, setCorrection] = useState<{ id: string; draft: SetDraft; error?: string }>()
  const completed = session.exercises.flatMap(exercise => exercise.sets
    .filter(row => row.status === 'done' && row.actual)
    .map(row => ({ exercise, row })))
  const editing = completed.find(item => item.row.id === correction?.id)
  const past = committed.exercises.find(item => item.id === pastId)
  const [discard, setDiscard] = useState<{ action: () => void }>()
  const [correctionDirty, setCorrectionDirty] = useState(false)
  const weightDirty = weightEditor?.id === set?.id && weightEditor !== undefined &&
    (weightEditor.raw !== (set?.draft.weight || String(set?.target.weight ?? '')) || weightEditor.single !== !!set?.draft.onlyThisSet)
  const [pickerDirty, setPickerDirty] = useState(false)
  useEffect(() => { onDraftDirty(correctionDirty || weightDirty || positionDirty || pickerDirty || restEditing) }, [onDraftDirty, correctionDirty, weightDirty, positionDirty, pickerDirty, restEditing])
  useEffect(() => () => onDraftDirty(false), [onDraftDirty])
  const exerciseKey = (paused ? 'paused:' : '') + flow.phase + ':' + (flow.transition ?? '') + ':' + (current?.id ?? '')
  const panelKey = exerciseKey + ':' + (set?.id ?? '')
  useEffect(() => setCounts(false), [exerciseKey])
  useEffect(() => { setStageEditor(undefined); setPastId(undefined) }, [exerciseKey])
  useEffect(() => {
    setInspect(undefined)
    setWeightEditor(undefined)
    setOther(undefined)
    setRestEditing(false)
    setCorrection(undefined)
    setCorrectionDirty(false)
    setEntryError(undefined)
  }, [panelKey])
  function switchPanel(action: () => void) {
    if (correctionDirty || weightDirty || positionDirty) setDiscard({ action })
    else action()
  }
  const editorRoot = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (editing) editorRoot.current?.focus()
  }, [editing?.row.id])
  function closeCorrection() {
    setCorrection(undefined)
    setCorrectionDirty(false)
    if (opener.current?.isConnected) opener.current.focus()
  }
  function inspectSet(row: SessionSet) {
    const openedFrom = document.activeElement
    switchPanel(() => showSet(row, openedFrom))
  }
  function showSet(row: SessionSet, openedFrom: Element | null) {
    opener.current = openedFrom instanceof HTMLElement ? openedFrom : null
    setWeightEditor(undefined)
    setCorrectionDirty(false)
    setCounts(false)
    if (!row.actual || row.status !== 'done') {
      setCorrection(undefined)
      setInspect(inspect === row.id ? undefined : row.id)
      return
    }
    setInspect(undefined)
    setCorrection(correction?.id === row.id ? undefined : { id: row.id, draft: draftFromActual(row.actual) })
  }
  const inspecting = !!inspect && current?.sets.some(s=>s.id===inspect)
  const resting = session.rest && (remainingRest(session.rest, now) > 0 || restEditing) && set && !run
  const next = session.exercises.find((item, i) => i > index && pending(item).length) ??
    session.exercises.find((item, i) => i < index && pending(item).length)
    ?? session.exercises.find((item) => pending(item).length)
  const setWeight = set && (set.draft.weight || (set.target.weight === undefined ? '' : String(set.target.weight)))
  useEffect(() => {
    if (!addedWarmup || busy) return
    setAddedWarmup(undefined)
    if (!error && addedWarmup === set?.id && current && 'unit' in current.adjusted) {
      setWeightEditor({ id: addedWarmup, raw: setWeight ?? '', single: false })
    }
  }, [addedWarmup, busy, current, error, set?.id, setWeight])
  const workoutStats = sessionStats(session)
  function adjustWeight(raw: string) {
    if (!current || !set) return
    const weight = draftWeight(raw)
    change((latest) => updateExercise(latest, current.id, (entry) => {
      const source = entry.sets.find((row) => row.id === set.id)
      if (!source || source.status !== 'pending') return entry
      const single = source.draft.onlyThisSet ?? !!entry.adjusted.workGoals
      const next = weight !== undefined && source.kind === 'work' && !single
        ? withWorkingWeight(entry, weight) : entry
      return { ...next, sets: next.sets.map((row) => row.id === set.id ? { ...row, draft: { ...row.draft, weight: raw } } : row) }
    }))
  }
  const savedExercise = committed.exercises.find(({ id }) => id === current?.id)
  const exerciseFacts = (exercise: SessionExercise) => <div className="live-facts">{exercise.sets.filter(row => row.status === 'done' && row.actual).map((row) =>
    <button type="button" className="fact-row" data-kind={row.kind} key={row.id}
      aria-expanded={correction?.id === row.id} onClick={() => inspectSet(row)}>
      <span>{row.kind === 'warmup' ? 'Разминка' : 'Подход'} {exercise.sets.filter(({ kind }) => kind === row.kind).indexOf(row) + 1}</span>
      <strong>{actualLabel(exercise.adjusted, row.actual!)}</strong>
    </button>)}</div>
  const factActions = current?.sets.some(row => row.status === 'done') ? exerciseFacts(current) : undefined
  const preview = savedExercise && <ProgressionPreview simple key={savedExercise.id} session={committed} exercise={savedExercise} factActions={factActions} />
  const weightNumber = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 })

  function updateFlow(update: (current: GuidedFlow, active: number) => GuidedFlow) {
    change((latest) => latest.flow && latest.endedAt === null && latest.pausedAt === null
      ? { ...latest, flow: update(latest.flow, sessionDuration(latest, Date.now())) } : latest)
  }

  function nextStage() {
    if (nextPhase) updateFlow((entry, active) => enterPhase(advancePhase(entry, nextPhase, active), active))
    else onFinish()
  }

  useEffect(() => {
    if (blocked || paused) return
    if (flow.transition) { updateFlow(enterPhase); return }
    if (flow.phase === 'cardio' && flow.cardioAt !== undefined && flow.plan.cardio &&
      cardioTime(flow, elapsed) >= flow.plan.cardio.seconds * 1000) {
      change(latest => {
        const currentFlow = latest.flow
        if (!currentFlow?.plan.cardio || currentFlow.phase !== 'cardio' || currentFlow.cardioAt === undefined) return latest
        const duration = currentFlow.plan.cardio.seconds * 1000
        const active = sessionDuration(latest, Date.now())
        const { cardioAt: _at, ...rest } = currentFlow
        const stopped = { ...rest, cardioMs: duration }
        return { ...latest, flow: nextPhase ? enterPhase(advancePhase(stopped, nextPhase, active), active) : stopped }
      })
    } else if (flow.phase === 'cardio' && !nextPhase && flow.cardioAt === undefined && flow.plan.cardio &&
      flow.cardioMs >= flow.plan.cardio.seconds * 1000) onFinish()
  }, [blocked, paused, flow, elapsed, change, nextPhase, onFinish])

  const durationControl = (phase: 'cardio' | 'warmup' | 'cooldown', seconds: number, item?: string, prominent = false) => {
    const key = item ?? phase
    const caption = phase === 'cardio' ? 'Длительность кардио' : phase === 'warmup' ? 'Длительность разминки' : 'Длительность заминки'
    return stageEditor === key ? <form className="data-actions stage-duration-form" onSubmit={event => {
      event.preventDefault()
      const value = Number(new FormData(event.currentTarget).get('duration'))
      if (!Number.isInteger(value) || value < 1 || value > (phase === 'cardio' ? 36000 : 3600)) return
      change(latest => changeStageLength(latest, phase, value, newRecordId(), item))
      setStageEditor(undefined)
    }}><Field label={caption + ', с'}><input autoFocus type="number" name="duration" min={1}
      max={phase === 'cardio' ? 36000 : 3600} required defaultValue={seconds} /></Field>
      <button className="data-button">Сохранить</button><button type="button" className="data-button" onClick={() => setStageEditor(undefined)}>Отмена</button>
    </form> : <button type="button" className={'data-button stage-duration' + (prominent ? ' stage-duration-primary' : '')}
      aria-label={`${caption} · ${timeLabel(seconds * 1000)}`} onClick={() => setStageEditor(key)}>
      {phase === 'cardio' && !prominent ? 'Цель · ' : ''}{timeLabel(seconds * 1000)}</button>
  }

  function updateDraft(patch: Partial<SetDraft>) {
    if (!current || !set) return
    change((latest) => updateSet(latest, current.id, set.id, (entry) =>
      entry.status === 'pending' ? { ...entry, draft: { ...entry.draft, ...patch } } : entry))
  }

  function recordSet(result: { reps: string } | { seconds: string }) {
    if (!current || !set || !run || blocked || paused) return
    try {
      const draft = { ...set.draft, weight: setWeight || '', ...result }
      const actual = confirmActual(current.adjusted, draft)
      change((latest) => {
        if (!latest.flow || latest.flow.setRun?.id !== set.id || latest.pausedAt !== null || latest.endedAt !== null) return latest
        const exercise = latest.exercises.find((item) => item.id === current.id)
        if (!exercise || !pending(exercise).some((entry) => entry.id === set.id)) return latest
        const at = Date.now()
        const { setRun: _run, ...updatedFlow } = latest.flow
        const last = pending(exercise).length === 1
        const adjusted = updateExercise(latest, current.id, (entry) => followSetWeight(entry, set, actual.weight))
        const updated = updateSet(adjusted, current.id, set.id, (entry) => ({ ...entry, actual, draft, status: 'done', endedAt: at }))
        const active = sessionDuration(latest, at)
        return { ...updated, flow: last ? { ...updatedFlow, review: exercise.id,
          exerciseTimes: { ...updatedFlow.exerciseTimes, [exercise.id]: Math.max(0, active - updatedFlow.exerciseAt) } } : updatedFlow,
          rest: !last && current.adjusted.restSeconds
          ? startRest(current.adjusted.restSeconds, at, set.id) : null }
      })
      setOther(undefined)
      setEntryError(undefined)
    } catch (cause) {
      setEntryError(errorMessage(cause))
    }
  }

  function main(label: string, action: () => void) {
    return <div className="guide-primary"><button type="button" className="data-button data-button-accent"
      disabled={blocked || paused} onClick={() => switchPanel(action)}>{label === 'Начать подход' ? <Play size={18} fill="currentColor" aria-hidden /> :
        label === 'Закончить подход' ? <Check size={20} aria-hidden /> : null}
        {label}{!label.endsWith('подход') && <ArrowRight size={18} aria-hidden="true" />}</button></div>
  }

  const adjustingSets = counts && !flow.review && run?.elapsed === undefined
  const sessionTools = !paused && (<LiveSessionTools key={flow.phase} onPickerDirty={setPickerDirty} onWarmupAdded={setAddedWarmup} counts={!!adjustingSets} session={session} current={current} set={set} library={library} now={now} change={change}
      onInspect={id => switchPanel(() => setPastId(id))} onCancel={onCancel} suggestGentle={suggestGentle} settings={wellness} feeling={feeling} blocked={blocked || correctionDirty || weightDirty} />)
  const editedPosition = session.exercises.find(({ id }) => id === positionEditor)
  const requestPosition = (quick = false) => current && switchPanel(() => {
    setOnlyReps(quick)
    setPositionEditor(current.id)
  })
  let content: ReactNode
  let foldouts: ReactNode
  if (paused) {
    content = <><h2>Тренировка на паузе</h2><div className="pause-clock"><SetDial paused /><strong data-long={elapsed >= 3600000}>{workoutClock(elapsed)}</strong><small>Активное время</small></div>
      {current && flow.phase === 'strength' && <p className="pause-exercise">{current.name}</p>}
      <div className="guide-primary"><button type="button" className="data-button data-button-accent" disabled={blocked}
        onClick={() => change((latest) => resumeSession(latest, Date.now()))}><Play size={18} fill="currentColor" aria-hidden />Продолжить тренировку</button></div></>
  } else if (past) {
    content = <><header className="guide-exercise-heading"><h2>{past.name}</h2>
      {past.role && <small className="assistant-exercise-role">{trainingRoles[past.role]}</small>}</header>
      <ProgressionPreview simple session={committed} exercise={past} factActions={exerciseFacts(past)} />
      {main('Вернуться к текущему упражнению', () => setPastId(undefined))}</>
  } else if (flow.phase === 'warmup' || flow.phase === 'cooldown') {
    const warmup = flow.phase === 'warmup'
    const checklist = warmup ? flow.plan.warmup : flow.plan.cooldown ?? []
    const complete = nextStage
    content = <><div className="phase-icon" aria-hidden>{warmup ? <WarmupIcon size={56} /> : <Check size={44} />}</div><h2>{phases[flow.phase]}</h2>
      <ul className="guide-checklist">{checklist.map((item) => {
        const done = flow.warmupDone.includes(item.id)
        const clock = flow.warmupRun?.id === item.id ? Math.max(0, (item.amount ?? 0) * 1000 - elapsed + flow.warmupRun.at) : undefined
        return <li key={item.id} className="guide-stage-item"><button className="data-button" type="button" disabled={blocked}
          aria-pressed={done} onClick={() => updateFlow((entry, active) => {
            if (!done && item.kind === 'timer' && clock === undefined) return { ...entry, warmupRun: { id: item.id, at: active } }
            const { warmupRun, ...rest } = entry
            return { ...rest, ...(warmupRun?.id !== item.id && warmupRun ? { warmupRun } : {}),
              warmupDone: done ? entry.warmupDone.filter((id) => id !== item.id) : [...entry.warmupDone, item.id] }
          })}><span aria-hidden="true">{done ? '✓' : '○'}</span><span>{item.name}</span>
          {item.kind === 'reps' && <strong>{item.amount} повт.</strong>}
          {item.kind === 'timer' && (warmup || done || clock !== undefined) && <strong>{done ? 'Готово' : clock === undefined ? timeLabel((item.amount ?? 0) * 1000)
            : clock === 0 ? 'Отметить' : timeLabel(clock)}</strong>}</button>
          {!warmup && !done && clock === undefined && item.kind === 'timer' && item.amount && durationControl('cooldown', item.amount, item.id)}
        </li>
      })}</ul>
      {warmup && checklist.length > 1 && <p>Выполнено {checklist.filter((item) => flow.warmupDone.includes(item.id)).length} из {checklist.length}</p>}
      {main(warmup ? 'Закончить разминку' : 'Завершить тренировку', complete)}
      <button type="button" className="data-button" disabled={blocked} onClick={complete}>{warmup ? 'Пропустить разминку' : 'Пропустить заминку'}</button>
    </>
  } else if (flow.phase === 'cardio' && flow.plan.cardio) {
    const cardio = flow.plan.cardio
    const time = cardioTime(flow, elapsed)
    const started = flow.cardioAt !== undefined
    const complete = nextStage
    content = <><h2>Кардио</h2>
      {durationControl('cardio', cardio.seconds, undefined, !started && !time)}
      {(started || time > 0) && <div className="guide-approach"><div className="guide-hero">
        <SetDial rest={1 - time / Math.max(1, cardio.seconds * 1000)} />
        <strong>{timeLabel(Math.max(0, cardio.seconds * 1000 - time))}</strong><span>{cardio.name}</span>
      </div></div>}
      <Progress value={time} max={cardio.seconds * 1000} label="Прогресс кардио" />
      {main(started || time ? 'Закончить кардио' : 'Начать кардио', started || time ? complete
        : () => updateFlow((entry, active) => ({ ...entry, cardioAt: active })))}
      {started || time ? <button className="data-button" type="button" disabled={blocked} onClick={() => updateFlow((entry, active) => {
        const { cardioAt, ...rest } = entry
        return cardioAt === undefined ? { ...rest, cardioAt: active } : { ...rest, cardioMs: cardioTime(entry, active) }
      })}>{started ? 'Пауза кардио' : 'Продолжить кардио'}</button>
        : <button className="data-button" type="button" disabled={blocked} onClick={complete}>Пропустить кардио</button>}
    </>
  } else if (!current) {
    content = <><h2>Силовая тренировка</h2>
      {(nextPhase || session.exercises.length > 0) && main(nextPhase === 'cardio' ? 'К кардио' : nextPhase === 'cooldown' ? 'К заминке' : 'Завершить тренировку', nextStage)}</>
  } else if (flow.review || !set) {
    content = <><header className="guide-exercise-heading"><h2>{current.name}</h2>
      {current.role && <small className="assistant-exercise-role">{trainingRoles[current.role]}</small>}</header>{preview}
      {next ? main('Следующее упражнение · ' + next.name, () => change((latest) => {
        if (!latest.flow || (latest.flow.review ?? latest.selectedId) !== current.id ||
          latest.exercises.find(item => item.id === current.id)?.sets.some(row => row.status === 'pending')) return latest
        const { review: _review, ...prior } = latest.flow
        return { ...latest, selectedId: next.id, rest: null, flow: { ...prior, exerciseAt: sessionDuration(latest, Date.now()) } }
      })) : nextPhase ? main(nextPhase === 'cardio' ? 'К кардио' : 'К заминке', nextStage)
        : main('Завершить тренировку', onFinish)}</>
  } else {
    const { goalReps, seconds: targetSeconds, ...plan } = set.target
    const seconds = run ? (run.elapsed ?? Math.max(0, elapsed - run.at)) / 1000 : 0
    const ended = run?.elapsed !== undefined
    const tempo = 'tempo' in current.adjusted ? current.adjusted.tempo : undefined
    const repGoal = goalReps ?? plan.minReps
    const firstChoice = Math.max(1, Math.min(9998, (repGoal ?? 1) - 1))
    const repChoices = [firstChoice, firstChoice + 1, firstChoice + 2]
    const setTimeGoal = (value: number) => change(latest => {
      if (latest.flow?.setRun || latest.pausedAt !== null) return latest
      return updateSet(latest, current.id, set.id, row => row.status === 'pending' && row.target.seconds !== undefined
        ? { ...row, target: { ...row.target, seconds: value } } : row)
    })
    const goal = repGoal !== undefined ? (set.kind === 'work' && !run && !current.starterPositionId
      ? <button className="ready-rep-goal" type="button" disabled={blocked} onClick={() => requestPosition(true)} aria-haspopup="dialog">
        <Target size={18} aria-hidden /><strong>{repGoal} повторений</strong><Pencil size={14} aria-hidden /></button>
      : <p className="ready-rep-goal"><Target size={18} aria-hidden /><strong>{repGoal} повторений</strong></p>)
      : targetSeconds !== undefined && <StepCounter key={set.id} label="Цель по времени" value={targetSeconds}
      unit="с" min={1} max={3600} disabled={blocked} {...(!run ? { exact: setTimeGoal } : {})} exactOnly />
    const sameKind = current.sets.filter((entry) => entry.kind === set.kind)
    const setIndex = sameKind.indexOf(set) + 1
    const weighted = 'unit' in current.adjusted
    const warmupSet = set.kind === 'warmup'
    const needsStarterWeight = !!current.starterPositionId && set.kind === 'work'
    const needsWarmupWeight = weighted && set.kind === 'warmup' && draftWeight(setWeight ?? '') === undefined
    const recoverWeight = needsWarmupWeight && !!entryError
    const editor = weightEditor?.id === set.id ? weightEditor : undefined
    const openWeight = () => switchPanel(() => {
      setInspect(undefined)
      setCorrection(undefined)
      setCounts(false)
      setWeightEditor({ id: set.id, raw: setWeight ?? '', single: set.draft.onlyThisSet ?? !!current.adjusted.workGoals })
    })
    const weightField = weighted && editor && <form className="weight-editor" onSubmit={event=>{
      event.preventDefault()
      const weight=draftWeight(editor.raw)
      if(weight===undefined || weight>2000) return
      change(latest=>updateExercise(latest,current.id,entry=>{
        const row=entry.sets.find(s=>s.id===set.id)
        if(!row || row.status!=='pending')return entry
        const adjusted = entry.starterPositionId && row.kind === 'work' ? withStarterWeight(entry, weight)
          : row.kind === 'work' && !editor.single ? withWorkingWeight(entry, weight) : entry
        return {...adjusted,sets:adjusted.sets.map(s=>s.id===row.id?{...s,draft:{...s.draft,weight:String(weight),onlyThisSet:editor.single}}:s)}
      }))
      if (recoverWeight) setEntryError(undefined)
      closeWeightEditor()
    }}>
      {run && <strong className="load-time"><Timer size={15} aria-hidden />{timeLabel(seconds * 1000)}</strong>}
      <div className="adjust-load">
      {([-1, 1] as const).map(sign => <button key={sign} type="button" className="data-button" aria-label={sign === 1 ? 'Добавить вес' : 'Снизить вес'}
        onClick={() => setWeightEditor({ ...editor, raw: stepWeight(editor.raw || '0', sign * ('weightStep' in current.adjusted ? current.adjusted.weightStep : 1)) })}>
        {sign === 1 ? <Plus size={20} /> : <Minus size={20} />}</button>)}
      <Field label={(needsStarterWeight ? 'Стартовый вес · ' : !run && !resting ? 'Рабочий вес · ' : 'Фактический вес · ') + weightLabel(current.adjusted)}><input autoFocus inputMode="decimal" onFocus={event => event.currentTarget.select()} required pattern="[0-9]+([.,][0-9]{1,3})?" value={editor.raw}
        onChange={event=>setWeightEditor({...editor,raw:event.currentTarget.value})} /></Field></div>
      {set.kind==='work' && !needsStarterWeight && <label><input type="checkbox" checked={editor.single} onChange={event=>setWeightEditor({...editor,single:event.currentTarget.checked})}/> Только для этого подхода</label>}
      <div className="data-actions"><button className="data-button" disabled={blocked || draftWeight(editor.raw)===undefined || Number(editor.raw.replace(',','.'))>2000}>Сохранить вес</button>
      <button type="button" className="data-button" onClick={closeWeightEditor}>Отмена</button></div>
    </form>
    const goalContext = <>
      {repGoal !== undefined ? <div className="guide-approach-goal" role="group" aria-label="Цель по повторениям">
        <span>Повторы</span><b>{repGoal}<span className="sr-only"> повт.</span></b>
        {resting && !run && set.kind === 'work' && !needsStarterWeight && <button className="edit-rest-target"
          aria-label="Изменить повторы после отдыха" type="button" disabled={blocked} onClick={() => requestPosition(true)}><Pencil size={12} aria-hidden /></button>}
      </div> : <div className="guide-approach-goal">{goal}</div>}
      {'unit' in current.adjusted && <button type="button" className="guide-approach-weight" ref={weightTrigger}
        aria-label={run ? 'Изменить фактический вес' : 'Изменить рабочий вес'} disabled={blocked} onClick={openWeight}>
        <span title={weightLabel(current.adjusted)}>{current.adjusted.kind === 'assisted' ? 'Противовес' : 'Вес'}, {weightUnits[current.adjusted.unit]}</span>
        <b>{setWeight ? weightNumber.format(Number(setWeight.replace(',', '.'))) : '—'}</b>
      </button>}
    </>
    const indicators = <div className="set-strip">
      <ol className="guide-sets" aria-label="Подходы">
        {current.sets.map((entry, index) => {
          const label = entry.kind === 'warmup' ? 'Разминочный подход' : 'Рабочий подход'
          const number = current.sets.filter((row) => row.kind === entry.kind).indexOf(entry) + 1
          const status = entry.status === 'done' ? 'выполнен' : entry.status === 'skipped' ? 'пропущен' : 'запланирован'
          return <li key={entry.id} data-kind={entry.kind} data-status={entry.status}
            aria-current={entry.id === set.id ? 'step' : undefined} aria-label={`${label} ${number}, ${status}`}>
            <button type="button" title={label + ' ' + number + ', ' + status} aria-label={'Управление подходом ' + (index + 1)} aria-expanded={inspect === entry.id || correction?.id === entry.id}
              onClick={() => inspectSet(entry)}>
              {entry.kind === 'warmup'
                ? <span className="warmup-chip">
                  {entry.status === 'done' ? <Check size={18} aria-hidden /> : entry.status === 'skipped' ? <Minus size={16} aria-hidden /> : <WarmupIcon />}
                  <span className="sr-only">Р{number}{entry.status === 'pending' ? '' : entry.status === 'done' ? '✓' : '–'}</span>
                </span>
                : entry.status === 'done' ? '✓' : entry.status === 'skipped' ? '–' : number}
            </button>
          </li>
        })}
      </ol>
      <button type="button" className="data-button guide-set-controls" aria-label="Количество подходов"
        aria-expanded={counts} onClick={() => switchPanel(() => {
          setCorrection(undefined)
          setWeightEditor(undefined)
          setInspect(undefined)
          setCounts(!counts)
        })}>
        <SlidersHorizontal size={17} aria-hidden /><span className="sr-only">{current.sets.length}</span>
      </button>
    </div>
    const hasWorkFact = savedExercise?.sets.some(row => row.kind === 'work' && row.status === 'done' && row.actual)
    foldouts = <>
      {!resting && !inspecting && !counts && <WorkoutTool title="Детали подхода" icon={NotebookPen} key={set.id}>
        <SetDetails draft={set.draft} timed={current.adjusted.kind === 'timed'} goal={set.target.rir ?? plan.rir} onChange={updateDraft} />
      </WorkoutTool>}
      {factActions && <WorkoutTool title="Записанные подходы" icon={ClipboardCheck}>{factActions}</WorkoutTool>}
    </>
    content = <>
      <div className="guide-exercise-top">
        <header className="guide-exercise-heading">
          <h2><button type="button" className="guide-position-trigger" aria-label={'Изменить план · ' + current.name}
            disabled={blocked || !!run || needsStarterWeight} onClick={() => requestPosition()}>{current.name}{!run && !needsStarterWeight && <ChevronRight size={17} aria-hidden />}</button></h2>
          {current.role && <small className="assistant-exercise-role">{trainingRoles[current.role]}</small>}
          {wellness?.assistantDetails && !run && !resting && tempo && <p>Темп {tempo}</p>}
        </header>
      </div>
      {!resting && indicators}
      {warmupSet && !resting && <span className="sr-only" role="status">Разминочный подход {setIndex} из {sameKind.length}</span>}
      {run && editor && weightField}
      {run && <div className="guide-approach"><div className="guide-hero">
        <SetDial warmup={warmupSet} running complete={ended} />
        <strong aria-label="Время подхода">{timeLabel(seconds * 1000)}</strong>
        <span>{ended ? 'Готово' : warmupSet ? 'Разминка' : 'Подход ' + setIndex}</span>
      </div>{goalContext}</div>}
      {resting && session.rest ? <>
        <SessionRest rest={session.rest} now={now} paused={false} onChange={rest => {
          const update = () => change(latest => ({ ...latest, rest }))
          if (rest) update()
          else switchPanel(update)
        }} compact onEditingChange={setRestEditing} goalCards={goalContext} beforeActions={<>{indicators}{weightField}</>} />
      </> : <>
        {!run && weighted && 'unit' in current.adjusted ? editor ? weightField : <div className="live-weight">
            <button type="button" className="data-button" aria-label="Уменьшить вес" disabled={blocked || needsStarterWeight} onClick={() => adjustWeight(stepWeight(setWeight || '0', -('weightStep' in current.adjusted ? current.adjusted.weightStep : 0)))}><Minus size={20} aria-hidden /></button>
            <button type="button" ref={weightTrigger} className="weight-value" aria-label={needsStarterWeight ? 'Указать стартовый вес' : 'Изменить рабочий вес'}
              aria-describedby={needsWarmupWeight ? 'guide-weight-hint' : undefined} onClick={openWeight}>

              <small>{warmupSet ? 'Разминка' : needsStarterWeight ? 'Стартовый вес' : 'Подход ' + setIndex + ' из ' + sameKind.length}</small>
              <strong data-long={(setWeight?.length ?? 0) > 5}>{setWeight ? weightNumber.format(Number(setWeight.replace(',','.'))) : '—'} <em>{weightUnits[current.adjusted.unit]}</em></strong>
              <small>{current.adjusted.weightBasis === 'perDumbbell' ? 'На одну гантель' : current.adjusted.kind === 'assisted' ? 'Противовес' : ''}</small>
            </button>
            <button type="button" className="data-button" aria-label="Увеличить вес" disabled={blocked || needsStarterWeight} onClick={() => adjustWeight(stepWeight(setWeight || '0', ('weightStep' in current.adjusted ? current.adjusted.weightStep : 0)))}><Plus size={20} aria-hidden /></button>
          </div> : null}
        {!run && !editor && needsWarmupWeight && <p id="guide-weight-hint" className="guide-weight-hint">
          Укажите разминочный вес перед началом подхода.
        </p>}
        {!run && !editor && <div className="ready-target" data-solo={!weighted}>
          {!weighted && <small>{warmupSet ? 'Разминка' : 'Подход'} {setIndex} из {sameKind.length}</small>}{goal}
        </div>}
        {(ended ? <>
          {current.adjusted.kind === 'timed'
            ? main('Сохранить · ' + seconds.toLocaleString('ru-RU', { maximumFractionDigits: 1 }) + ' с',
              () => recordSet({ seconds: String(Math.round(seconds * 10) / 10) }))
            : <><h3>Сколько повторений?</h3>{other !== set.id && <div className="guide-reps">
              {repChoices.map((value) => <button type="button" className={value === repGoal ? "data-button data-button-accent" : "data-button"} key={value} disabled={blocked}
                aria-label={value + ' повторений'} onClick={() => switchPanel(() => recordSet({ reps: String(value) }))}>{value}</button>)}
              <button type="button" className="data-button" onClick={() => setOther(set.id)}>Другое</button>
            </div>}</>}
          {other === set.id && <form className="atlas-form guide-reps-form" onSubmit={(event) => {
            event.preventDefault(); switchPanel(() => recordSet({ reps: set.draft.reps }))
          }}><Field label="Фактические повторения"><input type="number" min={1} max={10000} required inputMode="numeric"
            value={set.draft.reps} onChange={(event) => updateDraft({ reps: event.currentTarget.value })} /></Field>
            <div className="guide-rep-actions"><button className="data-button data-button-accent" disabled={blocked}>Сохранить повторения</button>
              <button type="button" className="data-button" aria-label="Вернуться к выбору повторений" onClick={() => setOther(undefined)}>Назад</button></div>
          </form>}
          {entryError && <p className="storage-error" role="alert">{entryError}</p>}
        </> : run ? main('Закончить подход', () => updateFlow((entry, active) => entry.setRun?.id === set.id
          ? { ...entry, setRun: { ...entry.setRun, elapsed: Math.max(0, active - entry.setRun.at) } } : entry))
          : !counts && !editor && !needsStarterWeight && main('Начать подход', () => change((latest) => latest.flow && !latest.flow.setRun && latest.pausedAt === null
            ? { ...latest, rest: null, flow: { ...latest.flow, setRun: { id: set.id, at: sessionDuration(latest, Date.now()) } } } : latest)))}

        {run && <button type="button" className="data-button" disabled={blocked} onClick={() => updateFlow(entry => {
          if (entry.setRun?.id !== set.id) return entry
          const { setRun: _run, ...ready } = entry
          return ready
        })}>Отменить подход</button>}
      </>}
      {current.sets.filter(s=>s.id===inspect).map(s=>renderSet(current,s))}
      {wellness?.assistantDetails && !restEditing && hasWorkFact && preview}
    </>
  }

  return <><h1 className="training-heading" id="page-title" tabIndex={-1}>Тренировка</h1><div className="training-layout"><section className={"surface guide"+(adjustingSets?" adjusting-sets":"")} aria-label="Тренировочный ассистент" aria-busy={busy}
      data-mode={paused ? 'paused' : past || flow.review ? 'result' : flow.phase !== 'strength' ? flow.phase
        : set ? resting ? 'rest' : set.kind : 'result'}
      data-phase={paused ? "paused" : flow.phase} data-active-set={(!paused && !!run) || undefined}>
    {!paused && <><header className="guide-top">
      <span>{flow.phase === 'strength' && current ? 'Упражнение ' + (index+1) + ' из ' + session.exercises.length : 'Этап ' + stage + ' из ' + phasesPresent.length}</span>
      <strong><Timer size={16} aria-hidden="true" />{workoutClock(elapsed)}</strong>
    </header>
    <Progress value={flow.phase === 'strength' ? workoutStats.resolved : stage} max={flow.phase === 'strength' ? session.exercises.length : phasesPresent.length} label="Этапы тренировки" /></>}
    <div className="guide-content" key={flow.phase + (flow.transition ?? '') + (flow.review ?? '')}>{content}</div>
    {correction && editing && <div ref={editorRoot} tabIndex={-1} role="region" aria-label="Исправление подхода" onKeyDown={event => { if (event.key === 'Escape') closeCorrection() }}><SessionSetCard inline open history allowInlineRemove disabled={blocked}
      exercise={editing.exercise} set={{ ...editing.row, draft: correction.draft }} index={editing.exercise.sets.filter((set) => set.kind === editing.row.kind).indexOf(editing.row) + 1}
      error={correction.error} onOpen={closeCorrection} onDraft={patch => {
        setCorrectionDirty(true)
        setCorrection({ id: editing.row.id, draft: { ...correction.draft, ...patch } })
      }}
      onConfirm={() => {
        try {
          const actual = confirmActual(editing.exercise.adjusted, correction.draft)
          change(latest => updateSet(latest, editing.exercise.id, editing.row.id, row =>
            row.status === 'done' ? { ...row, actual, draft: correction.draft } : row))
          closeCorrection()
        } catch (cause) { setCorrection({ ...correction, error: errorMessage(cause) }) }
      }} onTargetWeight={() => {}} onUndo={() => {}} onSkip={() => {}} onRemove={() => setRemoveFact({ exerciseId: editing.exercise.id, setId: editing.row.id })} /></div>}
    <ConfirmDialog open={removeFact !== undefined} title="Удалить записанный подход?" confirmLabel="Удалить"
      busy={blocked} danger error={undefined} onCancel={() => setRemoveFact(undefined)} onConfirm={() => {
        if (!removeFact) return
        change((latest) => {
          const updated = updateExercise(latest, removeFact.exerciseId, (exercise) => ({
            ...exercise, sets: exercise.sets.filter((row) => row.id !== removeFact.setId || row.status !== 'done'),
          }))
          if (updated.rest?.setId !== removeFact.setId) return updated
          const { setId: _source, ...rest } = updated.rest
          return { ...updated, rest }
        })
        setRemoveFact(undefined)
        closeCorrection()
      }}>
      <p>Подход будет удалён из результатов упражнения.</p>
    </ConfirmDialog>
    <dialog ref={positionDialog} className="confirm-dialog exercise-dialog guide-position-dialog" aria-labelledby={positionTitle}
      onCancel={(event) => { event.preventDefault(); switchPanel(closePosition) }}>
      {editedPosition && <>
        <h2 id={positionTitle}>{editedPosition.name}</h2>
        <p className="exercise-dialog-scope">План текущей тренировки</p>
        <SessionPlanForm onlyReps={onlyReps} key={editedPosition.id} exercise={editedPosition} onDirty={() => setPositionDirty(true)}
          onClose={() => switchPanel(closePosition)} onSave={(next) => {
            change((latest) => updateExercise(latest, editedPosition.id, () => next))
            closePosition()
          }} />
      </>}
    </dialog>
    <ConfirmDialog open={!!discard} title="Перейти без сохранения?" confirmLabel="Не сохранять"
      busy={false} danger error={undefined} onCancel={() => setDiscard(undefined)} onConfirm={() => {
        setDiscard(undefined)
        setCorrectionDirty(false)
        setCorrection(undefined)
        setWeightEditor(undefined)
        discard?.action()
      }}><p>Несохранённые изменения текущего редактора будут потеряны.</p></ConfirmDialog>
    {(foldouts || sessionTools) && <div className="guide-secondary">{foldouts}{sessionTools}</div>}
    {error && <div role="alert" className="storage-error">{error} <button className="data-button" type="button"
      onClick={() => void retry()}>Повторить сохранение</button></div>}
    <footer className="guide-footer">
      <Link className="data-button" to="/"><Shrink size={16} aria-hidden />Свернуть</Link>
      {!paused && <button type="button" className="data-button" disabled={blocked} aria-label="Пауза тренировки"
        onClick={() => switchPanel(() => change((latest) => pauseSession(latest, Date.now())))}><Pause size={16} aria-hidden />Пауза</button>}
    </footer>
  </section><aside className="training-side">
    {paused && <WorkoutTool title="Порядок занятия" className="training-order" icon={ListOrdered}>
      <ExerciseOrder exercises={session.exercises} current={current} />
    </WorkoutTool>}
    {!paused && !wellness?.helpDisabled && flow.phase === 'warmup' && flow.plan.warmup.some(item => item.reference?.notes) &&
      <details className="surface training-help"><summary><BookOpen size={17} aria-hidden />Как выполнять</summary>
        <ul>{flow.plan.warmup.filter(item => item.reference?.notes).map(item => <li key={item.id}><strong>{item.name}</strong><p>{item.reference?.notes}</p></li>)}</ul>
      </details>}
    {!paused && flow.phase === 'strength' && current && !wellness?.helpDisabled && <details className="surface training-help"><summary><BookOpen size={17} aria-hidden />Как выполнять</summary>
      <div className="training-help-copy"><p>{current.primaryMuscles.map(m => muscles[m]).join(', ')}</p>
      {instructions && <p className="exercise-instructions">{instructions}</p>}
      {'method' in current.adjusted && current.adjusted.method && <p>{methodNames[current.adjusted.method]}</p>}
      <PassportLink id={current.exerciseId} /></div></details>}
    {!paused && (flow.phase === 'warmup' || flow.phase === 'strength') && <ContextHelp path={'/workouts/session/' + session.id} />}
  </aside></div></>
}
