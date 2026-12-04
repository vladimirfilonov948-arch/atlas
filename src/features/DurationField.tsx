import { useState } from 'react'
import { Choices, Field } from './formFields'

const factors = { seconds: 1, minutes: 60 }
const units = { seconds: 'Секунды', minutes: 'Минуты' }
const shortUnitLabels = { seconds: 'с', minutes: 'мин' }

export function DurationField({ name, label, initial, min = 1, max, defaultUnit = 'seconds', disabled = false, shortUnits = false }: {
  name?: string
  label: string
  initial?: number | undefined
  min?: number
  max: number
  defaultUnit?: keyof typeof factors
  disabled?: boolean
  shortUnits?: boolean
}) {
  const [unit, setUnit] = useState(defaultUnit)
  const [seconds, setSeconds] = useState(initial)
  const [text, setText] = useState(initial === undefined ? '' : String(initial / factors[defaultUnit]))
  return <>
    <Field label={label + (unit === 'seconds' ? ', с' : ', мин')}>
      <input type="number" step={unit === 'seconds' ? 1 : 'any'} inputMode={unit === 'seconds' ? 'numeric' : 'decimal'}
        min={min / factors[unit]} max={max / factors[unit]} required disabled={disabled} value={text} onChange={(event) => {
          const { value, valueAsNumber } = event.currentTarget
          setText(value)
          setSeconds(Number.isFinite(valueAsNumber) ? Math.round(valueAsNumber * factors[unit]) : undefined)
        }} />
    </Field>
    <Field label={label + ' · единица'}><Choices options={shortUnits ? shortUnitLabels : units} value={unit} disabled={disabled} onChange={(event) => {
      const next = event.currentTarget.value as keyof typeof factors
      setUnit(next)
      setText(seconds === undefined ? '' : String(seconds / factors[next]))
    }} /></Field>
    {name && <input type="hidden" name={name} value={seconds ?? ''} />}
  </>
}
