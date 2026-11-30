import { useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { atlasRepository } from '../data/repository'
import { activities, parseProfile, sexes } from '../domain/training'
import { Choices, Field, errorMessage, formNumber, formText } from './formFields'
import { useStoredData } from './useStoredData'

const loadProfile = async () => (await atlasRepository.getProfile()) ?? null

export function AthleteProfilePanel({ onEditState }: { onEditState: (dirty: boolean, busy: boolean) => void }) {
  const { data: profile, error: loadError, reload, updateData } = useStoredData(loadProfile)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [dirty, setDirty] = useState(false)
  const [revision, setRevision] = useState(0)
  const [notice, setNotice] = useState<string>()
  const [reset, setReset] = useState(false)
  const lock = useRef(false)
  useLayoutEffect(() => onEditState(dirty, busy), [dirty, busy, onEditState])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (lock.current) return
    const data = new FormData(event.currentTarget)
    lock.current = true
    setBusy(true)
    setError(undefined)
    setNotice(undefined)
    try {
      const next = parseProfile({
        name: formText(data, 'name'), age: formNumber(data, 'age'), sex: formText(data, 'sex'),
        height: formNumber(data, 'height'), weight: formNumber(data, 'weight'),
        activity: formText(data, 'activity'), experience: formText(data, 'experience') ? formNumber(data, 'experience') : undefined,
        frequency: formNumber(data, 'frequency'),
      })
      await atlasRepository.saveProfile(next)
      setDirty(false)
      updateData(() => next)
      setNotice('Профиль сохранён.')
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  async function confirmReset() {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError(undefined)
    setNotice(undefined)
    try {
      await atlasRepository.resetProfile()
      setDirty(false)
      setReset(false)
      setNotice('Профиль сброшен.')
      updateData(() => null)
      setRevision((value) => value + 1)
      reload()
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  return (
    <section className="surface data-panel" aria-labelledby="athlete-heading">
      <h2 id="athlete-heading">Профиль спортсмена</h2>
      {loadError && <>
        <p role="alert" className="storage-error">{loadError}</p>
        <button className="data-button" type="button" onClick={reload}>Повторить загрузку</button>
      </>}
      {profile === undefined && !loadError && <p className="data-description" role="status">Загрузка профиля…</p>}
      {profile !== undefined && <form key={revision} className="atlas-form" onSubmit={(event) => void submit(event)} onChange={() => { setDirty(true); setNotice(undefined) }}>
        <fieldset disabled={busy} className="atlas-fields">
          <Field label="Имя"><input name="name" defaultValue={profile?.name} maxLength={80} /></Field>
          <Field label="Возраст, лет"><input name="age" type="number" min={1} max={120} defaultValue={profile?.age} required /></Field>
          <Field label="Пол для расчётов"><Choices name="sex" options={{ '': 'Выберите пол', ...sexes }} defaultValue={profile?.sex ?? ''} required /></Field>
          <Field label="Рост, см"><input name="height" type="number" min={50} max={260} step="any" defaultValue={profile?.height} required /></Field>
          <Field label="Текущий вес, кг"><input name="weight" type="number" min={20} max={500} step="any" defaultValue={profile?.weight} required /></Field>
          <Field label="Физическая активность"><Choices name="activity" options={activities} defaultValue={profile?.activity ?? 'moderate'} /></Field>
          <Field label="Тренировочный стаж, лет"><input name="experience" type="number" min={0} max={100} step="any" defaultValue={profile?.experience} /></Field>
          <Field label="Тренировок в неделю"><input name="frequency" type="number" min={1} max={14} defaultValue={profile?.frequency ?? 3} required /></Field>
        </fieldset>
        {error && !reset && <p className="storage-error" role="alert">{error}</p>}
        <div className="data-actions">
          <button className="data-button data-button-accent" disabled={busy}>Сохранить профиль</button>
          {profile && <button className="data-button data-button-danger" type="button" disabled={busy}
            onClick={() => { setError(undefined); setReset(true) }}>Сбросить профиль</button>}
        </div>
        {notice && <p className="data-feedback" role="status">{notice}</p>}
      </form>}
      <ConfirmDialog open={reset} title="Сбросить профиль?" confirmLabel="Сбросить профиль" busy={busy} danger error={error}
        onCancel={() => setReset(false)} onConfirm={() => void confirmReset()}>
        <p>Данные профиля будут удалены.{dirty && ' Несохранённые изменения профиля также будут потеряны.'}</p>
      </ConfirmDialog>
    </section>
  )
}
