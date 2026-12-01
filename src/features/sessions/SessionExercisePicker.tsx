import { useCallback, useLayoutEffect, useState } from 'react'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { ExerciseDialog } from '../../components/ExerciseDialog'
import { atlasRepository } from '../../data/repository'
import { catalogById } from '../../domain/exerciseCatalog'
import { baseLoad } from '../../domain/progression'
import type { Exercise, Prescription } from '../../domain/workouts'
import { errorMessage } from '../formFields'
import { loadLabel } from '../progression/LoadFields'
import { ExercisePicker } from '../workouts/ExercisePicker'
import { PlannedPositionEditor } from '../workouts/PlannedPositionEditor'

export function SessionExercisePicker({ library, close, add, onDirty }: {
  onDirty: (dirty: boolean) => void; library: Exercise[]; close: () => void; add: (exercise: Exercise, plan?: Prescription, reps?: number[]) => void
}) {
  const [selected, setSelected] = useState<Exercise>()
  const [catalogId, setCatalogId] = useState<string>()
  const [goal, setGoal] = useState<Awaited<ReturnType<typeof atlasRepository.getLastExerciseGoal>>>()
  const [error, setError] = useState<string>()
  const [dirty, setDirty] = useState(false)
  const [discard, setDiscard] = useState(false)
  const [busy, setBusy] = useState(false)
  const source = catalogId && catalogById.get(catalogId)
  const reportEdit = useCallback((changed: boolean, saving: boolean) => {
    setDirty(changed)
    onDirty(changed || saving)
  }, [onDirty])
  useLayoutEffect(() => () => onDirty(false), [onDirty])

  function apply(exercise: Exercise, plan?: Prescription, reps?: number[]) {
    add(exercise, plan, reps)
    close()
  }

  async function choose(id: string) {
    const exercise = library.find((item) => item.id === id)
    if (!exercise) {
      setCatalogId(id)
      return
    }
    setSelected(exercise)
    setError(undefined)
    setBusy(true)
    try { setGoal(await atlasRepository.getLastExerciseGoal(exercise)) }
    catch (cause) { setError(errorMessage(cause)) }
    finally { setBusy(false) }
  }

  if (source) return <PlannedPositionEditor name={source.name} source={source} onClose={close} onEditState={reportEdit}
    onApply={async (plan) => apply(await atlasRepository.addCatalogExercise(source.id, plan), plan)} />
  if (selected) return <ExerciseDialog compact title={selected.name} scope="Добавить в текущую тренировку" onClose={close}>
    {busy && <p className="data-description" role="status">Загрузка цели…</p>}
    {error && <p className="storage-error" role="alert">{error}</p>}
    {goal && <div className="analytics-next-goal">
      <span className="atlas-kicker">Последняя подтверждённая цель</span>
      <strong>{loadLabel(baseLoad(goal.plan, goal.reps), goal.plan)} · {goal.plan.workSets} подх.</strong>
    </div>}
    <div className="data-actions">
      {goal && <button className="data-button data-button-accent" type="button"
        onClick={() => apply(selected, goal.plan, goal.reps)}>Использовать последнюю цель</button>}
      <button className={goal ? 'data-button' : 'data-button data-button-accent'} type="button" disabled={busy}
        onClick={() => apply(selected)}>Добавить с параметрами библиотеки</button>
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
