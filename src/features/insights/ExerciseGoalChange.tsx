import type { ProgressionChange, ProgressionLoad } from '../../domain/progression'
import { weightUnits } from '../../domain/workouts'
import { loadLabel } from '../progression/LoadFields'
import { insightNumber } from './InsightChart'

const dateLabel = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })
const workingFields = ['Повторения по подходам', 'Целевой вес', 'Время', 'Рабочие подходы'] as const

function goalValues(load: ProgressionLoad) {
  const { reps, seconds, workSets, warmupGoals, ...weight } = load
  const unit = load.unit ? ' ' + weightUnits[load.unit] : ''
  return {
    'Повторения по подходам': reps?.join(' + ') ?? '',
    'Целевой вес': loadLabel(weight),
    'Время': seconds === undefined ? '' : `${seconds} с`,
    'Рабочие подходы': workSets === undefined ? '' : `${workSets} подх.`,
    'Разминка': warmupGoals?.map(goal => goal.weight === undefined ? `${goal.reps} повт.` :
      `${insightNumber.format(goal.weight)}${unit} × ${goal.reps}`).join(' / ') ?? '',
  }
}

export function ExerciseGoalChange({ entry }: { entry: ProgressionChange }) {
  const before = goalValues(entry.before)
  const after = goalValues(entry.after)
  const hasWorkingChange = workingFields.some(field => before[field] !== after[field])
  const warmupOnly = !hasWorkingChange && before.Разминка !== after.Разминка
  const fields: Array<keyof typeof before> = workingFields.filter(field => {
    if (field === 'Повторения по подходам' || field === 'Целевой вес') return Boolean(before[field] || after[field])
    return before[field] !== after[field] || (!hasWorkingChange && !warmupOnly && Boolean(before[field]))
  })
  if (warmupOnly) fields.push('Разминка')
  const [soleField] = fields

  return <article className="insight-goal-entry">
    <header><time dateTime={new Date(entry.at).toISOString()}>{dateLabel.format(entry.at)}</time><span>{entry.templateName}</span></header>
    {fields.length === 1 && <p className="data-description">{soleField}</p>}
    {fields.length > 0 && <dl className="insight-goal-pair">
      {[{ label: 'Было', values: before }, { label: 'Стало', values: after }].map(({ label, values }) => <div key={label}>
        <dt>{label}</dt>
        <dd>{fields.map(field => <span key={field}>
          {fields.length > 1 && <small>{field}</small>}{values[field] || '—'}
        </span>)}</dd>
      </div>)}
    </dl>}
    <details className="workout-disclosure insight-goal-details">
      <summary>Подробнее</summary>
      <p>{entry.reason}</p>
      {after.Разминка && !fields.includes('Разминка') && <p className="data-description">Разминка · {after.Разминка}</p>}
    </details>
  </article>
}
