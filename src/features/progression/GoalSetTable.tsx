import type { ProgressionLoad } from '../../domain/progression'
import type { Prescription } from '../../domain/workouts'
import { loadLabel } from './LoadFields'

export function GoalSetTable({ goal, plan }: { goal: ProgressionLoad; plan: Prescription }) {
  const count = goal.workSets ?? goal.reps?.length ?? plan.workSets
  const weight = goal.weight !== undefined && 'unit' in plan
    ? loadLabel({ weight: goal.weight, unit: plan.unit, weightBasis: plan.weightBasis }) : undefined
  const timed = plan.kind === 'timed'
  const duration = goal.seconds === undefined ? '—' : goal.seconds + ' с'
  const heading = <><b>Следующая цель</b><span>{count} раб. подх.</span></>
  const table = <table className="goal-sets" aria-label="Цели по рабочим подходам">
    <thead><tr>
      <th scope="col">Подход</th>
      {weight && <th scope="col">{plan.kind === 'assisted' ? 'Противовес' : 'Вес'}</th>}
      <th scope="col">{timed ? 'Время' : 'Повторения'}</th>
    </tr></thead>
    <tbody>{Array.from({ length: count }, (_, index) => <tr key={index}>
      <th scope="row">{index + 1}</th>
      {weight && <td>{weight}</td>}
      <td>{timed ? duration : goal.reps?.[index] ?? '—'}</td>
    </tr>)}</tbody>
  </table>
  return count > 5
    ? <details className="analytics-next-goal"><summary className="goal-set-heading">{heading}</summary>{table}</details>
    : <section className="analytics-next-goal" aria-label="Следующая цель">
      <div className="goal-set-heading">{heading}</div>{table}
    </section>
}
