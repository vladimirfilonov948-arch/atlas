import type { MemoryChoice } from '../../domain/memory'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { StepCounter } from '../../components/StepCounter'
import { canAddSessionSet, canRestoreGentle, removableSet, restoreGentle, removeStageItem } from '../../domain/sessionChanges'
import { profileAxes, profileGroups, trainingProfile } from '../../domain/trainingProfile'
import { exerciseVolume, sessionStats } from '../../domain/sessions'
import { volumeLabel } from './sessionLabels'
import type { WellnessSettings, feelings } from '../../domain/wellness'
import { Link } from 'react-router-dom'
import { workoutDate } from '../../domain/sessions'
import { useState } from 'react'
import { Activity, ArrowLeftRight, CalendarCheck, Flag, Leaf, ListOrdered, Plus, Settings2, SkipForward, Timer, Trash2, X } from 'lucide-react'
import { newRecordId } from '../../data/repository'
import { addSessionSet, changeStageLength, finishExerciseNow, gentleLoad, remainingTraining, removePendingSet, withWorkCount } from '../../domain/sessionChanges'
import { removeExercise, sessionDuration, snapshotExercise, updateExercise } from '../../domain/sessions'
import type { SessionExercise, SessionSet, WorkoutSession } from '../../domain/sessions'
import { ExerciseOrder, SessionTime, WorkoutTool } from './WorkoutTools'
import type { Exercise, Prescription } from '../../domain/workouts'
import { Field } from '../formFields'
import { timeLabel } from './sessionLabels'
import { phases } from '../../domain/workoutStages'
import { SessionExercisePicker } from './SessionExercisePicker'

type Change = (fn: (current: WorkoutSession) => WorkoutSession, choice?: MemoryChoice) => void
type Stage = 'warmup' | 'cardio' | 'cooldown'

export function LiveSessionTools({ counts, session, current, set, library, now, change, blocked, suggestGentle, settings, feeling, onWarmupAdded, onPickerDirty, onInspect, onCancel }: {
  onWarmupAdded: (id: string) => void; onPickerDirty: (dirty: boolean) => void;
  onInspect: (id: string) => void; onCancel: () => void;
  counts:boolean; session: WorkoutSession; current?: SessionExercise | undefined; set?: SessionSet | undefined;
  settings?: WellnessSettings | undefined; feeling?: keyof typeof feelings | undefined; library: Exercise[]; now: number; change: Change; blocked: boolean; suggestGentle?: boolean | undefined
}) {
  const [undo, setUndo] = useState<{exerciseId:string; row:SessionSet; index:number; added:boolean}>()
  const [compositionAction, setCompositionAction] = useState<'remove'>()
  const [picker, setPicker] = useState<'add' | 'replace'>()
  const estimate = remainingTraining(session, now)
  const fact = sessionStats(session)
  const profile = fact.work ? trainingProfile([{ ...session, endedAt: now }], [], workoutDate(session), 'all') : undefined
  const flow = session.flow
  const phase = flow?.phase
  const stages = (phase === 'cardio' ? ['cardio', 'cooldown'] : phase === 'cooldown' ? ['cooldown']
    : phase === 'strength' ? ['cardio', 'cooldown'] : ['warmup', 'cardio', 'cooldown']) as Stage[]
  const changeRest = (seconds: number) => current && change((latest) => updateExercise(latest, current.id,
    (row) => ({ ...row, adjusted: { ...row.adjusted, restSeconds: seconds } })))

  function addSet(kind: 'work' | 'warmup', id: string) {
    const setId = newRecordId()
    const example = addSessionSet(session, id, kind, setId).exercises.find(e => e.id === id)?.sets.find(s => s.id === setId)
    if (!example) return
    setUndo({exerciseId:id,row:example,index:0,added:true})
    if (kind === 'warmup' && !session.flow?.setRun) onWarmupAdded(setId)
    change((latest) => {
      const added = addSessionSet(latest, id, kind, setId)
      if (added.flow?.review !== id) return added
      const { review, ...rest } = added.flow
      return { ...added, flow: rest }
    })
  }
  function add(replace: boolean, exercise: Exercise, plan?: Prescription, reps?: number[], inheritance?: MemoryChoice, token?: string) {
    if (!exercise) return
    change((latest) => {
      if (latest.exercises.length >= 100 || latest.flow?.setRun) return latest
      const position = replace && current ? latest.exercises.findIndex(({ id }) => id === current.id) : -1
      const previous = position < 0 ? undefined : latest.exercises[position]
      const item = snapshotExercise(exercise, plan ?? exercise.prescription, inheritance?.request.key ?? newRecordId(),
        newRecordId, token ? undefined : latest.week, reps, previous?.role)
      if (token) item.nextGoalToken = token
      const exercises = [...latest.exercises]
      if (previous) {
        const finished = finishExerciseNow(latest, previous.id, Date.now()).exercises[position]!
        exercises.splice(position, 1, { ...finished, skipped: !finished.sets.some(({ status }) => status === 'done') }, item)
      } else exercises.push(item)
      if (!latest.flow || (phase !== 'strength' && phase !== 'warmup')) return latest
      if (!previous && latest.selectedId && latest.rest) return { ...latest, exercises }
      const { review, ...rest } = latest.flow
      const transition = phase === 'warmup' && rest.transition ? 'strength' : rest.transition
      return { ...latest, exercises, selectedId: item.id, flow: {
        ...rest, ...(transition ? { transition } : {}), exerciseAt: sessionDuration(latest, Date.now()),
      } }
    }, inheritance)
  }

  return <div className="live-tools">
    {counts && current && phase === 'strength' && !flow?.transition && <div className="set-counters">
      {(['warmup','work'] as const).map(kind => {
        const rows = current.sets.filter(s => s.kind === kind)
        const removable = [...rows].reverse().find(s => removableSet(session,s))
        return <div key={kind} data-kind={kind}><StepCounter label={kind === 'work' ? 'Рабочие' : 'Разминочные'} value={rows.length} unit="" disabled={blocked}
          {...(rows.some(s => s.status === 'done') ? { note: 'Выполнено ' + rows.filter(s => s.status === 'done').length } : {})}
          plus={canAddSessionSet(current) ? () => addSet(kind,current.id) : undefined}
          minus={removable ? () => {
            setUndo({exerciseId:current.id,row:removable,index:current.sets.indexOf(removable),added:false})
            change(latest => removePendingSet(latest,current.id,removable.id,false,Date.now()))
          } : undefined} /></div>
      })}
      {undo && undo.exerciseId === current.id && <div className="session-line">
        <button className="data-button" type="button" disabled={blocked || (undo.added ? !current.sets.some(s => s.id === undo.row.id && removableSet(session,s)) : !canAddSessionSet(current))} onClick={() => {
          change(latest => undo.added ? removePendingSet(latest,current.id,undo.row.id,false,Date.now()) : updateExercise(latest,current.id,e => {
            if (e.sets.some(s => s.id === undo.row.id) || !canAddSessionSet(e)) return e
            const sets = [...e.sets]; sets.splice(undo.index,0,undo.row)
            return undo.row.kind === 'work' ? withWorkCount(e, sets) : { ...e, sets }
          })); setUndo(undefined)
        }}>Отменить</button></div>}
    </div>}
    {feeling === 'severe' && <p className="starter-inset">При выраженных или необычных симптомах отложи интенсивную нагрузку и обратись за медицинской консультацией. <Link to={'/calendar?date=' + workoutDate(session)}>К календарю</Link></p>}
    {suggestGentle && !session.gentle && <p className="starter-inset">Ориентируйся на самочувствие. Обычная программа остаётся доступна. Щадящий режим можно выбрать в настройках занятия.</p>}
    {session.gentle && <p className="data-description">Щадящий режим на это занятие {session.exercises.some(e => e.beforeGentle) && <>
      <button className="data-button" disabled={blocked || !!flow?.setRun || !canRestoreGentle(session)}
        onClick={() => change(restoreGentle)}>Восстановить оставшийся план</button>
      {!canRestoreGentle(session) && <span> Убери лишние подходы, чтобы восстановить план.</span>}
    </>}</p>}
    {(phase === 'strength' || phase === 'warmup') && <WorkoutTool title="Настроить занятие" icon={Settings2} className="live-more">
      <div className="remaining-stats" aria-label="Осталось по плану">
        <span><b>≈ {Math.ceil(estimate.seconds / 60)}</b>мин осталось</span>
        <span><b>{estimate.exercises}</b> упр.</span>
        <span><b>{estimate.work + estimate.warmup}</b>подходов</span>
      </div>
      <fieldset disabled={blocked} className="session-options">
        {current && <SessionTime key={current.id} title="Отдых между подходами" min={0} max={3600} value={current.adjusted.restSeconds} change={changeRest} />}
        {flow && stages.filter((stage) => flow.times[stage] === undefined).map((stage) => {
          const items = stage === 'cardio' ? [{ id: undefined, name: 'Кардио', amount: flow.plan.cardio?.seconds }]
            : (flow.plan[stage] ?? []).filter((item) => item.kind === 'timer' && !flow.warmupDone.includes(item.id))
          const rows = items.length ? items : [{ id: undefined, name: phases[stage], amount: undefined }]
          return rows.map(({ id, name, amount }) => <SessionTime key={id ?? stage} title={name} value={amount}
            min={1} max={stage === 'cardio' ? 36000 : 3600}
            change={seconds => change(latest => changeStageLength(latest, stage, seconds, newRecordId(), id))}
            remove={amount !== undefined && removeStageItem(session,stage,id) !== session
              ? () => change(latest => removeStageItem(latest,stage,id)) : undefined} />)
        })}
        {!session.gentle && !flow?.setRun && <details>
          <summary><Leaf size={18} />Щадящая нагрузка</summary>
          <form className="atlas-form" key={[settings?.gentleSets, settings?.gentlePercent, settings?.gentleRest].join(":")} onSubmit={(event) => {
            event.preventDefault()
            const input = new FormData(event.currentTarget)
            change((latest) => gentleLoad(latest, { sets: Number(input.get('sets')), percent: Number(input.get('percent')), rest: Number(input.get('rest')) }))
          }}>
            <div className="atlas-fields">
              <Field label="Убрать рабочих подходов"><input name="sets" type="number" min={0} max={10} defaultValue={settings?.gentleSets ?? 1} required /></Field>
              <Field label="Снизить нагрузку, %"><input name="percent" type="number" min={0} max={50} defaultValue={settings?.gentlePercent ?? 10} required /></Field>
              <Field label="Добавить к отдыху, с"><input name="rest" type="number" min={0} max={600} defaultValue={settings?.gentleRest ?? 30} required /></Field>
            </div>
            <button className="data-button">Применить на это занятие</button>
          </form>
        </details>}
        <details>
          <summary><Timer size={18} />Ориентир по длительности{session.plannedSeconds !== undefined && ' · ' + timeLabel(session.plannedSeconds * 1000)}</summary>
          <Field label="Длительность всей тренировки, мин"><input type="number" min={1} max={1440} placeholder="Не задана"
            value={session.plannedSeconds === undefined ? '' : session.plannedSeconds / 60} onChange={(event) => {
              const value = event.currentTarget.valueAsNumber
              if (event.currentTarget.value === '') change(({ plannedSeconds, ...rest }) => rest)
              else if (Number.isInteger(value) && value >= 1 && value <= 1440) change((latest) => ({ ...latest, plannedSeconds: value * 60 }))
            }} /></Field>
        </details>
        {fact.work > 0 && <details className="tool-volume"><summary><Activity size={18} />Нагрузка · {fact.reps} повторений</summary>
          {session.exercises.map(exercise => {
            const volume = exerciseVolume(exercise)
            return volume === undefined ? null : <div key={exercise.id}><span>{exercise.name}</span><b>{volumeLabel(exercise, volume)}</b></div>
          })}
          {profile && <table aria-label="Подходы по группам мышц">
            <thead><tr><th>Мышцы</th><th>Прямые</th><th>Доля*</th><th>Косвенные</th></tr></thead>
            <tbody>{profileAxes.filter(axis => profile.groups[axis].direct || profile.groups[axis].indirect).map(axis => {
              const group = profile.groups[axis]
              return <tr key={axis}><th scope="row">{profileGroups[axis].name}</th>
                <td>{group.directSets}</td><td>{group.direct.toLocaleString('ru', { maximumFractionDigits: 1 })}</td><td>{group.indirect}</td></tr>
            })}</tbody>
          </table>}
          {profile && <small>* Подход делится поровну между основными мышцами.</small>}
        </details>}
        <label className="tool-switch"><CalendarCheck size={18} />Учитывать изменения в следующих занятиях<input type="checkbox" checked={session.carryChanges !== false}
          onChange={event => {
            const carry = event.currentTarget.checked
            change(latest => ({ ...latest, carryChanges: carry }))
          }} /></label>
        {current && <h3>{current.name}</h3>}
        {current && set && <>
          <button className="data-button" type="button" onClick={() => change((latest) => removePendingSet(latest, current.id, set.id, true, Date.now()))}><SkipForward size={18} />Пропустить подход</button>
          {!flow?.setRun && !Object.values(set.draft).some(Boolean) && <button className="data-button" type="button" onClick={() => change((latest) => removePendingSet(latest, current.id, set.id, false, Date.now()))}><X size={18} />Убрать подход</button>}
          <button className="data-button" type="button" onClick={() => change((latest) => finishExerciseNow(latest, current.id, Date.now(), true))}><Flag size={18} />Завершить упражнение досрочно</button>
        </>}
        {current && !flow?.setRun && <button className="data-button" type="button" onClick={() => setPicker('replace')}><ArrowLeftRight size={18} />Заменить из библиотеки</button>}
        {current && current.sets.every(s => removableSet(session,s)) && <button className="data-button" type="button"
          onClick={() => setCompositionAction('remove')}><Trash2 size={18} />Убрать упражнение из занятия</button>}
        <button className="data-button data-button-danger" type="button" onClick={onCancel}>Отменить тренировку</button>
      </fieldset>
    </WorkoutTool>}
    <WorkoutTool title="Порядок занятия" icon={ListOrdered} className="training-order" initial={!session.exercises.length}>
      <ExerciseOrder exercises={session.exercises} current={current} onInspect={onInspect} blocked={blocked}
        move={(phase === 'strength' || phase === 'warmup') && !flow?.setRun ? (id, to) => change(latest => {
          const from = latest.exercises.findIndex(item => item.id === id)
          if (from < 0 || !latest.exercises[to] || latest.flow?.setRun || from === to) return latest
          const exercises = [...latest.exercises]
          exercises.splice(to, 0, ...exercises.splice(from, 1))
          return { ...latest, exercises }
        }) : undefined} />
      {(phase === 'strength' || phase === 'warmup') && !flow?.setRun && <button type="button" className="data-button"
        aria-haspopup="dialog" disabled={blocked || session.exercises.length >= 100} onClick={() => setPicker('add')}><Plus size={19} />Добавить упражнение</button>}
      {!session.exercises.length && <button type="button" className="data-button" disabled={blocked} onClick={onCancel}>Отменить тренировку</button>}
    </WorkoutTool>
    {picker && <SessionExercisePicker library={library} session={session} replacing={picker === 'replace'}
      {...(picker === 'replace' && current?.role ? { role: current.role } : {})}
      onDirty={onPickerDirty} close={() => setPicker(undefined)}
      add={(exercise, plan, reps, inheritance, token) => add(picker === 'replace', exercise, plan, reps, inheritance, token)} />}
    <ConfirmDialog open={compositionAction !== undefined} title="Убрать упражнение?"
      confirmLabel="Убрать" busy={blocked} danger={false} error={undefined}
      onCancel={() => setCompositionAction(undefined)} onConfirm={() => {
        if (compositionAction === 'remove' && current) change((latest) =>
          latest.exercises.find(({ id }) => id === current.id)?.sets.every((row) => removableSet(latest, row))
            ? removeExercise(latest, current.id) : latest)
        setCompositionAction(undefined)
      }}>
      <p>Изменится состав текущей тренировки. Записанные результаты сохранятся.</p>
    </ConfirmDialog>
  </div>
}
