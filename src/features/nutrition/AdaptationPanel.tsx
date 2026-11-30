import { nutritionEvidence } from '../../domain/nutritionEvidence'
import { useState } from 'react'
import { TrendingUp } from 'lucide-react'
import { atlasRepository } from '../../data/repository'
import { currentAdjustment } from '../../domain/adaptation'
import { formatDay, dayString, dayNumber } from '../../domain/dates'
import { activeCycle } from '../../domain/measurements'
import { calculateNutrition } from '../../domain/nutrition'
import { Field, Choices, errorMessage } from '../formFields'
import { insightNumber as fmt, signedNumber } from '../insights/InsightChart'

type Data = Awaited<ReturnType<typeof atlasRepository.getNutritionData>>

export function AdaptationPanel({ data, today, reload }: { data: Data; today: string; reload: () => void }) {
  const cycle = activeCycle(data.cycles, today)
  const [adherence, setAdherence] = useState('')
  const [manual, setManual] = useState(false)
  const [step, setStep] = useState(100)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [notice, setNotice] = useState<string>()
  if (!cycle) return null
  const report = nutritionEvidence({ ...data, today }, cycle, today)
  const date = dayString(dayNumber(today) + 1)
  const adjustment = currentAdjustment(data.adjustments, cycle, date)
  const pending = data.adjustments.find((row) => row.cycleId === cycle.id && row.date === date && row.cycleType === cycle.type)
  const nutrition = calculateNutrition({ ...data, today }, date)
  const valid = !('problem' in nutrition) && nutrition.day.calories !== undefined && nutrition.day.cycle?.id === cycle.id ? nutrition : undefined
  const amount = report.direction * step
  const candidate = valid ? valid.day.average + amount : undefined
  const inRange = valid && candidate !== undefined && candidate <= Math.round(valid.energy.maintenance * (cycle.type === 'bulk' ? 1.1 : 1)) &&
    candidate >= Math.round(valid.energy.maintenance * (cycle.type === 'cut' ? 0.85 : 1)) &&
    valid.day.goal.adjustment !== 0 && Math.abs((adjustment?.offset ?? 0) + amount) <= 300
  const logged = report.logged
  const offer = valid && report.direction !== 0 && !pending
  const history = data.adjustments.filter((row) => row.cycleId === cycle.id).sort((a, b) => b.date.localeCompare(a.date))

  async function save(action: 'apply' | 'decline' | 'reverse') {
    if (!cycle || busy) return
    setBusy(true)
    setError(undefined)
    setNotice(undefined)
    try {
      await atlasRepository.saveNutritionAdjustment(cycle.id, action, step)
      reload()
      setNotice(action === 'apply' ? 'Корректировка сохранена и вступит в силу завтра.'
        : action === 'reverse' ? 'Возврат исходной цели сохранён.' : 'Прежняя калорийность сохранена.')
    } catch (cause) { setError(errorMessage(cause)) }
    finally { setBusy(false) }
  }
  return <section className="surface atlas-panel insight-panel adaptation-panel" aria-label="Адаптация питания">
    <h2><TrendingUp size={19} aria-hidden="true" /> Адаптация питания</h2>
    <p className="data-description">Последние 14 дней · {formatDay(report.trend.first)} – {formatDay(today)}</p>
    <dl className="atlas-cycle-weights">
      <div><dt>Плановый темп</dt><dd>{report.goal === undefined ? '—' : signedNumber.format(report.goal) + ' кг'}</dd><dt>в неделю</dt></div>
      <div><dt>Фактический темп</dt><dd>{report.trend.rate === undefined ? '—' : signedNumber.format(report.trend.rate) + ' кг'}</dd><dt>в неделю</dt></div>
    </dl>
    <div className="insight-block"><p>{pending ? `Решение уже сохранено на ${formatDay(pending.date)}.` : report.message}</p>
      {valid && <p className="data-description">Текущая средняя цель: {fmt.format(valid.day.average)} ккал</p>}
      {logged && <p className="data-description">{logged.count} завершённых дней · Средняя цель {fmt.format(logged.recommended)} ккал · Записано {fmt.format(logged.actual)} ккал · Разница {signedNumber.format(logged.difference)} ккал</p>}
      {offer && <>
        {!logged && <Field label="Ты примерно придерживался рекомендованной калорийности последние две недели?">
          <Choices value={adherence} onChange={(event) => setAdherence(event.target.value)} options={{ '': 'Оставить без ответа', yes: 'Да', no: 'Нет', uncertain: 'Не уверен' }} />
        </Field>}
        {(adherence === 'yes' || logged) && <>
          {inRange ? <div className="adaptation-shift"><strong>{fmt.format(valid.day.average)} → {fmt.format(candidate!)} ккал</strong>
            <span>{signedNumber.format(amount)} ккал в сутки</span></div>
            : <p className="data-description">Этот шаг выходит за пределы текущей цели. Можно выбрать меньший шаг или сохранить прежние значения.</p>}
          <button className="data-button data-button-accent atlas-primary" type="button" disabled={busy || !inRange || !Number.isInteger(step)}
            onClick={() => void save('apply')}>Применить корректировку</button>
          <button className="data-button" type="button" aria-expanded={manual} onClick={() => setManual(!manual)}>Изменить вручную</button>
          {manual && <Field label="Шаг корректировки, ккал"><input type="number" min={50} max={150} step={1} value={step}
            onChange={(event) => setStep(Number(event.target.value))} /></Field>}
        </>}
        {(adherence === 'no' || adherence === 'uncertain') && <p className="data-description">Фактическая калорийность неизвестна. Динамику веса нельзя уверенно связать с рассчитанным рационом.</p>}
        <button className="data-button" type="button" disabled={busy} onClick={() => void save('decline')}>Оставить прежние значения</button>
      </>}
      {(adjustment?.offset !== undefined && adjustment.offset !== 0 || pending) &&
        <button className="data-button" type="button" disabled={busy} onClick={() => void save('reverse')}>Отменить корректировку</button>}
      {error && <p className="storage-error" role="alert">{error}</p>}
      {notice && <p className="data-feedback" role="status">{notice}</p>}
      {!!history.length && <details className="workout-disclosure"><summary>История корректировок</summary>
        {history.map((row) => <p key={row.id}>{formatDay(row.date)} · {row.kind === 'declined' ? 'цель сохранена' : `${fmt.format(row.before)} → ${fmt.format(row.after)} ккал`} · {row.reason}</p>)}</details>}
    </div>
  </section>
}
