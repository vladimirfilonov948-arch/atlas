import { useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { atlasRepository } from '../../data/repository'
import { builtInScenarios, parseScenario } from '../../domain/libraryPreferences'
import type { PeriodScenario } from '../../domain/libraryPreferences'
import { defaultFactors } from '../../domain/training'
import { Field, errorMessage, formText } from '../formFields'
import { PeriodFields, WeekStrip, readPeriod } from './PeriodFields'
import { useLibraryPreferences } from './useLibraryPreferences'

export function ScenarioLibrary({ reportEdit, requestExit }: {
  reportEdit: (dirty: boolean, busy: boolean) => void; requestExit: (action: () => void) => void
}) {
  const { data, error: loadError } = useLibraryPreferences()
  const [editor, setEditor] = useState<{ scenario?: PeriodScenario; copy?: boolean }>()
  const [deleting, setDeleting] = useState<PeriodScenario>()
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  const editorTitle = useRef<HTMLHeadingElement>(null)
  const lock = useRef(false)
  useLayoutEffect(() => reportEdit(dirty, busy), [dirty, busy, reportEdit])
  function closeEditor() { setEditor(undefined); setDirty(false) }
  function begin(next: NonNullable<typeof editor>) {
    requestExit(() => {
      setError(undefined)
      setDirty(false)
      setEditor(next)
      requestAnimationFrame(() => editorTitle.current?.focus())
    })
  }
  const [error, setError] = useState<string>()
  async function run(action: () => Promise<unknown>, done: () => void) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError(undefined)
    try { await action(); done() } catch (cause) { setError(errorMessage(cause)) } finally { lock.current = false; setBusy(false) }
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const id = editor?.copy ? undefined : editor?.scenario?.id
    void run(() => atlasRepository.savePeriodScenario(parseScenario({ id: id ?? 'draft',
      name: formText(form, 'scenario-name'), description: formText(form, 'scenario-description'), ...readPeriod(form),
    }), id), closeEditor)
  }
  return <details className="surface atlas-panel scenario-library">
    <summary>Библиотека сценариев</summary>
    <p className="data-description">Готовые заготовки и сохранённые последовательности недель.</p>
    {[...builtInScenarios, ...data.scenarios].map((scenario) => {
      const builtin = builtInScenarios.some(({ id }) => id === scenario.id)
      return <article className="scenario-row" key={scenario.id} aria-label={scenario.name}>
        <h3>{scenario.name}</h3><p className="data-description">{scenario.description}</p>
        <WeekStrip sequence={scenario.sequence} />
        <div className="data-actions">
          {!builtin && <button className="data-button" onClick={() => begin({ scenario })}>Редактировать</button>}
          <button className="data-button" onClick={() => begin({ scenario, copy: true })}>Создать копию</button>
          {!builtin && <button className="data-button" onClick={() => requestExit(() => { closeEditor(); setError(undefined); setDeleting(scenario) })}>Удалить</button>}
        </div>
      </article>
    })}
    <button className="data-button" onClick={() => begin({})}>Создать свой сценарий</button>
    {editor && <form className="atlas-form scenario-row" onSubmit={save} onChange={() => setDirty(true)} key={`${editor.scenario?.id ?? 'new'}:${editor.copy}`}>
      <h3 ref={editorTitle} tabIndex={-1}>{editor.copy ? 'Копия сценария' : editor.scenario ? 'Редактирование сценария' : 'Свой сценарий'}</h3>
      <fieldset disabled={busy}>
        <Field label="Название сценария"><input name="scenario-name" maxLength={120} required
          defaultValue={editor.copy ? `${editor.scenario?.name.slice(0, 112)} (копия)` : editor.scenario?.name} /></Field>
        <Field label="Описание"><textarea name="scenario-description" maxLength={500} rows={2} defaultValue={editor.scenario?.description} /></Field>
        <PeriodFields onEdit={() => setDirty(true)} initial={editor.scenario ?? { sequence: ['medium'], factors: defaultFactors }} />
        <div className="data-actions">
          <button className="data-button data-button-accent">Сохранить сценарий</button>
          <button type="button" className="data-button" onClick={() => requestExit(closeEditor)}>Отмена</button>
        </div>
      </fieldset>
    </form>}
    {(loadError || (error && !deleting)) && <p role="alert" className="storage-error">{loadError ?? error}</p>}
    <ConfirmDialog open={!!deleting} title="Удалить сценарий?" confirmLabel="Удалить сценарий" danger busy={busy}
      error={error} onCancel={() => setDeleting(undefined)}
      onConfirm={() => deleting && void run(() => atlasRepository.deletePeriodScenario(deleting.id), () => setDeleting(undefined))}>
      <p>{deleting?.name}. Применённые настройки циклов сохранятся.</p>
    </ConfirmDialog>
  </details>
}
