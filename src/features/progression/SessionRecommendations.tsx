import { SetTargets } from '../workouts/SetTargets'
import { Check, Pencil, X } from 'lucide-react'
import { formatDay } from '../../domain/dates'
import { weekTypes } from '../../domain/training'
import { exercisePerformance } from '../../domain/guidedProgression'
import { insightNumber, signedNumber } from '../insights/InsightChart'
import { useCallback, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { ProgressionDecision } from '../../data/progressionStore'
import { atlasRepository } from '../../data/repository'
import type { WorkoutSession } from '../../domain/sessions'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { Link } from 'react-router-dom'
import { errorMessage } from '../formFields'
import { actualLabel, sessionDate, weightLabel } from '../sessions/sessionLabels'
import { useStoredData } from '../useStoredData'
import { LoadFields, loadLabel, readLoad } from './LoadFields'
import { ExerciseGoalTransfer } from './ExerciseGoalTransfer'
import { GoalSetTable } from './GoalSetTable'
import { GoalExplanation } from '../sessions/GoalExplanation'
import { WarmupGoalDetails, warmupCountLabel } from '../sessions/WarmupDetails'

function SetTrend({ previous, current, target }: { previous?: number | undefined; current: number; target?: number | undefined }) {
  const values = [previous, current, target].filter((value): value is number => value !== undefined)
  if (values.length < 2) return null
  const min = Math.min(...values)
  const spread = Math.max(...values) - min || 1
  const height = (value: number) => 60 - (value - min) / spread * 32
  const steps = [
    ...(previous === undefined ? [] : [{ value: previous, name: 'Прошлая', x: 55 }]),
    { value: current, name: 'Сейчас', x: previous === undefined && target !== undefined ? 55 : 200 },
    ...(target === undefined ? [] : [{ value: target, name: 'Цель', x: 345 }]),
  ]
  return <svg className="progression-trend" viewBox="0 0 400 96" role="img" aria-label={steps.map(({ name, value }) => `${name} ${value}`).join(', ')}>
    {[22, 43, 65].map((y) => <line key={y} x1="15" x2="385" y1={y} y2={y} className="insight-gridline" />)}
    {steps.map((entry, index) => {
      const prior = steps[index - 1]
      return <g key={entry.name} data-goal={entry.name === 'Цель'}>
        {prior && <line className="progression-trend-path" x1={prior.x} y1={height(prior.value)} x2={entry.x} y2={height(entry.value)} />}
        <circle cx={entry.x} cy={height(entry.value)} r="4" />
        <text x={entry.x} y={height(entry.value) - 9} textAnchor="middle">{entry.value}</text>
        <text x={entry.x} y="86" textAnchor="middle">{entry.name}</text>
      </g>
    })}
  </svg>
}

export function SessionRecommendations({ session, compact = false, scheduleRevision, onChanged }: {
  session: WorkoutSession; compact?: boolean; scheduleRevision: number; onChanged: () => void
}) {
  const load = useCallback(() => atlasRepository.getProgression(session), [session, scheduleRevision])
  const { data, error: loadError, reload } = useStoredData(load)
  const [selected, setSelected] = useState<string[]>([])
  const [start, setStart] = useState(0)
  const [focusMetric, setFocusMetric] = useState<'weight' | 'reps' | 'seconds'>()
  const [editing, setEditing] = useState<string>()
  const [pending, setPending] = useState<ProgressionDecision[]>()
  const [undo, setUndo] = useState<string>()
  const [transfer, setTransfer] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [notice, setNotice] = useState<string>()
  const lock = useRef(false)

  const validSelection = selected.filter(id => data?.some(entry =>
    !entry.confirmed && entry.available && entry.record?.status === 'pending' && entry.record.id === id))

  async function perform(action: () => Promise<void>, message: string) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError(undefined)
    setNotice(undefined)
    try {
      await action()
      setSelected([])
      setEditing(undefined)
      setPending(undefined)
      setUndo(undefined)
      setNotice(message)
      onChanged()
    } catch (cause) {
      setError(errorMessage(cause))
      reload()
    } finally {
      setBusy(false)
      lock.current = false
    }
  }

  function propose(decisions: ProgressionDecision[]) {
    setError(undefined)
    setPending(decisions.map(decision => {
      const expected = data?.find(entry => entry.record?.id === decision.id)?.decisionToken
      return expected ? { ...decision, expected } : decision
    }))
  }

  return <section className="progression-panel" aria-labelledby={compact ? 'session-goals-title' : 'progression-recommendations'}>
    {!compact && <h2 id="progression-recommendations">Рекомендации по прогрессии</h2>}
    {!data && !loadError && <p className="data-description">Загрузка рекомендаций…</p>}
    {loadError && <p role="alert" className="storage-error">{loadError}</p>}
    {notice && <p className="data-feedback" role="status">{notice}</p>}
    {error && !pending && <p className="storage-error" role="alert">{error}</p>}
    {data?.length === 0 && <p className="data-description">В этой тренировке нет упражнений для оценки.</p>}
    {data?.map((entry) => {
      const { recommendation, available } = entry
      const row = 'record' in entry ? entry.record : undefined
      const showMethod = !compact || row?.status !== 'accepted' || row.needsReview || recommendation.warnings.length > 0
      const exercise = session.exercises.find((item) => item.id === entry.exerciseId)
      if (!exercise) return null
      const id = row?.id
      const ready = !entry.confirmed && row?.status === 'pending' && available
      const hasProposal = recommendation.kind === 'increase' || recommendation.kind === 'reps'
      const suggested = ready && hasProposal
      const manualEstimate = ready && recommendation.kind === 'manual'
      const localEstimate = !entry.confirmed && !row && !exercise.origin && (hasProposal || recommendation.kind === 'hold' || recommendation.kind === 'manual')
      const transferable = 'transferable' in entry && entry.transferable
      const facts = exercise.sets.filter((set) => set.kind === 'work' && set.status === 'done' && set.actual)
        .map((set) => actualLabel(exercise.adjusted, set.actual!))
      const previous = entry.previous
      const historical = entry.historical
      const work = exercise.sets.filter(({ kind }) => kind === 'work')
      const performance = exercisePerformance(exercise, exercise.finishedEarly || recommendation.proposed.workSets !== undefined ? work : undefined)
      const prior = previous?.previous
      const actual = previous?.current ?? performance.total
      const difference = previous?.delta
      const unit = performance.timed ? 'с' : 'повт.'
      const planned = entry.planned
      const splitPlannedLoad = compact && planned?.load.weight !== undefined && !!planned.load.reps?.length
      const stored = entry.confirmed ?? ('target' in entry ? entry.target : undefined)
      const goal = suggested || localEstimate || manualEstimate ? recommendation.proposed : stored ?? row?.applied ?? recommendation.current
      const goalPlan = { ...exercise.base, workSets: goal.workSets ?? goal.workGoals?.length ?? exercise.base.workSets,
        ...(goal.workGoals ? { workGoals: goal.workGoals } : {}) }
      const sameWeight = (goal.workGoals && recommendation.current.workGoals
        ? goal.workGoals.length === recommendation.current.workGoals.length && goal.workGoals.every((item, index) =>
          item.weight === recommendation.current.workGoals?.[index]?.weight)
        : !goal.workGoals?.some(row => row.weight !== undefined && row.weight !== recommendation.current.weight) &&
          goal.weight === recommendation.current.weight) && goal.unit === recommendation.current.unit &&
        goal.weightBasis === recommendation.current.weightBasis
      const targetTotal = prior !== undefined && !previous?.local && sameWeight && performance.comparable
        ? performance.timed ? goal.workGoals ? goal.workGoals.reduce((sum, item) => sum + (item.seconds ?? 0), 0) :
          goal.seconds === undefined ? undefined : goal.seconds * (goal.workSets ?? exercise.base.workSets)
          : goal.reps?.reduce((sum, value) => sum + value, 0) : undefined
      const load = loadLabel({ ...goal, reps: [] })
      const path = row && `/workouts/progression/${encodeURIComponent(row.templateId)}/${encodeURIComponent(row.positionId)}`

      function manual(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        if (!id) return
        try {
          const data = new FormData(event.currentTarget)
          if (data.has('invalidSet')) throw new Error('Проверьте значения в подходе № ' + data.get('invalidSet'))
          propose([{ id, action: 'accept', override: readLoad(data, goalPlan) }])
        } catch (cause) {
          setError(errorMessage(cause))
        }
      }

      const comparison = <>
        <div className="progression-result">
          <div><span>{prior === undefined && performance.comparable ? 'План' : 'Прошлая тренировка'}</span>
            <strong>{prior !== undefined ? `${insightNumber.format(prior)} ${unit}` :
              performance.comparable ? `${insightNumber.format(performance.plan)} ${unit}` : '—'}</strong></div>
          <div><span>{performance.comparable ? 'Эта тренировка' : 'Подтверждено'}</span>
            <strong>{performance.completed ? `${insightNumber.format(actual)} ${unit}` : '—'}</strong></div>
          {difference !== undefined && <span className="progression-delta" data-improved={difference > 0}>
            {signedNumber.format(difference)} {unit}{previous?.percent !== undefined ? ` · ${signedNumber.format(previous.percent)}%` : ''}
          </span>}
        </div>
        {exercise.finishedEarly && facts.length > 0 && facts.length < work.length &&
          <p className="data-description">Досрочно завершено · {facts.length} из {work.length} рабочих подходов</p>}
        {performance.completed > 0 && <SetTrend previous={prior} current={actual} target={targetTotal} />}
      </>
      const hasLocalGoal = 'localGoal' in entry && entry.localGoal
      const individual = hasLocalGoal || goal.workGoals && (exercise.base.kind === 'timed' ? goal.seconds === undefined
        : 'baseWeight' in exercise.base && goal.weight === undefined)
      const editGoal = (index = 0, metric?: 'weight' | 'reps' | 'seconds') => {
        setFocusMetric(metric)
        setStart(index)
        if (id) setSelected(items => items.filter(item => item !== id))
        setEditing(id)
        setError(undefined)
      }
      const goalFields = <>
        {individual && <GoalSetTable goal={goal} plan={exercise.base}
          onEdit={compact && ready && !busy ? editGoal : undefined} />}
        <div className={compact ? 'session-line progression-target' : 'session-line'}>
          {!individual && <div><p className="atlas-kicker">{suggested ? 'Рекомендуемая цель' : (localEstimate || manualEstimate) ? 'Ориентир для следующего занятия' : stored || row?.applied ? 'Сохранённая цель' : 'Цель по плану'}</p>
            <strong>{load || (goal.reps ? `${goal.reps.length} подх.` : `${exercise.base.workSets} подх.`)}</strong></div>}
          {ready ? <button className="data-button" type="button" aria-expanded={editing === id} disabled={busy}
            onClick={() => editing === id ? setEditing(undefined) : editGoal()}><Pencil size={14} /> Изменить вручную</button>
            : path && stored && !entry.confirmed && <Link className="data-button" to={path}><Pencil size={14} /> Изменить цель</Link>}
        </div>
        {!individual && goal.reps && <ol className="progression-set-goals">
          {goal.reps.map((value, index) => {
            const badge = <><span>Подход {index + 1}</span><strong>{value}</strong></>
            return <li key={index}>{compact && ready
              ? <button type="button" disabled={busy} onClick={() => editGoal(index,'reps')} aria-label={'Изменить подход '+(index+1)+' · '+value+' повт.'}>{badge}</button>
              : badge}</li>
          })}
        </ol>}
        {!individual && goal.seconds !== undefined && <p className="data-description">{goal.workSets ?? exercise.base.workSets} подх. по {goal.seconds} с</p>}
      </>
      const warmup = goal.warmupGoals && <WarmupGoalDetails exercise={exercise} goals={goal.warmupGoals}
        suggested={suggested || localEstimate} quiet={compact} />
      const matchesPlan = compact && suggested && planned?.count === goalPlan.workSets &&
        loadLabel(planned.load,exercise.base) === loadLabel(goal,exercise.base)
      const nextGoal = planned && <div className="analytics-next-goal">
        <span className="atlas-kicker">{planned.projected ? 'Ближайшее занятие после подтверждения' : 'Ближайшая цель'} · {formatDay(planned.date)}</span>
        {!matchesPlan && <strong className={splitPlannedLoad ? 'session-next-load' : undefined}>
          {splitPlannedLoad && <><span>{loadLabel({ ...planned.load, reps: [] }, exercise.base)}</span>{' '}</>}
          <span>{loadLabel(splitPlannedLoad ? { reps: planned.load.reps ?? [] } : planned.load, exercise.base)} ·{' '}
            <span className="session-next-set-count">{planned.count} подх.</span></span>
        </strong>}
        {!!planned.load.warmupGoals?.length && <span className="warmup-mark">Разминка · {warmupCountLabel(planned.load.warmupGoals.length)}</span>}
        {(planned.manual || planned.week) && <p className="data-description">
          {planned.manual ? 'Действуют индивидуальные настройки занятия.' : `${weekTypes[planned.week!]} неделя · учтены параметры периода.`}
        </p>}
      </div>

      const manualEditor = ready && id && editing === id && <form className="atlas-form" onSubmit={manual}>
        {compact ? <SetTargets manual count={goalPlan.workSets} start={start} focusMetric={focusMetric}
          unit={weightLabel(goalPlan)} initial={goal.workGoals ?? goal.reps?.map(reps => ({ reps }))}
          step={goalPlan.kind === 'timed' ? goalPlan.durationStep : 'weightStep' in goalPlan ? goalPlan.weightStep : 1}
          base={goalPlan.kind === 'timed' ? { seconds: String(goal.seconds ?? goalPlan.durationSeconds) } : {
            ...('baseWeight' in goalPlan ? { weight: String(goal.weight ?? goalPlan.baseWeight) } : {}),
            reps: String(goal.reps?.[0] ?? goalPlan.minReps),
          }} /> : <LoadFields plan={goalPlan} initial={goal} />}
        <div className="data-actions">
          <button className="data-button data-button-accent" disabled={busy} aria-label="Подтвердить своё значение"><Check size={18}/> Подтвердить</button>
          {compact && <button type="button" className="data-button" disabled={busy} onClick={()=>setEditing(undefined)}>Отмена</button>}
        </div>
      </form>

      const changing = compact && !!manualEditor
      const detail = <article className={compact ? 'progression-card goal-decision' : 'surface progression-card'} key={entry.exerciseId} aria-label={exercise.name}>
        {!compact && <h3>{exercise.name}</h3>}
        {!compact && comparison}
        {changing ? manualEditor : compact || !hasLocalGoal
          ? <div className={compact ? 'progression-next progression-primary-goal' : 'progression-next'}>
            {goalFields}
            {compact && warmup}
          </div> : goalFields}
        {!compact && warmup}
        {compact && !changing && nextGoal}
        {transferable && <button className="data-button data-button-accent" type="button" aria-haspopup="dialog"
          disabled={busy} onClick={() => setTransfer(exercise.id)}>Перенести цель</button>}
        {transfer === exercise.id && <ExerciseGoalTransfer session={session} exercise={exercise}
          goal={goal} onClose={() => setTransfer(undefined)} onSaved={(message) => {
            setTransfer(undefined); setNotice(message); onChanged()
          }} />}
        {suggested && !changing && <p className="data-description decision-status"><strong>Ожидает подтверждения.</strong></p>}
        {!compact && nextGoal}
        {row?.status === 'accepted' && <p className="data-description"><strong>{row.auto ? 'Цель обновлена автоматически.' : 'Принято.'}</strong></p>}
        {row?.status === 'rejected' && <p className="data-description"><strong>Отклонено.</strong></p>}
        {row?.auto && row.status === 'accepted' && <button className="data-button" type="button" disabled={busy}
          onClick={() => { setError(undefined); setUndo(row.id) }}>Отменить автообновление</button>}
        {(row?.needsReview || (row?.status === 'pending' && !available)) && <p className="storage-error">
          Требуется пересмотр. {row?.status === 'accepted'
            ? 'Подтверждённая нагрузка сохранена.'
            : available ? 'Фактический результат изменён.' : 'Позиция уже изменена или удалена. Для нового расчёта нужна следующая тренировка.'}
        </p>}
        {recommendation.warnings.length > 0 && <ul className="guide-forecast-warnings">
          {recommendation.warnings.map(warning => <li key={warning}>{warning}</li>)}
        </ul>}
        {!entry.confirmed && !changing && id && (ready || row?.status === 'review' || row?.status === 'pending') && <div className="data-actions">
          {(suggested || manualEstimate) && <button className="data-button data-button-accent" type="button" disabled={busy}
            onClick={() => propose([{ id, action: 'accept' }])}>{compact && <Check size={17}/>}{manualEstimate ? 'Перенести факт' : 'Принять'}</button>}
          {suggested && (!compact || data.length > 1) && <label className="progression-check"><input aria-label="Выбрать для общего подтверждения" type="checkbox" checked={selected.includes(id)} disabled={busy}
              onChange={(event) => setSelected(event.currentTarget.checked ? [...selected, id] : selected.filter((item) => item !== id))} />
              {compact ? 'Выбрать вместе с другими' : 'Выбрать для общего подтверждения'}
            </label>}
          {row?.status === 'review' && available && <button className="data-button" type="button" disabled={busy}
            onClick={() => void perform(() => atlasRepository.reviewProgression(id), 'Рекомендация пересчитана.')}>Пересчитать</button>}
          {(suggested || manualEstimate || row?.status === 'review') && <button className="data-button" type="button" disabled={busy}
            onClick={() => void perform(() => atlasRepository.decideProgression([{ id, action: 'reject' }]), 'Рекомендация отклонена.')}>{compact && <X size={16}/>}Отклонить</button>}
        </div>}
        {!compact && manualEditor}
        {compact && !changing && <details className="goal-comparison"><summary>Сравнить результаты</summary>{comparison}</details>}
        {!changing && showMethod && <GoalExplanation session={session} exercise={exercise} recommendation={recommendation} confirmed={facts.length} goal={loadLabel(goal, exercise.base)}>
          {facts.length > 0 && <p>Подтверждённые результаты · {facts.join(' / ')}</p>}
          {historical && <p>Прошлый факт · {sessionDate(historical.session.startedAt, historical.date)} · {historical.sets.map(value =>
            actualLabel(historical.exercise.adjusted, value)).join(' / ')}</p>}
        </GoalExplanation>}
      </article>
      return compact ? <details key={entry.exerciseId} className="result-goal" data-exercise-id={entry.exerciseId}><summary>
        <b>{exercise.name}</b><span>{loadLabel(goal,exercise.base)} · {entry.confirmed ? 'сохранена' : suggested ? 'к подтверждению' :
          (localEstimate || manualEstimate) ? 'ориентир' : row?.status === 'accepted' ? 'применена' : row?.status === 'rejected' ? 'отклонена' : 'базовая цель'}</span></summary>{detail}</details> : detail
    })}
    {validSelection.length > 0 && <div className="data-actions">
      <button className="data-button data-button-accent" type="button" disabled={busy} onClick={() =>
        propose(validSelection.map((id) => ({ id, action: 'accept' })))}>Принять выбранные ({validSelection.length})</button>
    </div>}
    <ConfirmDialog open={undo !== undefined} title="Отменить автоматическое обновление?" confirmLabel="Отменить обновление"
      busy={busy} danger={false} error={error} onCancel={() => { setUndo(undefined); setError(undefined) }}
      onConfirm={() => { if (undo) void perform(() => atlasRepository.undoAutomaticProgression(undo), 'Предыдущая цель восстановлена.') }}>
      <p>В шаблоне будет восстановлена предыдущая цель.</p>
    </ConfirmDialog>
    <ConfirmDialog open={pending !== undefined} title="Подтвердить изменения нагрузки?" confirmLabel="Подтвердить"
      busy={busy} danger={false} error={error} onCancel={() => { setPending(undefined); setError(undefined) }}
      onConfirm={() => { if (pending) void perform(() => atlasRepository.decideProgression(pending), 'Изменения сохранены.') }}>
      {!compact && <p>Будут обновлены выбранные позиции шаблона.</p>}
      {pending?.map(decision => {
        const entry = data?.find(item => item.record?.id === decision.id)
        const exercise = session.exercises.find(item => item.id === entry?.exerciseId)
        if (!entry || !exercise) return null
        const { current, proposed } = entry.recommendation
        const next = decision.override ?? proposed
        const count = next.workSets ?? next.workGoals?.length ?? proposed.workSets ?? exercise.base.workSets
        if (compact) {
          const series = (load: typeof current, size: number) => {
            const values = Array.from({length:size}, (_,i) => {
              const set = load.workGoals?.[i]
              const weight = set?.weight ?? load.weight
              const reps = set?.reps ?? load.reps?.[i]
              const seconds = set?.seconds ?? load.seconds
              return seconds !== undefined ? seconds + ' с' : [
                weight !== undefined ? String(weight).replace('.', ',') : undefined, reps,
              ].filter(value => value !== undefined).join(' × ')
            })
            return <div className="commit-series">{values.map((value,i)=><b key={i}>{value || '·'}</b>)}</div>
          }
          return <section className="goal-commit" key={decision.id}>
            <h3>{exercise.name}</h3>
            <small>{weightLabel(exercise.base) ? weightLabel(exercise.base)+' × повт.' : exercise.base.kind === 'timed' ? 'Время' : 'Повторы'}</small>
            <div><small>Сейчас</small>{series(current, current.workSets ?? current.workGoals?.length ?? exercise.base.workSets)}</div>
            <div><small>В программе</small>{series(next,count)}</div>
          </section>
        }
        return <p key={decision.id}>{exercise.name} · {loadLabel(current, exercise.base)} · {exercise.base.workSets} подх. → {loadLabel(next, exercise.base)} · {count} подх.</p>
      })}
    </ConfirmDialog>
  </section>
}
