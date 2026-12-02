import type { SessionExercise } from '../../domain/sessions'
import { weightUnits } from '../../domain/workouts'
import type { Prescription, WarmupGoal } from '../../domain/workouts'

const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 })
const plural = new Intl.PluralRules('ru-RU')

export function warmupCountLabel(count: number) {
  const form = plural.select(count)
  return `${count} ${form === 'one' ? 'подход' : form === 'few' ? 'подхода' : 'подходов'}`
}

export function warmupGoalLabel(plan: Prescription, goal: WarmupGoal) {
  return goal.weight !== undefined && 'unit' in plan
    ? `${number.format(goal.weight)} ${weightUnits[plan.unit]} × ${goal.reps}`
    : `${goal.reps} повт.`
}

export function warmupFacts(exercise: SessionExercise) {
  return exercise.sets.filter(({ kind }) => kind === 'warmup').map(({ actual, status, target }) => ({
    value: actual?.reps !== undefined ? warmupGoalLabel(exercise.adjusted, {
      reps: actual.reps, ...(actual.weight === undefined ? {} : { weight: actual.weight }),
    }) : actual?.seconds !== undefined ? `${number.format(actual.seconds)} с`
      : target.seconds !== undefined ? `${target.seconds} с` : '—',
    note: status === 'done' ? 'Выполнен' : status === 'skipped' ? 'Пропущен' : 'В плане',
  }))
}

export function WarmupDetails({ rows, title = 'Разминка', open }: {
  rows: { value: string; note?: string; changed?: boolean }[]; title?: string; open?: boolean
}) {
  if (!rows.length) return null
  return <details className="warmup-details" open={open}>
    <summary><span className="warmup-details-heading"><span>{title}</span><small>{warmupCountLabel(rows.length)}</small></span></summary>
    <ol>{rows.map(({ value, note, changed }, index) => <li key={index} data-change={changed || undefined}>
      <span>Р{index + 1}</span><strong>{value}</strong><small>{note}</small>
    </li>)}</ol>
  </details>
}

export function WarmupGoalDetails({ exercise, goals, suggested, quiet = false }: {
  exercise: SessionExercise; goals: WarmupGoal[]; suggested: boolean; quiet?: boolean
}) {
  const facts = warmupFacts(exercise)
  return <WarmupDetails title={quiet ? "Разминка" : "Цель разминки"} open={suggested && !quiet} rows={goals.map((goal, index) => {
    const value = warmupGoalLabel(exercise.adjusted, goal)
    const previous = facts[index]?.value
    const changed = suggested && previous !== undefined && previous !== value
    return { value, changed, note: suggested
      ? changed ? 'Было ' + previous : 'Без изменений' : 'Цель на занятие' }
  })} />
}
