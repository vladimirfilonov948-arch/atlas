import { useCallback, useState } from 'react'
import { Check, Minus, Pencil, Plus } from 'lucide-react'
import { ExerciseDialog } from '../../components/ExerciseDialog'
import { atlasRepository } from '../../data/repository'
import { formatDay } from '../../domain/dates'
import { forecastProgression } from '../../domain/guidedProgression'
import { loadTargets, recordedGoals, sessionTargets } from '../../domain/nextGoals'
import type { GoalChoice } from '../../domain/nextGoals'
import type { SessionExercise, WorkoutSession } from '../../domain/sessions'
import type { Prescription, WorkGoal } from '../../domain/workouts'
import { workGoalsFor } from '../../domain/workouts'
import { errorMessage } from '../formFields'
import { weightLabel } from '../sessions/sessionLabels'
import { useStoredData } from '../useStoredData'
import { SetTargets } from '../workouts/SetTargets'
import { readLoad } from './LoadFields'

type Options = Awaited<ReturnType<typeof atlasRepository.getGoalOptions>>[number]
const decimal = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 })

export function GoalNumbers({ goals, plan }: { goals: WorkGoal[]; plan: Prescription }) {
  if (!goals.length) return <span>Нет подходов</span>
  const weight = goals[0]?.weight
  const unit = weightLabel(plan)
  const mixed = goals.some(row => row.weight !== weight)
  const counts = goals.map(row => decimal.format(row.seconds ?? row.reps!))
  if (weight === undefined && !mixed) return <span className="goal-numbers">
    <span><b>{counts.join('/')}</b> {plan.kind === 'timed' ? 'с' : 'повт.'}</span>
  </span>
  const rows = mixed ? goals : goals.slice(0, 1)
  return <span className="goal-numbers goal-weighted">{rows.map((goal, i) =>
    <span key={i}><b>{goal.weight !== undefined ? decimal.format(goal.weight) : '–'}</b>{' '}
      <span>{unit} × {mixed ? counts[i] : counts.join('/')}</span></span>)}</span>
}

function goalRow(session: WorkoutSession, exercise: SessionExercise, option: Options) {
  const { status, recommendation } = forecastProgression(session, exercise)
  const facts = recordedGoals(exercise)
  const previous = sessionTargets(exercise)
  const proposed = (status === 'final' || status === 'interim') && facts.length > 0 && !exercise.skipped
    ? loadTargets(exercise.base, recommendation.proposed) : undefined
  const saved = option.goal?.token !== exercise.nextGoalToken ? option.goal?.plan.workGoals : undefined
  return { exercise, option, facts, previous, proposed, saved, interim: status === 'interim', reason: recommendation.reason }
}

type Row = ReturnType<typeof goalRow>

function choice(row: Row, goals: WorkGoal[], scope: GoalChoice['scope']): GoalChoice {
  const { goal, program } = row.option
  return { exerciseId: row.exercise.id, goals, scope, expected: goal?.token ?? null,
    ...(program ? { basis: program.basis } : {}), ...(program?.generation ? { generation: program.generation } : {}) }
}

function GoalEditor({ row, onClose, save }: {
  row: Row; onClose: () => void; save: (choices: GoalChoice[]) => Promise<void>
}) {
  const { exercise, facts, previous, proposed, saved, option } = row
  const plan = exercise.base
  const first = saved ?? (option.inProgram && option.program ? workGoalsFor(option.program.plan) : proposed) ?? (facts.length ? facts : previous.length ? previous : workGoalsFor(plan))
  const [values, setValues] = useState(first)
  const [count, setCount] = useState(first.length)
  const [scope, setScope] = useState<GoalChoice['scope']>(!saved && option.inProgram ? 'program' : 'next')
  const [version, setVersion] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const reset = (input: WorkGoal[]) => {
    const goals = input.slice(0, 50).map(row => row.seconds !== undefined ? { seconds: Math.max(1, Math.round(row.seconds)) } : row)
    setValues(goals)
    setCount(goals.length)
    setVersion(value => value + 1)
    setError(undefined)
  }
  return <ExerciseDialog title="Следующая цель" scope={exercise.name} compact onClose={() => { if (!busy) onClose() }}>
    <form className="goal-form" onSubmit={async event => {
      event.preventDefault()
      if (busy) return
      const data = new FormData(event.currentTarget)
      try {
        if (data.has('invalidSet')) throw new Error('Проверьте подход № ' + data.get('invalidSet'))
        const input = { ...plan, workSets: count }
        const goals = loadTargets(input, readLoad(data, input))
        setBusy(true)
        await save([choice(row, goals, scope)])
        onClose()
      } catch (cause) { setError(errorMessage(cause)) }
      finally { setBusy(false) }
    }}>
      <div className="goal-presets">
        {!!facts.length && <button type="button" onClick={() => reset(facts)}>Повторить факт</button>}
        {!!previous.length && <button type="button" onClick={() => reset(previous)}>Прошлая цель</button>}
        {proposed && <button type="button" onClick={() => reset(proposed)}>ORACLE</button>}
      </div>
      {row.reason && (proposed ? <details className="goal-reason"><summary>Как рассчитана цель</summary><p>{row.reason}</p></details>
        : <p className="data-description">{row.reason}</p>)}
      <div className="goal-count"><b>Подходы</b>
        <button type="button" aria-label="Убрать подход" disabled={count <= 1} onClick={() => setCount(count - 1)}><Minus size={17}/></button>
        <output>{count}</output>
        <button type="button" aria-label="Добавить подход" disabled={count >= 50} onClick={() => setCount(count + 1)}><Plus size={17}/></button>
      </div>
      <SetTargets key={version} manual unify initial={values} count={count} unit={weightLabel(plan)}
        step={plan.kind === 'timed' ? plan.durationStep : 'weightStep' in plan ? plan.weightStep : 1}
        base={plan.kind === 'timed' ? { seconds: String(values.at(-1)?.seconds ?? plan.durationSeconds) } :
          { ...('baseWeight' in plan ? { weight: String(values.at(-1)?.weight ?? plan.baseWeight) } : {}),
            reps: String(values.at(-1)?.reps ?? plan.minReps) }} />
      <div className="goal-save">
        {option.program ? <label>Применить
          <select aria-label="Применить цель" value={scope} onChange={event => setScope(event.target.value === 'program' ? 'program' : 'next')}>
            <option value="next">Только в следующий раз{option.date && ' · ' + formatDay(option.date)}</option>
            <option value="program">В программе до изменения</option>
          </select>
        </label> : <p className="data-description">При следующем добавлении упражнения</p>}
        {error && <p role="alert" className="storage-error">{error}</p>}
        <div className="data-actions">
          <button type="button" className="data-button" disabled={busy} onClick={onClose}>Отмена</button>
          <button type="submit" className="data-button data-button-accent" disabled={busy}>{scope === 'program' ? 'В программу' : 'Сохранить цель'}</button>
        </div>
      </div>
    </form>
  </ExerciseDialog>
}

export function ControlGoals({ session, exercise, onChanged, disabled = false, revision }: {
  session: WorkoutSession; exercise?: SessionExercise; onChanged?: () => void; disabled?: boolean; revision?: number
}) {
  const load = useCallback(() => atlasRepository.getGoalOptions(session), [session, revision])
  const { data, error, reload } = useStoredData(load)
  const [editing, setEditing] = useState<Row>()
  const [notice, setNotice] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string>()
  const [excluded, setExcluded] = useState<string[]>([])
  const [updated, setUpdated] = useState<string[]>([])
  const rows = (data ?? []).flatMap(option => {
    const item = session.exercises.find(item => item.id === option.exerciseId)
    return item && (!exercise || item.id === exercise.id) ? [goalRow(session, item, option)] : []
  })
  const eligible = rows.filter(row => row.proposed && !row.saved && !row.option.inProgram && !row.option.outdated && !updated.includes(row.exercise.id) &&
    rows.filter(other => other.option.key === row.option.key).length === 1)
  const chosen = eligible.filter(row => !excluded.includes(row.exercise.id))
  async function save(choices: GoalChoice[]) {
    setFailure(undefined)
    setBusy(true)
    try {
      await atlasRepository.saveNextGoals(session.id, session.revision, choices)
      setUpdated(ids => [...ids, ...choices.map(entry => entry.exerciseId)])
      reload()
      onChanged?.()
      setNotice(choices.length === 1 ? choices[0]?.scope === 'program' ? 'Цель сохранена в программе' : 'Цель сохранена' : 'Цели сохранены · ' + choices.length)
    } finally { setBusy(false) }
  }
  if (error) return <p className="storage-error" role="alert">{error}</p>
  if (!rows.length) return null
  return <>
    {!exercise && <div className="control-heading"><h2>Следующие цели</h2>
      {eligible.length > 0 && <span>Выбрано {chosen.length} из {eligible.length}</span>}</div>}
    {!exercise && <div className="goal-pair goal-labels"><span>Выполнено</span><span>В следующий раз</span></div>}
    {rows.map(row => {
      const { exercise: item, option, proposed, facts, saved } = row
      const inProgram = !saved && (option.inProgram || updated.includes(item.id)) && option.program
      const selected = !excluded.includes(item.id)
      const targets = saved ?? (inProgram ? workGoalsFor(inProgram.plan) : option.outdated ? undefined : proposed)
      const caption = saved ? 'Сохранено' : inProgram ? 'В программе' : option.outdated ? 'Проверить цель' : row.interim ? 'Прогноз' : proposed ? 'ORACLE' : 'Нет рекомендации'
      const button = <button type="button" className={exercise ? 'guide-forecast-card guide-forecast-next control-single' : 'control-edit'}
        aria-label={'Изменить следующую цель · ' + item.name} disabled={disabled || busy} onClick={() => setEditing(row)}>
        {exercise && <span className="guide-forecast-label">Следующая цель<Pencil size={14} aria-hidden /></span>}
        {targets ? <GoalNumbers goals={targets} plan={item.base} /> : <b>Задать цель</b>}
        <small className="goal-caption">{caption}{option.date && ' · ' + formatDay(option.date)}{!exercise && <Pencil size={13} aria-hidden />}</small>
      </button>
      if (exercise) return <div key={item.id} className="control-one">{button}</div>
      return <div className="control-row" key={item.id}>
        <div className="control-name"><b>{item.name}</b>
          {eligible.includes(row) && <button type="button" role="checkbox" aria-label={'Выбрать · ' + item.name} aria-checked={selected}
            onClick={() => setExcluded(ids => selected ? [...ids, item.id] : ids.filter(id => id !== item.id))}>
            <span>{selected && <Check size={14}/>}</span></button>}</div>
        <div className="goal-pair"><GoalNumbers goals={facts} plan={item.adjusted} />{button}</div>
        {!proposed && facts.length > 0 && <p className="data-description">{row.reason}</p>}
      </div>
    })}
    {!exercise && eligible.length > 0 && <button type="button" className="data-button data-button-accent atlas-primary control-batch"
      disabled={!chosen.length || busy || disabled} onClick={() => void save(chosen.map(row => choice(row, row.proposed!, 'next')))
        .catch(cause => setFailure(errorMessage(cause)))}>
      {eligible.length === chosen.length ? 'Принять все цели' : 'Принять выбранные'} · {chosen.length}
    </button>}
    {notice && !exercise && <p className="data-feedback" role="status">{notice}</p>}
    {failure && <p className="storage-error" role="alert">{failure}</p>}
    {editing && <GoalEditor row={editing} onClose={() => setEditing(undefined)} save={save} />}
  </>
}
