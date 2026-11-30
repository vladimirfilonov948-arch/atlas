import { CollapsiblePanel } from '../../components/CollapsiblePanel'
import { useRef, useState } from 'react'
import { CalendarHeart } from 'lucide-react'
import { Link } from 'react-router-dom'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { atlasRepository } from '../../data/repository'
import { formatDay } from '../../domain/dates'
import { sessionStats, workoutDate } from '../../domain/sessions'
import type { WorkoutSession } from '../../domain/sessions'
import { feelings, periodOn } from '../../domain/wellness'
import type { PeriodEntry, WellnessSettings } from '../../domain/wellness'
import { Choices, Field, errorMessage } from '../formFields'
import type { WellnessData } from './useWellness'

export function PeriodPanel({ data, today, date, sessions = [] }: { data: WellnessData; today: string; date: string; sessions?: WorkoutSession[] }) {
  const { settings, periods } = data
  const [editing, setEditing] = useState<PeriodEntry | 'new'>()
  const [deleting, setDeleting] = useState<PeriodEntry | 'all'>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const lock = useRef(false)
  const status = periodOn(periods, settings, date)
  const sorted = [...periods].sort((a, b) => b.start.localeCompare(a.start))
  const row = editing === 'new' ? undefined : editing

  async function act(save: () => Promise<unknown>, done?: () => void) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError(undefined)
    try { await save(); done?.() }
    catch (cause) { setError(errorMessage(cause)) }
    finally { setBusy(false); lock.current = false }
  }
  function optional(input: FormData, name: string) {
    const value = String(input.get(name) ?? '')
    return value ? Number(value) : undefined
  }
  const observed = sessions.filter((session) => session.endedAt !== null)
  const marked = observed.filter((session) => periodOn(periods, settings, workoutDate(session))?.kind === 'actual')
  const others = observed.filter((session) => !marked.includes(session))
  const average = (items: WorkoutSession[]) => (items.reduce((sum, session) => sum + sessionStats(session).work, 0) / items.length).toFixed(1)
  return <CollapsiblePanel className="surface atlas-panel period-panel" title={<><CalendarHeart size={18} aria-hidden="true" /> Менструальный цикл</>}>
    <p className="data-description">Записи остаются на этом устройстве. Настройка доступна независимо от пола в профиле.</p>
    <label className="starter-check"><input type="checkbox" checked={settings.periods} disabled={busy}
      onChange={(event) => { const periods = event.currentTarget.checked; void act(() => atlasRepository.saveWellness({ periods })) }} /> Включить учёт менструального цикла</label>
    {settings.periods && <>
      {status && <p className="starter-inset">{formatDay(date)} · {status.kind === 'actual' ? 'Подтверждённый день' : 'Предполагаемый день'}</p>}
      <p className="data-description">Выполняй обычную тренировку, если хорошо себя чувствуешь. В ассистенте можно сократить подходы, снизить нагрузку, настроить отдых или заменить упражнение. Перенос доступен в календаре.</p>
      <Link className="return-link" to={'/calendar?date=' + date}>Открыть занятие в календаре</Link>
      {date <= today && <button className="data-button" type="button" onClick={() => setEditing('new')}>Добавить запись цикла</button>}
      {editing && <form className="atlas-form" key={row?.id ?? 'new'} onSubmit={(event) => {
        event.preventDefault()
        const input = new FormData(event.currentTarget)
        const start = String(input.get('start'))
        const end = String(input.get('end'))
        const checkedOn = String(input.get('checkedOn'))
        const feeling = String(input.get('feeling')) as keyof typeof feelings | ''
        void act(() => atlasRepository.savePeriod({ ...(row ? { id: row.id } : {}), start, ...(end ? { end } : {}),
          ...(checkedOn ? { checkedOn } : {}), ...(feeling ? { feeling } : {}), notes: String(input.get('notes')) }), () => setEditing(undefined))
      }}>
        <fieldset disabled={busy}>
          <div className="atlas-fields">
            <Field label="Фактическое начало"><input name="start" type="date" defaultValue={row?.start ?? date} max={today} required /></Field>
            <Field label="Фактическое окончание"><input name="end" type="date" defaultValue={row?.end} max={today} /></Field>
            <Field label="Дата оценки самочувствия"><input name="checkedOn" type="date" defaultValue={row?.checkedOn ?? (row ? undefined : date)} max={today} /></Field>
            <Field label="Самочувствие"><Choices name="feeling" options={{ '': 'Не указано', ...feelings }} defaultValue={row?.feeling ?? ''} /></Field>
          </div>
          <Field label="Заметки о самочувствии"><textarea name="notes" maxLength={1000} defaultValue={row?.notes} rows={2} /></Field>
          <div className="data-actions"><button className="data-button data-button-accent">Сохранить запись цикла</button>
            <button className="data-button" type="button" onClick={() => setEditing(undefined)}>Отмена</button></div>
        </fieldset>
      </form>}
      <details className="starter-options"><summary>Длительность и предпочтения по нагрузке</summary>
        <form className="atlas-form" onSubmit={(event) => {
          event.preventDefault()
          const input = new FormData(event.currentTarget)
          void act(() => atlasRepository.saveWellness({
            periodLength: optional(input, 'periodLength'), bleedingLength: optional(input, 'bleedingLength'),
            gentleSets: Number(input.get('sets')), gentlePercent: Number(input.get('percent')), gentleRest: Number(input.get('rest')),
          } as Partial<WellnessSettings>))
        }}>
          <fieldset disabled={busy}>
            <div className="atlas-fields">
              <Field label="Обычно цикл, дней"><input name="periodLength" type="number" min={15} max={120} defaultValue={settings.periodLength} /></Field>
              <Field label="Обычно менструация, дней"><input name="bleedingLength" type="number" min={1} max={21} defaultValue={settings.bleedingLength} /></Field>
              <Field label="Убрать подходов"><input name="sets" type="number" min={0} max={10} defaultValue={settings.gentleSets} required /></Field>
              <Field label="Снизить нагрузку, %"><input name="percent" type="number" min={0} max={50} defaultValue={settings.gentlePercent} required /></Field>
              <Field label="Добавить отдыха, с"><input name="rest" type="number" min={0} max={600} defaultValue={settings.gentleRest} required /></Field>
            </div>
            <button className="data-button" type="submit">Сохранить предпочтения</button>
          </fieldset>
        </form>
      </details>
      {sorted.length > 0 && <details className="starter-options"><summary>История отметок</summary>
        {sorted.map((entry) => <div className="log-row" key={entry.id}>
          <div><strong>{formatDay(entry.start)}{entry.end && ' – ' + formatDay(entry.end)}</strong>
            {entry.feeling && <p>{entry.checkedOn && formatDay(entry.checkedOn) + ' · '}{feelings[entry.feeling]}</p>}
            {entry.notes && <p>{entry.notes}</p>}</div>
          <div className="data-actions">
            <button className="data-button" type="button" onClick={() => setEditing(entry)}>Изменить</button>
            <button className="data-button" type="button" onClick={() => setDeleting(entry)}>Удалить</button>
          </div>
        </div>)}
      </details>}
      {sessions.length > 0 && <details className="starter-options"><summary>Тренировки и самочувствие</summary>
        {marked.length >= 3 && others.length >= 3 ? <>
          <p>Подтверждённые дни · {average(marked)} рабочих подхода в среднем по {marked.length} занятиям. Остальные записи · {average(others)} по {others.length} занятиям.</p>
          {marked.filter((session) => periods.some((entry) => entry.feeling && entry.checkedOn === workoutDate(session)))
            .map((session) => <p key={session.id}>{formatDay(workoutDate(session))} · {session.name} · {sessionStats(session).work} рабочих подходов · {
              feelings[periods.find((entry) => entry.feeling && entry.checkedOn === workoutDate(session))!.feeling!]}</p>)}
          <p className="data-description">Это описательное сравнение записей. На результаты влияют план, условия занятия и самочувствие.</p>
        </> : <p className="data-description">Для сравнения нужно хотя бы по три завершённых занятия в подтверждённые и остальные дни.</p>}
      </details>}
    </>}
    {(settings.periods || periods.length > 0) && <button className="data-button data-button-danger" type="button" onClick={() => setDeleting('all')}>Удалить данные менструального цикла</button>}
    {error && !deleting && <p className="storage-error" role="alert">{error}</p>}
    <ConfirmDialog open={deleting !== undefined} title={deleting === 'all' ? 'Удалить данные менструального цикла?' : 'Удалить отметку?'}
      confirmLabel="Удалить" busy={busy} error={error} danger onCancel={() => { setDeleting(undefined); setError(undefined) }} onConfirm={() => {
        if (!deleting) return
        void act(() => deleting === 'all' ? atlasRepository.clearPeriods() : atlasRepository.deletePeriod(deleting.id),
          () => { setDeleting(undefined); setEditing(undefined) })
      }}>
      <p>{deleting === 'all' ? 'Отметки и предпочтения будут удалены из приложения и локальной копии перед импортом. Ранее скачанные файлы хранятся отдельно.' : 'Отметка будет удалена из календаря.'}</p>
    </ConfirmDialog>
  </CollapsiblePanel>
}
