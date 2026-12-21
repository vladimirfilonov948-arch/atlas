import type { ProgressionLoad } from '../../domain/progression'
import type { Prescription } from '../../domain/workouts'
import { Marble, ordinal } from '../workouts/SetTargets'
import { weightLabel } from '../sessions/sessionLabels'
import { loadLabel } from './LoadFields'

export function GoalSetTable({ goal, plan, showHeading = true, stones = false, onEdit }: {
  stones?: boolean
  goal: ProgressionLoad
  plan: Prescription
  showHeading?: boolean
  onEdit?: ((index: number, metric: 'weight' | 'reps' | 'seconds') => void) | undefined
}) {
  const count = goal.workGoals?.length ?? goal.workSets ?? goal.reps?.length ?? plan.workSets
  const weighted = 'unit' in plan && (goal.weight !== undefined || goal.workGoals?.some(row => row.weight !== undefined))
  const timed = plan.kind === 'timed'
  const heading = <><b>Следующая цель</b><span>{count} раб. подх.</span></>
  const table = <table className={stones ? 'goal-sets stone-summary' : 'goal-sets'} aria-label="Цели по рабочим подходам">
    {stones && <caption>{weighted ? weightLabel(plan)+' × повт.' : timed ? 'Время' : 'Повторы'}</caption>}
    <thead><tr>
      <th scope="col">Подход</th>
      {weighted && <th scope="col">{plan.kind === 'assisted' ? 'Противовес' : 'Вес'}</th>}
      <th scope="col">{timed ? 'Время' : 'Повторения'}</th>
    </tr></thead>
    <tbody>{Array.from({ length: count }, (_, index) => {
      const row = goal.workGoals?.[index]
      const weight = row?.weight ?? goal.weight
      const duration = row?.seconds ?? goal.seconds
      const edit = (metric: 'weight' | 'reps' | 'seconds') => {
        if (!onEdit) return null
        const title = metric === 'weight' ? 'Вес' : metric === 'reps' ? 'Повторы' : 'Время'
        return <button type="button" className="stone-tap" aria-label={title+' · подход '+(index+1)}
          onClick={()=>onEdit(index,metric)}/>
      }
      return <tr key={index}>
        <th scope="row">{stones
          ? <><Marble index={index}/><span className="sr-only">{index+1}</span><em aria-hidden>{ordinal(index+1)}</em></>
          : index + 1}</th>
        {weighted && <td>{weight === undefined ? '—' : stones
          ? <>{String(weight).replace('.', ',')}<span className="sr-only"> {weightLabel(plan)}</span></>
          : loadLabel({ weight }, plan)}{edit('weight')}</td>}
        <td>{timed ? duration === undefined ? '—' : duration + ' с' : row?.reps ?? goal.reps?.[index] ?? '—'}{edit(timed ? 'seconds' : 'reps')}</td>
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
