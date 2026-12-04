import { PersonalizedCards } from '../../components/PersonalizedCards'
import { useCardLayout } from '../../components/useCardLayout'
import { PeriodPanel } from '../wellness/PeriodPanel'
import { useWellness } from '../wellness/useWellness'
import { periodOn } from '../../domain/wellness'
import { ScenarioLibrary } from '../library/ScenarioLibrary'
import { Link, useSearchParams } from 'react-router-dom'
import { workoutDate } from '../../domain/sessions'
import { nextPlanned, plannedStatuses } from '../../domain/schedule'
import { canRun, useScheduleData, PlanForm, PlannedCard, SessionDayResult, sessionPath } from './PlannedWorkout'
import { CyclePanel } from './CyclePanel'
import { ScheduleEditor } from './ScheduleEditor'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { PageHeading } from '../../components/ui'
import { atlasRepository } from '../../data/repository'
import { formatDay, formatMonth, isDate, monthGrid, moveMonth, todayDate } from '../../domain/dates'
import { alignFutureWeeks, cycleWeeks, weekOnDate, weekTypes } from '../../domain/training'
import type { TrainingCycle, TrainingWeek } from '../../domain/training'
import { Choices, Field, errorMessage } from '../formFields'
import type { SaveBeforeLeave } from '../useUnsavedChanges'
import { useUnsavedChanges } from '../useUnsavedChanges'
import { useStoredData } from '../useStoredData'
import { CycleEditor } from './CycleEditor'
import { loadCycles } from './cycleData'

const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']
const markersLegend = { planned: 'Запланирована', active: 'Выполняется', completed: 'Выполнена' } as const
type Marker = keyof typeof markersLegend
const numberFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 })

interface CycleWeeks {
  cycle: TrainingCycle
  weeks: TrainingWeek[]
}

function weeksOnDay(entries: CycleWeeks[], date: string) {
  return entries.flatMap(({ cycle, weeks }) => {
    if (date < cycle.start || date > cycle.end) return []
    const week = weekOnDate(cycle, date, weeks)
    return week ? [{ cycle, week }] : []
  })
}

function WeekPanel({ cycle, week, onSaved, onEditState }: {
  cycle: TrainingCycle; week: TrainingWeek; onSaved: () => void; onEditState: (dirty: boolean, busy: boolean) => void
}) {
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  const lock = useRef(false)
  useLayoutEffect(() => onEditState(dirty, busy), [dirty, busy, onEditState])
  const [error, setError] = useState<string>()
  const { weightFactor, setFactor, rir } = cycle.factors[week.type]

  async function save(form: HTMLFormElement) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError(undefined)
    try {
      const selected = new FormData(form).get('week-type')
      const type = (Object.keys(weekTypes) as Array<keyof typeof weekTypes>).find((type) => type === selected)
      await atlasRepository.setWeekType(cycle.id, week.monday, type)
      setDirty(false)
      onSaved()
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  return (
    <section className="selected-week" aria-label="Параметры недели">
      <h3>Неделя {week.number} · {cycle.name}</h3>
      <p>{formatDay(week.start)} – {formatDay(week.end)} · {weekTypes[week.type]}{week.manual && ' · Вручную'}</p>
      <p>Рабочие веса ×{numberFormat.format(weightFactor)} · Подходы ×{numberFormat.format(setFactor)} · RIR {rir}</p>
      <form className="week-form" onSubmit={(event) => {
        event.preventDefault()
        void save(event.currentTarget)
      }}>
        <Field label="Тип недели">
          <Choices name="week-type" options={{ '': 'По последовательности', ...weekTypes }}
            defaultValue={week.manual ? week.type : ''} disabled={busy} onChange={() => setDirty(true)} />
        </Field>
        <button className="data-button" disabled={busy}>Сохранить неделю</button>
      </form>
      {error && <p role="alert" className="storage-error">{error}</p>}
    </section>
  )
}

export function CalendarPage() {
  const layout = useCardLayout('calendar')
  const today = todayDate()
  const [parameters] = useSearchParams()
  const requestedDate = parameters.get('date')
  const initialDate = isDate(requestedDate) ? requestedDate : today
  const [month, setMonth] = useState(initialDate.slice(0, 7))
  const [day, setDay] = useState(initialDate)
  const [positionRequest, setPositionRequest] = useState<{ key: string }>()
  const [planEditor, setPlanEditor] = useState<string | undefined>(() => parameters.get('edit') ?? undefined)
  const { data: schedule, reload: reloadSchedule, error: scheduleError } = useScheduleData()
  const [selectedId, setSelectedId] = useState<string | undefined>(() => parameters.get('cycle') ?? undefined)
  const [editor, setEditor] = useState<{ cycle?: TrainingCycle }>()
  const [deleting, setDeleting] = useState<TrainingCycle>()
  const [cycleEdit, setCycleEdit] = useState({ dirty: false, busy: false })
  const [planEdit, setPlanEdit] = useState<{ dirty: boolean; busy: boolean; save: SaveBeforeLeave | undefined }>({
    dirty: false, busy: false, save: undefined,
  })
  const reportPlanEdit = useCallback((dirty: boolean, busy: boolean, save?: SaveBeforeLeave) => setPlanEdit({ dirty, busy, save }), [])
  const [weekEdit, setWeekEdit] = useState({ dirty: false, busy: false })
  const [scenarioEdit, setScenarioEdit] = useState({ dirty: false, busy: false })
  const reportScenarioEdit = useCallback((dirty: boolean, busy: boolean) => setScenarioEdit({ dirty, busy }), [])
  const [weekRevision, setWeekRevision] = useState(0)
  const reportCycleEdit = useCallback((dirty: boolean, busy: boolean) => setCycleEdit({ dirty, busy }), [])
  const reportWeekEdit = useCallback((dirty: boolean, busy: boolean) => setWeekEdit({ dirty, busy }), [])
  const [notice, setNotice] = useState<string>()
  const deleteLock = useRef(false)
  const [deleteError, setDeleteError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const { request, dialog } = useUnsavedChanges(cycleEdit.dirty || planEdit.dirty || weekEdit.dirty || scenarioEdit.dirty, cycleEdit.busy || planEdit.busy || weekEdit.busy || scenarioEdit.busy || busy, planEdit.dirty ? planEdit.save : undefined)
  const editorAnchor = useRef<HTMLDivElement>(null)
  const { data, error, reload } = useStoredData(loadCycles)
  const timeline = useMemo(() => data?.map((cycle) => ({ cycle, weeks: cycleWeeks(cycle) })) ?? [], [data])
  const onDay = weeksOnDay(timeline, day)
  const chosenWeek = onDay.find(({ cycle }) => cycle.id === selectedId) ?? onDay[0]
  const selected = data?.find((cycle) => cycle.id === selectedId) ?? chosenWeek?.cycle
  const future = nextPlanned(schedule?.planned ?? [], selected?.id, today)
  const selectedPlans = schedule?.planned.filter((row) => row.date === day && !row.sessionId) ?? []
  const wellness = useWellness().data
  const selectedResults = schedule?.sessions.filter((session) => workoutDate(session) === day) ?? []

  const markers = useMemo(() => {
    const days = new Map<string, Marker[]>()
    function add(date: string, status: Marker) {
      const day = days.get(date)
      if (day) day.push(status)
      else days.set(date, [status])
    }
    for (const row of schedule?.planned ?? []) {
      if (row.status === 'planned') add(row.date, row.status)
    }
    for (const session of schedule?.sessions ?? []) add(workoutDate(session), session.endedAt === null ? 'active' : 'completed')
    return days
  }, [schedule])

  function selectDate(value: string) {
    setPositionRequest(undefined)
    setPlanEditor(undefined)
    setDay(value)
    setMonth(value.slice(0, 7))
  }

  function changeMonth(delta: number) {
    const next = moveMonth(month, delta)
    if (next !== month) selectDate(`${next}-01`)
  }

  function selectCycle(cycle: TrainingCycle) {
    setSelectedId(cycle.id)
    selectDate(today >= cycle.start && today <= cycle.end ? today : cycle.start)
  }

  function switchDay(action: () => void) {
    if (weekEdit.busy || planEdit.busy) return
    if (weekEdit.dirty || planEdit.dirty) request(() => {
      if (weekEdit.dirty) {
        setWeekEdit({ dirty: false, busy: false })
        setWeekRevision((value) => value + 1)
      }
      action()
    })
    else action()
  }

  function closeEditor() {
    setEditor(undefined)
    setCycleEdit({ dirty: false, busy: false })
  }

  function showEditor(cycle?: TrainingCycle) {
    if (editor && editor.cycle?.id === cycle?.id) {
      editorAnchor.current?.focus()
      return
    }
    request(() => {
      setCycleEdit({ dirty: false, busy: false })
      setEditor(cycle ? { cycle } : {})
      setNotice(undefined)
      requestAnimationFrame(() => {
        editorAnchor.current?.focus({ preventScroll: true })
        editorAnchor.current?.scrollIntoView({ block: 'start' })
      })
    })
  }

  async function removeCycle() {
    if (!deleting || deleteLock.current) return
    deleteLock.current = true
    setBusy(true)
    setDeleteError(undefined)
    try {
      await atlasRepository.deleteCycle(deleting.id)
      reloadSchedule()
      setDeleting(undefined)
      if (selectedId === deleting.id) setSelectedId(undefined)
      setNotice('Цикл удалён.')
      reload()
    } catch (cause) {
      setDeleteError(errorMessage(cause))
    } finally {
      deleteLock.current = false
      setBusy(false)
    }
  }

  function renderCycle(cycle: TrainingCycle) {
    return <button className="data-button atlas-cycle-pick" key={cycle.id} type="button"
      onClick={() => switchDay(() => selectCycle(cycle))}>{cycle.name}</button>
  }

  return (
    <>
      <PageHeading title="Календарь" description="Тренировочные циклы и периодизация нагрузки" action={layout.action} />
      <PersonalizedCards className="calendar-cards" layout={layout} cards={[
        { id: "month", title: "Календарь занятий", column: 1, content: (
        <section className="surface atlas-panel atlas-calendar" aria-labelledby="month-title">
          <header className="month-header">
            <h2 id="month-title" aria-live="polite">{formatMonth(month)}</h2>
            <div className="atlas-month-nav">
              <button className="data-button" type="button" onClick={() => switchDay(() => selectDate(today))}>Сегодня</button>
              <button className="data-button" type="button" onClick={() => switchDay(() => changeMonth(-1))} aria-label="Предыдущий месяц"><ChevronLeft size={16} aria-hidden="true" /></button>
              <button className="data-button" type="button" onClick={() => switchDay(() => changeMonth(1))} aria-label="Следующий месяц"><ChevronRight size={16} aria-hidden="true" /></button>
            </div>
          </header>
          <div className="month-grid">
            {weekdays.map((weekday) => <span className="calendar-weekday" key={weekday}>{weekday}</span>)}
            {monthGrid(month).map((date) => {
              const entries = weeksOnDay(timeline, date)
              const active = entries.find(({ cycle }) => cycle.id === selectedId) ?? entries[0]
              const starts = entries.some(({ cycle }) => cycle.start === date)
              const ends = entries.some(({ cycle }) => cycle.end === date)
              const dayStatuses = markers.get(date) ?? []
              const marker = (['active', 'completed', 'planned'] as const).find((status) => dayStatuses.includes(status))
              const period = wellness && periodOn(wellness.periods, wellness.settings, date)
              const outside = !date.startsWith(month)
              return (
                <button key={date} className="calendar-day" type="button"
                  disabled={date < '1900-01-01' || date > '9998-12-31'}
                  data-outside={outside} data-week={active?.week.type} aria-pressed={date === day}
                  aria-current={date === today ? 'date' : undefined}
                  aria-label={[date, ...new Set(dayStatuses.map((status) => plannedStatuses[status])), period && (period.kind === 'actual' ? 'Менструация, подтверждено' : 'Менструация, предположительно'), dayStatuses.length > 1 && `Тренировок: ${dayStatuses.length}`, active && weekTypes[active.week.type], starts && 'Начало цикла', ends && 'Конец цикла', entries.length > 1 && `Циклов: ${entries.length}`].filter(Boolean).join(', ')}
                  onClick={() => switchDay(() => {
                    selectDate(date)
                    setSelectedId(active?.cycle.id)
                  })}>
                  <span>{Number(date.slice(-2))}</span>
                  {period && <i className="period-marker" data-period={period.kind} aria-hidden="true" />}
                  {marker && <span className="atlas-day-bar" data-status={marker} data-multiple={dayStatuses.length > 1} aria-hidden="true" />}
                </button>
              )
            })}
          </div>
          <div className="calendar-legend">
            {Object.entries(weekTypes).map(([type, label]) => <span key={type} data-week={type}>{label}</span>)}
            {Object.entries(markersLegend).map(([status, label]) => <span key={status}>
              <i className="atlas-legend-bar" data-status={status} aria-hidden="true" />{label}</span>)}
          </div>
          {wellness?.settings.periods && <p className="data-description period-legend"><span><i data-period="actual" /> Подтверждено</span><span><i data-period="estimate" /> Предположительно</span></p>}
          <details className="atlas-calendar-settings">
            <summary>Переход по годам</summary>
            <div className="month-controls">
              <button className="data-button" type="button" onClick={() => switchDay(() => changeMonth(-12))} aria-label="Предыдущий год">− год</button>
              <button className="data-button" type="button" onClick={() => switchDay(() => changeMonth(12))} aria-label="Следующий год">+ год</button>
            </div>
          </details>
        </section>

        ) },
        { id: "cycles", title: "Тренировочные циклы", column: 2, content: (
        <section className="atlas-cycle-column cycles-list" aria-labelledby="cycles-title">
          <header className="month-header">
            <h2 id="cycles-title">Тренировочные циклы</h2>
            <button className="data-button data-button-accent" type="button" onClick={() => showEditor()}>
              <Plus size={16} aria-hidden="true" /> Новый цикл
            </button>
          </header>
          {notice && <p className="data-feedback" role="status">{notice}</p>}
          {error && <>
            <p className="storage-error" role="alert">{error}</p>
            <button className="data-button" type="button" onClick={reload}>Повторить загрузку</button>
          </>}
          {!data && !error && <p className="data-description">Загрузка циклов…</p>}
          {data?.length === 0 && <p className="data-description">Циклов пока нет.</p>}
          {data?.filter((cycle) => cycle.end >= today && cycle.id !== selected?.id).map(renderCycle)}
          {data?.some((cycle) => cycle.end < today && cycle.id !== selected?.id) && (
            <details className="cycle-history">
              <summary>История завершённых циклов</summary>
              {data.filter((cycle) => cycle.end < today && cycle.id !== selected?.id).map(renderCycle)}
            </details>
          )}
          {selected && (
            <CyclePanel cycle={selected} today={today} data={schedule} label="Параметры цикла"
              title={selected.start > today ? 'Запланированный цикл' : selected.end < today ? 'Завершённый цикл' : 'Текущий цикл'}
              onSelect={() => switchDay(() => selectCycle(selected))}>
              {schedule && <ScheduleEditor key={selected.id} cycle={selected}
                initialOpen={parameters.get('schedule') === '1'} templates={schedule.templates.filter(canRun)} onSaved={() => {
                  setNotice('Расписание сохранено.')
                  reload()
                  reloadSchedule()
                }} />}
              {alignFutureWeeks(selected,today) !== selected && <details><summary>Перейти на недели от начала цикла</summary>
                <p>Начатая неделя сохраняет границы. Ниже показаны будущие недели. Даты занятий сохранятся.</p>
                {cycleWeeks(alignFutureWeeks(selected,today)).filter(w => w.end > today).map(w =>
                  <p key={w.start}>{formatDay(w.start)} – {formatDay(w.end)} · {weekTypes[w.type]}</p>)}
                <button className="data-button" onClick={async () => {
                  try {await atlasRepository.alignCycle(selected);reload();reloadSchedule()} catch (cause) {setNotice(errorMessage(cause))}
                }}>Применить будущие границы</button></details>}
              {selected.notes && <p className="cycle-notes-text">{selected.notes}</p>}
              <div className="data-actions">
                <button className="data-button" type="button" onClick={() => showEditor(selected)}>Редактировать</button>
                <button className="data-button data-button-danger" type="button" onClick={() => request(() => {
                  closeEditor()
                  setWeekEdit({ dirty: false, busy: false })
                  setWeekRevision((value) => value + 1)
                  setNotice(undefined)
                  setDeleteError(undefined)
                  setDeleting(selected)
                })}>Удалить цикл</button>
              </div>
            </CyclePanel>
          )}
        </section>) },
          { id: 'day', title: 'Тренировки на выбранную дату', content: <div className="surface atlas-panel">
          {onDay.length > 1 && (
            <Field label="Цикл на выбранную дату">
              <Choices value={chosenWeek?.cycle.id ?? ''} options={Object.fromEntries(onDay.map(({ cycle }) => [cycle.id, cycle.name]))}
                onChange={(event) => {
                  const id = event.currentTarget.value
                  switchDay(() => setSelectedId(id))
                }} />
            </Field>
          )}
          <section className="selected-week" aria-label="Тренировки на выбранную дату">
            <h3>{formatDay(day)}</h3>
            {scheduleError && <p className="storage-error" role="alert">{scheduleError}</p>}
            {selectedResults.map((session) =>
              <SessionDayResult key={session.id} session={session} />)}
            {schedule && selectedPlans.map((row) =>
              <PlannedCard key={row.id} plan={row} exercises={schedule.exercises} template={schedule.templates.find(({ id }) => id === row.templateId)}
                cycle={schedule.cycles.find(({ id }) => id === row.cycleId)}
                onEdit={() => { if (planEditor !== row.id) switchDay(() => setPlanEditor(row.id)) }} onEditPosition={(key) => {
                  if (planEditor === row.id) setPositionRequest({ key })
                  else switchDay(() => { setPlanEditor(row.id); setPositionRequest({ key }) })
                }} onChanged={reloadSchedule} onMoved={(date) => {
                  switchDay(() => selectDate(date))
                  reloadSchedule()
                  setNotice('Занятие перенесено.')
                }} />)}
            {schedule?.templates.some(canRun) && <button className="data-button" type="button"
              onClick={() => { if (planEditor !== 'new') switchDay(() => setPlanEditor('new')) }}>Добавить тренировку</button>}
            {schedule && planEditor && (() => {
              const plan = schedule.planned.find(({ id }) => id === planEditor)
              const cycle = plan ? schedule.cycles.find(({ id }) => id === plan.cycleId) : chosenWeek?.cycle
              if (!plan && planEditor !== 'new') return null
              if (plan?.status === 'active' && plan.sessionId && !planEdit.dirty) return <Link className="data-button"
                to={sessionPath(plan.sessionId) + '?mode=advanced'}>Изменить активную тренировку</Link>
              if (plan && plan.status !== 'planned' && !planEdit.dirty) return null
              return <PlanForm key={planEditor} plan={plan} positionRequest={positionRequest} cycle={cycle} date={day} templates={schedule.templates}
                exercises={schedule.exercises} onEditState={reportPlanEdit} onClose={() => request(() => { setPositionRequest(undefined); setPlanEditor(undefined) })} onSaved={() => {
                  setPositionRequest(undefined)
                  setPlanEditor(undefined)
                  reloadSchedule()
                  setNotice('Занятие сохранено.')
                }} />
            })()}
          </section>
          {schedule && future && !selectedPlans.length && !selectedResults.length && <section className="selected-week" aria-label="Следующая тренировка">
            <h3 className="atlas-kicker">Следующая тренировка</h3>
            <PlannedCard plan={future} compact exercises={schedule.exercises} template={schedule.templates.find(({ id }) => id === future.templateId)}
              cycle={schedule.cycles.find(({ id }) => id === future.cycleId)} onChanged={reloadSchedule}
              onEdit={() => switchDay(() => { selectDate(future.date); setPlanEditor(future.id) })}
              onEditPosition={(key) => switchDay(() => { selectDate(future.date); setPlanEditor(future.id); setPositionRequest({ key }) })} onMoved={(date) => {
                switchDay(() => selectDate(date))
                reloadSchedule()
              }} />
          </section>}

          </div> },
            { id: 'nutrition', title: 'Питание на этот день', optional: true, content:
              <section className="calendar-nutrition" aria-label="Питание на выбранный день">
                <Link className="data-button" to={`/nutrition?date=${day}`}>Открыть питание на выбранный день</Link>
              </section> },
            { id: 'period', title: 'Менструальный цикл', optional: true, content: wellness?.settings.periods ?
              <PeriodPanel data={wellness} today={today} date={day} sessions={schedule?.sessions ?? []} calendar /> : null },
            { id: 'week', title: 'Параметры тренировочной недели', content: chosenWeek ? <details className="atlas-calendar-settings atlas-calendar-week">
            <summary>Параметры тренировочной недели</summary>
            <WeekPanel key={`${chosenWeek.cycle.id}:${chosenWeek.week.monday}:${chosenWeek.week.type}:${chosenWeek.week.manual}:${weekRevision}`}
              {...chosenWeek} onEditState={reportWeekEdit} onSaved={() => { setNotice('Неделя сохранена.'); reload(); reloadSchedule() }} />
          </details> : null },
      ]} />

      <ScenarioLibrary reportEdit={reportScenarioEdit} requestExit={request} />
      <div ref={editorAnchor} tabIndex={-1} className="cycle-editor-anchor">
        {editor && <CycleEditor key={editor.cycle?.id ?? 'new'} cycle={editor.cycle} day={day}
          onEditState={reportCycleEdit} onCancel={() => request(closeEditor)} onSaved={(cycle) => {
            closeEditor()
            setNotice('Цикл сохранён.')
            reloadSchedule()
            switchDay(() => selectCycle(cycle))
            reload()
            document.getElementById('page-title')?.focus()
          }} />}
      </div>
      {dialog}
      <ConfirmDialog open={deleting !== undefined} title="Удалить тренировочный цикл?"
        busy={busy} danger error={deleteError} confirmLabel="Удалить цикл"
        onCancel={() => setDeleting(undefined)} onConfirm={() => void removeCycle()}>
        <p>«{deleting?.name}» и его расписание будут удалены. Выполненные тренировки сохранятся.</p>
      </ConfirmDialog>
    </>
  )
}
