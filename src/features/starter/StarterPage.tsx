import type { MemoryChoice } from '../../domain/memory'
import { MemoryPanel, templateMemoryPositions } from '../memory/MemoryPanel'
import { catalogById } from '../../domain/exerciseCatalog'
import { Activity, ArrowLeft, Check, Dumbbell, Flame, HeartPulse, MoveUpRight, Target } from 'lucide-react'
import { useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { atlasRepository } from '../../data/repository'
import { dayNumber, dayString, formatDay, monday, todayDate } from '../../domain/dates'
import { accents, buildStarterPlan, conflictingGoals, defaultAnswers, energyDirections, experienceLevels, fullKit, goals, gymKit, rankPrograms, requiresManual, starterScheduleMode, venues } from '../../domain/starterPrograms'
import type { Accent, Onboarding, ProgramId, StartAnswers } from '../../domain/starterPrograms'
import { scheduleSlots } from '../../domain/schedule'
import { useWellness } from '../wellness/useWellness'
import { activities, cycleTypes, sexes, weekTypes } from '../../domain/training'
import { equipmentNames } from '../../domain/workouts'
import { Choices, Field, errorMessage } from '../formFields'
import { useStoredData } from '../useStoredData'
import { ProgramPreview } from './ProgramPreview'

const load = () => atlasRepository.getStarterContext()
type Context = Awaited<ReturnType<typeof load>>
const headings = ['К чему стремишься?', 'Твои параметры', 'Твой опыт', 'Твои возможности', 'Твой стартовый план']
const goalIcons = [Dumbbell, MoveUpRight, Flame, Target, HeartPulse, Activity]
const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']
const count = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 })
const goalNotes = ['Мышечная масса и развитие телосложения','Развитие силовых показателей','Сохранение мышц и снижение массы тела',
  'Рекомпозиция и укрепление мышц','Сохранение физической формы','Развитие общей работоспособности']

export function StarterPage() {
  const { data, error } = useStoredData(load)
  if (error) return <p className="storage-error" role="alert">{error}</p>
  if (!data) return <p role="status">Загрузка настройки…</p>
  return <StarterForm context={data} />
}

function AccentPicker({ selected, change }: { selected: Accent[]; change: (value: Accent[]) => void }) {
  const items = Object.entries(accents) as [Accent,string][]
  const vertex = (index: number, scale: number) => {
    const angle = index * 2 * Math.PI / items.length - Math.PI / 2
    return [128 + 74 * scale * Math.cos(angle), 112 + 74 * scale * Math.sin(angle)] as const
  }
  return <details className="starter-options" open={selected.length ? true : undefined}>
    <summary>Мышечные акценты</summary>
    <p className="data-description">До трёх групп. Остальные остаются в программе.</p>
    <svg className="starter-radar" viewBox="0 0 256 218" role="img"
      aria-label={selected.length ? 'Приоритеты: ' + selected.map((id) => accents[id]).join(', ') : 'Сбалансированное развитие'}>
      {[.33, .66, 1].map((scale) => <polygon key={scale} points={items.map((_, index) => vertex(index, scale).join(',')).join(' ')} />)}
      <polygon className="starter-radar-accent" points={items.map(([key], index) => vertex(index, selected.includes(key) ? .94 : .58).join(',')).join(' ')} />
      {items.map(([id, name], index) => {
        const [x,y] = vertex(index, 1.29)
        return <text key={id} x={x} y={y} dy=".3em" textAnchor="middle" data-highlight={selected.includes(id)}>{name}</text>
      })}
    </svg>
    <div className="catalog-chips" role="group" aria-label="Приоритетные группы">{items.map(([id, name]) =>
      <button key={id} type="button" aria-pressed={selected.includes(id)} disabled={selected.length >= 3 && !selected.includes(id)}
        onClick={() => change(selected.includes(id) ? selected.filter((key) => key !== id) : [...selected, id])}>{name}</button>)}</div>
    {selected.length > 0 && <button type="button" className="data-button" onClick={() => change([])}>Сбалансированное развитие</button>}
  </details>
}

function StarterForm({ context }: { context: Context }) {
  const navigate = useNavigate()
  const original = context.onboarding
  const [state, setState] = useState<Onboarding>(() => ({
    step: original && !original.dismissed ? original.step : 0,
    ...(original?.program && !original.dismissed ? { program: original.program } : {}),
    answers: original?.answers ?? (context.profile ? { ...defaultAnswers, name: context.profile.name, age: context.profile.age, sex: context.profile.sex, height: context.profile.height,
      weight: context.profile.weight, activity: context.profile.activity, frequency: Math.min(6, Math.max(2, context.profile.frequency)),
      ...(context.profile.experience !== undefined ? { years: context.profile.experience } : {}) } : defaultAnswers),
  }))
  const [inheritance, setInheritance] = useState<MemoryChoice[]>([])
  const [allowOverlap, setAllowOverlap] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string>()
  const writes = useRef<Promise<unknown>>(Promise.resolve())
  const latest = useRef(state)
  const title = useRef<HTMLHeadingElement>(null)
  const { step, answers } = state
  const wellness = useWellness()
  const wanted = [answers.goal, answers.secondaryGoal].filter(Boolean)
  const mode = starterScheduleMode(answers)
  const today = todayDate()
  const anchor = dayNumber(today)
  const previewDays = scheduleSlots({ id: 'preview', start: today, end: dayString(anchor + 6), frequency: answers.frequency },
    { first: today, templates: ['preview'], mode, weekdays: answers.weekdays }, today)
  const manualIncomplete = mode === 'weekdays' && answers.weekdays.length !== answers.frequency
  const restricted = requiresManual(answers) || (context.profile?.age !== undefined && context.profile.age < 18)
  const compatible = step === 4 && !restricted ? rankPrograms(answers) : []
  const picked = compatible.find((item) => item.id === state.program) ?? compatible[0]
  let plan: ReturnType<typeof buildStarterPlan> | undefined
  let planError: string | undefined
  if (picked) {
    try { plan = buildStarterPlan(picked.id, answers, todayDate(), context.nutrition, context.profile) }
    catch (cause) { planError = errorMessage(cause) }
  }

  const overlapping = plan && context.cycles.some((cycle) => cycle.id !== plan.cycle.id && cycle.end >= plan.cycle.start && cycle.start <= plan.cycle.end)
  function save(next: Onboarding) {
    writes.current = writes.current.catch(() => undefined).then(() => atlasRepository.saveOnboarding(next))
    void writes.current.catch((cause) => setFailure(errorMessage(cause)))
    return writes.current
  }

  function update(changes: Partial<StartAnswers>) {
    setAllowOverlap(false)
    setInheritance([])
    const next = { ...latest.current, answers: { ...latest.current.answers, ...changes } }
    latest.current = next
    setState(next)
    void save(next)
  }

  function setProgram(program: ProgramId) {
    setInheritance([])
    const next = { ...latest.current, program }
    latest.current = next
    setState(next)
    void save(next)
  }

  async function go(step: number) {
    const next = { ...latest.current, step }
    setFailure(undefined)
    setBusy(true)
    try {
      await save(next)
      latest.current = next
      setState(next)
      requestAnimationFrame(() => title.current?.focus())
    } catch { /* Error is reported by save. */ }
    finally { setBusy(false) }
  }

  async function leave(destination: string) {
    setBusy(true)
    setFailure(undefined)
    try {
      await save({ ...latest.current, dismissed: true })
      navigate(destination, { replace: true })
    } catch { /* Error is reported by save. */ }
    finally { setBusy(false) }
  }

  async function apply() {
    if (!plan || busy) return
    setBusy(true)
    setFailure(undefined)
    try {
      await writes.current
      await atlasRepository.applyStarter(plan.program.id, latest.current.answers, false, allowOverlap, inheritance)
      navigate('/workouts?starter=' + plan.program.id, { replace: true })
    } catch (cause) { setFailure(errorMessage(cause)) }
    finally { setBusy(false) }
  }

  function numeric(label: string, key: 'age' | 'height' | 'weight' | 'targetWeight' | 'years', min: number, max: number, integer = false) {
    return <Field label={label}><input type="number" min={min} max={max} step={integer ? 1 : 'any'} defaultValue={answers[key]}
      onChange={(event) => {
        const field = event.currentTarget
        if (field.validity.valid) {
          setFailure(undefined)
          update({ [key]: field.value ? Number(field.value) : undefined })
        }
      }}
      onBlur={(event) => {
        if (!event.currentTarget.validity.valid) {
          event.currentTarget.value = String(answers[key] ?? '')
          setFailure(`Проверь значение «${label}».`)
        }
      }} /></Field>
  }

  return <section className="surface atlas-panel starter-shell" aria-label="Персональный старт">
    <header className="starter-header"><strong>А Т Л А С</strong>
      <button type="button" className="return-link" disabled={busy} onClick={() => void leave('/')}>Пропустить настройку</button>
    </header>
    <div className="starter-meter" role="progressbar" aria-label="Шаг настройки" aria-valuemin={1} aria-valuemax={5} aria-valuenow={step + 1}>
      {headings.map((name, index) => <span key={name} data-done={index <= step} />)}
    </div>
    <div className="starter-step-heading">
      <p className="atlas-kicker">Шаг {step + 1} из 5</p>
      <h1 ref={title} id="page-title" tabIndex={-1}>{headings[step]}</h1>
    </div>
    <fieldset className="starter-step" key={step} disabled={busy}>
      {step === 0 && <><p className="data-description">Выбери до двух целей. Первая будет основной.</p><div role="group" aria-label="Цель тренировок" className="starter-choice-list">
        {Object.entries(goals).map(([id, label], index) => {
          const Icon = goalIcons[index]!
          const goal = id as keyof typeof goals
          const selected = wanted.includes(goal)
          return <button type="button" key={id} className="starter-choice" aria-pressed={selected}
            disabled={!selected && wanted.length === 2} onClick={() => {
              if (answers.goal === goal) update({ goal: answers.secondaryGoal, secondaryGoal: undefined } as Partial<StartAnswers>)
              else if (answers.secondaryGoal === goal) update({ secondaryGoal: undefined } as Partial<StartAnswers>)
              else update(answers.goal ? { secondaryGoal: goal } : { goal })
            }}>
            <Icon size={20} aria-hidden="true" /><span><strong>{label}</strong><small>{selected
              ? answers.goal === goal ? 'Основная цель' : 'Дополнительная цель' : goalNotes[index]}</small></span>
            {selected && <Check size={18} aria-hidden="true" />}
          </button>
        })}
      </div>
      <p className="data-description">Выбрано {wanted.length} из 2 целей</p>
      {answers.goal && answers.secondaryGoal && <button type="button" className="data-button" onClick={() =>
        update({ goal: answers.secondaryGoal, secondaryGoal: answers.goal } as Partial<StartAnswers>)}>Поменять приоритет целей</button>}
      </>}
      {step === 1 && <>
        <p className="data-description">Эти данные помогают рассчитать питание. Программу можно подобрать и без них.</p>
        <div className="atlas-fields">
          <Field label="Имя (необязательно)"><input defaultValue={answers.name} maxLength={80}
            onChange={(event) => update({ name: event.currentTarget.value })} /></Field>
          {numeric('Возраст', 'age', 1, 120, true)}
          <Field label="Пол для формулы питания"><Choices options={{ '': 'Не указан', ...sexes }} value={answers.sex ?? ''}
            onChange={(event) => update({ sex: (event.target.value || undefined) as StartAnswers['sex'] } as Partial<StartAnswers>)} /></Field>
          {numeric('Рост, см', 'height', 50, 260)}
          {numeric('Текущий вес, кг', 'weight', 20, 500)}
          {numeric('Целевой вес, кг (необязательно)', 'targetWeight', 20, 500)}
          <Field label="Повседневная активность"><Choices options={{ '': 'Не указана', ...activities }} value={answers.activity ?? ''}
            onChange={(event) => update({ activity: (event.target.value || undefined) as StartAnswers['activity'] } as Partial<StartAnswers>)} /></Field>
        </div>
        {answers.sex === 'female' && <label className="starter-check"><input type="checkbox"
          checked={wellness.data?.settings.periods ?? false} onChange={(event) => {
            void atlasRepository.saveWellness({ periods: event.currentTarget.checked }).catch((cause: unknown) => setFailure(errorMessage(cause)))
          }} /> Включить локальный учёт менструального цикла</label>}
        {answers.age !== undefined && answers.age < 18 && <p className="starter-inset">Для несовершеннолетних доступна ручная настройка. Обсуди нагрузку со специалистом.</p>}
        <label className="starter-check"><input type="checkbox" checked={answers.limited}
          onChange={(event) => update({ limited: event.target.checked })} /> Есть ограничения, тревожные симптомы или беременность</label>
      </>}
      {step === 2 && <>
        <div className="starter-choice-list" role="group" aria-label="Опыт">{Object.entries(experienceLevels).map(([id, label]) =>
          <button type="button" className="starter-choice" key={id} aria-pressed={answers.experience === id}
            onClick={() => update({ experience: id as keyof typeof experienceLevels })}><Dumbbell size={18} aria-hidden="true" />
            <strong>{label}</strong>{answers.experience === id && <Check size={18} aria-hidden="true" />}
          </button>)}</div>
        {numeric('Стаж в годах (необязательно)', 'years', 0, 100)}
        {answers.experience && answers.experience !== 'new' && <label className="starter-check">
          <input type="checkbox" checked={answers.basicSkill} onChange={(event) => update({ basicSkill: event.target.checked })} />
          Освоена техника приседаний, жима и становой тяги
        </label>}
      </>}
      {step === 3 && <>
        <div className="catalog-chips" role="group" aria-label="Где ты тренируешься">{Object.entries(venues).map(([id, label]) =>
          <button type="button" key={id} aria-pressed={answers.venue === id} onClick={() =>
            update({ venue: id as StartAnswers['venue'], equipment: id === 'gym' ? gymKit : [] })}>{label}</button>)}</div>
        <details className="starter-options" open><summary>Доступное оборудование</summary>
          <div className="catalog-chips">{fullKit.map((id) => <button type="button" key={id} aria-pressed={answers.equipment.includes(id)}
            onClick={() => update({ equipment: answers.equipment.includes(id) ? answers.equipment.filter((key) => key !== id) : [...answers.equipment,id] })}>
            {equipmentNames[id]}</button>)}</div>
        </details>
        <div className="atlas-fields">
          <Field label="Тренировок в неделю"><Choices options={{ 2: '2 раза', 3: '3 раза', 4: '4 раза', 5: '5 раз', 6: '6 раз' }}
            value={answers.frequency} onChange={(event) => update({ frequency: Number(event.target.value) })} /></Field>
          <Field label="Минут на тренировку"><Choices options={{ 15: 'до 15', 20: 'до 20', 30: 'до 30', 45: 'до 45', 60: 'до 60', 90: 'до 90', 120: 'до 120' }}
            value={answers.minutes} onChange={(event) => update({ minutes: Number(event.target.value) })} /></Field>
        </div>
        <section className="starter-schedule" aria-label="Дни тренировок">
          <h2>Дни тренировок</h2>
          <div className="catalog-chips">
            <button type="button" aria-pressed={mode === 'automatic'} onClick={() => update({ scheduleMode: 'automatic' })}>Автоматическое расписание</button>
            <button type="button" aria-pressed={mode === 'weekdays'} onClick={() => update({ scheduleMode: 'weekdays' })}>Выбрать дни недели</button>
          </div>
          <div className="starter-days">
            {weekdays.map((label, index) => mode === 'weekdays' ? <button className="data-button" type="button" key={label}
              aria-pressed={answers.weekdays.includes(index)} onClick={() => update({ weekdays: answers.weekdays.includes(index)
                ? answers.weekdays.filter((day) => day !== index) : [...answers.weekdays, index] })}>{label}</button> :
              <span key={label} data-day={previewDays.some(({ date }) => dayNumber(date) - monday(dayNumber(date)) === index)
                ? 'training' : 'rest'}>{label}</span>)}
          </div>
          <p className="data-description">{mode === 'automatic' ? 'Так распределятся ближайшие семь дней. Ничего отмечать не нужно.'
            : manualIncomplete ? `Выбрано ${answers.weekdays.length}. Для этой частоты нужно ${answers.frequency} дня.` : 'Дни сохранены в черновике.'}</p>
        </section>
        <label className="starter-check"><input type="checkbox" checked={answers.split}
          onChange={(event) => update({ split: event.target.checked })} /> Предпочитаю тренировать группы мышц в разные дни</label>
        <AccentPicker selected={answers.priorities} change={(priorities) => update({ priorities })} />
      </>}
      {step === 4 && <>
        {restricted ? <p className="starter-inset">По этим ответам АТЛАС оставляет ручной режим. Подходящую нагрузку лучше обсудить с квалифицированным специалистом.</p> : <>
          {conflictingGoals(answers) && <div className="starter-inset">
            <p>Набор массы и снижение жировой массы требуют разных энергетических стратегий. Выбери одно направление. Тренировочные цели сохранятся.</p>
            <Field label="Стратегия питания"><Choices value={answers.energyDirection ?? ''} options={{ '': 'Выбрать', ...energyDirections }}
              onChange={(event) => update({ energyDirection: (event.target.value || undefined) as StartAnswers['energyDirection'] } as Partial<StartAnswers>)} /></Field>
          </div>}
          {picked ? <>
            <Field label="Программа"><Choices value={picked.id} onChange={(event) => setProgram(event.target.value as ProgramId)}
              options={Object.fromEntries(compatible.map((entry, index) => [entry.id, entry.name + (index === 0 ? ' · рекомендуем' : '')]))} /></Field>
            {compatible.length > 1 && <ul className="workout-facts">{compatible.map((item) => <li key={item.id}><strong>{item.name}</strong> · {item.focus.toLowerCase()}, {item.format.toLowerCase()}</li>)}</ul>}
            {overlapping && <label className="starter-check">
              <input type="checkbox" checked={allowOverlap} onChange={(event) => setAllowOverlap(event.currentTarget.checked)} />
              Добавить отдельный цикл, несмотря на пересечение дат
            </label>}
            <p className="data-description">{picked.focus} · {answers.frequency} в неделю · до {picked.maxMinutes} мин</p>
            <p className="data-description">{picked.description} Укладывается в выбранное время и использует доступное оборудование.</p>
            <Field label="Длительность цикла"><Choices value={answers.weeks}
              options={{ 4: '4 недели', 6: '6 недель', 8: '8 недель', 10: '10 недель', 12: '12 недель', 16: '16 недель' }}
              onChange={(event) => update({ weeks: Number(event.target.value) })} /></Field>
            {plan && <div className="starter-inset">
              <strong>{cycleTypes[plan.cycle.type]} · {formatDay(plan.cycle.start)} – {formatDay(plan.cycle.end)}</strong>
              <span>{plan.cycle.sequence.map((entry) => weekTypes[entry]).join(' → ')}</span>
              <span>{plan.program.days.map(({ title }) => title).join(' → ')}</span>
              <span>{plan.planned.length} занятий · прогрессия повторений в диапазоне и длительности для упражнений на время</span>
              <span>Ближайшие дни: {plan.planned.slice(0, 4).map((entry) => formatDay(entry.date)).join(', ')}</span>
            </div>}
            {plan?.intake && !('problem' in plan.intake) && plan.intake.day.macros ? <div className="starter-inset">
              <strong>Питание на день старта</strong>
              <span>Поддержание {count.format(plan.intake.energy.maintenance)} ккал · цель {count.format(plan.intake.day.calories!)} ккал</span>
              <span>Б {count.format(plan.intake.day.macros.protein)} · Ж {count.format(plan.intake.day.macros.fat)} · У {count.format(plan.intake.day.macros.carbs)} г · вода {count.format(plan.intake.water.base + (plan.intake.water.extra ?? 0))} л</span>
            </div> : <p className="data-description">Ориентиры питания появятся после заполнения профиля.</p>}
            {plan && <MemoryPanel positions={templateMemoryPositions(plan.templates,
              Object.fromEntries([...catalogById].map(([key, item]) => [key, item.name])))}
              choices={inheritance} onChange={setInheritance} />}
            <details className="starter-options"><summary>Посмотреть упражнения и порядок дней</summary><ProgramPreview key={picked.id} program={picked} /></details>
            {context.hadData && <p className="data-description">При повторном применении сохранённые профиль, циклы и шаблоны остаются без изменений.</p>}
          </> : <p className="starter-inset">Готовые программы не уложились в выбранные условия. Измени длительность, частоту или оборудование либо настрой программу вручную.</p>}
        </>}
        <button type="button" className="return-link" onClick={() => void leave('/workouts')}>Настроить вручную</button>
      </>}
    </fieldset>
    {(failure || planError) && <p className="storage-error" role="alert">{failure ?? planError}</p>}
    <footer className="starter-actions">
      {step > 0 ? <button type="button" className="data-button" disabled={busy} onClick={() => void go(step - 1)}>
        <ArrowLeft size={16} aria-hidden="true" /> Назад</button> : <Link className="return-link" to="/">На главную</Link>}
      {step < 4 ? <button className="data-button data-button-accent" type="button" disabled={busy || (step === 3 && manualIncomplete)} onClick={() => void go(step + 1)}>Продолжить</button>
        : plan && <button className="data-button data-button-accent" type="button" disabled={busy || (!!overlapping && !allowOverlap)} onClick={() => void apply()}>Применить план</button>}
    </footer>
  </section>
}
