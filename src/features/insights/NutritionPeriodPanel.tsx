import { useState } from 'react'
import { formatDay } from '../../domain/dates'
import { intakeKeys, intakeNames } from '../../domain/wellness'
import type { CaloriesEntry, IntakeKey } from '../../domain/wellness'
import { Choices, Field } from '../formFields'
import type { NutritionResult } from '../nutrition/NutritionSummary'
import { insightNumber, signedNumber } from './InsightChart'

export type NutritionPeriodDay = { entry: CaloriesEntry; goal: NutritionResult['day'] | undefined }

const visibleBars = 30

export function NutritionPeriodPanel({ days, trainingDays, weightChange }: {
  days: NutritionPeriodDay[]
  trainingDays: ReadonlySet<string>
  weightChange: number | undefined
}) {
  const [selected, setSelected] = useState<IntakeKey>('kcal')
  const [date, setDate] = useState('')
  const metrics = intakeKeys.flatMap(key => {
    const values = days.flatMap(({ entry, goal }) => {
      const value = entry[key]
      const target = key === 'kcal' ? goal?.calories : goal?.macros?.[key]
      return value === undefined ? [] : [{ date: entry.date, value, target }]
    }).sort((a, b) => a.date.localeCompare(b.date))
    if (!values.length) return []
    const withTargets = values.filter(({ target }) => target !== undefined)
    return [{
      key, values, unit: key === 'kcal' ? 'ккал' : 'г',
      average: values.reduce((sum, { value }) => sum + value, 0) / values.length,
      difference: withTargets.length
        ? withTargets.reduce((sum, { value, target }) => sum + value - target!, 0) / withTargets.length : undefined,
    }]
  })
  const metric = metrics.find(({ key }) => key === selected) ?? metrics[0]
  if (!metric) return null
  const active = metric.values.find(day => day.date === date) ?? metric.values.at(-1)!
  const end = Math.min(metric.values.length, Math.max(visibleBars, metric.values.indexOf(active) + 1))
  const bars = metric.values.slice(Math.max(0, end - visibleBars), end)
  const max = Math.max(1, ...bars.map(({ value }) => value))
  const trained = days.filter(({ entry }) => trainingDays.has(entry.date)).length
  return <details className="surface atlas-panel nutrition-period">
    <summary>Фактическое питание за период</summary>
    <div className="nutrition-period-content">
      <div className="nutrition-period-metrics" role="group" aria-label="Показатель питания">
        {metrics.map(item => <button key={item.key} type="button" className="data-button" aria-pressed={metric.key === item.key}
          onClick={() => setSelected(item.key)}>
          <span>{intakeNames[item.key]}</span><strong>{insightNumber.format(item.average)} {item.unit}</strong>
        </button>)}
      </div>
      <section className="nutrition-period-chart" aria-label={'Динамика · ' + intakeNames[metric.key]}>
        <header><strong>{intakeNames[metric.key]} · дней {metric.values.length}</strong>
          {metric.difference !== undefined && <span>{signedNumber.format(metric.difference)} {metric.unit} к плану в среднем</span>}</header>
        <div className="nutrition-period-bars" aria-hidden="true" style={{ gridTemplateColumns: 'repeat(' + bars.length + ', minmax(0, 1fr))' }}>
          {bars.map(bar => <span key={bar.date} data-selected={bar.date === active.date} style={{ blockSize: (bar.value / max * 100) + '%' }} />)}
        </div>
        <Field label="Дата на графике"><Choices value={active.date} options={Object.fromEntries(metric.values.map(({ date: day }) => [
          day, formatDay(day) + ' ' + day.slice(0, 4),
        ]))} onChange={(event) => setDate(event.currentTarget.value)} /></Field>
        <p className="data-description" role="status">{formatDay(active.date)} · {insightNumber.format(active.value)} {metric.unit}</p>
      </section>
      <dl className="nutrition-period-totals">
        <div><dt>Тренировочных дней с учётом питания</dt><dd>{trained} из {trainingDays.size}</dd></div>
        {weightChange !== undefined && <div><dt>Изменение массы тела</dt><dd>{signedNumber.format(weightChange)} кг</dd></div>}
      </dl>
    </div>
  </details>
}
