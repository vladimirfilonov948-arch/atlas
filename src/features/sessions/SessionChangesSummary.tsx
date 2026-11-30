import { useState } from 'react'
import { atlasRepository } from '../../data/repository'
import { activeWorkWeight, reviewedWeights } from '../../domain/sessionChanges'
import type { WorkoutSession } from '../../domain/sessions'
import { errorMessage } from '../formFields'
import { weightLabel } from './sessionLabels'

export function SessionChangesSummary({ session }: { session: WorkoutSession }) {
  const candidates = reviewedWeights(session)
  const changed = session.exercises.filter((item) => item.workingWeight !== undefined ||
    item.origin && item.sets.filter(({ kind }) => kind === 'work').length !== item.origin.required.length || !item.origin)
  const [selected, setSelected] = useState<string[]>([])
  const [notice, setNotice] = useState<string>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  if (!changed.length && !session.initialStages && !session.gentle) return null
  async function save(scope: 'next' | 'program' | 'cancel-next') {
    setBusy(true); setNotice(undefined); setError(undefined)
    try {
      await atlasRepository.carrySessionWeights(session.id, session.revision, selected, scope)
      setNotice(scope === 'next' ? 'Цели сохранены для ближайшего занятия.' : scope === 'program' ? 'Цели программы обновлены.' : 'Перенос на ближайшее занятие отменён.')
    } catch (cause) { setError(errorMessage(cause)) }
    finally { setBusy(false) }
  }
  return <section className="surface atlas-panel session-changes" aria-label="Изменения в тренировке">
    <h2>Изменения в тренировке</h2>
    {changed.map((exercise) => <p key={exercise.id}>{exercise.name}
      {exercise.workingWeight !== undefined && <> · {activeWorkWeight(exercise)} {weightLabel(exercise.adjusted)}</>}
      {' · '}{exercise.sets.filter(({ kind, status }) => kind === 'work' && status === 'done').length} выполнено</p>)}
    {session.initialStages && <p>План этапов был изменён в этой тренировке.</p>}
    <p className="data-description">Дополнительные подходы, замены и щадящие изменения остаются в этой тренировке.</p>
    {candidates.length > 0 && <details>
      <summary>Выбрать цели для переноса</summary>
      {candidates.map(({ positionId, weight, exercise }) => <label key={positionId} className="starter-check">
        <input type="checkbox" checked={selected.includes(positionId)} disabled={busy} onChange={(event) => setSelected((previous) =>
          event.target.checked ? [...previous, positionId] : previous.filter((id) => id !== positionId))} />
        {exercise.name} · {weight} {weightLabel(exercise.adjusted)}
      </label>)}
      <div className="data-actions">
        <button className="data-button data-button-accent" type="button" disabled={!selected.length || busy} onClick={() => void save('next')}>На ближайшее занятие</button>
        <button className="data-button" type="button" disabled={!selected.length || busy} onClick={() => void save('program')}>Изменить программу</button>
        <button className="data-button" type="button" disabled={busy} onClick={() => void save('cancel-next')}>Отменить перенос на ближайшее</button>
      </div>
    </details>}
    {notice && <p className="data-feedback" role="status">{notice}</p>}
    {error && <p className="storage-error" role="alert">{error}</p>}
  </section>
}
