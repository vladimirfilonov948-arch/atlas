import { Link } from 'react-router-dom'
import { useCardSize } from '../../components/PersonalizedCards'
import { PanelEmpty } from '../../components/ui'
import type { ReactNode } from 'react'
import { formatDay } from '../../domain/dates'
import { cycleWorkoutProgress } from '../../domain/schedule'
import { cycleProgress, cycleTypes, cycleWeeks, weekTypes } from '../../domain/training'
import type { TrainingCycle } from '../../domain/training'
import type { loadSchedule } from './PlannedWorkout'

type CycleData = Awaited<ReturnType<typeof loadSchedule>>

function ProgressMetric({ title, value, total, remaining, percent, units, completed = false }: {
  title: string; value: number; total: number; remaining: number; percent: number; units: string; completed?: boolean
}) {
  return <div className="atlas-cycle-metric" data-completed={completed}>
    <div><strong>{title}</strong><span>{percent}%</span></div>
    <div><span><b>{value}</b> / {total} {units}</span><span>Осталось {remaining}</span></div>
    <progress aria-label={title} value={percent} max={100} />
  </div>
}

export function CyclePanel({ cycle, today, data, title = 'Текущий цикл', showPlan = true, label, onSelect, children }: {
  cycle: TrainingCycle; today: string; data?: CycleData | undefined; title?: string; showPlan?: boolean; label?: string; onSelect?: () => void; children?: ReactNode
}) {
  const size = useCardSize()
  const time = cycleProgress(cycle, today)
  const weeks = cycleWeeks(cycle)
  const week = weeks.find((item) => item.number === time.week)
  const training = cycleWorkoutProgress(cycle.id, data?.planned ?? [], data?.sessions ?? [])
  return <section className="surface atlas-panel atlas-cycle" aria-label={label ?? title}>
    <span className="atlas-kicker">{title}</span>
    <h2>{onSelect ? <button className="atlas-cycle-name" type="button" onClick={onSelect}>{cycle.name}</button> : cycle.name}</h2>
    <p className="data-description">{cycleTypes[cycle.type]} · {formatDay(cycle.start)} – {formatDay(cycle.end)}</p>
    {size === 'S' ? <>
      <strong className="widget-metric">{week ? week.number + ' / ' + weeks.length : weeks.length} нед.</strong>
      <progress className="guide-progress" value={time.percent} max={100} aria-label="Продолжительность цикла" />
    </> : <>
    <dl className="atlas-cycle-weights">
      <div><dt>Стартовый вес</dt><dd>{cycle.startWeight === undefined ? '—' : `${cycle.startWeight} кг`}</dd></div>
      <div><dt>Целевой вес</dt><dd>{cycle.targetWeight === undefined ? '—' : `${cycle.targetWeight} кг`}</dd></div>
    </dl>
    <div className="atlas-cycle-metrics">
      <ProgressMetric title="Продолжительность цикла" value={time.elapsed} total={time.total} remaining={time.remaining} percent={time.percent} units="дн." />
      {(showPlan || size === 'L') && <PlanMetrics training={training} />}
    </div>
    <dl className="atlas-cycle-tiles">
      <div><dt>{week ? 'Текущая неделя' : 'Недели цикла'}</dt><dd>{week ? `${week.number} / ${weeks.length}` : weeks.length}</dd>
        {week && <dt>{weekTypes[week.type]}</dt>}</div>
      <div><dt>{showPlan ? 'Выполнено подходов' : 'Рабочие подходы'}</dt><dd>{showPlan ? training.sets : training.work}</dd>
        {showPlan ? <dt>За этот цикл</dt> : <dt><span className="warmup-mark">Разминка · {training.warmup} подх.</span></dt>}</div>
    </dl>
    {size === 'L' && cycle.notes && <p className="cycle-notes-text">{cycle.notes}</p>}
    {children}</>}
    <Link className="return-link" to={'/analytics?compare=1&cycleA=' + encodeURIComponent(cycle.id) + '#cycle-comparison'}>Сравнить циклы</Link>
  </section>
}

function PlanMetrics({ training }: { training: ReturnType<typeof cycleWorkoutProgress> }) {
  return <>
      <ProgressMetric title="Тренировочный план" value={training.completed} total={training.total} remaining={training.waiting} percent={training.percent} units="занятий" completed />
      {(training.skipped > 0 || training.cancelled > 0 || training.unscheduled > 0 || training.active > 0) && <p className="data-description atlas-cycle-counts">
        Пропущено {training.skipped} · Отменено {training.cancelled} · Вне плана {training.unscheduled}{training.active > 0 && ` · В процессе ${training.active}`}
      </p>}
  </>
}

export function CyclePlanHome({ cycle, data }: { cycle?: TrainingCycle | undefined; data?: CycleData | undefined }) {
  return <section className="surface atlas-panel" aria-label="Выполнение тренировочного плана">
    {cycle ? <PlanMetrics training={cycleWorkoutProgress(cycle.id, data?.planned ?? [], data?.sessions ?? [])} /> :
      <PanelEmpty description="Добавь цикл, чтобы отслеживать выполнение плана." to="/calendar" action="Открыть календарь" />}
  </section>
}
