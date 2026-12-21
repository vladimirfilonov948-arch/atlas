import { useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { ExerciseDialog } from '../../components/ExerciseDialog'
import type { MemoryChoice } from '../../domain/memory'
import { MemoryPanel } from '../memory/MemoryPanel'
import type { MemoryPosition } from '../memory/MemoryPanel'
import type { CatalogExercise } from '../../domain/exerciseCatalog'
import { parsePrescription } from '../../domain/workouts'
import type { Prescription } from '../../domain/workouts'
import { Field, errorMessage, formText } from '../formFields'
import { readRepGoals } from '../progression/LoadFields'
import { PrescriptionFields, readPrescription } from './PrescriptionFields'

export function readPlannedTarget(input: FormData, repGoals = true): { plan: Prescription; reps?: number[] } {
  const plan = readPrescription(input)
  const text = formText(input, 'plannedReps').trim()
  if (!repGoals || plan.kind === 'timed' || !text) return { plan }
  const previous = readRepGoals(text, plan.workSets)
  // Resize only untouched targets. An explicitly typed series must match the new count.
  const reps = text === formText(input, 'initialPlannedReps')
    ? Array.from({ length: plan.workSets }, (_, i) =>
      Math.max(plan.minReps, Math.min(plan.maxReps, previous[i] ?? plan.minReps)))
    : previous
  if (reps.length !== plan.workSets || reps.some(value => value < plan.minReps || value > plan.maxReps)) {
    throw new Error('Укажите цель в пределах диапазона для каждого рабочего подхода.')
  }
  return plan.workGoals
    ? { plan: parsePrescription({ ...plan, workGoals: plan.workGoals.map((goal, index) => ({ ...goal, reps: reps[index] })) }) }
    : { plan, reps }
}

export function PlannedPositionEditor({ name, value, source, memory, onApply, onClose, onEditState, formRef, navigation = false, weightUnset = false, repGoals }: {
  weightUnset?: boolean; repGoals?: { initial?: number[] | undefined };
  name: string; value?: Prescription; source?: CatalogExercise; memory?: MemoryPosition
  onApply: (value: Prescription, reps?: number[], inheritance?: MemoryChoice) => void | Promise<void>; onClose: () => void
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
  const close = () => { if (!busy) { if (dirty) setDiscard(true); else onClose() } }
  async function apply(read: () => { plan: Prescription; reps?: number[] | undefined }, inheritance?: MemoryChoice) {
    if (busy) return
    setError(undefined)
    setBusy(true)
    try {
      const { plan, reps } = read()
      await onApply(plan, reps, inheritance)
    }
    catch (cause) { setError(errorMessage(cause)) }
    finally { setBusy(false) }
  }
  return <ExerciseDialog title={name} scope="Параметры позиции в этом занятии" onClose={close}>
    {memory && <MemoryPanel positions={[memory]} apply={(choice, candidate) =>
      void apply(() => ({ plan: candidate.plan, reps: candidate.reps }), choice)} />}
    <form className="atlas-form position-prescription" ref={form} onInput={() => setDirty(true)} onChange={() => setDirty(true)} onSubmit={(event) => {
      event.preventDefault()
      const input = new FormData(event.currentTarget)
      void apply(() => readPlannedTarget(input, !!repGoals))
    }}>
      <PrescriptionFields compact fixed weightUnset={weightUnset} repsReadOnly={!repGoals} separateRepGoals={!!repGoals && !value?.workGoals} {...(value ? { value } : source ? { source } : {})} />
      {repGoals && !value?.workGoals && (value?.kind ?? source?.kind) !== 'timed' && <Field label="Цели повторений по подходам">
        <input type="hidden" name="initialPlannedReps" value={repGoals.initial?.join('/') ?? ''} />
        <input name="plannedReps" inputMode="text" maxLength={250} defaultValue={repGoals.initial?.join('/')} />
      </Field>}
      {error && <p className="storage-error" role="alert">{error}</p>}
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
