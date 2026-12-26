import { Pencil } from 'lucide-react'
import { useStoredData } from '../useStoredData'
import { goalKey, recordedGoals } from '../../domain/nextGoals'
import { GoalNumbers } from '../progression/ControlGoals'
import { exerciseHistory } from '../../domain/analytics'
import type { TrainingRole } from '../../domain/programPresets'
import { useCallback, useLayoutEffect, useState } from 'react'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { ExerciseDialog } from '../../components/ExerciseDialog'
import { atlasRepository, newRecordId } from '../../data/repository'
import { catalogById } from '../../domain/exerciseCatalog'
import { workoutDate } from '../../domain/sessions'
import type { WorkoutSession } from '../../domain/sessions'
import type { MemoryChoice } from '../../domain/memory'
import { MemoryPanel } from '../memory/MemoryPanel'
import type { Exercise, Prescription } from '../../domain/workouts'
import { ExercisePicker } from '../workouts/ExercisePicker'
import { PlannedPositionEditor } from '../workouts/PlannedPositionEditor'

export function SessionExercisePicker({ library, close, add, onDirty, session, replacing, role }: {
  role?: TrainingRole; session: WorkoutSession; replacing: boolean; onDirty: (dirty: boolean) => void; library: Exercise[]; close: () => void; add: (exercise: Exercise, plan?: Prescription, reps?: number[], choice?: MemoryChoice, token?: string) => void
}) {
  const load = useCallback(async () => ({
    history: exerciseHistory(await atlasRepository.getSessionHistory()),
    goals: await atlasRepository.getNextGoals(),
  }), [])
  const { data, error } = useStoredData(load)
  const [selected, setSelected] = useState<Exercise>()
  const [catalogId, setCatalogId] = useState<string>()
  const [id] = useState(newRecordId)
  const [manual, setManual] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [discard, setDiscard] = useState(false)
  const source = catalogId && catalogById.get(catalogId)
  const reportEdit = useCallback((changed: boolean, saving: boolean) => {
    setDirty(changed)
    onDirty(changed || saving)
  }, [onDirty])
  useLayoutEffect(() => () => onDirty(false), [onDirty])

  function apply(exercise: Exercise, plan?: Prescription, reps?: number[], choice?: MemoryChoice, token?: string) {
    add(exercise, plan, reps, choice, token)
    close()
  }

  function choose(id: string) {
    const exercise = library.find(item => item.id === id)
    if (exercise) setSelected(exercise)
    else setCatalogId(id)
  }

  if (source) return <PlannedPositionEditor name={source.name} source={source} onClose={close} onEditState={reportEdit}
    onApply={async (plan) => apply(await atlasRepository.addCatalogExercise(source.id, plan), plan)} />
  const match = selected && goalKey(selected.id, selected.equipment, selected.prescription)
  const goal = data?.goals.find(row => row.id === match)
  if (selected && manual) return <PlannedPositionEditor name={selected.name} value={goal?.plan ?? selected.prescription} onClose={close}
    onEditState={reportEdit} onApply={(plan) => apply(selected, plan, undefined, undefined, goal?.token)} />
  const previous = data?.history.filter(({exercise}) => goalKey(exercise.exerciseId, exercise.equipment, exercise.base) === match)
    .sort((a,b) => b.date.localeCompare(a.date) || b.session.startedAt - a.session.startedAt)[0]
  if (selected) return <ExerciseDialog compact title={selected.name}
    scope={replacing ? 'Замена в текущей тренировке' : 'Добавить в текущую тренировку'} onClose={close}>
    {error && <p role="alert" className="storage-error">{error}</p>}
    {(previous || goal) && <div className="control-recent">
      {previous && <div><small>Прошлый результат</small>
        <GoalNumbers plan={previous.exercise.base} goals={recordedGoals(previous.exercise)} /></div>}
      {goal && <button type="button" aria-label="Изменить цель занятия" onClick={() => setManual(true)}>
        <small>Цель <Pencil size={13} aria-hidden /></small><GoalNumbers plan={goal.plan} goals={goal.plan.workGoals!} />
      </button>}
    </div>}
    {!goal && <MemoryPanel positions={[{ key: id, name: selected.name, exerciseId: selected.id, prescription: selected.prescription,
      templateId: session.templateId, ...(role ? { role } : {}), destinationId: session.id, date: workoutDate(session), ...(session.week ? { cycleId: session.week.cycleId } : {}) }]}
      apply={(choice, candidate) => apply(selected, candidate.plan, candidate.reps, choice)} />}
    <div className={goal ? 'restore-goal' : 'data-actions'}>
      {goal && <button className="data-button data-button-accent" type="button"
        onClick={() => apply(selected, goal.plan, undefined, undefined, goal.token)}>
        {replacing ? 'Заменить с сохранённой целью' : 'Добавить с сохранённой целью'}
      </button>}
      <button className="data-button" type="button" onClick={() => setManual(true)}>{goal ? 'Изменить цель' : 'Задать вручную'}</button>
      <button className={goal ? 'data-button' : 'data-button data-button-accent'} type="button"
        aria-label={replacing ? 'Заменить с параметрами библиотеки' : 'Добавить с параметрами библиотеки'}
        onClick={() => apply(selected)}>{goal ? 'Из библиотеки' : replacing ? 'Заменить с параметрами библиотеки' : 'Добавить с параметрами библиотеки'}</button>
      <button className="data-button" type="button" onClick={close}>Отмена</button>
    </div>
  </ExerciseDialog>
  return <>
    <ExercisePicker exercises={library.filter(({ id }) => !catalogById.has(id))} limit={1}
      close={() => dirty ? setDiscard(true) : close()} choose={([id]) => { if (id) void choose(id) }}
      create={(exercise) => apply(exercise)} onEditState={reportEdit} />
    <ConfirmDialog open={discard} title="Отменить создание упражнения?" confirmLabel="Не сохранять"
      busy={false} danger={false} error={undefined} onCancel={() => setDiscard(false)} onConfirm={close}>
      <p>Поля нового упражнения будут очищены.</p>
    </ConfirmDialog>
  </>
}
