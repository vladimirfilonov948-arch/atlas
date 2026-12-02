import { ExerciseDialog } from '../components/ExerciseDialog'
import type { PlanStageRequest, PositionNotice } from './calendar/PlannedWorkout'
import { PersonalizedCards } from '../components/PersonalizedCards'
import { useCardLayout } from '../components/useCardLayout'
import { CollapsiblePanel } from '../components/CollapsiblePanel'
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

export function AssistantPage() {
  const layout = useCardLayout('assistant')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const { data, error, reload } = useScheduleData()
  const notice = useLocation().state?.sessionNotice
  const [positionRequest, setPositionRequest] = useState<{ key: string }>()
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
  const activeOffset = active ? 1 : 0
  const lastIndex = Math.max(0, plans.length + activeOffset - 1)
  const index = Math.max(-history.length, Math.min(selectedIndex, lastIndex))
  const previous = index < 0 ? history[-index - 1]?.session : undefined
  const next = index > 0
  const plan = plans[index - activeOffset]
  const upcoming = plans[Math.max(0, index) - activeOffset + 1]
  const cycle = data?.cycles.find(c => c.id === (active && !next ? active.week?.cycleId : plan?.cycleId)) ?? data?.cycles.find(c => c.start <= today && c.end >= today)
  const weeks = cycle && cycleWeeks(cycle)
  const week = cycle && weekOnDate(cycle, next && plan ? plan.date : today, weeks)
  function rememberTrigger() {
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setPlanNotice('')
    setPositionNotice(undefined)
  }
  function openPlan(request?: PlanStageRequest) {
    if (!plan || editing) return
    rememberTrigger()
    setPositionRequest(undefined)
    setStageRequest(request)
    setDirectPosition(false)
    setEditing(plan)
  }
  function closeEditor() {
    setEditing(undefined)
    setPositionRequest(undefined)
    setStageRequest(undefined)
  }
  const form = !active && editing && editing.id === plan?.id && data && <PlanForm key={'editor-' + editing.id} plan={editing} date={editing.date}
    positionRequest={positionRequest} stageRequest={stageRequest} directPosition={directPosition} requireIdle compactActions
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
  return <>
    <PageHeading title="Ассистент" description={formatDay(today)} action={layout.action} />
    <div className="panel-stack">
      <StarterOffer />
      {typeof notice === "string" && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      {data && <div className="assistant-layout"><section aria-label={previous ? "Предыдущая тренировка" : next || !current && !active ? "Следующая тренировка" : "Сегодняшняя тренировка"} className="surface atlas-panel assistant-day">
        <div className="data-actions" role="group" aria-label="Выбор тренировки">
          <button type="button" className="data-button" disabled={index <= -history.length} onClick={() => select(index - 1)}>Предыдущая</button>
          <button type="button" className="data-button" aria-pressed={index === 0} onClick={() => select(0)}>Текущая</button>
          <button type="button" className="data-button" disabled={index >= lastIndex} onClick={() => select(index + 1)}>Следующая</button>
        </div>
        {index === 0 && !history.length && <p className="data-description">У вас не было тренировок раньше</p>}
        {previous ? <SessionDayResult session={previous} /> : active && !next ? <><h2>{active.name}</h2><p>{active.flow ? phases[active.flow.phase] : "Тренировка"} · {progress?.progress}%</p><progress className="guide-progress" max={100} value={progress?.progress}/><Link className="data-button data-button-accent atlas-primary" to={sessionPath(active.id)}>Продолжить тренировку</Link><Link className="data-button" to={sessionPath(active.id) + '?mode=advanced'}>Изменить активную тренировку</Link></> :
          <>{plan ? <><PlannedCard assistant showAssistantDate={next || plan.date !== today} readOnly={!!active} key={plan.id} plan={plan} exercises={data.exercises}
            template={data.templates.find(t => t.id === plan.templateId)} cycle={data.cycles.find(c => c.id === plan.cycleId)} onChanged={reload}
            positionNotice={positionNotice} onEdit={() => openPlan()} onEditStage={openPlan} onEditPosition={(key) => {
              if (!editing) {
                rememberTrigger()
                setStageRequest(undefined)
                setDirectPosition(true)
                setEditing(plan)
              }
              setPositionRequest({ key })
            }} />
            {planNotice && <p className="data-feedback" role="status">{planNotice}</p>}
            {planForm}</> :
            <div className="assistant-no-plan">
              {!next && !current && <p>Сегодня день отдыха.</p>}
              <p>Ближайшее занятие пока не запланировано.</p>
              <Link className="data-button" to="/calendar">Открыть календарь</Link>
            </div>}</>}
      </section><aside className="assistant-aside"><PersonalizedCards layout={layout} columns={false} cards={[
        {id: 'cycle', title: 'Текущий цикл', optional: true, content: cycle ? <header className="starter-inset"><strong>{cycle.name}</strong>{week && <><p>Неделя {week.number} из {weeks?.length} · {weekTypes[week.type]}</p>
          <progress className="guide-progress" value={week.number} max={weeks?.length} /></>}</header> : null},
        {id: 'next', title: 'Следующее занятие', optional: true, content: upcoming ? <section className="surface"><small>Следующее занятие</small><h2>{data.templates.find(t=>t.id===upcoming.templateId)?.name}</h2><p className="atlas-center">{formatDay(upcoming.date)}</p></section> : null},
        {id: 'quick', title: 'Быстрые настройки', optional: true, content: <CollapsiblePanel className="surface atlas-centered-disclosure" title="Быстрые настройки"><div className="assistant-quick-actions"><Link className="data-button" to="/calendar">Расписание</Link><Link className="data-button" to="/workouts">Программы и упражнения</Link></div></CollapsiblePanel>},
        ]} />
        {!active && <WorkoutLaunch templates={data.templates} />}
      </aside></div>}
      {leaving.dialog}
    </div>
  </>
}
