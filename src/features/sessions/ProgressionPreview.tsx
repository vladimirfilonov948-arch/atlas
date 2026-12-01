import { forecastProgression } from '../../domain/guidedProgression'
import type { SessionExercise, WorkoutSession } from '../../domain/sessions'
import { loadLabel } from '../progression/LoadFields'
import { actualLabel, targetLabel, volumeLabel, weightLabel } from './sessionLabels'

const percent = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 })
const weight = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })

export function ProgressionPreview({ session, exercise }: { session: WorkoutSession; exercise: SessionExercise }) {
  const { recommendation, performance, status, mixedCalculation } = forecastProgression(session, exercise)
  const { rows, extras, timed, completed, required, matched, matchedPlan, matchedActual, remainingPlan, liveMatched, livePlan, liveActual } = performance
  if (!completed && !extras.some(({ status }) => status === 'done')) return null
  const unit = timed ? 'с' : 'повт.'
  const proposed = recommendation.kind === 'increase' || recommendation.kind === 'reps' || recommendation.kind === 'manual'
  const changedPlan = extras.length > 0 || performance.liveTotal !== performance.plan || matched !== liveMatched || matchedPlan !== livePlan || matchedActual !== liveActual ||
    rows.some(({ baseline, target }) => target && targetLabel(exercise.base, baseline) !== targetLabel(exercise.adjusted, target))
  return <section className="guide-forecast" aria-label="Прогноз следующей цели">
    <dl>
      <div><dt>Исходный план</dt><dd>{performance.plan} {unit}</dd></div>
      <div><dt>Факт · {completed}/{required}</dt><dd>{performance.actual} {unit}</dd></div>
      {changedPlan && <div><dt>Актуальный план</dt><dd>{performance.liveTotal} {unit}</dd></div>}
      {performance.comparison !== null && <div>
        <dt>{matched === required ? 'От исходного плана' : 'По сопоставимым подходам'}</dt>
        <dd>{matchedActual}/{matchedPlan} · {percent.format(performance.comparison)}%</dd>
      </div>}
      {remainingPlan > 0 && <div><dt>Осталось по плану</dt><dd>{remainingPlan} {unit}</dd></div>}
    </dl>
    <div className="guide-forecast-next">
      <span>{status === 'interim' ? 'Условная следующая цель' : 'Следующая базовая цель'}</span>
      <strong>{proposed || recommendation.kind === 'hold'
        ? loadLabel(recommendation.proposed, exercise.base) : 'Требуется уточнение'}</strong>
      <p>{recommendation.reason}</p>
    </div>
    <details>
      <summary>План и факт по подходам</summary>
      {changedPlan && liveMatched > 0 && <p>По актуальному плану · {liveActual}/{livePlan} {unit} · {liveMatched} сопоставимых подх.</p>}
      {mixedCalculation && <p>{volumeLabel(exercise, mixedCalculation.tonnage)} ÷ {mixedCalculation.reps} повт. ≈ {weight.format(mixedCalculation.average)} {weightLabel(exercise.base)}</p>}
      <ol>
        {rows.map((row, index) => <li key={row.id}>
          <strong>Рабочий подход {index + 1}</strong>
          <p>Исходный план · {targetLabel(exercise.base, row.baseline)}</p>
          {row.target && <p>План сессии · {targetLabel(exercise.adjusted, row.target)}</p>}
          <p>{row.actual ? 'Факт · ' + actualLabel(exercise.adjusted, row.actual)
            : row.status === 'pending' ? 'Ожидает выполнения' : row.status === 'skipped' ? 'Пропущен' : 'Убран из занятия'}</p>
        </li>)}
        {extras.map((row) => <li key={row.id}><strong>Дополнительный рабочий подход</strong>
          <p>План сессии · {targetLabel(exercise.adjusted, row.target)}</p>
          <p>{row.status === 'done' && row.actual ? 'Факт · ' + actualLabel(exercise.adjusted, row.actual)
            : row.status === 'skipped' ? 'Пропущен' : 'Ожидает выполнения'}</p>
        </li>)}
      </ol>
    </details>
  </section>
}
