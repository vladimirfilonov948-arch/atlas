import { useCardSize } from '../../components/PersonalizedCards'
import { PanelEmpty } from '../../components/ui'
import { currentAdjustment } from '../../domain/adaptation'
import { nutritionEvidence } from '../../domain/nutritionEvidence'
import { ArrowUpRight, Utensils } from 'lucide-react'
import { Link } from 'react-router-dom'
import { activeCycle } from '../../domain/measurements'
import { cycleTypes } from '../../domain/training'
import { calculateNutrition } from '../../domain/nutrition'
import { useNutrition } from './useNutrition'

export type NutritionResult = Exclude<ReturnType<typeof calculateNutrition>, { problem: string }>
export const formatNutrition = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 })
export const typeLabel = (training: boolean) => training ? 'Тренировочный день' : 'День отдыха'
export const macrosList = [
  ['protein', 'Белки'], ['fat', 'Жиры'], ['carbs', 'Углеводы'],
] as const

export function waterLabel(result: NutritionResult) {
  return formatNutrition.format(result.water.base) + ' л' + (result.water.extra ? ' + ' + formatNutrition.format(result.water.extra) + ' л' : '')
}

export function NutritionSummary({ date, home = false }: { date?: string; home?: boolean }) {
  const size = useCardSize()
  const { data, today } = useNutrition()
  if (!data) return null
  const day = date ?? today
  const result = calculateNutrition({ ...data, today }, day)
  if ('problem' in result || !result.day.macros || result.day.calories === undefined) {
    return home ? <PanelEmpty description="Настрой профиль или задай ориентир по калориям, чтобы увидеть расчёт."
      to="/nutrition" action="Открыть питание" /> : null
  }
  const { calories, macros, cycle } = result.day
  const description = [
    cycle ? cycleTypes[cycle.type] : 'Поддержание',
    typeLabel(result.dayIsTraining),
    result.past ? 'Ретроспективная оценка' : undefined,
  ].filter(Boolean).join(' · ')
  return <section className={home ? 'surface atlas-panel nutrition-compact' : 'nutrition-calendar'} aria-label={home ? 'Питание на сегодня' : 'Питание на выбранный день'}>
    <h2 className="atlas-kicker">{home ? 'Питание на сегодня' : 'Питание на этот день'}</h2>
    <header className="nutrition-compact-heading atlas-balanced-heading">
      <div><strong>{formatNutrition.format(calories)} ккал</strong>{size !== 'S' && <p className="data-description">{description}</p>}</div>
      <Utensils size={19} aria-hidden="true" />
    </header>
    {size !== 'S' && <>{home ? <dl className="nutrition-compact-metrics">
      {macrosList.map(([key, label]) => <div key={key} data-macro={key}><dt>{label}</dt><dd>{formatNutrition.format(macros[key])} г</dd></div>)}
      <div data-macro="water"><dt>Вода</dt><dd>{waterLabel(result)}</dd></div>
    </dl> : <p className="data-description">Б {formatNutrition.format(macros.protein)} г · Ж {formatNutrition.format(macros.fat)} г · У {formatNutrition.format(macros.carbs)} г</p>}
    {home && <p className="data-description">{result.dayIsTraining ? 'Базовый ориентир по воде и восполнение потерь при нагрузке.' : 'Вода из пищи и напитков входит в ориентир.'}</p>}
    {size === 'L' && <dl className="atlas-cycle-weights">
      <div><dt>Средняя цель этапа</dt><dd>{formatNutrition.format(result.day.average)} ккал</dd></div>
      <div><dt>Поддержание</dt><dd>{formatNutrition.format(result.energy.maintenance)} ккал</dd></div>
    </dl>}
    {home && <Link className="return-link nutrition-more" to="/nutrition">
      Подробнее о расчёте питания <ArrowUpRight size={13} aria-hidden="true" />
    </Link>}</>}
  </section>
}

export function AdaptationSummary() {
  const { data, today } = useNutrition()
  const cycle = activeCycle(data?.cycles ?? [], today)
  const adjustment = data && cycle ? currentAdjustment(data.adjustments, cycle, today) : undefined
  const report = data && cycle ? nutritionEvidence({ ...data, today }, cycle, today) : undefined
  return <section className="surface atlas-panel dashboard-summary" aria-label="Адаптация питания">
    <h2>Адаптация питания</h2>
    <p className="data-description">{adjustment?.offset ? `${adjustment.offset > 0 ? '+' : '−'}${Math.abs(adjustment.offset)} ккал к средней цели`
      : report?.message ?? 'Активного цикла нет.'}</p>
    <Link className="return-link" to="/nutrition">Открыть питание</Link>
  </section>
}
