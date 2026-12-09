import { Link } from 'react-router-dom'
import { atlasRepository } from '../../data/repository'
import { sessionDuration, sessionStats } from '../../domain/sessions'
import { useStoredData } from '../useStoredData'
import { sessionDate, timeLabel } from './sessionLabels'

const loadHistory = () => atlasRepository.getSessionHistory()

export function SessionHistory() {
  const { data, error, reload } = useStoredData(loadHistory)
  return (
    <section aria-label="История тренировок" className="workout-cards panel-stack">
      {error && <div>
        <p role="alert" className="storage-error">{error}</p>
        <button type="button" className="data-button" onClick={reload}>Повторить загрузку</button>
      </div>}
      {!data && !error && <p className="data-description atlas-center">Загрузка истории…</p>}
      {data?.length === 0 && <p className="data-description atlas-center">Завершённых тренировок пока нет.</p>}
      {data?.map((session) => {
        const stats = sessionStats(session)
        return <article key={session.id} className="surface calendar-panel workout-card" aria-label={session.name}>
          <h2>{session.name}</h2>
          <p className="data-description">{sessionDate(session.startedAt, session.date)} · {timeLabel(sessionDuration(session, session.startedAt))}</p>
          <p className="data-description">{stats.exercises} упр. · {stats.work} раб. подх.{session.early ? ' · Досрочно' : ''}</p>
          <div className="data-actions">
            <Link to={`/workouts/session/${encodeURIComponent(session.id)}`} className="data-button">Открыть итоги</Link>
            <Link to={`/workouts/session/${encodeURIComponent(session.id)}?edit=1`} className="data-button">Редактировать результат</Link>
          </div>
        </article>
      })}
    </section>
  )
}
