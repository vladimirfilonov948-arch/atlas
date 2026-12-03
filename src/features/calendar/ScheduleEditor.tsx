import type { MemoryChoice } from '../../domain/memory'
import { MemoryPanel, templateMemoryPositions } from '../memory/MemoryPanel'
import { useRef, useState } from 'react'
import { atlasRepository } from '../../data/repository'
import { formatDay, todayDate } from '../../domain/dates'
import { parseSchedule, rotationLabels, scheduleModes, scheduleSlots } from '../../domain/schedule'
import type { CycleSchedule } from '../../domain/schedule'
import type { TrainingCycle } from '../../domain/training'
import type { WorkoutTemplate } from '../../domain/workouts'
import { Choices, Field, errorMessage, formNumber, formText } from '../formFields'

const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']

export function ScheduleEditor({ cycle, templates, onSaved, initialOpen = false }: {
  cycle: TrainingCycle; templates: WorkoutTemplate[]; onSaved: () => void; initialOpen?: boolean
}) {
  const names = Object.fromEntries(templates.map(({ id, name }) => [id, name]))
  const [sequence, setSequence] = useState<string[]>(cycle.schedule?.templates ?? [])
  const [rotation, setRotation] = useState(cycle.schedule?.rotation === 'upper-lower')
  const [frequency, setFrequency] = useState(cycle.frequency)
  const [opened, setOpened] = useState(initialOpen)
  const [pick, setPick] = useState('')
  const [mode, setMode] = useState(cycle.schedule?.mode ?? 'automatic')
  const [manualDays, setManualDays] = useState(cycle.schedule?.weekdays ?? [])
  const [first, setFirst] = useState(cycle.schedule?.first ?? (cycle.start > todayDate() || todayDate() > cycle.end ? cycle.start : todayDate()))
  const [preview, setPreview] = useState<{ settings: CycleSchedule; rows: ReturnType<typeof scheduleSlots> }>()
  const [inheritance, setInheritance] = useState<MemoryChoice[]>([])
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const [error, setError] = useState<string>()
  const validFrequency = Number.isInteger(frequency) && frequency >= 1 && frequency <= 14
  const automatic = mode === 'automatic' && validFrequency && first >= cycle.start && first <= cycle.end
    ? { first, templates: rotation ? [] : sequence, mode, ...(rotation ? { rotation: 'upper-lower' as const } : {}) } : undefined
  const displayed = automatic ? { settings: automatic, rows: scheduleSlots({ ...cycle, frequency }, automatic, todayDate(), templates) } : preview
  const canSave = rotation || sequence.length > 0

  const firstDates = new Map((displayed?.rows ?? []).filter(row => row.templateId).slice().reverse()
    .map(row => [row.templateId!, row.date]))
  const memory = templateMemoryPositions(templates.filter(template => firstDates.has(template.id)), names)
    .filter(row => !templates.find(template => template.id === row.templateId)?.pendingWeights?.some(item => item.id === row.positionId))
    .map(row => ({ ...row, date: firstDates.get(row.templateId)!, cycleId: cycle.id, locked: false }))
  const choices = inheritance.filter(choice => memory.some(row => JSON.stringify(row) === JSON.stringify(choice.request)))

  function move(index: number, step: number) {
    const next = [...sequence]
    const [template] = next.splice(index, 1)
    next.splice(index + step, 0, template!)
    setSequence(next)
    setPreview(undefined)
  }

  function prepare(form: HTMLFormElement) {
    try {
      const data = new FormData(form)
      const settings = parseSchedule({ mode, first: formText(data, 'first'), templates: rotation ? [] : sequence, ...(rotation ? { rotation: 'upper-lower' } : {}),
        weekdays: data.getAll('weekday').map(Number), interval: formNumber(data, 'interval') })
      setError(undefined)
      setPreview({ settings, rows: scheduleSlots({ ...cycle, frequency }, settings, todayDate(), templates) })
    } catch (cause) { setError(errorMessage(cause)) }
  }

  async function save() {
    if (!displayed || !canSave || lock.current) return
    lock.current = true
    setBusy(true)
    setError(undefined)
    try {
      await atlasRepository.saveSchedule(cycle.id, displayed.settings, frequency, choices, choices.length ? cycle : undefined)
      setPreview(undefined)
      setInheritance([])
      onSaved()
    } catch (cause) { setError(errorMessage(cause)) }
    finally { lock.current = false; setBusy(false) }
  }

  return <details className="workout-disclosure atlas-schedule" open={opened} onToggle={(event) => setOpened(event.currentTarget.open)}>
    <summary>Настроить расписание</summary>
    <form className="atlas-form" onChange={() => setPreview(undefined)} onSubmit={(event) => {
      event.preventDefault()
      prepare(event.currentTarget)
    }}>
      <fieldset disabled={busy}>

        <div className="atlas-fields">
          <Field label="Тренировок в неделю"><input type="number" min={1} max={14} required value={frequency}
            onChange={(event) => setFrequency(Number(event.currentTarget.value))} /></Field>
          <Field label="Первая тренировка"><input name="first" type="date" min={cycle.start} max={cycle.end}
            value={first} onChange={(event) => setFirst(event.currentTarget.value)} required /></Field>
        </div>
        <Field label="Последовательность программ"><Choices value={rotation ? 'rotation' : 'custom'} options={{
          custom: 'Свои программы', rotation: 'Верх → Низ',
        }} onChange={(event) => setRotation(event.currentTarget.value === 'rotation')} /></Field>
        {!rotation && <>
        <ol className="workout-order">{sequence.map((id, index) => <li className="workout-order-item" key={index}>
          <span>{names[id]}</span>
          <div className="data-actions">
            <button type="button" className="data-button" disabled={index === 0} aria-label="Выше" onClick={() => move(index, -1)}>↑</button>
            <button type="button" className="data-button" disabled={index === sequence.length - 1} aria-label="Ниже" onClick={() => move(index, 1)}>↓</button>
            <button type="button" className="data-button" onClick={() => {
              setSequence(sequence.filter((_, position) => position !== index))
              setPreview(undefined)
            }}>Убрать</button>
          </div>
        </li>)}</ol>
        <div className="week-form">
          <Field label="Программа в последовательности"><Choices options={{ '': 'Выберите шаблон', ...names }} value={pick}
            onChange={(event) => setPick(event.currentTarget.value)} /></Field>
          <button className="data-button" type="button" disabled={!pick || sequence.length >= 24} onClick={() => {
            setSequence([...sequence, pick])
            setPick('')
            setPreview(undefined)
          }}>Добавить в последовательность</button>
        </div>
        </>}
        <details className="workout-disclosure"><summary>Дополнительные параметры</summary>
          <Field label="Распределение"><Choices options={scheduleModes} value={mode}
            onChange={(event) => setMode(event.currentTarget.value as CycleSchedule['mode'])} /></Field>
          {mode === 'interval' && <Field label="Интервал, дней"><input type="number" name="interval" min={1} max={365}
            defaultValue={cycle.schedule?.interval ?? 2} required /></Field>}
        {mode === 'weekdays' && <div className="data-actions">{weekdays.map((day, index) =>
          <label key={day} className="progression-check"><input type="checkbox" name="weekday" value={index}
            checked={manualDays.includes(index)} onChange={(event) => {
              const checked = event.currentTarget.checked
              setManualDays((days) => checked ? [...days, index] : days.filter((day) => day !== index))
            }} />{day}</label>)}</div>}
        </details>
        <button className="data-button" disabled={!rotation && !sequence.length}>Предварительное расписание</button>
        {displayed && <section aria-label="Предварительное расписание">
          <p className="data-description">Занятий до конца цикла: {displayed.rows.length}.</p>
          <ol className="schedule-preview workout-facts">{displayed.rows.map((row) => <li key={row.id}>{formatDay(row.date)} · {row.templateId ? names[row.templateId] : row.category ? rotationLabels[row.category] + ' · нужна программа' : 'Выберите программу'}</li>)}</ol>
          <button type="button" className="data-button data-button-accent" disabled={!canSave} onClick={() => void save()}>Подтвердить расписание</button>
        </section>}
        {error && <p className="storage-error" role="alert">{error}</p>}
      </fieldset>
    </form>
    {memory.length > 0 && <div className="atlas-form">
      <p className="data-description">Цели MEMORY применяются к первому занятию каждой программы в этом цикле.</p>
      <MemoryPanel positions={memory} choices={choices} onChange={setInheritance} />
    </div>}
  </details>
}
