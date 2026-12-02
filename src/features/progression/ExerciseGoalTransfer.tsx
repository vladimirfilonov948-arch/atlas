import { useCallback, useRef, useState } from 'react'
import { ExerciseDialog } from '../../components/ExerciseDialog'
import { atlasRepository } from '../../data/repository'
import { formatDay } from '../../domain/dates'
import type { ProgressionLoad } from '../../domain/progression'
import type { SessionExercise, WorkoutSession } from '../../domain/sessions'
import { Choices, errorMessage, Field } from '../formFields'
import { useStoredData } from '../useStoredData'
import { GoalSetTable } from './GoalSetTable'
import { WarmupGoalDetails } from '../sessions/WarmupDetails'

export function ExerciseGoalTransfer({ session, exercise, goal, onClose, onSaved }: {
  session: WorkoutSession; exercise: SessionExercise; goal: ProgressionLoad; onClose: () => void; onSaved: (message: string) => void
}) {
  const load = useCallback(() => atlasRepository.getExerciseTransferOptions(session, exercise.exerciseId), [session, exercise.exerciseId])
  const { data, error: loadError } = useStoredData(load)
  const [scope, setScope] = useState<'' | 'next' | 'program' | 'history'>('')
  const [program, setProgram] = useState('')
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const next = data?.next
  const templates = data?.programs ?? []
  const programId = program || templates.find(({ id }) => id === session.templateId)?.id || ''
  const destination = scope === 'next' ? next?.id : programId

  return <ExerciseDialog compact title={exercise.name} scope="Перенос цели ORACLE" onClose={() => { if (!lock.current) onClose() }}>
    <GoalSetTable goal={goal} plan={exercise.base} />
    {goal.warmupGoals && <WarmupGoalDetails exercise={exercise} goals={goal.warmupGoals} suggested />}
    {!data && !loadError && <p className="data-description" role="status">Загрузка вариантов…</p>}
    <form className="atlas-form" onSubmit={async (event) => {
      event.preventDefault()
      if (lock.current) return
      if (scope === 'history') { onSaved('Результат сохранён в истории.'); return }
      if ((scope !== 'next' && scope !== 'program') || !destination) return
      lock.current = true
      setBusy(true)
      setError(undefined)
      try {
        await atlasRepository.transferExerciseGoal(session.id, session.revision, exercise.id, scope, destination)
        onSaved(scope === 'next' ? 'Цель добавлена в следующее занятие.' : 'Упражнение с целью добавлено в программу.')
      } catch (cause) { setError(errorMessage(cause)) }
      finally { lock.current = false; setBusy(false) }
    }}>
      <fieldset disabled={busy}>
        <Field label="Назначение цели"><select value={scope} onChange={(event) => setScope(event.currentTarget.value as typeof scope)}>
          <option value="">Выберите действие</option>
          <option value="next" disabled={!next}>В следующее занятие</option>
          <option value="program" disabled={!templates.length}>В тренировочную программу</option>
          <option value="history">Только в истории</option>
        </select></Field>
        {data && !next && <p className="data-description">Для разового переноса нужно следующее занятие без этого упражнения.</p>}
        {scope === 'next' && next && <p className="data-description">{formatDay(next.date)} · {next.name}</p>}
        {scope === 'program' && <Field label="Тренировочная программа"><Choices value={programId} required
          options={{ '': 'Выберите программу', ...Object.fromEntries(templates.map(({ id, name }) => [id, name])) }}
          onChange={(event) => setProgram(event.currentTarget.value)} /></Field>}
      </fieldset>
      {(error || loadError) && <p className="storage-error" role="alert">{error ?? loadError}</p>}
      <div className="data-actions atlas-split-actions">
        <button className="data-button" type="button" disabled={busy} onClick={onClose}>Отмена</button>
        <button className="data-button data-button-accent" disabled={busy || !scope || (scope !== 'history' && !destination)}>Подтвердить</button>
      </div>
    </form>
  </ExerciseDialog>
}
