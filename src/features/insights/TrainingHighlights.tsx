import { CollapsiblePanel } from '../../components/CollapsiblePanel'
import { PanelEmpty } from '../../components/ui'
import { Link } from 'react-router-dom'
import { PassportLink } from '../passport/PassportLink'
import { exerciseHistory, personalRecords, recordLabels } from '../../domain/analytics'
import { comparePerformance } from '../../domain/guidedProgression'
import type { WorkoutSession } from '../../domain/sessions'
import { weightLabel } from '../sessions/sessionLabels'
import { insightNumber as fmt, signedNumber } from './InsightChart'

export function TrainingHighlights({ sessions, kind }: { sessions: WorkoutSession[]; kind: 'strength' | 'records' }) {
  const history = exerciseHistory(sessions)
  const latest = history.at(-1)
  const record = kind === 'records' ? personalRecords(history).at(-1) : undefined
  const result = kind === 'strength' ? latest : record?.result
  const comparison = kind === 'strength' && result ? comparePerformance(result.session, result.exercise, sessions) : undefined
  return <CollapsiblePanel className="surface atlas-panel dashboard-panel"
    title={kind === 'strength' ? 'Силовой прогресс' : 'Личные рекорды'}>
    {result ? <div className="dashboard-summary">
      <dl className="dashboard-reading">
        <dt>{record ? 'Последний личный рекорд' : 'Последний результат'}</dt>
        <dd><PassportLink id={result.exercise.exerciseId} className="dashboard-exercise-link"
          label={'Паспорт · ' + result.exercise.name}>{result.exercise.name}</PassportLink></dd>
        <dd className="dashboard-reading-value">{record ? `${recordLabels[record.kind]} · ${fmt.format(record.value)}` :
          result.load !== undefined ? `${fmt.format(result.load)} ${weightLabel(result.exercise.base)}` :
          result.seconds !== undefined ? `${fmt.format(result.seconds)} с` : `${fmt.format(result.reps)} повт.`}</dd>
        {kind === 'strength' && <dd className="data-description">{comparison ?
          `К прошлому сопоставимому занятию · ${signedNumber.format(comparison.delta)} ${result.exercise.base.kind === 'timed' ? 'с' : 'повт.'}` :
          'Сопоставимого результата пока нет'}</dd>}
      </dl>
      <Link className="return-link" to="/analytics">Открыть аналитику</Link>
    </div> : <PanelEmpty description="Подтверждённых результатов пока нет." to="/" action="Открыть ассистент" />}
  </CollapsiblePanel>
}
