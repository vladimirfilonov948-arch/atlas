import { useCardLayout } from '../../components/useCardLayout'
import { useCardSize } from '../../components/PersonalizedCards'
import type { Widget } from '../../components/PersonalizedCards'
import { IntakePanel } from '../wellness/IntakePanel'
import { sessionDuration, workoutDate } from '../../domain/sessions'
import { AdaptationPanel } from './AdaptationPanel'
import { useCallback, useEffect, useState } from 'react'
import { useUnsavedChanges } from '../useUnsavedChanges'
import type { CSSProperties } from 'react'
import { Copy, Droplets, Settings2 } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { PageHeading } from '../../components/ui'
import { dayNumber, formatDay, isDate } from '../../domain/dates'
import { calculateNutrition, nutritionStatusLabels } from '../../domain/nutrition'
import { activities, cycleTypes, weekTypes } from '../../domain/training'
import { Field } from '../formFields'
import { NutritionSettingsForm } from './NutritionSettingsForm'
import { formatNutrition as fmt, macrosList, typeLabel, waterLabel } from './NutritionSummary'
import type { NutritionResult } from './NutritionSummary'
import { useNutrition } from './useNutrition'

const weekday = new Intl.DateTimeFormat('ru-RU', { weekday: 'short', timeZone: 'UTC' })

function WeekChart({ result, select }: { result: NutritionResult; select: (date: string) => void }) {
  const size = useCardSize()
  const values = result.days.map((day) => day.chartCalories ?? 0)
  const scale = Math.max(...values, 1) * 1.12
  const mean = result.budget === undefined ? undefined : result.budget / result.days.length
  return <section className="surface atlas-panel nutrition-week" aria-labelledby="nutrition-week-title">
    <h2 id="nutrition-week-title">План питания на неделю</h2>
    <p className="data-description">{formatDay(result.days[0]!.date)} – {formatDay(result.days.at(-1)!.date)} · {result.days.filter(({ status }) => status !== 'rest').length} трен. дн.</p>
    {size === 'S' ? <strong className="widget-metric">{mean === undefined ? '—' : fmt.format(Math.round(mean)) + ' ккал/день'}</strong>
     : <><dl className="atlas-cycle-weights">
      <div><dt>Средняя калорийность</dt><dd>{mean !== undefined ? fmt.format(Math.round(mean)) + ' ккал' : '—'}</dd></div>
      <div><dt>Бюджет недели</dt><dd>{result.budget !== undefined ? fmt.format(result.budget) + ' ккал' : '—'}</dd></div>
    </dl>
    <div className="nutrition-chart" aria-label="Распределение калорий по дням">
      {mean !== undefined && <span className="nutrition-chart-mean" aria-hidden="true"
        style={{ bottom: (mean / scale * 100) + '%' }} />}
      {result.days.map((day, index) => <button type="button" key={day.date} className="nutrition-bar"
        data-training={day.status !== 'rest'} data-status={day.status} aria-pressed={day.date === result.day.date}
        aria-label={[formatDay(day.date), nutritionStatusLabels[day.status], day.chartCalories !== undefined ? fmt.format(day.chartCalories) + ' ккал' : 'цель недоступна'].join(', ')}
        title={nutritionStatusLabels[day.status]} onClick={() => select(day.date)}
        style={{ '--height': values[index]! / scale * 100 + '%' } as CSSProperties}>
        <span className="nutrition-bar-fill" aria-hidden="true" />
        <span className="nutrition-bar-value">{day.chartCalories !== undefined ? day.chartCalories : '—'}</span>
        <span className="nutrition-bar-day">{weekday.format(dayNumber(day.date) * 86400000)}</span>
      </button>)}
    </div>
    <div className="nutrition-chart-legend"><span data-training="true">Тренировка</span><span>Отдых</span>{mean !== undefined && <span data-average>Среднее</span>}</div>
    <p className="data-description">Выбери день, чтобы посмотреть его БЖУ и статус тренировки.</p>
    {size === 'L' && <ul className="widget-week-detail">{result.days.map(day =>
      <li key={day.date}>{formatDay(day.date)} · {nutritionStatusLabels[day.status]}
        {day.macros && ` · Б ${fmt.format(day.macros.protein)} · Ж ${fmt.format(day.macros.fat)} · У ${fmt.format(day.macros.carbs)} г`}</li>)}</ul>}</>}
  </section>
}

function DayTargets({ result, resetPreview, preview, setPreview }: {
  result: NutritionResult; preview?: 'training' | 'rest' | undefined; resetPreview: () => void;
  setPreview: (kind: 'rest' | 'training') => void
}) {
  const [copy, setCopy] = useState<{ text: string; error?: true }>()
  const [manual, setManual] = useState<string>()
  const { day, water, dayIsTraining } = result
  const { calories, macros } = day
  const proteinAngle = macros && calories ? 100 * macros.energy.protein / calories : 0
  const fatAngle = macros && calories ? proteinAngle + 100 * macros.energy.fat / calories : 0

  async function copyTargets() {
    if (!macros || calories === undefined) return
    const text = [fmt.format(calories) + ' ккал', ...macrosList.map(([key, label]) => label + ' ' + fmt.format(macros[key]) + ' г')].join('\n')
    try {
      await navigator.clipboard.writeText(text)
      setManual(undefined)
      setCopy({ text: 'Цели БЖУ скопированы.' })
    } catch {
      setManual(text)
      setCopy({ text: 'Браузер заблокировал автокопирование. Текст доступен для ручного копирования.', error: true })
    }
  }
  return <section className="surface atlas-panel nutrition-day" aria-label="Рекомендации на день">
    {day.cycle && <dl className="nutrition-day-context">
      <div><dt>Тренировочный цикл</dt><dd>{day.cycle.name}</dd></div>
      <div><dt>Режим питания</dt><dd>{cycleTypes[day.cycle.type]}</dd></div>
    </dl>}
    <div className="nutrition-switch nutrition-day-switch" role="group" aria-label="Предварительный просмотр">
      <button type="button" className="data-button" aria-pressed={dayIsTraining} onClick={() => setPreview('training')}>Тренировочный день</button>
      <button type="button" className="data-button" aria-pressed={!dayIsTraining} onClick={() => setPreview('rest')}>День отдыха</button>
    </div>
    {!preview && day.status !== 'rest' && <p className="data-description">{nutritionStatusLabels[day.status]}</p>}
    {preview && <div className="nutrition-preview-banner"><p>Предпросмотр · {typeLabel(dayIsTraining).toLowerCase()}</p>
      <button className="data-button" type="button" onClick={resetPreview}>По календарю</button></div>}
    <header className="nutrition-energy">
      <p className="atlas-kicker">Рекомендуемая калорийность</p>
      {calories !== undefined
        ? <><strong>{fmt.format(calories)}</strong><p>ккал / сутки</p></>
        : <strong className="nutrition-unavailable">Цель недоступна</strong>}
      <p className="nutrition-explanation">
        {preview ? 'Пробный режим не меняет расписание.'
          : dayIsTraining ? 'В этот день есть тренировка. Если калорийность выше, разница приходится на углеводы.'
            : 'В этот день тренировки нет. Цель по белку остаётся прежней.'}
      </p>
    </header>
    {day.issues.length > 0 && <div className="nutrition-issues" role="status">{day.issues.map((issue) => <p key={issue}>{issue}</p>)}</div>}
    {macros && <>
      <h2>Баланс БЖУ</h2>
      <div className="nutrition-balance">
        <div className="nutrition-ring" role="img" aria-label="Доли энергии из белков, жиров и углеводов"
          style={{ '--protein-angle': proteinAngle + '%', '--fat-angle': fatAngle + '%' } as CSSProperties}><span>БЖУ<small>Доли энергии</small></span></div>
        <dl className="nutrition-macros">
          {macrosList.map(([key, label]) => <div key={key} data-macro={key}><dt>{label}</dt><dd>{fmt.format(macros[key])} г</dd></div>)}
        </dl>
      </div>
    </>}
    <div className="nutrition-water">
      <Droplets size={21} aria-hidden="true" />
      <div><p className="data-description">Ориентир по воде</p>
        <strong>{waterLabel(result)}{dayIsTraining && water.extra === undefined ? ' + восполнение потерь при нагрузке' : ''}</strong>
        <p className="data-description">Общее поступление из пищи и напитков{water.extra !== undefined ? ', добавка при нагрузке задана вручную' : ''}.</p></div>
    </div>
    {macros && <button type="button" className="data-button nutrition-copy" onClick={() => void copyTargets()}>
      <Copy size={15} aria-hidden="true" /> Скопировать цели БЖУ
    </button>}
    {copy && <p role={copy.error ? 'alert' : 'status'} className="data-description">{copy.text}</p>}
    {manual && <Field label="Цели БЖУ для копирования"><textarea readOnly value={manual} rows={4} onFocus={(event) => event.currentTarget.select()} /></Field>}
  </section>
}

export function NutritionPage() {
  const layout = useCardLayout('nutrition')
  const [parameters, setParameters] = useSearchParams()
  const selected = parameters.get('date')
  const [preview, setPreview] = useState<'training' | 'rest'>()
  const [showSettings, setShowSettings] = useState(false)
  const [intakeEdit, setIntakeEdit] = useState({ dirty: false, busy: false })
  const reportIntakeEdit = useCallback((dirty: boolean, busy: boolean) => setIntakeEdit({ dirty, busy }), [])
  const { dialog } = useUnsavedChanges(intakeEdit.dirty, intakeEdit.busy)
  const { data, error, today, reload } = useNutrition()
  const date = isDate(selected) ? selected : today
  useEffect(() => { setPreview(undefined) }, [date])
  const result = data ? calculateNutrition({ ...data, today }, date, preview) : undefined
  const settings = data?.settings
  const valid = result && !('problem' in result) ? result : undefined
  function select(next: string) {
    if (!isDate(next) || next === date) return
    setParameters(next === today ? {} : { date: next }, { replace: true })
  }

  const details: Widget[] = valid && data ? [
    { id: 'day', title: 'Ориентиры и предпросмотр дня', content: <details className="surface atlas-panel daily-calculation atlas-centered-disclosure"><summary>Ориентиры и предпросмотр дня</summary><DayTargets key={[date, preview, valid.day.calories, valid.day.macros?.protein, valid.day.macros?.fat].join(':')}
          result={valid} preview={preview} resetPreview={() => setPreview(undefined)} setPreview={setPreview} /></details> },
    { id: 'method', title: 'Как это рассчитано', optional: true, content: <details className="surface atlas-panel workout-disclosure nutrition-method atlas-centered-disclosure">
        <summary>Как это рассчитано</summary>
        <dl>
          <div><dt>Профиль спортсмена</dt><dd>{fmt.format(valid.profile.weight)} кг {valid.usesMeasurement ? 'по замеру' : 'из профиля'} · {valid.profile.height} см · {valid.profile.age} лет · {valid.profile.sex === 'male' ? 'мужская формула' : 'женская формула'}</dd></div>
          <div><dt>Энергозатраты в покое</dt><dd>≈ {fmt.format(Math.round(valid.energy.resting))} ккал по формуле Миффлина – Сан Жеора</dd></div>
          <div><dt>Поддержание</dt><dd>≈ {fmt.format(valid.energy.maintenance)} ккал {settings?.mode === 'manual'
            ? 'по ручной настройке' : `с учётом активности (${activities[valid.profile.activity].toLowerCase()}, ×${fmt.format(valid.energy.factor)})`}</dd></div>
          <div><dt>Цель цикла</dt><dd>{valid.day.goal.adjustment > 0 ? '+' : ''}{valid.day.goal.adjustment}% к поддержанию{valid.day.cycle?.type === 'bulk' && settings?.surplusPercent === valid.day.goal.adjustment ? ' (выбрано вручную)' : ''} · среднее {fmt.format(valid.day.average)} ккал</dd></div>
          {valid.day.cycle && valid.weekType && <div><dt>Неделя цикла</dt><dd>{valid.weekType.number} · {weekTypes[valid.weekType.type].toLowerCase()} нагрузка</dd></div>}
          {valid.day.cycle && 'requiredKgPerWeek' in valid.day.goal && valid.day.goal.requiredKgPerWeek !== undefined &&
            <div><dt>Темп к целевому весу</dt><dd>{fmt.format(valid.day.goal.requiredKgPerWeek)} кг/нед. от актуального веса · {valid.day.goal.remaining} дн. до конца цикла</dd></div>}
          <div><dt>Распределение энергии</dt><dd>{settings?.varyByDay
            ? `До ${settings.dayDifference} ккал разницы между тренировкой и отдыхом. Среднее сохраняется внутри части недели с одной целью.`
            : 'Одинаковая калорийность для всех дней одной части цикла.'} Расход отдельной тренировки уже учтён на уровне средней активности.</dd></div>
          <div><dt>БЖУ и вода</dt><dd>Белки {fmt.format(valid.day.proteinPerKg)} г/кг, жиры {fmt.format(settings?.fatPerKg ?? 0)} г/кг, углеводы из остатка энергии. Вода по ориентирам EFSA.</dd></div>
        </dl>
        <p className="data-description">Оценка для здоровых взрослых. При особых потребностях расчёт можно отключить в настройках питания.</p>
      </details> },
    { id: 'adaptation', title: 'Адаптация питания', optional: true, content: <AdaptationPanel data={data} today={today} reload={reload} /> },
  ] : []

  return <>
    <PageHeading title="Питание" action={layout.action} />
    <div className="nutrition-toolbar">
      <Field label="Дата рекомендаций"><input type="date" min="1900-01-01" max="9998-12-31"
        value={date} onChange={(event) => select(event.currentTarget.value)} /></Field>
      {(date !== today || settings) && <div className="nutrition-toolbar-actions">
        {date !== today && <button type="button" className="data-button" onClick={() => select(today)}>Сегодня</button>}
        {settings && <button type="button" className="data-button" aria-expanded={showSettings} aria-controls="nutrition-settings-panel"
          onClick={() => setShowSettings(!showSettings)}><Settings2 size={17} aria-hidden="true" /> Настройки питания</button>}
      </div>}
    </div>
    <div id="nutrition-settings-panel" hidden={!showSettings}>
      {settings && <NutritionSettingsForm settings={settings} onSaved={reload} />}
    </div>
    {error && <p role="alert" className="storage-error">{error}</p>}
    {!result && !error && <p className="data-description">Загрузка расчёта…</p>}
    {data && <IntakePanel onEditState={reportIntakeEdit} layout={layout} extraCards={details} week={valid && <WeekChart result={valid} select={select} />} key={date} date={date} today={today}
      training={valid ? valid.day.status !== 'rest' : (data.planned.some((row) => row.date === date && row.status === 'planned') || data.sessions.some((row) => workoutDate(row) === date))}
      macros={valid && !preview ? valid.day.macros : undefined} target={valid && (preview ? undefined : valid.day.calories)} duration={data.sessions.filter((row) => workoutDate(row) === date)
        .reduce((sum, row) => sum + sessionDuration(row, Date.now()) / 1000, 0)} />}
    {result && 'problem' in result && <section className="surface atlas-panel">
      <h2>{'partial' in result ? 'Питание на выбранный день' : 'Расчёт недоступен'}</h2>
      {'partial' in result && result.partial && <div className="nutrition-partial">
        <strong>{nutritionStatusLabels[result.partial.dayStatus]}</strong>
        {result.partial.latestWeight !== undefined && <p>Последний замер · {fmt.format(result.partial.latestWeight)} кг</p>}
        {result.partial.manualMaintenance !== undefined && <p>Поддержание из настроек · {fmt.format(result.partial.manualMaintenance)} ккал</p>}
      </div>}
      <p className="data-description">{result.problem}</p>
      {'profileMissing' in result && <Link className="data-button" to="/settings?profile=1">Открыть профиль спортсмена</Link>}
    </section>}
    {valid && <>
      {valid.past && <p className="data-description nutrition-past">Оценка на прошедшую дату по нынешним настройкам, профилю и сохранённым тренировкам.</p>}
    </>}
    {dialog}
  </>
}
