import { useStoredData } from '../useStoredData'
import { atlasRepository } from '../../data/repository'
import { ControlGoals, GoalNumbers } from '../progression/ControlGoals'
import { recordedGoals } from '../../domain/nextGoals'
import { comparePerformance } from '../../domain/guidedProgression'
import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronDown, Minus, TrendingDown, TrendingUp } from 'lucide-react'
import { forecastProgression } from '../../domain/guidedProgression'
import type { SessionExercise, WorkoutSession } from '../../domain/sessions'
import { weightUnits } from '../../domain/workouts'
import { loadLabel } from '../progression/LoadFields'
import { actualLabel, targetLabel, volumeLabel } from './sessionLabels'
import { GoalSetTable } from '../progression/GoalSetTable'
import { GoalExplanation } from './GoalExplanation'
import { WarmupGoalDetails } from './WarmupDetails'

const decimal = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })
const exactWeight = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 })
const signed = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1, signDisplay: 'exceptZero' })

const history = () => atlasRepository.getSessionHistory()

export function ProgressionPreview({ session, exercise, factActions, simple = false }: {
  session: WorkoutSession; exercise: SessionExercise; factActions?: ReactNode; simple?: boolean
}) {
  const [detail, setDetail] = useState<'fact' | 'next'>()
  const { data: previous } = useStoredData(history)
  const factId = useId()
  const nextId = useId()
  const { recommendation, performance, originalPerformance, early, status, canAutoApply, analysis } = forecastProgression(session, exercise)
  const { timed, completed, required, matched, matchedPlan, matchedActual, remainingPlan, liveMatched, livePlan, liveActual, recorded, total } = performance
  if (!recorded) return factActions ? <details className="guide-fields">
    <summary>Записанные подходы</summary>{factActions}
  </details> : null

  const unit = timed ? 'с' : 'повт.'
  const displayedSetCount = early ? analysis.work.length : required
  const tonnage = analysis.volume
  const proposed = ['increase', 'reps', 'manual'].includes(recommendation.kind)
  const showBase = status === 'limited' || status === 'insufficient'
  const next = showBase ? recommendation.current : recommendation.proposed
  const count = next?.workGoals?.length ?? next?.workSets ?? next?.reps?.length ?? (next?.seconds === undefined ? undefined : exercise.base.workSets)
  const repetitions = next?.reps?.length
    ? next.reps.every((amount) => amount === next.reps?.[0]) ? next.reps[0] :
      next.reps.length <= 4 ? next.reps.join('/') : `${Math.min(...next.reps)}–${Math.max(...next.reps)}`
    : undefined
  const individual = !!next?.workGoals && (next.weight === undefined && analysis.context.weightUnit !== undefined ||
    timed && next.seconds === undefined)
  const nextValue = individual ? 'По подходам' : next?.weight !== undefined && next.unit
    ? `${exactWeight.format(next.weight)} ${weightUnits[next.unit]}${exercise.base.kind === 'assisted' ? ' помощи' : ''}`
    : next?.seconds !== undefined ? `${decimal.format(next.seconds)} с`
      : repetitions !== undefined ? `${repetitions} повт.` : '—'
  const context = showBase ? 'Базовая цель' : status === 'interim' ? 'Условно' :
    proposed && !canAutoApply ? 'К подтверждению' : recommendation.kind === 'hold' ? 'Без изменений' : undefined
  const adjustedCount = performance.required !== originalPerformance.required
  const goalsChanged = originalPerformance.goalsChanged
  const compared = goalsChanged ? analysis.comparisons.currentPlan : analysis.comparisons.initialPlan
  const full = !compared && analysis.mixedWeights && completed === required ? analysis.comparisons.fullCurrentPlan : undefined
  const change = full?.percent ?? (goalsChanged ? performance.liveRelativeChange : performance.relativeChange)
  const comparedActual = full?.actual ?? (goalsChanged ? liveActual : matchedActual)
  const comparedPlan = full?.reference ?? (goalsChanged ? livePlan : matchedPlan)
  const exactGoal = next ? loadLabel(next, exercise.base) : ''
  if (simple) {
    const comparison = status === 'interim' ? analysis.comparisons.initialPlan ?? analysis.comparisons.currentPlan
      : analysis.comparisons.fullOriginalPlan ?? analysis.comparisons.fullCurrentPlan
    const prior = previous && comparePerformance(session, exercise, previous)
    const delta = comparison && comparison.actual - comparison.reference
    return <section className="guide-forecast" aria-label="Результат упражнения">
      <div className="guide-forecast-panels">
        <button type="button" className="guide-forecast-card control-facts" aria-expanded={detail === 'fact'} aria-controls={factId}
          onClick={() => setDetail(detail === 'fact' ? undefined : 'fact')}>
          <span className="guide-forecast-label">Сделано <ChevronDown size={16} aria-hidden /></span>
          <GoalNumbers goals={recordedGoals(exercise)} plan={exercise.adjusted} />
          <small className="goal-caption">{recorded} подх. · {decimal.format(total)} {unit}</small>
        </button>
        <ControlGoals session={session} exercise={exercise} />
      </div>
      <div className="guide-forecast-detail" id={factId} hidden={detail !== 'fact'}>{factActions}</div>
      <div className="control-comparisons">
        {comparison && <div className="guide-forecast-change">
          <span>{exercise.origin ? 'К исходному плану' : 'К плану занятия'}</span>
          <strong>{delta === 0 ? 'План выполнен' : signed.format(delta!) + ' ' + unit}</strong>
        </div>}
        {prior && <div><span>К прошлой тренировке</span><strong>{signed.format(prior.delta)} {unit}</strong></div>}
        {tonnage !== undefined && <div><span>Объём</span><strong>{volumeLabel(exercise, tonnage)}</strong></div>}
      </div>
      {showBase && <p className={recommendation.kind === 'warning' ? 'storage-error' : 'data-description'}>{recommendation.reason}</p>}
    </section>
  }
  const varyingReps = next?.reps?.length && next.reps.some(amount => amount !== next.reps?.[0]) ? next.reps : undefined
  const loadSummary = showBase ? recommendation.reason : undefined
  const ChangeIcon = change === null || change === 0 ? Minus : change > 0 ? TrendingUp : TrendingDown

  return <section className="guide-forecast" aria-label="Прогноз следующей цели">
    <div className="guide-forecast-panels">
      <button type="button" className="guide-forecast-card" aria-expanded={detail === 'fact'} aria-controls={factId}
        onClick={() => setDetail(detail === 'fact' ? undefined : 'fact')}>
        <span className="guide-forecast-label">Сделано <ChevronDown size={16} aria-hidden="true" /></span>
        <strong>{decimal.format(total)} {unit}</strong>
        <span className="guide-forecast-subvalue">{recorded === completed ? `${completed} из ${displayedSetCount} подх.` : `${recorded} подх.`}</span>
        {recorded !== completed && <span className="guide-forecast-status">{completed}/{required} по плану</span>}
      </button>
      <button type="button" className="guide-forecast-card guide-forecast-next" aria-expanded={detail === 'next'} aria-controls={nextId}
        onClick={() => setDetail(detail === 'next' ? undefined : 'next')}>
        <span className="guide-forecast-label">{showBase ? 'Базовая цель' : 'Следующая цель'} <ChevronDown size={16} aria-hidden="true" /></span>
        <strong>{nextValue}</strong>
        {count !== undefined && <span className="guide-forecast-subvalue">{count} подх.
          {next?.weight !== undefined && repetitions !== undefined && ` × ${repetitions} повт.`}
        </span>}
        {context && <span className="guide-forecast-status">{context}</span>}
      </button>
    </div>
    <div className="guide-forecast-change" data-trend={change === null || change === 0 ? 'neutral' : change > 0 ? 'up' : 'down'}>
      <div>
        <span>{full ? 'Факт к полному актуальному плану' : early ? 'К плану выполненных подходов' : goalsChanged ? 'К актуальному плану' : adjustedCount ? 'К изменённому плану' : matched < completed && matched > 0 ? 'Сопоставимые подходы' : matched < required && matched > 0 ? 'К плану этих подходов' : 'К исходному плану'}</span>
        <p>{change === null ? 'Разная нагрузка или мало данных' : `${decimal.format(comparedActual)}/${decimal.format(comparedPlan)} ${unit}`}</p>
      </div>
      <strong><ChangeIcon size={20} aria-hidden="true" />{change === null ? '—' : `${signed.format(change)}%`}</strong>
    </div>
    {goalsChanged
      ? <p className="data-description atlas-center">Исходный план · {originalPerformance.relativeChange === null
        ? 'Разная нагрузка или мало данных'
        : `${originalPerformance.matchedActual}/${originalPerformance.matchedPlan} ${unit} · ${signed.format(originalPerformance.relativeChange)}%`}</p>
      : adjustedCount && (originalPerformance.relativeChange !== null
        ? <p className="data-description atlas-center">Исходный план · {decimal.format(originalPerformance.matchedActual)}/{decimal.format(originalPerformance.plan)} {unit} · {originalPerformance.required} подх.</p>
        : analysis.comparisons.fullOriginalPlan && <p className="data-description atlas-center">
          Факт к полному исходному плану · {analysis.comparisons.fullOriginalPlan.actual}/{analysis.comparisons.fullOriginalPlan.reference} {unit} ·{' '}
          {analysis.comparisons.fullOriginalPlan.actualSets}/{analysis.comparisons.fullOriginalPlan.referenceSets} подх.
        </p>)}
    <div className="guide-forecast-detail" id={factId} hidden={detail !== 'fact'}>
      {factActions}
      <p>Исходный план · {originalPerformance.plan} {unit}</p>
      {performance.liveTotal !== originalPerformance.plan && <p>Актуальный план · {performance.liveTotal} {unit}</p>}
      {remainingPlan > 0 && <p>Осталось · {remainingPlan} {unit}</p>}
      {tonnage !== undefined && <p>Тоннаж · <strong>{volumeLabel(exercise, tonnage)}</strong></p>}
      <details>
        <summary>Сравнение по подходам</summary>
        {!goalsChanged && liveMatched > 0 && <p>Актуальный план · {liveActual}/{livePlan} {unit} по {liveMatched} сопоставимым подходам.</p>}
        {!full && analysis.comparisons.fullCurrentPlan && liveMatched < recorded &&
          <p>Факт к полному актуальному плану · {analysis.comparisons.fullCurrentPlan.actual}/{analysis.comparisons.fullCurrentPlan.reference} {unit} · {signed.format(analysis.comparisons.fullCurrentPlan.percent)}%</p>}
        {tonnage !== undefined && <p>Тоннаж — сумма веса × повторы подтверждённых рабочих подходов.</p>}
        <ol>
          {originalPerformance.rows.map((row, index) => {
            const baseline = targetLabel(exercise.base, row.baseline)
            const target = row.target && targetLabel(exercise.adjusted, row.target)
            return <li key={row.id}>
              <strong>Рабочий подход {index + 1}</strong>
              <p>{target === baseline ? 'План' : 'Исходный план'} · {baseline}</p>
              {target && target !== baseline && <p>План сессии · {target}</p>}
              {(!row.actual || !factActions) && <p>{row.actual ? 'Факт · ' + actualLabel(exercise.adjusted, row.actual)
                : row.status === 'pending' ? 'Ожидает выполнения' : row.status === 'skipped' ? 'Пропущен' : 'Убран из занятия'}</p>}
            </li>
          })}
          {originalPerformance.extras.map((row) => <li key={row.id}><strong>Дополнительный рабочий подход</strong>
            <p>План сессии · {targetLabel(exercise.adjusted, row.target)}</p>
            {(!row.actual || !factActions) && <p>{row.status === 'done' && row.actual ? 'Факт · ' + actualLabel(exercise.adjusted, row.actual)
              : row.status === 'skipped' ? 'Пропущен' : 'Ожидает выполнения'}</p>}
          </li>)}
        </ol>
      </details>
    </div>
    <div className="guide-forecast-detail" id={nextId} hidden={detail !== 'next'}>
      {individual && next && <GoalSetTable goal={next} plan={exercise.base} showHeading={false} />}
      {!individual && next && <p className="guide-next-load">{varyingReps ? <>
        {next.weight !== undefined && `${loadLabel({ ...next, reps: [] }, exercise.base)} · `}
        <span className="guide-next-reps">{varyingReps.map((amount, index) => <span key={index}>
          {index > 0 && <span className="guide-next-separator">/</span>}<b>{amount}</b>
        </span>)}</span>{' повт.'}
      </> : exactGoal}</p>}
      {loadSummary && <p className="data-description">{loadSummary}</p>}
      {recommendation.warnings.length > 0 && <ul className="guide-forecast-warnings">
        {recommendation.warnings.map(warning => <li key={warning}>{warning}</li>)}
      </ul>}
      {next?.warmupGoals && <WarmupGoalDetails exercise={exercise} goals={next.warmupGoals} suggested quiet />}
      <GoalExplanation session={session} exercise={exercise} recommendation={recommendation} confirmed={recorded}
        fact={`${decimal.format(total)} ${unit}`} goal={exactGoal} />
    </div>
  </section>
}
