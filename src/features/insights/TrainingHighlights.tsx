import { CollapsiblePanel } from '../../components/CollapsiblePanel'
import { PanelEmpty } from '../../components/ui'
import { Link } from 'react-router-dom'
import { exerciseHistory, personalRecords, recordLabels } from '../../domain/analytics'
import type { WorkoutSession } from '../../domain/sessions'
import { insightNumber as fmt } from './InsightChart'

export function TrainingHighlights({ sessions, kind }: { sessions: WorkoutSession[]; kind: 'strength' | 'records' }) {
  const history = exerciseHistory(sessions)
  const latest = history.at(-1)
  const record = kind === 'records' ? personalRecords(history).at(-1) : undefined
  return <CollapsiblePanel className="surface atlas-panel dashboard-panel"
    title={kind === 'strength' ? 'Силовой прогресс' : 'Личные рекорды'}>
    {(kind === 'strength' ? latest : record) ? <>
    <dl className="atlas-cycle-weights">
      {kind === 'strength' && latest && <div><dt>Последний результат</dt><dd>{latest.exercise.name}</dd>
        <small>{latest.load !== undefined ? fmt.format(latest.load) + ('unit' in latest.exercise.base && latest.exercise.base.unit === 'lb' ? ' фунтов' : ' кг') :
          latest.seconds !== undefined ? fmt.format(latest.seconds) + ' с' : latest.reps + ' повторений'}</small></div>}
      {record && <div><dt>Последний личный рекорд</dt><dd>{record.result.exercise.name}</dd>
        <small>{recordLabels[record.kind]} · {fmt.format(record.value)}</small></div>}
    </dl>
    <Link className="return-link" to="/analytics">Открыть аналитику</Link>
    </> : <PanelEmpty description="Подтверждённых результатов пока нет." to="/" action="Открыть ассистент" />}
  </CollapsiblePanel>
}
