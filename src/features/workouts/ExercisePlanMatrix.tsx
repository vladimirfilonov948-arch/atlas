import type { SetTarget } from '../../domain/sessions'
import type { Prescription } from '../../domain/workouts'
import { targetLabel } from '../sessions/sessionLabels'

type Metric = { label: string; value: string }

export function planMetrics(prescription: Prescription, work: SetTarget[], workSets = work.length): Metric[] {
  const unique = (values: string[]) => [...new Set(values.filter(Boolean))].join(' / ')
  const load = unique(work.flatMap(({ weight }) => weight === undefined ? [] : [targetLabel(prescription, { weight })]))
  const reps = work.length && work.every(({ goalReps }) => goalReps !== undefined)
    ? `${work.map(({ goalReps }) => goalReps).join('/')} повт.`
    : unique(work.map(({ goalReps, minReps, maxReps }) => goalReps !== undefined ? `${goalReps} повт.` :
    minReps !== undefined ? targetLabel(prescription, { minReps, maxReps: maxReps ?? minReps }) : ''))
  const time = unique(work.flatMap(({ seconds }) => seconds === undefined ? [] : [targetLabel(prescription, { seconds })]))
  const effort = unique(work.flatMap(({ rir }) => rir === undefined ? [] : [String(rir)]))
  return [
    { label: 'Подходы', value: String(workSets) }, { label: 'Нагрузка', value: load },
    { label: 'Повторы', value: reps }, { label: 'Время', value: time }, { label: 'RIR', value: effort },
  ].filter(({ value }) => value !== '')
}

export function prescriptionMetrics(prescription: Prescription, pendingWeight = false): Metric[] {
  const target: SetTarget = prescription.kind === 'timed' ? { seconds: prescription.durationSeconds } : {
    minReps: prescription.minReps, maxReps: prescription.maxReps,
    ...(prescription.rir !== undefined ? { rir: prescription.rir } : {}),
    ...('baseWeight' in prescription && !pendingWeight ? { weight: prescription.baseWeight } : {}),
  }
  const metrics = planMetrics(prescription, [target], prescription.workSets)
  if (pendingWeight) metrics.splice(1, 0, { label: 'Нагрузка', value: 'Стартовый вес не задан' })
  return metrics
}

export function ExercisePlanMatrix({ name, metrics, onEdit, editLabel = name }: {
  name: string; metrics: Metric[]; onEdit?: () => void; editLabel?: string
}) {
  const content = <><strong>{name}</strong><span className="plan-position-metrics" data-count={metrics.length}>
    {metrics.map(({ label, value }) => <span key={label}><small>{label}</small><b>{value}</b></span>)}
  </span></>
  return onEdit ? <button className="data-button plan-position-tile" type="button" aria-haspopup="dialog"
    aria-label={editLabel} onClick={onEdit}>{content}</button> : <div className="plan-position-tile">{content}</div>
}
