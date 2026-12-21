import type { SessionExercise, SetTarget } from '../../domain/sessions'
import type { Prescription } from '../../domain/workouts'
import { trainingRoles } from '../../domain/programPresets'
import type { TrainingRole } from '../../domain/programPresets'
import { targetLabel } from '../sessions/sessionLabels'
import { warmupGoalLabel } from '../sessions/WarmupDetails'

type Metric = { label: string; value: string; warmup?: true }

function planMetrics(prescription: Prescription, work: SetTarget[], workSets: number, warmupCount: number): Metric[] {
  const unique = (values: string[]) => [...new Set(values.filter(Boolean))].join(' / ')
  const sequence = (values: string[]) => new Set(values).size <= 1 ? values[0] ?? '' : values.join(' / ')
  const load = sequence(work.flatMap(({ weight }) => weight === undefined ? [] : [targetLabel(prescription, { weight }).replace(' ', '\u00a0')]))
  const reps = work.length && work.every(({ goalReps }) => goalReps !== undefined)
    ? `${work.map(({ goalReps }) => goalReps).join('/')} повт.`
    : unique(work.map(({ goalReps, minReps, maxReps }) => goalReps !== undefined ? `${goalReps} повт.` :
    minReps !== undefined ? targetLabel(prescription, { minReps, maxReps: maxReps ?? minReps }) : ''))
  const time = sequence(work.flatMap(({ seconds }) => seconds === undefined ? [] : [targetLabel(prescription, { seconds })]))
  const effort = unique(work.flatMap(({ rir }) => rir === undefined ? [] : [String(rir)]))
  const metrics: Metric[] = [
    { label: 'Подходы', value: String(workSets) }, { label: 'Нагрузка', value: load },
    { label: 'Повторы', value: reps }, { label: 'Время', value: time }, { label: 'RIR', value: effort },
  ].filter(({ value }) => value !== '')
  if (warmupCount) metrics.push({
    label: 'Разминка', warmup: true,
    value: warmupCount + ' подх.' + (prescription.warmupGoals && prescription.warmupGoals.length === warmupCount
      ? ' · ' + prescription.warmupGoals.map(goal => warmupGoalLabel(prescription, goal)).join(' / ') : ''),
  })
  return metrics
}

export function sessionPlanMetrics({ adjusted, sets, starterPositionId }: SessionExercise): Metric[] {
  const work = sets.filter(({ kind }) => kind === 'work')
  const metrics = planMetrics(adjusted, work.map(({ target }) => target), work.length, sets.length - work.length)
  if (starterPositionId) metrics.splice(1, 0, { label: 'Нагрузка', value: '—' })
  return metrics
}

export function prescriptionMetrics(prescription: Prescription, pendingWeight = false): Metric[] {
  const target: SetTarget = prescription.kind === 'timed' ? { seconds: prescription.durationSeconds } : {
    minReps: prescription.minReps, maxReps: prescription.maxReps,
    ...(prescription.rir !== undefined ? { rir: prescription.rir } : {}),
    ...('baseWeight' in prescription && !pendingWeight ? { weight: prescription.baseWeight } : {}),
  }
  const work = prescription.workGoals?.map(goal => ({ ...target,
    ...(goal.reps === undefined ? { seconds: goal.seconds } : { goalReps: goal.reps, ...(goal.weight === undefined ? {} : { weight: goal.weight }) }),
  })) ?? [target]
  const metrics = planMetrics(prescription, work, prescription.workSets, prescription.warmupSets)
  if (pendingWeight) metrics.splice(1, 0, { label: 'Нагрузка', value: 'Стартовый вес не задан' })
  return metrics
}

export function ExercisePlanMatrix({ name, role, metrics, onEdit, shortUnits, editLabel = name }: {
  shortUnits?: boolean; name: string; role?: TrainingRole | undefined; metrics: Metric[]; onEdit?: () => void; editLabel?: string
}) {
  const warmup = metrics.find((metric) => metric.warmup)
  const content = <><span><strong>{name}</strong>{role && <small className="assistant-exercise-role">{trainingRoles[role]}</small>}</span>
    <span className="plan-position-metrics" data-count={metrics.length - Number(!!warmup)}>
    {metrics.map(({ label, value, warmup }) => <span key={label} data-kind={warmup ? 'warmup' : undefined}><small>{label}</small><b>{shortUnits && label === 'Повторы' && value.endsWith(' повт.')
      ? <>{value.slice(0, -6)}<span className="sr-only"> повт.</span></> : value}</b></span>)}
  </span></>
  return onEdit ? <button className="data-button plan-position-tile" type="button" aria-haspopup="dialog"
    aria-label={editLabel} aria-description={warmup && warmup.label + ' · ' + warmup.value}
    onClick={onEdit}>{content}</button> : <div className="plan-position-tile">{content}</div>
}
