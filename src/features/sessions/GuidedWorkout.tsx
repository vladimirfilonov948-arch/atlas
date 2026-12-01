import { StepCounter } from '../../components/StepCounter'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { SessionSetCard } from './SessionSetCard'
import type { WellnessSettings, feelings } from '../../domain/wellness'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Pencil, ArrowRight, Check, CircleCheck, HeartPulse, Timer, Trophy } from 'lucide-react'
import { atlasRepository } from '../../data/repository'
import { comparePerformance, exercisePerformance } from '../../domain/guidedProgression'
import { confirmActual } from '../../domain/sessionValidation'
import {
  exerciseVolume, updateExercise, pauseSession, remainingRest, resumeSession, sessionDuration, sessionStats,
  startRest, techniques, updateSet,
} from '../../domain/sessions'
import type { SessionSet, SessionExercise, SetDraft, WorkoutSession } from '../../domain/sessions'
import { advancePhase, cardioTime, enterPhase, phaseOrder, presentPhases, phases } from '../../domain/workoutStages'
import type { GuidedFlow } from '../../domain/workoutStages'
import { Choices, Field, errorMessage } from '../formFields'
import { useStoredData } from '../useStoredData'
import { actualLabel, targetLabel, timeLabel, volumeLabel, weightLabel } from './sessionLabels'
import { LiveSessionTools } from './LiveSessionTools'
import { draftWeight, followSetWeight, withWorkingWeight } from '../../domain/sessionChanges'
import { methodNames } from '../../domain/trainingMethods'
import { muscles, weightUnits } from '../../domain/workouts'
import type { Exercise } from '../../domain/workouts'
import { SessionRest } from './SessionRest'
import { SessionPlanForm } from './SessionPlanForm'
import { ProgressionPreview } from './ProgressionPreview'

const loadHistory = () => atlasRepository.getSessionHistory()
const percent = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1, signDisplay: 'exceptZero' })
function workoutClock(ms: number) {
  const seconds = Math.ceil(ms / 1000)
  if (seconds < 3600) return timeLabel(ms)
  const hours = Math.floor(seconds / 3600)
  const rest = timeLabel((seconds % 3600) * 1000).padStart(5, '0')
  return hours + ':' + rest
}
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
  change: (update: (session: WorkoutSession) => WorkoutSession) => void
  onFinish: () => void
  renderSet:(exercise:SessionExercise,set:SessionSet)=>ReactNode
  onAdvanced: () => void
  onDraftDirty: (dirty: boolean) => void
  library: Exercise[]
  suggestGentle?: boolean | undefined
  wellness?: WellnessSettings | undefined
  feeling?: keyof typeof feelings | undefined
}

function Hero({ label, children }: { label?: string; children: ReactNode }) {
  return <div className="guide-hero">{label && <span>{label}</span>}<strong>{children}</strong></div>
}

function Progress({ value, max, label }: { value: number; max: number; label: string }) {
  return <progress className="guide-progress" aria-label={label} max={Math.max(1, max)} value={Math.min(value, max)} />
}

function Feedback({ session, exercise, history }: {
  session: WorkoutSession; exercise: SessionExercise; history: WorkoutSession[]
}) {
  const stat = exercisePerformance(exercise)
  const prior = comparePerformance(session, exercise, history)
  const maxWeight = exercise.sets.filter((set) => set.kind === 'work' && set.status === 'done')
    .flatMap((set) => set.actual?.weight === undefined ? [] : [set.actual.weight])
  const weights = [...new Set(maxWeight)]
  const amount = exercise.sets.reduce((sum, set) => sum + (set.kind === 'work' && set.status === 'done'
    ? (stat.timed ? set.actual?.seconds : set.actual?.reps) ?? 0 : 0), 0)
  const unit = stat.timed ? 'с' : 'повт.'
  return <>
    {prior?.record && <p className="guide-record"><Trophy size={23} aria-hidden="true" /> Новый личный рекорд</p>}
    <p className="guide-improved">{stat.completed === stat.required ? 'Упражнение завершено' : 'Упражнение закончено досрочно'}</p><Hero label="Выполнено">{amount} {unit}</Hero>
    <div className="guide-metrics">
      <span>Рабочие подходы<strong>{stat.completed}/{stat.required}</strong></span>
      {weights.length === 1 && <span>Рабочий вес<strong>{weights[0]} {weightLabel(exercise.adjusted)}</strong></span>}
      {exerciseVolume(exercise)!==undefined && <span>Тоннаж<strong>{volumeLabel(exercise,exerciseVolume(exercise)!)}</strong></span>}
    </div>
    <details><summary>Сравнить с планом</summary><p>План · {stat.plan} {unit} · Время {timeLabel(session.flow?.exerciseTimes[exercise.id] ?? 0)}</p>
    {weights.length > 0 && <p>Тоннаж · сумма веса × повторы каждого подтверждённого рабочего подхода.</p>}</details>
    {stat.comparable ? <p className={stat.delta > 0 ? 'guide-improved' : undefined}>
      {stat.delta === 0 ? 'План выполнен' : <>{percent.format(stat.delta)} {unit} к плану
        {stat.percent !== null && <> · {percent.format(stat.percent)}%</>}</>}
    </p> : <p>Сопоставление с планом ограничено составом подходов или нагрузкой.</p>}
    {prior && <p>Предыдущая сопоставимая тренировка · {prior.previous} {unit} · {percent.format(prior.delta)} {unit}</p>}
    {session.week?.type === 'light' && <p>Лёгкая неделя · базовая цель сохранена</p>}
    <ProgressionPreview session={session} exercise={exercise} />
  </>
}

export function GuidedWorkout({ session, committed, now, busy, error, retry, change, onFinish, onAdvanced, renderSet, library, suggestGentle, wellness, feeling, onDraftDirty }: Props) {
  const { flow } = session
  const [positionEditor, setPositionEditor] = useState<string>()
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
    if (weightEditor || !restoreWeightFocus.current) return
    restoreWeightFocus.current = false
    if (document.activeElement === document.body) weightTrigger.current?.focus()
  }, [weightEditor])
  function closeWeightEditor() {
    restoreWeightFocus.current = true
    setWeightEditor(undefined)
  }
  const [counts, setCounts] = useState(false)
  const [other, setOther] = useState<string>()
  const [entryError, setEntryError] = useState<string>()
  const history = useStoredData(loadHistory).data ?? []
  const elapsed = sessionDuration(session, now)
  const paused = session.pausedAt !== null
  const blocked = busy || !!error || session.endedAt !== null
  const phasesPresent = presentPhases(flow.plan, session.exercises.length > 0)
  const nextPhase = phasesPresent[phasesPresent.indexOf(flow.phase) + 1]
  const stage = Math.max(0, phasesPresent.indexOf(flow.phase)) + 1
  const current = session.exercises.find((item) => pending(item).some((set) => set.id === flow.setRun?.id)) ??
    session.exercises.find((item) => item.id === (flow.review ?? session.selectedId))
  const set = current && (pending(current).find((entry) => entry.id === flow.setRun?.id) ?? pending(current)[0])
  const run = set && flow.setRun?.id === set.id ? flow.setRun : undefined
  const index = current ? session.exercises.indexOf(current) : -1
  const [correction, setCorrection] = useState<{ id: string; draft: SetDraft; error?: string }>()
  const completed = session.exercises.flatMap(exercise => exercise.sets
    .filter(row => row.status === 'done' && row.actual)
    .map(row => ({ exercise, row })))
  const previous = completed.reduce<typeof completed[number] | undefined>((last, item) =>
    !last || (item.row.endedAt ?? 0) >= (last.row.endedAt ?? 0) ? item : last, undefined)
  const editing = completed.find(item => item.row.id === correction?.id)
  const [discard, setDiscard] = useState<{ action: () => void }>()
  const [correctionDirty, setCorrectionDirty] = useState(false)
  const weightDirty = weightEditor?.id === set?.id && weightEditor !== undefined &&
    (weightEditor.raw !== (set?.draft.weight || String(set?.target.weight ?? '')) || weightEditor.single !== !!set?.draft.onlyThisSet)
  useEffect(() => { onDraftDirty(correctionDirty || weightDirty || positionDirty) }, [onDraftDirty, correctionDirty, weightDirty, positionDirty])
  useEffect(() => () => onDraftDirty(false), [onDraftDirty])
  const exerciseKey = (paused ? 'paused:' : '') + flow.phase + ':' + (flow.transition ?? '') + ':' + (current?.id ?? '')
  const panelKey = exerciseKey + ':' + (set?.id ?? '')
  useEffect(() => setCounts(false), [exerciseKey])
  useEffect(() => {
    setInspect(undefined)
    setWeightEditor(undefined)
    setOther(undefined)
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
    const fact = row.actual
    setCorrection(correction?.id === row.id ? undefined : { id: row.id, draft: {
      weight: String(fact.weight ?? ''), reps: String(fact.reps ?? ''), seconds: String(fact.seconds ?? ''),
      rir: String(fact.rir ?? ''), technique: fact.technique ?? '', notes: fact.notes, pain: fact.pain,
    } })
  }
  const back = flow.phase === 'strength' && previous && <button className="data-button previous-set" type="button"
    aria-label="Предыдущий подход" aria-expanded={correction?.id === previous.row.id} onClick={() => inspectSet(previous.row)}>
    <ArrowLeft size={16} aria-hidden />Назад</button>
  const inspecting = !!inspect && current?.sets.some(s=>s.id===inspect)
  const resting = session.rest && remainingRest(session.rest, now) > 0 && set && !run
  const next = session.exercises.find((item, i) => i > index && pending(item).length)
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
      const next = weight !== undefined && source.kind === 'work' && !source.draft.onlyThisSet
        ? withWorkingWeight(entry, weight) : entry
      return { ...next, sets: next.sets.map((row) => row.id === set.id ? { ...row, draft: { ...row.draft, weight: raw } } : row) }
    }))
  }
  const savedExercise = committed.exercises.find(({ id }) => id === current?.id)
  const preview = savedExercise && <ProgressionPreview session={committed} exercise={savedExercise} />
  const weightNumber = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 })

  function updateFlow(update: (current: GuidedFlow, active: number) => GuidedFlow) {
    change((latest) => latest.flow && latest.endedAt === null && latest.pausedAt === null
      ? { ...latest, flow: update(latest.flow, sessionDuration(latest, Date.now())) } : latest)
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
        const adjusted = updateExercise(latest, current.id, (entry) => followSetWeight(entry, set, actual.weight))
        const updated = updateSet(adjusted, current.id, set.id, (entry) => ({ ...entry, actual, draft, status: 'done', endedAt: at }))
        return { ...updated, flow: updatedFlow, rest: pending(exercise).length > 1 && current.adjusted.restSeconds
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
      disabled={blocked || paused} onClick={() => switchPanel(action)}>{label}<ArrowRight size={18} aria-hidden="true" /></button>{back}</div>
  }

  const adjustingSets = counts && !flow.review && run?.elapsed === undefined
  const sessionTools = !paused && (<LiveSessionTools onWarmupAdded={setAddedWarmup} counts={!!adjustingSets} closeCounts={()=>setCounts(false)} session={session} current={current} set={set} library={library} now={now} change={change}
      suggestGentle={suggestGentle} settings={wellness} feeling={feeling} blocked={blocked || correctionDirty || weightDirty} />)
  const editedPosition = session.exercises.find(({ id }) => id === positionEditor)
  const requestPosition = () => current && switchPanel(() => setPositionEditor(current.id))
  let content: ReactNode
  if (paused) {
    content = <><h2>Тренировка на паузе</h2><Hero label="Активное время">{workoutClock(elapsed)}</Hero>
      <div className="guide-primary">{back}<button type="button" className="data-button data-button-accent" disabled={blocked}
        onClick={() => change((latest) => resumeSession(latest, Date.now()))}>Продолжить тренировку</button></div></>
  } else if (flow.transition) {
    const nextLabel = { strength: 'Начать силовую тренировку', cardio: 'Перейти к кардио', cooldown: 'Перейти к заминке', warmup: 'Перейти к разминке' }
    const finishedLabel = { warmup: 'Разминка завершена', strength: 'Силовая часть завершена', cardio: 'Кардио завершено', cooldown: 'Заминка завершена' }
    content = <><Check className="guide-icon" size={32} aria-hidden="true" />
      <h2>{finishedLabel[flow.phase]}</h2>
      <Hero label="Продолжительность">{timeLabel(flow.times[flow.phase] ?? 0)}</Hero>
      <h3>{phases[flow.transition]}</h3>
      {flow.transition === 'strength' && <p>Упражнения {session.exercises.length} · Рабочие подходы {workoutStats.planned}</p>}
      {main(nextLabel[flow.transition], () => updateFlow(enterPhase))}
    </>
  } else if (flow.phase === 'warmup' || flow.phase === 'cooldown') {
    const warmup = flow.phase === 'warmup'
    const checklist = warmup ? flow.plan.warmup : flow.plan.cooldown ?? []
    const complete = nextPhase ? () => updateFlow((entry, active) => advancePhase(entry, nextPhase, active)) : onFinish
    content = <><h2>{phases[flow.phase]}</h2>
      <ul className="guide-checklist">{checklist.map((item) => {
        const done = flow.warmupDone.includes(item.id)
        const clock = flow.warmupRun?.id === item.id ? Math.max(0, (item.amount ?? 0) * 1000 - elapsed + flow.warmupRun.at) : undefined
        return <li key={item.id}><button className="data-button" type="button" disabled={blocked}
          aria-pressed={done} onClick={() => updateFlow((entry, active) => {
            if (!done && item.kind === 'timer' && clock === undefined) return { ...entry, warmupRun: { id: item.id, at: active } }
            const { warmupRun, ...rest } = entry
            return { ...rest, ...(warmupRun?.id !== item.id && warmupRun ? { warmupRun } : {}),
              warmupDone: done ? entry.warmupDone.filter((id) => id !== item.id) : [...entry.warmupDone, item.id] }
          })}><span aria-hidden="true">{done ? '✓' : '○'}</span><span>{item.name}</span>
          {item.kind === 'reps' && <strong>{item.amount} повт.</strong>}
          {item.kind === 'timer' && <strong>{done ? 'Готово' : clock === undefined ? timeLabel((item.amount ?? 0) * 1000)
            : clock === 0 ? 'Отметить' : timeLabel(clock)}</strong>}</button></li>
      })}</ul>
      <p>Выполнено {checklist.filter((item) => flow.warmupDone.includes(item.id)).length} из {checklist.length}</p>
      {main(warmup ? 'Закончить разминку' : 'Закончить заминку', complete)}
      <button type="button" className="data-button" disabled={blocked} onClick={complete}>{warmup ? 'Пропустить разминку' : 'Пропустить заминку'}</button>
    </>
  } else if (flow.phase === 'cardio' && flow.plan.cardio) {
    const cardio = flow.plan.cardio
    const time = cardioTime(flow, elapsed)
    const started = flow.cardioAt !== undefined
    const complete = nextPhase ? () => updateFlow((entry, active) => advancePhase(entry, nextPhase, active)) : onFinish
    content = <><HeartPulse size={28} className="guide-icon" aria-hidden="true" /><h2>{cardio.name}</h2>
      <Hero label={'Цель ' + timeLabel(cardio.seconds * 1000)}>{timeLabel(time)}</Hero>
      <Progress value={time} max={cardio.seconds * 1000} label="Прогресс кардио" />
      <p>Осталось {timeLabel(Math.max(0, cardio.seconds * 1000 - time))}</p>
      <div className="guide-metrics">
        {cardio.speed !== undefined && <span>Скорость <strong>{cardio.speed} км/ч</strong></span>}
        {cardio.incline !== undefined && <span>Наклон <strong>{cardio.incline}%</strong></span>}
        {cardio.distance !== undefined && <span>Цель <strong>{cardio.distance} км</strong></span>}
      </div>
      {main(started || time ? 'Закончить кардио' : 'Начать кардио', started || time ? complete
        : () => updateFlow((entry, active) => ({ ...entry, cardioAt: active })))}
      {started || time ? <button className="data-button" type="button" disabled={blocked} onClick={() => updateFlow((entry, active) => {
        const { cardioAt, ...rest } = entry
        return cardioAt === undefined ? { ...rest, cardioAt: active } : { ...rest, cardioMs: cardioTime(entry, active) }
      })}>{started ? 'Пауза кардио' : 'Продолжить кардио'}</button>
        : <button className="data-button" type="button" disabled={blocked} onClick={complete}>Пропустить кардио</button>}
    </>
  } else if (flow.review && current) {
    content = <><h2>{current.name}</h2>{savedExercise && <Feedback session={committed} exercise={savedExercise} history={history} />}
      {next ? main('Следующее упражнение · ' + next.name, () => change((latest) => {
        if (!latest.flow || latest.flow.review !== current.id) return latest
        const { review: _review, ...prior } = latest.flow
        return { ...latest, selectedId: next.id, rest: null, flow: { ...prior, exerciseAt: sessionDuration(latest, Date.now()) } }
      })) : nextPhase ? main(nextPhase === 'cardio' ? 'К кардио' : 'К заминке', () => updateFlow((entry, active) => advancePhase(entry, nextPhase, active)))
        : main('Завершить тренировку', onFinish)}</>
  } else if (!current) {
    content = <><h2>Силовая тренировка</h2>
      {nextPhase ? main(nextPhase === 'cardio' ? 'К кардио' : 'К заминке', () => updateFlow((entry, active) => advancePhase(entry, nextPhase, active)))
        : main('Завершить тренировку', onFinish)}</>
  } else if (!set) {
    content = <><h2>{current.name}</h2><p>Подходы отмечены</p>
      {main('Завершить упражнение', () => updateFlow((entry, active) => ({ ...entry, review: current.id,
        exerciseTimes: { ...entry.exerciseTimes, [current.id]: Math.max(0, active - entry.exerciseAt) } })))}
      {preview}</>
  } else {
    const { goalReps, seconds: targetSeconds, ...plan } = set.target
    const seconds = run ? (run.elapsed ?? Math.max(0, elapsed - run.at)) / 1000 : 0
    const ended = run?.elapsed !== undefined
    const floor = Math.max(0, (goalReps ?? plan.minReps ?? 0) - 1)
    const ceiling = Math.max(floor + 3, Math.min(floor + 7, (plan.maxReps ?? floor) + 1))
    const repChoices = Array.from({ length: ceiling - floor + 1 }, (_, i) => floor + i).filter((value) => value >= 1 && value <= 10000)
    const repGoal = goalReps ?? plan.minReps
    const setGoal = (value: number) => change(latest => {
      if (latest.flow?.setRun || latest.pausedAt !== null) return latest
      return updateSet(latest, current.id, set.id, row => row.status === 'pending' && row.target.minReps !== undefined
        ? { ...row, target: { ...row.target, goalReps: value, minReps: Math.min(row.target.minReps, value),
            maxReps: Math.max(row.target.maxReps ?? value, value) } }
        : row)
    })
    const setTimeGoal = (value: number) => change(latest => {
      if (latest.flow?.setRun || latest.pausedAt !== null) return latest
      return updateSet(latest, current.id, set.id, row => row.status === 'pending' && row.target.seconds !== undefined
        ? { ...row, target: { ...row.target, seconds: value } } : row)
    })
    const goal = repGoal !== undefined ? <StepCounter key={set.id} label="Цель по повторениям" value={repGoal}
      unit="повт." min={1} max={1000} disabled={blocked} exact={setGoal} exactOnly />
      : targetSeconds !== undefined && <StepCounter key={set.id} label="Цель по времени" value={targetSeconds}
        unit="с" min={1} max={3600} disabled={blocked} exact={setTimeGoal} exactOnly />
    const sameKind = current.sets.filter((entry) => entry.kind === set.kind)
    const setIndex = sameKind.indexOf(set) + 1
    const weighted = 'unit' in current.adjusted
    const needsWarmupWeight = weighted && set.kind === 'warmup' && draftWeight(setWeight ?? '') === undefined
    const recoverWeight = needsWarmupWeight && !!entryError
    const editor = weightEditor?.id === set.id ? weightEditor : undefined
    const openWeight = () => switchPanel(() => {
      setInspect(undefined)
      setCorrection(undefined)
      setCounts(false)
      setWeightEditor({id:set.id,raw:setWeight ?? '',single:!!set.draft.onlyThisSet})
    })
    const weightField = weighted && editor && <form className="weight-editor" onSubmit={event=>{
      event.preventDefault()
      const weight=draftWeight(editor.raw)
      if(weight===undefined || weight>2000) return
      change(latest=>updateExercise(latest,current.id,entry=>{
        const row=entry.sets.find(s=>s.id===set.id)
        if(!row || row.status!=='pending')return entry
        const adjusted=row.kind==='work' && !editor.single ? withWorkingWeight(entry,weight) : entry
        return {...adjusted,sets:adjusted.sets.map(s=>s.id===row.id?{...s,draft:{...s.draft,weight:String(weight),onlyThisSet:editor.single}}:s)}
      }))
      if (recoverWeight) setEntryError(undefined)
      closeWeightEditor()
    }}>
      <Field label={'Фактический вес · ' + weightLabel(current.adjusted)}><input autoFocus inputMode="decimal" required pattern="[0-9]+([.,][0-9]{1,3})?" value={editor.raw}
        onChange={event=>setWeightEditor({...editor,raw:event.currentTarget.value})} /></Field>
      {set.kind==='work' && <label><input type="checkbox" checked={editor.single} onChange={event=>setWeightEditor({...editor,single:event.currentTarget.checked})}/> Только для этого подхода</label>}
      <div className="data-actions"><button className="data-button" disabled={blocked || draftWeight(editor.raw)===undefined || Number(editor.raw.replace(',','.'))>2000}>Сохранить вес</button>
      <button type="button" className="data-button" onClick={closeWeightEditor}>Отмена</button></div>
    </form>
    const runWeight = run && weighted && (editor ? weightField : <button ref={weightTrigger} className="data-button"
      type="button" onClick={openWeight}>Изменить фактический вес</button>)
    const indicators = <><div className="set-strip">        <ol className="guide-sets" aria-label="Подходы">{current.sets.map((entry, i) => <li key={entry.id}
          data-kind={entry.kind} data-status={entry.status} aria-current={entry.id === set.id ? 'step' : undefined}
          aria-label={`${entry.kind === 'warmup' ? 'Разминочный подход' : 'Рабочий подход'} ${current.sets.filter((row) => row.kind === entry.kind).indexOf(entry) + 1}, ${entry.status === 'done' ? 'выполнен' : entry.status === 'skipped' ? 'пропущен' : 'запланирован'}`}>
          <button type="button" aria-label={'Управление подходом ' + (i+1)} aria-expanded={inspect === entry.id || correction?.id === entry.id}
            onClick={()=>inspectSet(entry)}>{entry.status === 'done' ? '✓' : entry.status === 'skipped' ? '–' : i + 1}</button></li>)}</ol><button type="button" className="data-button" aria-label="Количество подходов" aria-expanded={counts} onClick={()=>switchPanel(()=>{setCorrection(undefined);setWeightEditor(undefined);setInspect(undefined);setCounts(!counts)})}>⚙</button></div>
        </>
    content = <>
      <header className="guide-exercise-heading">
        <h2>{run ? current.name : <button type="button" className="guide-position-trigger" aria-label={'Изменить план · ' + current.name}
          disabled={blocked} onClick={requestPosition}>{current.name} <Pencil size={14} aria-hidden /></button>}</h2>
        <p>{run && <strong className="guide-set-target">{repGoal !== undefined ? `Цель · ${repGoal} повт. · ` : 'Цель · '}</strong>}{targetLabel(current.adjusted, run ? set.target : plan, !weighted)}{'tempo' in current.adjusted && current.adjusted.tempo && ' · Темп ' + current.adjusted.tempo}</p>
      </header>
      {!run && goal}
      {resting && session.rest ? <>
        <Hero label={'Отдых перед подходом ' + setIndex}>{timeLabel(remainingRest(session.rest, now))}</Hero>
        {indicators}
        {weightField || (needsWarmupWeight && <button className="data-button" type="button" ref={weightTrigger}
          disabled={blocked} onClick={openWeight}>Указать разминочный вес</button>)}
        <SessionRest rest={session.rest} now={now} paused={false} onChange={rest => {
          const update = () => change(latest => ({ ...latest, rest }))
          if (rest) update()
          else switchPanel(update)
        }} compact />
        {back}
      </> : <>
        {!ended && (run ? <Hero label="Время подхода">{timeLabel(seconds * 1000)}</Hero>
          : weighted && 'unit' in current.adjusted ? editor ? weightField : <div className="live-weight">
            <button type="button" className="data-button" aria-label="Уменьшить вес" disabled={blocked} onClick={() => adjustWeight(stepWeight(setWeight || '0', -('weightStep' in current.adjusted ? current.adjusted.weightStep : 0)))}>−</button>
            <button type="button" ref={weightTrigger} className="weight-value" aria-label="Изменить фактический вес"
              aria-describedby={needsWarmupWeight ? 'guide-weight-hint' : undefined} onClick={openWeight}>
              <small>{set.kind === 'warmup' ? 'Разминочный вес' : 'Рабочий вес'}</small>
              <strong>{setWeight ? weightNumber.format(Number(setWeight.replace(',','.'))) : '—'} <em>{weightUnits[current.adjusted.unit]}</em></strong>
              <small>{current.adjusted.weightBasis === 'perDumbbell' ? 'На одну гантель' : current.adjusted.kind === 'assisted' ? 'Противовес' : ''}</small>
            </button>
            <button type="button" className="data-button" aria-label="Увеличить вес" disabled={blocked} onClick={() => adjustWeight(stepWeight(setWeight || '0', ('weightStep' in current.adjusted ? current.adjusted.weightStep : 0)))}>+</button>
          </div> : null)}
        {!run && !editor && needsWarmupWeight && <p id="guide-weight-hint" className="guide-weight-hint">
          Укажите разминочный вес перед началом подхода.
        </p>}
        {indicators}
        <strong>{set.kind === 'warmup' ? 'Разминочный подход' : 'Подход'} {setIndex} из {sameKind.length}</strong>
        {(ended ? <>
          {current.adjusted.kind === 'timed'
            ? main('Сохранить · ' + seconds.toLocaleString('ru-RU', { maximumFractionDigits: 1 }) + ' с',
              () => recordSet({ seconds: String(Math.round(seconds * 10) / 10) }))
            : <><h3>Сколько повторений?</h3>{other !== set.id && <div className="guide-reps">
              {repChoices.map((value) => <button type="button" className="data-button" key={value} disabled={blocked}
                aria-label={value + ' повторений'} onClick={() => recordSet({ reps: String(value) })}>{value}</button>)}
              <button type="button" className="data-button" onClick={() => setOther(set.id)}>Другое</button>
            </div>}</>}
          {other === set.id && <form className="atlas-form" onSubmit={(event) => {
            event.preventDefault(); recordSet({ reps: set.draft.reps })
          }}><Field label="Фактические повторения"><input type="number" min={1} max={10000} required inputMode="numeric"
            value={set.draft.reps} onChange={(event) => updateDraft({ reps: event.currentTarget.value })} /></Field>
            <button type="button" className="data-button" onClick={() => setOther(undefined)}>Вернуться к выбору повторений</button>
            <button className="data-button data-button-accent" disabled={blocked}>Сохранить повторения</button>
          </form>}
          {entryError && <div className="guide-fields">
            <p className="storage-error" role="alert">{entryError}</p>
            {recoverWeight && runWeight}
          </div>}
          {current.adjusted.kind !== 'timed' && back}
        </> : run ? main('Закончить подход', () => updateFlow((entry, active) => entry.setRun?.id === set.id
          ? { ...entry, setRun: { ...entry.setRun, elapsed: Math.max(0, active - entry.setRun.at) } } : entry))
          : !counts && !editor && main('Начать подход', () => change((latest) => latest.flow && !latest.flow.setRun && latest.pausedAt === null
            ? { ...latest, rest: null, flow: { ...latest.flow, setRun: { id: set.id, at: sessionDuration(latest, Date.now()) } } } : latest)))}

        {run && <button type="button" className="data-button" disabled={blocked} onClick={() => updateFlow(entry => {
          if (entry.setRun?.id !== set.id) return entry
          const { setRun: _run, ...ready } = entry
          return ready
        })}>Отменить запуск подхода</button>}
        {!run && session.rest && !resting && <p>Отдых завершён. Следующий подход готов.</p>}
        {!inspecting && !counts && <div className="guide-fields">
          {!recoverWeight && runWeight}
          <details key={set.id}><summary>Детали подхода · RIR, техника, боль</summary><div className="atlas-fields">
            <Field label="RIR"><input type="number" inputMode="numeric" min={0} max={10} value={set.draft.rir}
              onChange={(event) => updateDraft({ rir: event.currentTarget.value })} /></Field>
            <Field label="Техника"><Choices options={{ '': 'Без оценки', ...techniques }} value={set.draft.technique}
              onChange={(event) => updateDraft({ technique: event.currentTarget.value as SetDraft['technique'] })} /></Field>
            <label className="progression-check"><input type="checkbox" checked={set.draft.pain}
              onChange={(event) => updateDraft({ pain: event.currentTarget.checked })} />Боль или дискомфорт</label>
            <Field label="Заметки"><textarea maxLength={2000} value={set.draft.notes}
              onChange={(event) => updateDraft({ notes: event.currentTarget.value })} /></Field>
          </div></details>
        </div>}
      </>}
      {current.sets.filter(s=>s.id===inspect).map(s=>renderSet(current,s))}
      {preview}
    </>
  }

  return <><h1 className="training-heading">Тренировка</h1><p className="training-caption">{session.name}</p><div className="training-layout"><section className={"surface guide"+(adjustingSets?" adjusting-sets":"")} aria-label="Тренировочный ассистент">
    <header className="guide-top">
      <span>{flow.phase === 'strength' && current ? 'Упражнение ' + (index+1) + ' из ' + session.exercises.length : 'Этап ' + stage + ' из ' + phasesPresent.length}</span>
      <strong><Timer size={16} aria-hidden="true" />{workoutClock(elapsed)}</strong>
    </header>
    <Progress value={flow.phase === 'strength' ? workoutStats.resolved : stage} max={flow.phase === 'strength' ? session.exercises.length : phasesPresent.length} label="Этапы тренировки" />
    <div className="guide-content" key={flow.phase + (flow.transition ?? '') + (flow.review ?? '')}>{content}</div>
    <div className="live-facts">{flow.phase === 'strength' && current && completed.filter(item => item.exercise.id === current.id).map(({ row }) =>
      <button type="button" className="fact-row" key={row.id} aria-expanded={correction?.id === row.id} onClick={() => inspectSet(row)}>
        <span>✓ {row.kind === 'warmup' ? 'Разминка' : 'Подход'} {current.sets.filter((set) => set.kind === row.kind).indexOf(row) + 1}</span>
        <strong>{actualLabel(current.adjusted, row.actual!)}</strong><Pencil size={15} aria-hidden />
      </button>)}</div>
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
    <dialog ref={positionDialog} className="confirm-dialog guide-position-dialog" aria-labelledby={positionTitle}
      onCancel={(event) => { event.preventDefault(); switchPanel(closePosition) }}>
      {editedPosition && <>
        <h2 id={positionTitle}>{editedPosition.name}</h2>
        <p className="data-description">План текущей тренировки</p>
        <SessionPlanForm key={editedPosition.id} exercise={editedPosition} onDirty={() => setPositionDirty(true)}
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
    {sessionTools}
    {error && <div role="alert" className="storage-error">{error} <button className="data-button" type="button"
      onClick={() => void retry()}>Повторить сохранение</button></div>}
    <p className="guide-save" aria-live="polite" role="status">{error ? 'Ошибка сохранения' : busy ? 'Сохранение…' : 'Сохранено'}</p>
    <footer className="guide-footer">
      <Link className="data-button" to="/">Свернуть</Link>
      {!paused && <button type="button" className="data-button" disabled={blocked}
        onClick={() => switchPanel(() => change((latest) => pauseSession(latest, Date.now())))}>Пауза тренировки</button>}
      <button type="button" className="data-button" disabled={blocked} onClick={onAdvanced}>Расширенный режим</button>
    </footer>
  </section><aside className="training-side"><section className="surface"><h2>Порядок занятия</h2><ol>{session.exercises.map(e => <li key={e.id} aria-current={e.id === current?.id ? 'step' : undefined}><b>{e.name}</b><small>{e.sets.filter(s=>s.status==='done').length} из {e.sets.length} подходов</small></li>)}</ol></section>
    {!wellness?.helpDisabled && (flow.phase === 'warmup' || flow.phase === 'cooldown') && !flow.transition &&
      <details className="surface training-help" key={flow.phase}><summary>Как выполнять</summary>
        <ul>{(flow.phase === 'warmup' ? flow.plan.warmup : flow.plan.cooldown ?? []).map((item) => <li key={item.id}>
          <strong>{item.name}</strong>
          {item.kind === 'timer' && <span> · {timeLabel((item.amount ?? 0) * 1000)}</span>}
          {item.kind === 'reps' && <span> · {item.amount} повт.</span>}
          {item.reference?.notes && <p>{item.reference.notes}</p>}
        </li>)}</ul>
      </details>}
    {flow.phase === 'strength' && !flow.transition && current && !wellness?.helpDisabled && <details className="surface training-help"><summary>Как выполнять</summary><p>{current.primaryMuscles.map(m=>muscles[m]).join(', ')}</p>
    {'method' in current.adjusted && current.adjusted.method && <p>{methodNames[current.adjusted.method]}</p>}
    <p>Отдых · {current.adjusted.restSeconds} с</p>{'rir' in current.adjusted && <p>Запас · {current.adjusted.rir} повт.</p>}{'tempo' in current.adjusted && current.adjusted.tempo && <p>Темп · {current.adjusted.tempo}</p>}</details>}</aside></div></>
}

export function GuidedSummary({ session, children }: { session: WorkoutSession; children?: ReactNode }) {
  const { data: history, error } = useStoredData(loadHistory)
  const stats = sessionStats(session)
  const comparisons = session.exercises.flatMap((exercise) => {
    const change = comparePerformance(session, exercise, history ?? [])
    return change ? [{ exercise, ...change }] : []
  })
  const improvements = comparisons.filter((item) => item.delta > 0)
  const volumes = session.exercises.flatMap((exercise) => {
    const volume = exerciseVolume(exercise)
    return volume === undefined ? [] : [{ exercise, volume }]
  })
  return <section className="surface guide guide-summary" aria-label="Итоговый экран ассистента">
    <CircleCheck size={25} className="guide-icon atlas-finished-icon" aria-hidden="true" /><h2>Результаты сохранены</h2>
    <Hero label={session.manualDurationSeconds === undefined ? "Общее время" : "Общее время · уточнено вручную"}>{workoutClock(session.manualDurationSeconds === undefined ? sessionDuration(session, Date.now()) : session.manualDurationSeconds * 1000)}</Hero>
    <div className="guide-metrics">
      <span>Упражнения<strong>{stats.exercises}/{session.exercises.length}</strong></span>
      <span>Рабочие подходы<strong>{stats.work}</strong></span>
      <span>Разминочные<strong>{stats.warmup}</strong></span>
      <span>Повторения<strong>{stats.reps}</strong></span>
    </div>
    {(session.flow || volumes.length > 0) && <details className="finished-breakdown">
      <summary>Разбивка тренировки</summary>
      {session.flow && <div className="guide-metrics">{phaseOrder.filter((phase) => session.flow?.times[phase] !== undefined)
        .map((phase) => <span key={phase}>{phases[phase]}<strong>{timeLabel(session.flow?.times[phase] ?? 0)}</strong></span>)}</div>}
      {volumes.map(({ exercise, volume }) => <p key={exercise.id}>{exercise.name} · {volumeLabel(exercise, volume)}</p>)}
    </details>}
    {history && <p>{comparisons.length ? `Улучшение в ${improvements.length} из ${comparisons.length} сопоставимых упражнений`
      : 'Сопоставимых результатов в истории пока нет'}</p>}
    {error && <p className="storage-error" role="alert">{error}</p>}
    {comparisons.map(({ exercise, delta, previous, record }) => <p key={exercise.id} className={delta > 0 ? 'guide-improved' : undefined}>
      {exercise.name} · {record && 'Личный рекорд · '}{percent.format(delta)} {exercise.base.kind === 'timed' ? 'с' : 'повт.'} к прошлому результату ({previous})
    </p>)}
    {children}
    <Link to="/" className="data-button">На главную</Link>
  </section>
}
