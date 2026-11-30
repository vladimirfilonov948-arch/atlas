import { Play } from 'lucide-react'
import { useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { atlasRepository, newRecordId } from '../../data/repository'
import { formatDay, isDate, todayDate } from '../../domain/dates'
import { canRun } from '../../domain/schedule'
import type { PlannedWorkout } from '../../domain/schedule'
import type { WorkoutTemplate } from '../../domain/workouts'
import { Choices, Field, errorMessage } from '../formFields'

export const sessionPath = (id: string) => '/workouts/session/' + encodeURIComponent(id)
export const calendarPath = (date: string, edit?: string) => '/calendar?date=' + date + (edit ? '&edit=' + encodeURIComponent(edit) : '')

export function WorkoutLaunch({ plan, templates = [], onMoved }: {
  plan?: PlannedWorkout; templates?: WorkoutTemplate[]; onMoved?: (date: string) => void
}) {
  const navigate = useNavigate()
  const dialog = useRef<HTMLDialogElement>(null)
  const lock = useRef(false)
  const request = useRef<string | undefined>(undefined)
  const today = todayDate()
  const [day, setDay] = useState(today)
  const [choice, setChoice] = useState<'today' | 'date'>('today')
  const [template, setTemplate] = useState('')
  const [shift, setShift] = useState(false)
  const [sameDay, setSameDay] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const available = templates.filter(canRun)
  const needsWeights = available.some((row) => row.id === template && row.pendingWeights?.length)
  if (plan && plan.status !== 'planned') return null
  const selectedDate = choice === 'today' ? today : day

  async function launch(date: string) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError(undefined)
    request.current ??= newRecordId()
    try {
      if (!isDate(date)) throw new Error('Укажите дату тренировки.')
      if (date > today && plan) {
        await atlasRepository.savePlanned({ ...plan, date }, plan, { allowSameDay: sameDay, shiftFuture: shift })
        dialog.current?.close()
        if (onMoved) onMoved(date)
        else void navigate(calendarPath(date))
      } else {
        const saved = await atlasRepository.startSession(plan?.templateId ?? template, Date.now(), true, date, plan?.id,
          { move: !!plan, shiftFuture: shift, requestId: request.current, ...(plan ? { expected: plan } : {}) })
        dialog.current?.close()
        void navigate(sessionPath(saved.id))
      }
    } catch (cause) { setError(errorMessage(cause)) }
    finally { lock.current = false; setBusy(false) }
  }

  function open() {
    setError(undefined)
    setShift(false)
    setSameDay(false)
    setChoice('today')
    setDay(today)
    if (plan?.date === today) void launch(today)
    else dialog.current?.showModal()
  }

  return <>
    <button type="button" className={plan ? 'data-button data-button-accent atlas-primary' : 'data-button atlas-unplanned'}
      disabled={busy} onClick={open}><Play size={16} aria-hidden="true" />{plan ? 'Начать тренировку' : 'Начать внеплановую тренировку'}</button>
    {error && plan?.date === today && <p className="storage-error" role="alert">{error}</p>}
    <dialog className="confirm-dialog atlas-launch" ref={dialog} aria-label={plan ? 'Дата запуска тренировки' : 'Внеплановая тренировка'}
      onCancel={(event) => { if (busy) event.preventDefault() }}>
      <form className="atlas-form" onSubmit={(event) => { event.preventDefault(); void launch(plan ? selectedDate : today) }}>
        <h2>{plan ? 'Когда провести тренировку?' : 'Внеплановая тренировка'}</h2>
        {plan ? <>
          <p className="data-description">Запланирована на {formatDay(plan.date)}.</p>
          <label className="progression-check"><input type="radio" name="launch-choice" checked={choice === 'today'} disabled={busy}
            onChange={() => setChoice('today')} />Провести тренировку сегодня</label>
          <label className="progression-check"><input type="radio" name="launch-choice" checked={choice === 'date'} disabled={busy}
            onChange={() => setChoice('date')} />Выбрать другую дату</label>
          {choice === 'date' && <Field label="Дата тренировки"><input type="date" min="1900-01-01" max="9998-12-31"
            value={day} disabled={busy} required onChange={(event) => setDay(event.currentTarget.value)} /></Field>}
          {plan.cycleId && selectedDate !== plan.date && <label className="progression-check"><input type="checkbox" checked={shift}
            disabled={busy} onChange={(event) => setShift(event.currentTarget.checked)} />Сдвинуть последующие автоматические занятия</label>}
          {selectedDate > today && <label className="progression-check"><input type="checkbox" checked={sameDay}
            disabled={busy} onChange={(event) => setSameDay(event.currentTarget.checked)} />Разрешить второе занятие в этот день</label>}
        </> : available.length ? <Field label="Тренировочная программа"><Choices value={template} required disabled={busy}
          options={{ '': 'Выберите шаблон', ...Object.fromEntries(available.map(({ id, name }) => [id, name])) }}
          onChange={(event) => setTemplate(event.currentTarget.value)} /></Field> : <p>Создайте программу, чтобы начать тренировку. <Link to="/workouts">Открыть программы</Link></p>}
        {needsWeights && <Link className="data-button" to={'/workouts?weights=' + encodeURIComponent(template)}>Указать стартовые веса</Link>}
        {error && <p className="storage-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button className="data-button" type="button" disabled={busy} onClick={() => dialog.current?.close()}>Отмена</button>
          <button className="data-button data-button-accent" disabled={busy || (!plan && (!template || needsWeights))}>
            {plan && selectedDate > today ? 'Перенести занятие' : 'Начать тренировку'}
          </button>
        </div>
      </form>
    </dialog>
  </>
}
