import type { ProgressionLoad } from '../../domain/progression'
import type { Prescription } from '../../domain/workouts'
import { loadLabel } from './LoadFields'

export function GoalSetTable({ goal, plan, showHeading = true, onEdit }: {
  goal: ProgressionLoad
  plan: Prescription
  showHeading?: boolean
  onEdit?: ((index: number, metric: 'weight' | 'reps' | 'seconds') => void) | undefined
}) {
  const count = goal.workGoals?.length ?? goal.workSets ?? goal.reps?.length ?? plan.workSets
  const weighted = 'unit' in plan && (goal.weight !== undefined || goal.workGoals?.some(row => row.weight !== undefined))
  const timed = plan.kind === 'timed'
  const heading = <><b>Следующая цель</b><span>{count} раб. подх.</span></>
  const table = <table className="goal-sets" aria-label="Цели по рабочим подходам">
    <thead><tr>
      <th scope="col">Подход</th>
      {weighted && <th scope="col">{plan.kind === 'assisted' ? 'Противовес' : 'Вес'}</th>}
      <th scope="col">{timed ? 'Время' : 'Повторения'}</th>
    </tr></thead>
    <tbody>{Array.from({ length: count }, (_, index) => {
      const row = goal.workGoals?.[index]
      const weight = row?.weight ?? goal.weight
      const duration = row?.seconds ?? goal.seconds
      const edit = (metric: 'weight' | 'reps' | 'seconds', value: string | number) => {
        if (!onEdit) return value
        const title = metric === 'weight' ? 'Вес' : metric === 'reps' ? 'Повторы' : 'Время'
        return <button type="button" className="target-edit" aria-label={title+' · подход '+(index+1)}
          onClick={()=>onEdit(index,metric)}>{value}</button>
      }
      return <tr key={index}>
        <th scope="row">{index+1}</th>
        {weighted && <td>{edit('weight',weight === undefined ? '–' : loadLabel({ weight }, plan))}</td>}
        <td>{edit(timed ? 'seconds' : 'reps',timed ? duration === undefined ? '–' : duration + ' с' : row?.reps ?? goal.reps?.[index] ?? '–')}</td>
      </tr>
    })}</tbody>
  </table>
  if (!showHeading) return table
  return count > 5
    ? <details className="analytics-next-goal"><summary className="goal-set-heading">{heading}</summary>{table}</details>
    : <section className="analytics-next-goal" aria-label="Следующая цель">
      <div className="goal-set-heading">{heading}</div>{table}
    </section>
}
