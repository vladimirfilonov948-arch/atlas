import { useCallback, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { atlasRepository } from '../../data/repository'
import { formatDay } from '../../domain/dates'
import { methodNames } from '../../domain/trainingMethods'
import { progressionModes } from '../../domain/workouts'
import type { Recommendation } from '../../domain/progression'
import type { SessionExercise, WorkoutSession } from '../../domain/sessions'
import { useStoredData } from '../useStoredData'
import { loadLabel } from '../progression/LoadFields'
import { actualLabel } from './sessionLabels'

function GoalMemorySource({ session, exercise }: { session: WorkoutSession; exercise: SessionExercise }) {
  const { id, templateId, startedAt } = session
  const { id: position, exerciseId, base } = exercise
  const originPosition = exercise.origin?.positionId
  const load = useCallback(async () => {
    const journal = (await atlasRepository.getProgressionHistory()).filter(row => row.exerciseId === exerciseId && row.memory)
    const direct = journal.find(row => row.memory?.scope === 'session' && row.memory.destinationId === id && row.positionId === position)
    const planned = !direct && originPosition && journal.some(row => row.memory?.scope === 'plan' && row.positionId === originPosition)
      ? (await atlasRepository.getScheduleData()).allPlans.find(plan => plan.sessionId === id) : undefined
    const row = direct ?? journal.find(row => row.positionId === originPosition && row.at <= startedAt &&
      ((row.memory?.scope === 'plan' && row.memory.destinationId === planned?.id) ||
        (row.memory?.scope === 'template' && row.memory.destinationId === templateId)))
    if (!row?.memory || !row.sessionId) return { state: 'empty' as const }
    const [result] = await atlasRepository.getExerciseMemory([{ key: exerciseId, exerciseId, prescription: base }])
    const view = result?.view
    const decision = view?.decisions.find(item => item.id === row.id)
    const source = view?.history.find(item => item.sessionId === row.sessionId &&
      item.key === JSON.stringify([row.sessionId, row.memory?.sourceExerciseId]))
    if (decision?.status !== 'Решение MEMORY' || !source) return { state: 'review' as const }
    return { state: 'linked' as const, source, after: row.after }
  }, [base, exerciseId, id, originPosition, position, startedAt, templateId])
  const { data, error } = useStoredData(load)
  if (error) return <p role="status">Источник MEMORY недоступен.</p>
  if (!data) return <p role="status">Загрузка источника MEMORY…</p>
  if (data.state === 'empty') return <p>Связанной записи MEMORY для этой позиции нет.</p>
  if (data.state === 'review') return <p>Связанная запись MEMORY требует проверки.</p>
  return <><p>{formatDay(data.source.date)} · {data.source.program}</p>
    <p>{data.source.sets.map(({ actual }) => actualLabel(data.source.plan, actual)).join(' / ')}</p>
    <p>Перенесено · {loadLabel(data.after, data.source.plan)}</p>
    <Link className="return-link" to={'/workouts/session/' + encodeURIComponent(data.source.sessionId)}>Открыть исходную тренировку</Link>
  </>
}

export function GoalExplanation({ session, exercise, recommendation, confirmed, fact, goal, children }: {
  session: WorkoutSession; exercise: SessionExercise; recommendation: Recommendation; confirmed: number; fact?: string; goal?: string; children?: ReactNode
}) {
  const [expanded, setExpanded] = useState(false)
  const { base } = exercise
  const method = 'method' in base && base.method ? methodNames[base.method] : undefined
  return <details className="progression-method goal-explanation" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>Почему такая цель</summary>
    {expanded && <dl className="goal-source-list">
      <div><dt>История · MEMORY</dt><dd><GoalMemorySource session={session} exercise={exercise} /></dd></div>
      <div><dt>План программы</dt><dd>
        {method && method + ' · '}{progressionModes[base.progression]} прогрессия
        {'minReps' in base ? ` · ${base.minReps}–${base.maxReps} повт.` : ` · ${base.durationSeconds} с`}
      </dd></div>
      <div><dt>В этой тренировке</dt><dd>{fact && <p>{fact}</p>}Рабочих подходов подтверждено {confirmed}</dd></div>
      <div><dt>Предложение ORACLE</dt><dd>
        {goal && <p><strong>{goal}</strong></p>}
        <p>{recommendation.reason}</p>
        {recommendation.confidence && <p>Оценка · {recommendation.confidence}</p>}
        {children}
      </dd></div>
    </dl>}
  </details>
}
