import { ChevronRight, Moon, Plus } from 'lucide-react'
import type { SessionExercise } from '../domain/sessions'
import { ExerciseDialog } from '../components/ExerciseDialog'
import type { PlanStageRequest, PositionNotice } from './calendar/PlannedWorkout'
import { PersonalizedCards } from '../components/PersonalizedCards'
import { useCardLayout } from '../components/useCardLayout'
import { remainingTraining } from '../domain/sessionChanges'
import { phases } from '../domain/workoutStages'
import { useLayoutEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { PageHeading } from '../components/ui'
import { formatDay, todayDate } from '../domain/dates'
import { cycleWeeks, weekOnDate, weekTypes } from '../domain/training'
import { PlanForm, PlannedCard, SessionDayResult, sessionPath, useScheduleData } from './calendar/PlannedWorkout'
import { WorkoutLaunch } from './calendar/WorkoutLaunch'
import type { PlannedWorkout } from '../domain/schedule'
import type { SaveBeforeLeave } from './useUnsavedChanges'
import { useUnsavedChanges } from './useUnsavedChanges'
import { StarterOffer } from './starter/StarterOffer'
import { assistantWorkoutName } from './sessions/sessionLabels'

export function AssistantPage() {
  const layout = useCardLayout('assistant')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const { data, error, reload } = useScheduleData()
  const notice = useLocation().state?.sessionNotice
  const [positionRequest, setPositionRequest] = useState<{ key: string; exercise?: SessionExercise }>()
  const [dayTargets, setDayTargets] = useState<Map<string, SessionExercise>>()
  const [stageRequest, setStageRequest] = useState<PlanStageRequest>()
  const [directPosition, setDirectPosition] = useState(false)
  const [positionNotice, setPositionNotice] = useState<PositionNotice>()
  const [editing, setEditing] = useState<PlannedWorkout>()
  const [editorDirty, setEditorDirty] = useState(false)
  const [editorBusy, setEditorBusy] = useState(false)
  const [planNotice, setPlanNotice] = useState('')
  const trigger = useRef<HTMLElement>(null)
  const saveEdit = useRef<SaveBeforeLeave | undefined>(undefined)
  const leaving = useUnsavedChanges(editorDirty, editorBusy, saveEdit.current)
  useLayoutEffect(() => {
    if (!editing && trigger.current?.isConnected) trigger.current.focus({ preventScroll: true })
  }, [editing])
  const reportEdit = useRef((dirty: boolean, busy: boolean, save?: SaveBeforeLeave) => {
    saveEdit.current = save
    setEditorDirty(dirty)
    setEditorBusy(busy)
  }).current
  function select(index: number) {
    leaving.request(() => { setEditing(undefined); setPlanNotice(''); setPositionNotice(undefined); setSelectedIndex(index) })
  }
  const today = todayDate()
  const active = data?.sessions.find(s => s.endedAt === null)
  const history = (data?.sessions ?? []).flatMap(session =>
    session.endedAt === null ? [] : [{ session, endedAt: session.endedAt }])
    .sort((a, b) => b.endedAt - a.endedAt)
  const progress = active && remainingTraining(active,Date.now())
  const plans = (data?.planned ?? []).filter(p => p.status === 'planned' && !p.hidden && p.date >= today).sort((a,b) => a.date.localeCompare(b.date))
  const current = plans.find(p => p.date === today)
  const firstFuture = current ? 1 : 0
  const lastIndex = plans.length - firstFuture
  const index = Math.max(-history.length, Math.min(selectedIndex, lastIndex))
  const previous = index < 0 ? history[-index - 1]?.session : undefined
  const next = index > 0
  const plan = next ? plans[index - 1 + firstFuture] : index === 0 ? current : undefined
  const upcoming = plans[firstFuture]
  const cycle = data?.cycles.find(c => c.id === (active && !next ? active.week?.cycleId : plan?.cycleId)) ?? data?.cycles.find(c => c.start <= today && c.end >= today)
  const weeks = cycle && cycleWeeks(cycle)
  const week = cycle && weekOnDate(cycle, next && plan ? plan.date : today, weeks)
  function rememberTrigger() {
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setPlanNotice('')
    setPositionNotice(undefined)
  }
  function openPlan(request?: PlanStageRequest, targets?: Map<string, SessionExercise>) {
    if (!plan || editing) return
    rememberTrigger()
    setPositionRequest(undefined)
    setStageRequest(request)
    setDayTargets(targets)
    setDirectPosition(false)
    setEditing(plan)
  }
  function closeEditor() {
    setEditing(undefined)
    setPositionRequest(undefined)
    setStageRequest(undefined)
  }
  const form = !active && editing && editing.id === plan?.id && data && <PlanForm key={'editor-' + editing.id} plan={editing} date={editing.date}
    dayTargets={dayTargets} positionRequest={positionRequest} stageRequest={stageRequest} directPosition={directPosition} requireIdle compactActions
    cycle={data.cycles.find((row) => row.id === editing.cycleId)} templates={data.templates} exercises={data.exercises}
    onEditState={reportEdit} onClose={directPosition ? closeEditor : () => leaving.request(closeEditor)} onSaved={(saved) => {
      if (directPosition && positionRequest) setPositionNotice({ key: positionRequest.key, plan: saved })
      else setPlanNotice('Занятие сохранено.')
      closeEditor()
      reload()
    }} />
  const planForm = form && (directPosition ? form : <ExerciseDialog plan title="Редактор планового занятия" onClose={() => leaving.request(closeEditor)}>
    <section aria-label="Редактор планового занятия">{form}</section>
  </ExerciseDialog>)
  const first = data && !cycle && !data.templates.length && !history.length && !active && !plans.length
  const cycleCards = [{id: 'cycle', title: 'Текущий цикл', optional: true, content: cycle ? <header className="starter-inset"><strong>{cycle.name}</strong>{week && <>
    <p>Неделя {week.number} из {weeks?.length} · {weekTypes[week.type]}</p>
    <progress className="guide-progress" value={week.number} max={weeks?.length} /></>}</header> : null}]
  return <>
    <PageHeading title="Ассистент" action={!active && cycle ? layout.action : undefined} />
    <div className="panel-stack">
      {typeof notice === "string" && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      {first && <div className="assistant-first">
        <StarterOffer />
        <div className="assistant-quick-actions"><WorkoutLaunch /><Link className="data-button" to="/workouts?create=program"><Plus size={18} aria-hidden />Создать свою программу</Link></div>
      </div>}
      {active ? <section className="surface atlas-panel assistant-day" aria-label="Активная тренировка">
        <div className="day-cover"><div className="day-art" aria-hidden="true" />
        <header className="atlas-workout-heading"><div>
        <p className="day-date">{active.pausedAt !== null ? 'На паузе' : active.flow?.setRun ? 'Выполнение подхода'
          : active.rest ? 'Отдых' : active.flow ? phases[active.flow.phase] : 'Тренировка'}</p>
        <h3>{assistantWorkoutName(active.name, active.templateId)}</h3>
        </div></header>
        <div className="resume-detail"><strong>{active.exercises.find(item => item.id === active.selectedId)?.name}</strong>
          <b>{Math.round(progress?.progress ?? 0)}%</b></div>
        <progress className="guide-progress" aria-label="Прогресс тренировки" max={100} value={progress?.progress} />
        <Link className="data-button data-button-accent atlas-primary" to={sessionPath(active.id)}>Продолжить тренировку</Link></div>
      </section> : data && !first && <div className="assistant-layout"><section aria-label={previous ? "Предыдущая тренировка" : next ? "Следующая тренировка" : "Сегодняшняя тренировка"} className="surface atlas-panel assistant-day">
        {(history.length > 0 || lastIndex > 0) && <div className="data-actions assistant-session-tabs" role="group" aria-label="Выбор тренировки">
          {(history.length > 0) && <button type="button" className="data-button" disabled={index === -history.length} aria-pressed={index < 0} onClick={() => select(index - 1)}>Предыдущая</button>}
          <button type="button" className="data-button" aria-pressed={index === 0} onClick={() => select(0)}>Текущая</button>
          {lastIndex > 0 && <button type="button" className="data-button" disabled={index === lastIndex} aria-pressed={index > 0} onClick={() => select(index + 1)}>Следующая</button>}
        </div>}
        {previous ? <SessionDayResult session={previous} assistant /> :
          <>{plan ? <><PlannedCard assistant showAssistantDate={next} key={plan.id} plan={plan} exercises={data.exercises}
            template={data.templates.find(t => t.id === plan.templateId)} cycle={data.cycles.find(c => c.id === plan.cycleId)} onChanged={reload}
            positionNotice={positionNotice} onEdit={targets => openPlan(undefined, targets)} onEditStage={openPlan} onEditPosition={(key, exercise) => {
              if (!editing) {
                rememberTrigger()
                setStageRequest(undefined)
                setDayTargets(undefined)
                setDirectPosition(true)
                setEditing(plan)
              }
              setPositionRequest({ key, ...(exercise ? { exercise } : {}) })
            }} />
            {planNotice && <p className="data-feedback" role="status">{planNotice}</p>}
            {planForm}</> :
            <div className="assistant-no-plan">
              <h2>{upcoming && <Moon size={20} aria-hidden />}{data.planned.some(p => !p.hidden) ? 'День отдыха' : 'Нет занятия на сегодня'}</h2>
              {upcoming && <button type="button" className="day-upcoming" onClick={() => select(1)}>
                <span>Следующее занятие · <time dateTime={upcoming.date}>{formatDay(upcoming.date)}</time></span>
                <strong>{assistantWorkoutName(data.templates.find(t => t.id === upcoming.templateId)?.name ?? 'Тренировка', upcoming.templateId)}</strong>
                <ChevronRight size={20} aria-hidden />
              </button>}
              {!data.planned.length && <Link className="data-button" to="/calendar">Расписание</Link>}
            </div>}</>}
      </section>{(cycle || index === 0) && <aside className="assistant-aside">
        {cycle && <PersonalizedCards layout={layout} columns={false} cards={cycleCards} />}
        {index === 0 && <WorkoutLaunch templates={data.templates} />}
      </aside>}</div>}
      {leaving.dialog}
    </div>
  </>
}
