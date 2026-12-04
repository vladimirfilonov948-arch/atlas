import { HorizontalBrowse } from '../components/HorizontalBrowse'
import { IntakePanel } from './wellness/IntakePanel'
import { useNutrition } from './nutrition/useNutrition'
import { calculateNutrition } from '../domain/nutrition'
import { atlasRepository } from '../data/repository'
import { useCallback } from 'react'
import { useStoredData } from './useStoredData'
import { ExercisePlanMatrix, sessionPlanMetrics } from './workouts/ExercisePlanMatrix'
import { TrainingHighlights } from './insights/TrainingHighlights'
import { WeightHome } from './measurements/MeasurementsPage'
import { AdaptationSummary, NutritionSummary } from './nutrition/NutritionSummary'
import { ArrowUpRight, CalendarDays } from 'lucide-react'
import { Link } from 'react-router-dom'
import { formatDay, todayDate } from '../domain/dates'
import { nextPlanned } from '../domain/schedule'
import { sessionDuration, workoutDate } from '../domain/sessions'
import { sections } from '../app/sections'
import { PageHeading, PanelEmpty } from '../components/ui'
import { PersonalizedCards } from '../components/PersonalizedCards'
import { useCardLayout } from '../components/useCardLayout'
import { CollapsiblePanel } from '../components/CollapsiblePanel'
import { panelNames } from '../domain/libraryPreferences'
import type { PanelId } from '../domain/libraryPreferences'
import { useScheduleData } from './calendar/PlannedWorkout'
import { CyclePanel, CyclePlanHome } from './calendar/CyclePanel'

import { useLibraryPreferences } from './library/useLibraryPreferences'
import { TrainingProfilePanel } from './insights/TrainingProfilePanel'

const desktopCardOrder: readonly PanelId[] = ['cycle', 'nutrition', 'weight', 'completion', 'starter']

export function HomePage() {
  const layout = useCardLayout('dashboard')
  const today = todayDate()
  const { data, error } = useScheduleData()
  const { data: preferences, ready, error: preferencesError } = useLibraryPreferences()
  const active = data?.sessions.find((session) => session.endedAt === null)
  const cycle = data?.cycles.filter((item) => item.start <= today && item.end >= today)
    .sort((a, b) => b.start.localeCompare(a.start))[0]
  const plannedToday = data?.planned.filter((row) => row.date === today && row.status === 'planned') ?? []
  const doneToday = data?.sessions.filter((session) => session.endedAt !== null && workoutDate(session) === today) ?? []
  const next = nextPlanned(data?.planned ?? [], undefined, today)
  const targetData = useNutrition().data
  const targetResult = targetData ? calculateNutrition({ ...targetData, today }, today) : undefined
  const energy = targetResult && !('problem' in targetResult) ? targetResult.day.calories : undefined
  const training = plannedToday.length > 0 || doneToday.length > 0 || (active && workoutDate(active) === today) || false
  const wantGoals = !(layout.positions.find(position => position.id === 'nextGoals')?.hidden ??
    !preferences.panels.some(panel => panel.id === 'nextGoals' && panel.visible))
  const goalsLoader = useCallback(() => wantGoals && next ? atlasRepository.previewPlanned(next.id) : Promise.resolve(undefined), [wantGoals, next?.id])
  const upcoming = useStoredData(goalsLoader).data
  const calendar = <Link className="data-button" to={sections.calendar.path}>Посмотреть календарь <ArrowUpRight size={13} aria-hidden="true" /></Link>
  const panels = {
    cycle: cycle ? <CyclePanel cycle={cycle} today={today} data={data} showPlan={false}>
      <div className="atlas-center">
        <Link className="data-button" to={`/calendar?cycle=${encodeURIComponent(cycle.id)}&schedule=1`}>Расписание цикла</Link>
      </div>
    </CyclePanel> : <section className="dashboard-empty" aria-label="Текущий тренировочный цикл">
      {data && <p className="data-description">Активного цикла нет.</p>}{calendar}
    </section>,
    starter: <PanelEmpty description="Подбери программу и расписание под свои цели." to="/start" action="Открыть мастер настройки" />,
    today: null,
    nutrition: <NutritionSummary />,
    intake: <IntakePanel date={today} today={today} training={training} home="calories" target={energy} macros={targetResult && !('problem' in targetResult) ? targetResult.day.macros : undefined} />,
    water: <IntakePanel date={today} today={today} training={training} home="water" />,
    recovery: <IntakePanel date={today} today={today} training={training} home="recovery" duration={[...doneToday, ...(active && workoutDate(active) === today ? [active] : [])]
      .reduce((sum, item) => sum + (item.manualDurationSeconds ?? sessionDuration(item, Date.now()) / 1000), 0)} />,
    nextGoals: <section className="surface atlas-panel"><h2>Цели следующей тренировки</h2>
      {upcoming?.exercises.length ? <HorizontalBrowse label="Упражнения следующей тренировки">
        {upcoming.exercises.slice(0, 5).map((item) => <ExercisePlanMatrix key={item.id} name={item.name}
          metrics={sessionPlanMetrics(item)} />)}
      </HorizontalBrowse> : <div className="dashboard-empty"><p className="data-description">Добавь занятие в календарь и укажи рабочие веса, если они нужны.</p>{calendar}</div>}
    </section>,
    weight: <WeightHome />,
    completion: <CyclePlanHome cycle={cycle} data={data} />,
    profile: <TrainingProfilePanel data={data} compact />,
    strength: true,
    records: true,
    adaptation: <AdaptationSummary />,
    next: null,
  }
  const cards = preferences.panels.flatMap(({ id, visible }) => {
    const content = panels[id]
    if (!content) return []
    const sizes = id === 'weight' || id === 'water' || id === 'nutrition' || id === 'cycle' ? ['S', 'M', 'L'] as const : undefined
    return [{ id, title: panelNames[id], visible, optional: true, ...(sizes ? { sizes } : {}),
      content: id === 'strength' || id === 'records' ? <TrainingHighlights sessions={data?.sessions ?? []} kind={id} />
        : <CollapsiblePanel className="surface atlas-panel dashboard-panel" title={panelNames[id]} defaultOpen>{content}</CollapsiblePanel> }]
  })
  const visibleCards = cards.filter(({ visible }) => visible)
  const standardDesktop = !!cycle && layout.device === 'desktop' && visibleCards.length === desktopCardOrder.length &&
    visibleCards.every(({ id }, index) => id === desktopCardOrder[index]) &&
    layout.positions.every(({ size, rank, column, hidden }) =>
      size === undefined && rank === undefined && column === undefined && hidden === undefined)
  return <>
    <PageHeading title="Дашборд" description={formatDay(today)} action={layout.action} />
    {(error || preferencesError) && <p role="alert" className="storage-error">{error ?? preferencesError}</p>}
    {ready && <PersonalizedCards layout={layout} className={standardDesktop ? 'home-training-stack dashboard-wide-cycle' : 'home-training-stack'}
      alignedRows wideFirstRow={standardDesktop} cards={cards} />}
    {ready && !preferences.panels.some(({ id, visible }) => panels[id] &&
      !(layout.positions.find(position => position.id === id)?.hidden ?? !visible)) &&
      <PanelEmpty description="Выбери панели через «Настроить карточки» или в настройках." to="/settings" action="Настроить панели" />}
    <Link className="return-link" to="/analytics">Аналитика и прогнозы</Link>
    {!cycle && !active && <section className="hero" aria-labelledby="hero-title">
      <div className="hero-content">
        <h2 id="hero-title">Сила начинается<br />с плана.</h2>
        <p>Запланируйте свой тренировочный цикл.</p>
        <Link to={sections.calendar.path} className="hero-button"><CalendarDays size={16} aria-hidden="true" />
          Открыть календарь <ArrowUpRight size={16} aria-hidden="true" /></Link>
      </div>
    </section>}
  </>
}
