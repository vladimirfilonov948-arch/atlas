import { PersonalizedCards, useCardSize } from '../../components/PersonalizedCards'
import { useCardLayout } from '../../components/useCardLayout'
import { PanelEmpty } from '../../components/ui'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { atlasRepository } from '../../data/repository'
import { activeCycle, cycleTrajectory, dailyWeights, defaultMetrics, movingWeight, orderedMeasurements, weightForecast, weightTrend } from '../../domain/measurements'
import type { Measurement, MeasurementMetric } from '../../domain/measurements'
import { dayNumber, dayString, formatDay, todayDate } from '../../domain/dates'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { PageHeading } from '../../components/ui'
import { useUnsavedChanges } from '../useUnsavedChanges'
import type { SaveBeforeLeave } from '../useUnsavedChanges'
import { Choices, Field, errorMessage, formNumber, formText } from '../formFields'
import { InsightChart, insightNumber as fmt, signedNumber } from '../insights/InsightChart'
import type { ChartLine } from '../insights/InsightChart'

type MeasurementsData = Parameters<Parameters<typeof atlasRepository.watchMeasurements>[0]>[0]
const periods = { week: 'Неделя', month: 'Месяц', cycle: 'Текущий цикл', year: 'Год', all: 'Всё время' }

export function useMeasurements() {
  const [state, setState] = useState<{ data?: MeasurementsData; error?: string }>({})
  const [revision, setRevision] = useState(0)
  useEffect(() => atlasRepository.watchMeasurements((data) => setState({ data }), (cause) => setState({ error: errorMessage(cause) })), [revision])
  return { ...state, refresh: () => setRevision((value) => value + 1) }
}

function MeasurementForm({ metrics, latest, editing, close, saved, onEditState }: {
  metrics: MeasurementMetric[]; latest?: number | undefined; editing?: Measurement | undefined; close: () => void; saved: () => void
  onEditState: (dirty: boolean, busy: boolean, save?: SaveBeforeLeave) => void
}) {
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const element = useRef<HTMLFormElement>(null)
  const [dirty, setDirty] = useState(false)
  const saveRef = useRef<SaveBeforeLeave | undefined>(undefined)
  const saveBeforeLeave = useCallback(() => saveRef.current?.() ?? Promise.resolve(false), [])
  useLayoutEffect(() => onEditState(dirty, busy, saveBeforeLeave), [onEditState, dirty, busy, saveBeforeLeave])
  useLayoutEffect(() => () => onEditState(false, false), [onEditState])
  useLayoutEffect(() => { saveRef.current = submit })

  async function submit() {
    if (lock.current || !element.current?.reportValidity()) return false
    const form = new FormData(element.current)
    const date = formText(form, 'date')
    const notes = formText(form, 'notes')
    const rows = metrics.filter(({ id }) => formText(form, id) !== '').map(({ id }) => ({ metric: id, date,
      value: formNumber(form, id), notes, ...(editing ? { id: editing.id } : {}) }))
    lock.current = true
    setBusy(true)
    setError(undefined)
    try {
      if (!rows.length) throw new Error('Укажи хотя бы один замер.')
      await atlasRepository.saveMeasurements(rows)
      saved()
      return true
    } catch (cause) { setError(errorMessage(cause)); return false }
    finally { lock.current = false; setBusy(false) }
  }

  return <form className="atlas-form insight-form" ref={element} onChange={() => setDirty(true)}
    onSubmit={(event) => { event.preventDefault(); void submit() }}>
    <fieldset disabled={busy}>
      <legend>{editing ? 'Редактирование замера' : metrics[0]?.id === 'weight' ? 'Записать вес' : 'Новые замеры тела'}</legend>
      <div className="atlas-fields">
        <Field label="Дата замера"><input type="date" name="date" max={todayDate()} defaultValue={editing?.date ?? todayDate()} required /></Field>
        {metrics.map(({ id, name, unit }) => <Field key={id} label={`${name}, ${unit}`}>
          <input type="number" inputMode="decimal" step="any" name={id} min={id === 'weight' ? 20 : 0.001}
            max={id === 'weight' ? 500 : 100000} required={metrics.length === 1}
            defaultValue={editing?.value ?? (id === 'weight' ? latest : undefined)} />
        </Field>)}
      </div>
      <Field label="Заметка"><textarea name="notes" rows={2} defaultValue={editing?.notes} maxLength={500} /></Field>
    </fieldset>
    {error && <p className="storage-error" role="alert">{error}</p>}
    <div className="atlas-split-actions"><button className="data-button data-button-accent atlas-primary" disabled={busy}>Сохранить замер</button>
      <button className="data-button" type="button" disabled={busy} onClick={close}>Отмена</button></div>
  </form>
}

function MetricSettings({ metrics, refresh }: { metrics: MeasurementMetric[]; refresh: () => void }) {
  const [selected, setSelected] = useState('')
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const selection = metrics.find(({ id }) => id === selected)
  const builtin = defaultMetrics.some(({ id }) => id === selection?.id)
  async function perform(operation: () => Promise<unknown>) {
    setBusy(true)
    setError(undefined)
    try { await operation(); setDeleting(false); setSelected(''); refresh() }
    catch (cause) { setError(errorMessage(cause)) }
    finally { setBusy(false) }
  }
  return <details className="workout-disclosure insight-metric-settings"><summary>Настроить показатели</summary>
    <Field label="Показатель"><Choices value={selected} onChange={(event) => setSelected(event.target.value)}
      options={{ '': 'Новый показатель', ...Object.fromEntries(metrics.map(({ id, name, hidden }) => [id, name + (hidden ? ' · скрыт' : '')])) }} /></Field>
    <form key={selected} className="atlas-form insight-form" onSubmit={(event) => {
      event.preventDefault()
      const form = new FormData(event.currentTarget)
      void perform(() => atlasRepository.saveMeasurementMetric({
        name: selection && builtin ? selection.name : formText(form, 'name'),
        unit: selection && builtin ? selection.unit : formText(form, 'unit'), hidden: form.has('hidden'),
        ...(selection ? { id: selection.id } : {}),
      }))
    }}>
      <div className="atlas-fields">
        <Field label="Название показателя"><input name="name" defaultValue={selection?.name} maxLength={60} disabled={builtin || busy} required /></Field>
        <Field label="Единица измерения"><input name="unit" defaultValue={selection?.unit ?? 'см'} maxLength={12} disabled={builtin || busy} required /></Field>
      </div>
      <label className="progression-check"><input type="checkbox" name="hidden" defaultChecked={selection?.hidden} />Скрыть показатель</label>
      {error && !deleting && <p className="storage-error" role="alert">{error}</p>}
      <div className="data-actions"><button className="data-button data-button-accent" disabled={busy}>Сохранить показатель</button>
        {selection && !builtin && <button className="data-button data-button-danger" type="button" disabled={busy} onClick={() => setDeleting(true)}>Удалить показатель</button>}</div>
    </form>
    <ConfirmDialog open={deleting} title="Удалить показатель?" confirmLabel="Удалить" busy={busy} danger error={error}
      onCancel={() => setDeleting(false)} onConfirm={() => selection && void perform(() => atlasRepository.deleteMeasurementMetric(selection.id))}>
      <p>Удалить можно показатель, у которого ещё нет замеров.</p>
    </ConfirmDialog>
  </details>
}

export function WeightHome() {
  const size = useCardSize()
  const { data } = useMeasurements()
  const today = todayDate()
  const rows = dailyWeights(data?.measurements ?? [], today).slice(-14)
  const latest = rows.at(-1)
  if (!data) return null
  if (!latest) return <PanelEmpty description="Добавь первый замер, чтобы отслеживать динамику массы тела."
    to="/measurements?record=weight" action="Записать вес" />
  const cycle = activeCycle(data.cycles, today)
  const trajectory = cycle && cycleTrajectory(cycle, today, latest.value)
  const lines: ChartLine[] = [{ name: 'Вес', tone: 'accent', points: size === 'L' && cycle
    ? dailyWeights(data.measurements, today).filter(row => row.date >= cycle.start) : rows, interactive: size === 'L' }]
  const start = trajectory?.plan.startWeight
  const goal = trajectory?.plan.targetWeight
  if (size === 'L' && trajectory && start !== undefined && goal !== undefined) {
    lines.push({ name: 'Исходная цель цикла', tone: 'gold', dashed: true, points: [
      { date: trajectory.plan.start, value: start }, { date: trajectory.plan.end, value: goal },
    ] })
  }
  return <section className="surface atlas-panel insight-home-weight" aria-label="Актуальный вес">
    <h2 className="atlas-kicker">Масса тела</h2>
    <div className="insight-weight-head"><strong>{fmt.format(latest.value)} кг</strong>
      {trajectory?.delta !== undefined && <span>{signedNumber.format(trajectory.delta)} кг за цикл</span>}</div>
    {size === 'L' && (start !== undefined || goal !== undefined) && <dl className="atlas-cycle-weights">
      {start !== undefined && <div><dt>Старт</dt><dd>{fmt.format(start)} кг</dd></div>}
      {goal !== undefined && <div><dt>Цель</dt><dd>{fmt.format(goal)} кг</dd></div>}
    </dl>}
    {size !== 'S' && (rows.length >= 2 || lines.length > 1
      ? <InsightChart compact={size === 'M'} label="Последние взвешивания" lines={lines} />
      : <p className="data-description">Динамика появится после второго замера.</p>)}
    {size !== 'S' && trajectory?.progress !== undefined && <progress className="insight-progress" aria-label="Путь к целевому весу"
      max={100} value={Math.min(100, Math.max(0, trajectory.progress))} />}
    {size !== 'S' && <div className="atlas-split-actions"><Link className="data-button data-button-accent" to="/measurements?record=weight">Записать вес</Link>
      <Link className="data-button" to="/measurements">Подробнее</Link></div>}
  </section>
}

export function MeasurementsPage() {
  const layout = useCardLayout('measurements')
  const [search, setSearch] = useSearchParams()
  const { data, error, refresh } = useMeasurements()
  const [measurementEdit, setMeasurementEdit] = useState<{ dirty: boolean; busy: boolean; save: SaveBeforeLeave | undefined }>({
    dirty: false, busy: false, save: undefined,
  })
  const reportEdit = useCallback((dirty: boolean, busy: boolean, save?: SaveBeforeLeave) => setMeasurementEdit({ dirty, busy, save }), [])
  const leaving = useUnsavedChanges(measurementEdit.dirty, measurementEdit.busy, measurementEdit.save, true)
  const [adding, setAdding] = useState<'weight' | 'body'>()
  const [editing, setEditing] = useState<Measurement>()
  const [deleting, setDeleting] = useState<Measurement>()
  const [deleteError, setDeleteError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [period, setPeriod] = useState<keyof typeof periods>('cycle')
  const [notice, setNotice] = useState<string>()
  const [historyMetric, setHistoryMetric] = useState('weight')
  const formAnchor = useRef<HTMLDivElement>(null)
  const today = todayDate()
  const cycle = activeCycle(data?.cycles ?? [], today)
  const weights = dailyWeights(data?.measurements ?? [], today)
  const latest = weights.at(-1)
  const target = cycle && cycleTrajectory(cycle, today, latest?.value)
  const metrics = data?.metrics ?? defaultMetrics
  const weightMetric = { id: 'weight', name: 'Вес', unit: 'кг', hidden: false }
  const byMetric = new Map([weightMetric, ...metrics].map((metric) => [metric.id, metric]))
  const all = orderedMeasurements(data?.measurements ?? []).reverse()
  const periodStart = period === 'all' ? '1900-01-01' : period === 'cycle' && cycle ? (cycle.baseline ?? cycle).start :
    dayString(dayNumber(today) - (period === 'week' ? 6 : period === 'year' ? 364 : 29))
  const showForecast = period === 'cycle' || period === 'all'
  const inPeriod = ({ date }: { date: string }) => date >= periodStart && date <= today
  const lines: ChartLine[] = [
    { name: 'Взвешивания', tone: 'fact', points: weights.filter(inPeriod), interactive: true },
    { name: 'Средняя за 7 дней', tone: 'accent', points: movingWeight(weights).filter(inPeriod), interactive: true },
  ]
  const originalStart = target?.plan.startWeight
  const originalGoal = target?.plan.targetWeight
  const targetRate = target?.rate
  if (target && originalStart !== undefined && originalGoal !== undefined && targetRate !== undefined && target.plan.end >= periodStart) {
    const start = target.plan.start < periodStart ? periodStart : target.plan.start
    const end = showForecast || target.plan.end < today ? target.plan.end : today
    if (end >= start) lines.push({ name: 'Целевой темп', tone: 'gold', dashed: true, points: [start, end].map((date) => ({
      date, value: date === target.plan.end ? originalGoal :
        originalStart + targetRate * (dayNumber(date) - dayNumber(target.plan.start)) / 7,
    })) })
  }
  const forecast = weightForecast(weights, today)
  if (showForecast && forecast && cycle && dayNumber(cycle.end) > dayNumber(today)) {
    const days = Math.min(28, dayNumber(cycle.end) - dayNumber(today))
    const scenarios = [
      ['Медленный темп', 'gold', forecast.slow], ['Базовый темп', 'accent', forecast.mid], ['Быстрый темп', 'green', forecast.fast],
    ] as const
    for (const [name, tone, rate] of scenarios) lines.push({ name, tone, dashed: true, points: [
      { date: today, value: forecast.value }, { date: dayString(dayNumber(today) + days), value: forecast.value + rate * days / 7 },
    ] })
  }
  const trend = weightTrend(weights, today)
  const activeForm = editing ? [byMetric.get(editing.metric)!] : adding === 'weight' || search.get('record') === 'weight' ? [weightMetric] :
    adding === 'body' ? metrics.filter(({ hidden }) => !hidden) : undefined
  const formMetric = activeForm?.[0]?.id
  useEffect(() => {
    if (formMetric) formAnchor.current?.scrollIntoView?.({ block: 'nearest' })
  }, [formMetric, editing?.id])
  const form = activeForm && <div ref={formAnchor}><MeasurementForm key={editing?.id ?? adding ?? 'weight'} metrics={activeForm}
    editing={editing} latest={latest?.value ?? data?.profile?.weight} onEditState={reportEdit}
    close={() => leaving.request(close)} saved={() => { close(); refresh(); setNotice('Замер сохранён.') }} /></div>
  function close() { setAdding(undefined); setEditing(undefined); if (search.has('record')) setSearch({}, { replace: true }) }

  return <>
    <PageHeading title="Замеры" description={cycle ? '' : 'Масса тела и обхваты'} action={layout.action} />
    {error && <p className="storage-error" role="alert">{error}</p>}
    {notice && <p className="data-feedback" role="status">{notice}</p>}
    <PersonalizedCards layout={layout} cards={[
      { id: 'weight', title: 'Масса тела', content:
<section className="surface atlas-panel insight-panel" aria-label="Масса тела">
        <dl className="insight-weight-grid">
          <div><dt>Стартовый</dt><dd>{originalStart !== undefined ? fmt.format(originalStart) + ' кг' : '—'}</dd></div>
          <div><dt>{latest ? 'Текущий' : data?.profile?.weight ? 'Вес в профиле' : 'Текущий'}</dt>
            <dd>{latest ? fmt.format(latest.value) + ' кг' : data?.profile?.weight ? fmt.format(data.profile.weight) + ' кг' : '—'}</dd>
            {target?.delta !== undefined && <small>{signedNumber.format(target.delta)} кг</small>}</div>
          <div><dt>Целевой</dt><dd>{cycle?.targetWeight !== undefined ? fmt.format(cycle.targetWeight) + ' кг' : '—'}</dd>
            {originalGoal !== undefined && cycle?.targetWeight !== originalGoal && <small>Исходно {fmt.format(originalGoal)} кг</small>}</div>
        </dl>
        {target?.progress !== undefined && <>
          <progress className="insight-progress" aria-label="Путь к целевому весу" value={Math.min(100, Math.max(0, target.progress))} max={100} />
          <p className="data-description">{target.progress}% пути к исходной цели</p>
        </>}
        <div className="insight-block">
          <header className="insight-block-head"><h2>Динамика массы тела</h2>
            <Field label="Период веса"><Choices value={period} options={periods} onChange={(event) => setPeriod(event.target.value as keyof typeof periods)} /></Field></header>
          <InsightChart key={period} label="График массы тела" lines={lines} selectByDate unit="кг" />
          {trend.rate !== undefined && <p className="data-description">Темп за последние 14 дней: {signedNumber.format(trend.rate)} кг/нед.</p>}
          {formMetric === 'weight' ? form : <button className="data-button data-button-accent atlas-primary" type="button"
            onClick={() => leaving.request(() => { setEditing(undefined); setAdding('weight') })}>
            <Plus size={16} aria-hidden="true" /> Записать вес</button>}
        </div>
      </section> },
      { id: 'body', title: 'Обхваты тела', content:
<section className="surface atlas-panel insight-panel insight-body-panel" aria-label="Обхваты тела">
        <h2>{cycle ? 'Изменения за цикл' : 'Обхваты тела'}</h2>
        <dl className="insight-body-list">{metrics.filter(({ hidden }) => !hidden).map((metric) => {
          const rows = all.filter((item) => item.metric === metric.id)
          const current = rows[0]
          const first = cycle && current && current.date <= cycle.end && current.date >= cycle.start &&
            rows.filter((row) => row.date >= cycle.start && row.date <= cycle.end).at(-1)
          const value = current?.value
          const previous = rows[1]?.value
          const changes = value === undefined ? [] : [
            ...(first && first.id !== current?.id ? [signedNumber.format(value - first.value) + ' за цикл'] : []),
            ...(previous !== undefined ? [signedNumber.format(value - previous) + ' к прошлому'] : []),
          ]
          return <div key={metric.id}><dt>{metric.name}</dt>
            <dd>{value === undefined ? '—' : fmt.format(value) + ' ' + metric.unit}</dd>
            {changes.length > 0 && <small>{changes.join(' · ')}</small>}
          </div>
        })}</dl>
        <button className="data-button atlas-primary" type="button" disabled={!metrics.some(({ hidden }) => !hidden)}
          onClick={() => {
            if (!editing && adding === 'body') formAnchor.current?.scrollIntoView?.({ block: 'nearest' })
            else leaving.request(() => { setEditing(undefined); setAdding('body'); if (search.has('record')) setSearch({}, { replace: true }) })
          }}>
          Добавить замеры тела</button>
        {formMetric !== 'weight' && form}
        <MetricSettings metrics={metrics} refresh={refresh} />
      </section> },
      { id: 'history', title: 'История замеров', optional: true, content: <details className="surface atlas-panel workout-disclosure insight-history"><summary>История замеров</summary>
      <Field label="Показатель в истории"><Choices value={historyMetric} options={Object.fromEntries([...byMetric].map(([id, metric]) => [id, metric.name]))}
        onChange={(event) => setHistoryMetric(event.target.value)} /></Field>
      {!all.some(({ metric }) => metric === historyMetric) && <p className="data-description">Записей пока нет.</p>}
      <ul>{all.filter(({ metric }) => metric === historyMetric).map((row) => <li key={row.id}>
        <div><strong>{fmt.format(row.value)} {byMetric.get(row.metric)?.unit}</strong><p className="data-description">{formatDay(row.date)} · {row.date.slice(0, 4)}{row.notes && ' · ' + row.notes}</p></div>
        <div className="data-actions">
          <button type="button" className="data-button" onClick={() => {
            if (editing?.id === row.id) formAnchor.current?.scrollIntoView?.({ block: 'nearest' })
            else leaving.request(() => { setEditing(row); setAdding(undefined); if (search.has('record')) setSearch({}, { replace: true }) })
          }}>Изменить</button>
          <button type="button" className="data-button data-button-danger" onClick={() => { setDeleting(row); setDeleteError(undefined) }}>Удалить</button>
        </div>
      </li>)}</ul>
    </details> },
    ]} />
    {leaving.dialog}
    <ConfirmDialog open={!!deleting} title="Удалить замер?" confirmLabel="Удалить замер" danger busy={busy} error={deleteError}
      onCancel={() => setDeleting(undefined)} onConfirm={async () => {
        if (!deleting || busy) return
        setBusy(true)
        try { await atlasRepository.deleteMeasurement(deleting.id); if (editing?.id === deleting.id) close(); setDeleting(undefined); refresh(); setNotice('Замер удалён.') }
        catch (cause) { setDeleteError(errorMessage(cause)) }
        finally { setBusy(false) }
      }}><p>График и расчёты обновятся после удаления этой записи.</p></ConfirmDialog>
  </>
}
