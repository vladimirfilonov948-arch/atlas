import { useState } from 'react'
import type { FormEvent } from 'react'
import { SetDetails } from './WorkoutTools'
import { techniques } from '../../domain/sessions'
import type { SessionSet, SetDraft, SessionExercise } from '../../domain/sessions'
import { Choices, Field } from '../formFields'
import { actualLabel, sessionDate, targetLabel, weightLabel } from './sessionLabels'

interface Props {
  exercise: SessionExercise
  set: SessionSet
  index: number
  open: boolean
  disabled: boolean
  inline?: boolean
  history: boolean
  error: string | undefined
  onOpen: () => void
  onDraft: (change: Partial<SetDraft>) => void
  onTargetWeight:(weight:number)=>void
  onConfirm: () => void
  onUndo: () => void
  onSkip: () => void
  onRemove: () => void
  allowInlineRemove?: boolean
}

export function SessionSetCard({
  exercise, set, index, open, disabled, history, inline, error, onTargetWeight, onOpen, onDraft, onConfirm, onUndo, onSkip, onRemove, allowInlineRemove,
}: Props) {
  const [original,setOriginal] = useState<SetDraft>()
  const [extra, setExtra] = useState(false)
  const plan = exercise.adjusted
  const status = set.status === 'done' ? 'Выполнен' : set.status === 'skipped' ? 'Пропущен' : 'В плане'
  const kind = set.kind === 'work' ? 'Рабочий' : 'Разминочный'
  const title = `${kind} подход ${index}`
  const canEdit = history || set.status !== 'skipped'
  function field(key: 'weight' | 'reps' | 'rir' | 'seconds', label: string, inputMode: 'numeric' | 'decimal') {
    return <Field label={label}>
      <input type="text" inputMode={inputMode} maxLength={32} value={set.draft[key]}
        placeholder={key === 'weight' && set.status === 'pending' ? set.target.weight?.toString() : undefined}
        onChange={(event) => onDraft({ [key]: event.currentTarget.value })} />
    </Field>
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!disabled) onConfirm()
  }

  return (
    <article className={inline ? 'surface session-set session-set-inline' : 'surface session-set'} data-kind={set.kind} aria-label={title}>
      <div className="session-line">
        <h3>{inline && history ? exercise.name + ' · ' + title.toLowerCase() : title}</h3>
        {!inline && <span className="session-state" data-state={set.status}>{status}</span>}
      </div>
      {!inline && <p className="data-description">План · {targetLabel(plan, set.target)}</p>}
      {set.status === 'pending' && 'baseWeight' in plan && <details><summary>Вес только для этого подхода</summary>
        <Field label="Индивидуальный вес подхода"><input key={set.target.weight} inputMode="decimal" pattern="[0-9]+([.,][0-9]+)?" onFocus={e => e.currentTarget.select()} disabled={disabled}
          defaultValue={set.target.weight} onBlur={event=>{const n=event.currentTarget.value && event.currentTarget.validity.valid ? Number(event.currentTarget.value.replace(',', '.')) : NaN;if(Number.isFinite(n) && n>=0 && n<=2000 && n!==set.target.weight) onTargetWeight(n)}} /></Field></details>}
      {!inline && set.actual && <p className="data-description">Факт · {actualLabel(plan, set.actual)}</p>}
      {!inline && set.status === 'done' && set.endedAt !== undefined && <p className="data-description">{sessionDate(set.endedAt)}</p>}
      {!inline && set.actual?.notes && <p className="data-description cycle-notes-text">{set.actual.notes}</p>}
      {(!inline || !open) && <div className="data-actions">
        {!inline && canEdit && <button type="button" className="data-button data-button-accent" disabled={disabled}
          aria-expanded={open} onClick={() => { if (!open) setOriginal({ ...set.draft }); onOpen() }}>
          {set.status === 'done' ? 'Изменить результат' : 'Ввести результат'}
        </button>}
        {!open && <>
        {!history && set.status === 'pending' && <button type="button" className="data-button" disabled={disabled} onClick={onSkip}>Пропустить</button>}
        {!history && set.status !== 'pending' && <button type="button" className="data-button" disabled={disabled} onClick={onUndo}>
          {set.status === 'done' ? 'Отменить выполнение' : 'Вернуть подход'}
        </button>}
        <button type="button" className="data-button data-button-danger" disabled={disabled} onClick={onRemove}>Удалить подход</button>
        </>}
      </div>}
      {open && canEdit && (
        <form className="atlas-form" onSubmit={submit}>
          <fieldset disabled={disabled}>
            <div className="atlas-fields session-facts">
              {'baseWeight' in plan && field('weight', `Фактический вес, ${weightLabel(plan)}`, 'decimal')}
              {plan.kind === 'timed' ? field('seconds', 'Фактическое время, с', 'decimal') : <>
                {field('reps', 'Фактические повторения', 'numeric')}
                {!inline && field('rir', 'Фактический RIR', 'numeric')}
              </>}
            </div>
            {!history && set.kind === 'work' && set.status === 'pending' && 'baseWeight' in plan &&
              <label className="starter-check"><input type="checkbox" checked={set.draft.onlyThisSet ?? !!plan.workGoals}
                onChange={(event) => onDraft({ onlyThisSet: event.currentTarget.checked })} />Только для этого подхода</label>}
            {inline ? <SetDetails draft={set.draft} goal={set.target.rir} timed={plan.kind === 'timed'} maxLength={4000} onChange={onDraft} /> : <>
            <button className="data-button session-extra" type="button" aria-expanded={extra} onClick={() => setExtra(!extra)}>
              Техника, самочувствие, заметки
            </button>
            {extra && <div className="atlas-fields">
              <Field label="Техника">
                <Choices options={{ '': 'Без оценки', ...techniques }} value={set.draft.technique}
                  onChange={(event) => onDraft({ technique: event.currentTarget.value as SetDraft['technique'] })} />
              </Field>
              <label className="session-pain"><input type="checkbox" checked={set.draft.pain}
                onChange={(event) => onDraft({ pain: event.currentTarget.checked })} /> Боль или дискомфорт</label>
              <Field label="Заметки к подходу"><textarea rows={2} maxLength={4000} value={set.draft.notes}
                onChange={(event) => onDraft({ notes: event.currentTarget.value })} /></Field>
            </div>}
            </>}
            {error && <p className="storage-error" role="alert">{error}</p>}
            <div className={inline ? 'guide-rep-actions' : 'data-actions'}>
              <button className="data-button data-button-accent"
                {...(inline && set.status === 'done' ? { 'aria-label': 'Сохранить результат' } : {})}>
                {set.status === 'done' ? inline ? 'Сохранить' : 'Сохранить результат' : 'Подтвердить подход'}
              </button>
              {inline && <button type="button" className="data-button" onClick={onOpen}>Отмена</button>}
              {allowInlineRemove && <button type="button" className="data-button data-button-danger" aria-label="Удалить подход" onClick={onRemove}>Удалить</button>}
              {original && <button className="data-button" type="button" onClick={() => {
                onDraft({...original,onlyThisSet:original.onlyThisSet === true});onOpen()
              }}>Отменить ввод</button>}
            </div>
          </fieldset>
        </form>
      )}
    </article>
  )
}
