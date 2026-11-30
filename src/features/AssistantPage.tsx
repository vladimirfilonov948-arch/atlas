import { PersonalizedCards } from '../components/PersonalizedCards'
import { useCardLayout } from '../components/useCardLayout'
import { CollapsiblePanel } from '../components/CollapsiblePanel'
import { remainingTraining } from '../domain/sessionChanges'
import { phases } from '../domain/workoutStages'
import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { PageHeading } from '../components/ui'
import { formatDay, todayDate } from '../domain/dates'
import { cycleWeeks, weekOnDate, weekTypes } from '../domain/training'
import { PlannedCard, sessionPath, useScheduleData } from './calendar/PlannedWorkout'
import { WorkoutLaunch } from './calendar/WorkoutLaunch'
import { StarterOffer } from './starter/StarterOffer'

export function AssistantPage() {
  const layout = useCardLayout('assistant')
  const [next, setNext] = useState(false)
  const { data, error, reload } = useScheduleData()
  const notice = useLocation().state?.sessionNotice
  const navigate = useNavigate()
  const today = todayDate()
  const active = data?.sessions.find(s => s.endedAt === null)
  const progress = active && remainingTraining(active,Date.now())
  const plans = (data?.planned ?? []).filter(p => p.status === 'planned' && !p.hidden && p.date >= today).sort((a,b) => a.date.localeCompare(b.date))
  const current = plans.find(p => p.date === today)
  const first = current ?? plans[0]
  const upcoming = plans.find(p => p.id !== first?.id)
  const plan = next ? upcoming : first
  const alternate = next ? first : upcoming
  const cycle = data?.cycles.find(c => c.id === (active && !next ? active.week?.cycleId : plan?.cycleId)) ?? data?.cycles.find(c => c.start <= today && c.end >= today)
  const weeks = cycle && cycleWeeks(cycle)
  const week = cycle && weekOnDate(cycle, next && plan ? plan.date : today, weeks)
  return <>
    <PageHeading title="Ассистент" description={formatDay(today)} action={layout.action} />
    <div className="panel-stack">
      <StarterOffer />
      {typeof notice === "string" && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      {data && <div className="assistant-layout"><section aria-label={next || !current && !active ? "Следующая тренировка" : "Сегодняшняя тренировка"} className="surface atlas-panel assistant-day">
        <div className="data-actions">{['Текущая', 'Следующая'].map((label,i) => <button type="button" key={label} aria-pressed={next === Boolean(i)} className="data-button" onClick={() => setNext(Boolean(i))}>{label}</button>)}</div>
        {active && !next ? <><h2>{active.name}</h2><p>{active.flow ? phases[active.flow.phase] : "Тренировка"} · {progress?.progress}%</p><progress className="guide-progress" max={100} value={progress?.progress}/><Link className="data-button data-button-accent atlas-primary" to={sessionPath(active.id)}>Продолжить тренировку</Link></> :
          <>{!next && !current && <p>Сегодня день отдыха.</p>}{plan ? <><p>{formatDay(plan.date)}</p><PlannedCard assistant key={plan.id} plan={plan} exercises={data.exercises}
            template={data.templates.find(t => t.id === plan.templateId)} cycle={data.cycles.find(c => c.id === plan.cycleId)} onChanged={reload}
            onEdit={() => navigate('/calendar?date=' + plan.date + '&edit=' + encodeURIComponent(plan.id))} /></> :
            <p>Ближайшее занятие пока не запланировано. <Link to="/calendar">Открыть календарь</Link></p>}</>}
      </section><aside className="assistant-aside"><PersonalizedCards layout={layout} columns={false} cards={[
        {id: 'cycle', title: 'Текущий цикл', optional: true, content: cycle ? <header className="starter-inset"><strong>{cycle.name}</strong>{week && <><p>Неделя {week.number} из {weeks?.length} · {weekTypes[week.type]}</p>
          <progress className="guide-progress" value={week.number} max={weeks?.length} /></>}</header> : null},
        {id: 'next', title: 'Следующее занятие', optional: true, content: alternate ? <section className="surface"><small>{next ? "Ближайшее занятие" : "Следующее занятие"}</small><h2>{data.templates.find(t=>t.id===alternate.templateId)?.name}</h2><p>{formatDay(alternate.date)}</p></section> : null},
        {id: 'quick', title: 'Быстрые настройки', optional: true, content: <CollapsiblePanel className="surface" title="Быстрые настройки"><div className="data-actions"><Link to="/calendar">Расписание</Link><Link to="/workouts">Программы и упражнения</Link></div></CollapsiblePanel>},
        ]} />
        {!active && <WorkoutLaunch templates={data.templates} />}
      </aside></div>}
    </div>
  </>
}
