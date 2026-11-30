import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { atlasRepository } from '../../data/repository'
import { errorMessage } from '../formFields'
import { sessionDate } from '../sessions/sessionLabels'
import { useStoredData } from '../useStoredData'
import { loadLabel } from './LoadFields'

const load = () => atlasRepository.getProgressionHistory()
type Entry = Awaited<ReturnType<typeof load>>[number]

export function ChangeList({ entries, onChange }: { entries: Entry[]; onChange: () => void }) {
  const [selected, setSelected] = useState<Entry>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [notice, setNotice] = useState<string>()
  const lock = useRef(false)

  async function remove() {
    if (!selected || lock.current) return
    lock.current = true
    setBusy(true)
    setError(undefined)
    try {
      await atlasRepository.deleteProgressionChange(selected.id)
      setSelected(undefined)
      setNotice('Запись истории удалена.')
      onChange()
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(false)
      lock.current = false
    }
  }

  return <>
    {!entries.length && <p className="data-description">Изменений пока нет.</p>}
    {notice && <p className="data-feedback" role="status">{notice}</p>}
    {entries.map((entry) => <article className="surface progression-card" key={entry.id} aria-label={entry.exerciseName}>
      <h3>{entry.exerciseName} · {entry.templateName}</h3>
      <p className="data-description">{sessionDate(entry.at)} · {entry.source === 'recommendation'
        ? 'Рекомендация' : entry.source === 'reset' ? 'Сброс' : 'Ручное изменение'}</p>
      <p className="data-description">{loadLabel(entry.before)} → {loadLabel(entry.after)}</p>
      <p className="data-description">{entry.reason}</p>
      {entry.needsReview && <p className="storage-error">Исходный результат изменён или удалён. Решение требует пересмотра.</p>}
      <div className="data-actions">
        {entry.sessionId && (entry.sourceDate !== undefined
          ? <Link className="data-button" to={`/workouts/session/${encodeURIComponent(entry.sessionId)}`}>
            Тренировка · {sessionDate(entry.sourceDate)}
          </Link> : <span className="data-description">Исходная тренировка удалена</span>)}
        <button className="data-button" type="button" onClick={() => { setError(undefined); setSelected(entry) }}>Удалить запись истории</button>
      </div>
    </article>)}
    <ConfirmDialog open={selected !== undefined} title="Удалить запись истории прогрессии?" confirmLabel="Удалить"
      busy={busy} danger error={error} onCancel={() => setSelected(undefined)} onConfirm={() => void remove()}>
      <p>Текущая нагрузка и результаты тренировок сохранятся.</p>
    </ConfirmDialog>
  </>
}

export function ProgressionHistory() {
  const { data, error, reload } = useStoredData(load)
  return <details className="surface calendar-panel progression-panel">
    <summary>История прогрессии</summary>
    {error && <p role="alert" className="storage-error">{error}</p>}
    {data && <ChangeList entries={data} onChange={reload} />}
  </details>
}
