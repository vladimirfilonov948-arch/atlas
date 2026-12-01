import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { ExerciseDialog } from '../../components/ExerciseDialog'
import { atlasRepository } from '../../data/repository'
import type { CatalogExercise } from '../../domain/exerciseCatalog'
import { baseLoad } from '../../domain/progression'
import type { Exercise, Prescription } from '../../domain/workouts'
import { errorMessage } from '../formFields'
import { loadLabel } from '../progression/LoadFields'
import { useStoredData } from '../useStoredData'
import { PrescriptionFields, readPrescription } from './PrescriptionFields'

export function PlannedPositionEditor({ name, value, source, exercise, onApply, onClose, onEditState, formRef, navigation = false }: {
  name: string; value?: Prescription; source?: CatalogExercise; exercise?: Exercise
  onApply: (value: Prescription, reps?: number[]) => void | Promise<void>; onClose: () => void
  navigation?: boolean; onEditState?: (dirty: boolean, busy: boolean) => void; formRef?: RefObject<HTMLFormElement | null>
}) {
  const [dirty, setDirty] = useState(false)
  const [discard, setDiscard] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const ownForm = useRef<HTMLFormElement>(null)
  const form = formRef ?? ownForm
  useLayoutEffect(() => onEditState?.(dirty, busy), [onEditState, dirty, busy])
  useLayoutEffect(() => () => onEditState?.(false, false), [onEditState])
  const load = useCallback(async () => exercise && atlasRepository.getLastExerciseGoal(exercise), [exercise])
  const { data: goal, error: loadError } = useStoredData(load)
  const close = () => { if (!busy) { if (dirty) setDiscard(true); else onClose() } }
  async function apply(read: () => Prescription, reps?: number[]) {
    if (busy) return
    setError(undefined)
    setBusy(true)
    try { await onApply(read(), reps) }
    catch (cause) { setError(errorMessage(cause)) }
    finally { setBusy(false) }
  }
  return <ExerciseDialog title={name} scope="Параметры позиции в этом занятии" onClose={close}>
    {goal && <div className="analytics-next-goal">
      <span className="atlas-kicker">Последняя подтверждённая цель</span>
      <strong>{loadLabel(baseLoad(goal.plan, goal.reps), goal.plan)} · {goal.plan.workSets} подх.</strong>
      <button className="data-button" type="button" disabled={busy}
        onClick={() => void apply(() => goal.plan, goal.reps)}>Использовать последнюю цель</button>
    </div>}
    <form className="atlas-form position-prescription" ref={form} onInput={() => setDirty(true)} onChange={() => setDirty(true)} onSubmit={(event) => {
      event.preventDefault()
      const input = new FormData(event.currentTarget)
      void apply(() => readPrescription(input))
    }}>
      <PrescriptionFields compact fixed {...(value ? { value } : source ? { source } : {})} />
      {(error || loadError) && <p className="storage-error" role="alert">{error ?? loadError}</p>}
      <div className="data-actions" data-position-navigation={navigation || undefined}>
        <button className="data-button data-button-accent" disabled={busy}
          aria-label={navigation ? 'Сохранить · Применить к занятию' : undefined}>{navigation ? 'Сохранить' : 'Применить к занятию'}</button>
        <button className="data-button" type="button" disabled={busy} onClick={close}>{navigation ? 'Назад' : 'Отмена'}</button>
      </div>
    </form>
    <ConfirmDialog open={discard} title="Отменить правку позиции?" confirmLabel="Не сохранять"
      busy={false} danger error={undefined} onCancel={() => setDiscard(false)} onConfirm={onClose}
      extraActions={onEditState && <button className="data-button data-button-accent" type="button" onClick={() => {
        setDiscard(false)
        form.current?.requestSubmit()
      }}>Применить к занятию</button>}>
      <p>Изменения в этом окне будут потеряны. Остальной черновик занятия сохранится.</p>
    </ConfirmDialog>
  </ExerciseDialog>
}
