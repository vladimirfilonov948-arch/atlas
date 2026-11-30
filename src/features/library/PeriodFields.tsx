import { useState } from 'react'
import { weekTypes } from '../../domain/training'
import type { CyclePlan, WeekType } from '../../domain/training'
import { Field, formNumber, formText } from '../formFields'

const types = Object.keys(weekTypes) as WeekType[]

export function WeekStrip({ sequence }: { sequence: WeekType[] }) {
  return <div className="week-strip">{sequence.map((type, index) =>
    <span key={index} data-week={type}><small>Неделя {index + 1}</small><strong>{weekTypes[type]}</strong></span>)}</div>
}

export function readPeriod(form: FormData) {
  return {
    sequence: Array.from({ length: 12 }, (_, i) => formText(form, `step-${i}`)).filter(Boolean),
    factors: Object.fromEntries(types.map((type) => [type, {
      weightFactor: formNumber(form, `${type}-weight`), setFactor: formNumber(form, `${type}-sets`), rir: formNumber(form, `${type}-rir`),
    }])),
  }
}

export function PeriodFields({ initial, onEdit }: { initial: Pick<CyclePlan, 'sequence' | 'factors'>; onEdit?: () => void }) {
  const [sequence, setSequence] = useState(initial.sequence)
  function update(next: WeekType[]) { setSequence(next); onEdit?.() }
  function move(index: number, shift: number) {
    const next = [...sequence]
    const other = index + shift
    const current = next[index]!
    next[index] = next[other]!
    next[other] = current
    update(next)
  }

  return <>
    <fieldset className="period-fields">
      <legend>Последовательность недель</legend>
      <WeekStrip sequence={sequence} />
      <div className="atlas-fields period-steps">{sequence.map((type, index) =>
        <div className="period-step" key={index}>
          <Field label={`Шаг ${index + 1}`}><select aria-label={`Шаг ${index + 1}`} name={`step-${index}`} value={type}
            onChange={(event) => update(sequence.map((entry, i) => i === index ? event.target.value as WeekType : entry))}>
            {types.map((choice) => <option value={choice} key={choice}>{weekTypes[choice]}</option>)}
          </select></Field>
          <div className="data-actions">
            <button className="data-button" type="button" disabled={!index} aria-label={`Шаг ${index + 1} раньше`} onClick={() => move(index, -1)}>↑</button>
            <button className="data-button" type="button" disabled={index === sequence.length - 1} aria-label={`Шаг ${index + 1} позже`} onClick={() => move(index, 1)}>↓</button>
            <button className="data-button" type="button" disabled={sequence.length === 1} aria-label={`Удалить шаг ${index + 1}`} onClick={() => update(sequence.filter((_, i) => i !== index))}>×</button>
          </div>
        </div>)}</div>
      <div className="data-actions">
        <button className="data-button" type="button" disabled={sequence.length >= 12} onClick={() => update([...sequence, 'medium'])}>Добавить шаг</button>
        <button className="data-button" type="button" disabled={sequence.length <= 1} onClick={() => update(sequence.slice(0, -1))}>Убрать последний</button>
      </div>
    </fieldset>
    <fieldset className="period-fields">
      <legend>Коэффициенты нагрузки</legend>
      <p className="data-description">1 означает базовую нагрузку. RIR показывает, сколько повторений оставить в запасе.</p>
      {types.map((type) => <fieldset key={type} className="load-row">
        <legend>{weekTypes[type]}</legend>
        <div className="atlas-fields">
          <Field label="Рабочие веса"><input aria-label={`${weekTypes[type]}: рабочие веса`} name={`${type}-weight`} type="number" min={0.1} max={3} step="any" defaultValue={initial.factors[type].weightFactor} required /></Field>
          <Field label="Подходы"><input aria-label={`${weekTypes[type]}: подходы`} name={`${type}-sets`} type="number" min={0.1} max={3} step="any" defaultValue={initial.factors[type].setFactor} required /></Field>
          <Field label="Целевой RIR"><input aria-label={`${weekTypes[type]}: целевой RIR`} name={`${type}-rir`} type="number" min={0} max={10} defaultValue={initial.factors[type].rir} required /></Field>
        </div>
      </fieldset>)}
    </fieldset>
  </>
}
