import type { SessionExercise } from '../../domain/sessions'
import type { ProgressionLoad } from '../../domain/progression'
import { loadLabel } from '../progression/LoadFields'
import { weightLabel } from './sessionLabels'

const decimal = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 })

// One chart per exercise. Reps, seconds and warm-up sets must never share a scale.
export function SetSummary({ exercise }: { exercise: SessionExercise }) {
  const timed = exercise.adjusted.kind === 'timed'
  const values = exercise.sets.flatMap(set => {
    const value = timed ? set.actual?.seconds : set.actual?.reps
    return set.kind === 'work' && set.status === 'done' && value !== undefined ? [value] : []
  })
  if (!values.length) return null
  const peak = Math.max(1, ...values)
  return <span className="set-summary">
    {values.length > 1 && <span className="set-bars" aria-hidden="true">
      {values.map((value, i) => <i key={i} style={{ height: 100 * value / peak + '%' }} />)}
    </span>}
    <span>{values.length} подх. · <strong>{decimal.format(values.reduce((a, b) => a + b, 0))} {timed ? 'с' : 'повт.'}</strong></span>
  </span>
}

export function SavedTargets({ load, exercise }: { load: ProgressionLoad; exercise: SessionExercise }) {
  const goals = load.workGoals ?? load.reps?.map(reps => ({ reps, weight: load.weight }))
  if (!goals?.length) return <span>{loadLabel(load, exercise.base)}</span>
  return <ol className="saved-targets" aria-label="Цели по подходам">
    {goals.map((goal, i) => <li key={i}>
      <small>{i + 1}</small>
      {goal.weight !== undefined && <span>{decimal.format(goal.weight)} {weightLabel(exercise.base)}</span>}
      <strong>{'seconds' in goal && goal.seconds !== undefined ? decimal.format(goal.seconds) + ' с' : goal.reps + ' повт.'}</strong>
    </li>)}
  </ol>
}
