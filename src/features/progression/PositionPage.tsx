import { PassportLink } from '../passport/PassportLink'
import { useCallback, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { PageHeading } from '../../components/ui'
import { atlasRepository } from '../../data/repository'
import { applyLoad, baseLoad, defaultPolicy, parsePolicy, progressionBasis } from '../../domain/progression'
import type { ProgressionLoad, ProgressionPolicy } from '../../domain/progression'
import { Field, errorMessage, formNumber } from '../formFields'
import { useStoredData } from '../useStoredData'
import { useUnsavedChanges } from '../useUnsavedChanges'
import { ChangeList } from './ProgressionHistory'
import { LoadFields, readLoad } from './LoadFields'

export function PositionPage() {
  const { templateId = '', positionId = '' } = useParams()
  const load = useCallback(() => atlasRepository.getPositionProgression(templateId, positionId), [templateId, positionId])
  const { data, error: loadError, reload } = useStoredData(load)
  const [draft, setDraft] = useState<{ policy: ProgressionPolicy; load: ProgressionLoad }>()
  const [reset, setReset] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [notice, setNotice] = useState<string>()
  const lock = useRef(false)
  const leaving = useUnsavedChanges(dirty, busy)
  const item = data?.item
  const state = data?.state
  const policy = state?.policy ?? defaultPolicy

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!item || lock.current) return
    setError(undefined)
    const form = new FormData(event.currentTarget)
    try {
      const nextPolicy = parsePolicy({
        allowMedium: form.has('medium'), autoWeight: form.has('autoWeight'),
        minSeconds: item.prescription.kind === 'timed' ? formNumber(form, 'minSeconds') : policy.minSeconds,
        maxSeconds: item.prescription.kind === 'timed' ? formNumber(form, 'maxSeconds') : policy.maxSeconds,
      })
      const nextLoad = readLoad(form, item.prescription)
      applyLoad(item.prescription, nextLoad, nextPolicy)
      setDraft({ policy: nextPolicy, load: nextLoad })
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  async function persist() {
    if (!item || lock.current) return
    lock.current = true
    setBusy(true)
    setError(undefined)
    try {
      await atlasRepository.updatePositionProgression(templateId, positionId, progressionBasis(item.prescription),
        state?.generation, draft?.policy ?? policy, draft?.load, reset)
      setDraft(undefined)
      setReset(false)
      setDirty(false)
      setNotice(reset ? 'Состояние сброшено.' : 'Настройки сохранены.')
      reload()
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  return <>
    <PageHeading title="Прогрессия позиции" />
    <Link className="data-button" to="/workouts">К программам</Link>
    {item && <PassportLink id={item.exerciseId} />}
    {loadError && <p role="alert" className="storage-error">{loadError}</p>}
    {data && !item && <p className="data-description">Позиция удалена из шаблона. История доступна ниже.</p>}
    {notice && <p role="status" className="data-feedback">{notice}</p>}
    {item && <section className="surface calendar-panel progression-panel" aria-label="Настройки прогрессии">
      <h2>Настройки следующей тренировки</h2>
      <form className="atlas-form" key={state?.generation ?? item.id}
        onChange={() => { setDirty(true); setNotice(undefined) }} onSubmit={submit}>
        <fieldset disabled={busy}>
          <LoadFields plan={item.prescription} initial={baseLoad(item.prescription, state?.reps)} />
          {item.prescription.kind === 'timed' && <div className="atlas-fields progression-limits">
            <Field label="Минимальная длительность, с">
              <input name="minSeconds" type="number" min={1} max={3600} defaultValue={policy.minSeconds} required />
            </Field>
            <Field label="Максимальная длительность, с">
              <input name="maxSeconds" type="number" min={1} max={3600} defaultValue={policy.maxSeconds} required />
            </Field>
          </div>}
          <label className="progression-check"><input name="medium" type="checkbox" defaultChecked={policy.allowMedium} />
            Учитывать среднюю неделю при достаточной нагрузке
          </label>
          {'baseWeight' in item.prescription && <label className="progression-check">
            <input name="autoWeight" type="checkbox" defaultChecked={policy.autoWeight ?? false} />
            Разрешить автоматическое повышение веса при выполнении условий
          </label>}
          <div className="data-actions">
            <button className="data-button data-button-accent">Сохранить настройки</button>
            <button className="data-button data-button-danger" type="button" onClick={() => { setError(undefined); setReset(true) }}>
              Сбросить прогрессию
            </button>
          </div>
        </fieldset>
      </form>
    </section>}
    {error && !draft && !reset && <p role="alert" className="storage-error">{error}</p>}
    <section className="surface calendar-panel progression-panel" aria-label="История прогрессии позиции">
      <h2>История прогрессии позиции</h2>
      {data && <ChangeList entries={data.history} onChange={reload} />}
    </section>
    {leaving.dialog}
    <ConfirmDialog open={draft !== undefined || reset} title={reset ? 'Сбросить состояние прогрессии?' : 'Сохранить параметры позиции?'}
      confirmLabel={reset ? 'Сбросить' : 'Сохранить'} busy={busy} danger={reset} error={error}
      onCancel={() => { setReset(false); setDraft(undefined); setError(undefined) }} onConfirm={() => void persist()}>
      <p>{reset ? 'Будут сброшены цели повторений и настройки оценки. Текущий базовый вес или время сохранятся.'
        : 'Изменения будут действовать со следующей тренировки по этой позиции.'}</p>
    </ConfirmDialog>
  </>
}
