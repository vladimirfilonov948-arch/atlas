import { PersonalizedCards, useCardSize } from '../../components/PersonalizedCards'
import type { Widget } from '../../components/PersonalizedCards'
import type { LayoutController } from '../../components/useCardLayout'
import { PanelEmpty } from '../../components/ui'
import { StepCounter } from '../../components/StepCounter'
import { Fragment, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { Droplets, Flame, Info } from 'lucide-react'
import { Link } from 'react-router-dom'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { ExerciseDialog } from '../../components/ExerciseDialog'
import { atlasRepository } from '../../data/repository'
import { formatDay } from '../../domain/dates'
import { intakeKeys, intakeNames, macroEnergy, electrolyteNote } from '../../domain/wellness'
import type { CaloriesEntry, IntakeKey, WellnessSettings } from '../../domain/wellness'
import { Choices, Field, errorMessage } from '../formFields'
import { formatNutrition as fmt } from '../nutrition/NutritionSummary'
import { useWellness } from './useWellness'

interface Props { onEditState?: (dirty: boolean, busy: boolean) => void; layout?: LayoutController; extraCards?: Widget[]; week?:import('react').ReactNode; date: string; today: string; training: boolean; target?: number | undefined;
  macros?: Partial<Record<IntakeKey,number>> | undefined; duration?: number | undefined; home?: 'water' | 'calories' | 'recovery' | undefined }

export function IntakePanel({ date, today, training, target, macros, duration, home, week, layout, extraCards, onEditState }: Props) {
  const size = useCardSize()
  const { data, error } = useWellness()
  const [failure, setFailure] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [editing,setEditing] = useState(false)
  const [calAction, setCalAction] = useState<'set' | 'add'>('set')
  const [undo, setUndo] = useState<{ date: string; before: CaloriesEntry | undefined; after: CaloriesEntry | undefined }>()
  const [portion, setPortion] = useState<{date: string; id: string}>()
  const [waterEditor, setWaterEditor] = useState<{ id?: string; ml: string }>()
  const [waterDirty, setWaterDirty] = useState(false)
  const [remove, setRemove] = useState<{ kind: 'water' | 'calories'; id: string }>()
  const lock = useRef(false)
  const [intakeDirty, setIntakeDirty] = useState(false)
  useLayoutEffect(() => {
    onEditState?.(intakeDirty || waterDirty, busy && (editing || waterEditor !== undefined))
  }, [intakeDirty, waterDirty, busy, editing, waterEditor, onEditState])
  useLayoutEffect(() => () => onEditState?.(false, false), [onEditState])
  if (!data) return error ? <p role="alert" className="storage-error">{error}</p> : null
  const { settings, waterLog, caloriesLog } = data
  const waterEntries = waterLog.filter((entry) => entry.date === date)
  const lastPortion = [...waterEntries].filter(e => e.createdAt !== undefined).sort((a,b)=>b.createdAt!-a.createdAt!)[0] ??
    waterEntries.find(e => portion?.date === date && e.id === portion.id)
  const water = waterEntries.reduce((sum, entry) => sum + entry.ml, 0)
  const waterTarget = training ? settings.waterTraining : settings.waterRest
  const percent = Math.min(100, Math.round(water * 100 / waterTarget))
  const calories = caloriesLog.find((entry) => entry.date === date)
  const disabled = busy || date > today

  async function save(action: () => Promise<unknown>, done?: () => void) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setFailure(undefined)
    try { await action(); done?.() }
    catch (cause) { setFailure(errorMessage(cause)) }
    finally { setBusy(false); lock.current = false }
  }
  const update = (patch: Partial<WellnessSettings>) => void save(() => atlasRepository.saveWellness(patch))
  function recordWater(ml: number, entryId?: string, done?: () => void) {
    void save(async () => {
      const id = await atlasRepository.saveWater({ date, ml, ...(entryId ? { id: entryId } : {}) })
      if (!entryId) setPortion({ date, id })
    }, done)
  }
  function openWaterEditor(entry?: { id: string; ml: number }) {
    setFailure(undefined)
    setWaterDirty(false)
    setWaterEditor(entry ? { id: entry.id, ml: String(entry.ml) } : { ml: '' })
  }
  function closeWaterEditor() {
    setWaterEditor(undefined)
    setWaterDirty(false)
    setFailure(undefined)
  }
  const help = settings.electrolytes ? <p className="intake-note"><Info size={17} aria-hidden="true" /><span>
    <strong>Вода и электролиты</strong><br />{electrolyteNote(duration ?? 0, settings.hot)}</span></p> : null
  if (home === 'recovery') return help ? <section className="surface atlas-panel"><h2>Восстановление</h2>{help}</section>
    : <PanelEmpty description="Напоминания о жидкости и электролитах отключены." to="/nutrition" action="Открыть питание" />
  if ((home === 'water' && !settings.water) || (home === 'calories' && !settings.calories)) {
    return <PanelEmpty description={home === 'water' ? 'Учёт воды отключён.' : 'Учёт калорий отключён.'}
      to="/nutrition" action="Открыть питание" />
  }
  if (home === 'calories' && !calories) {
    return <PanelEmpty description="За сегодня пока нет записей о питании." to="/nutrition" action="Внести итоги" />
  }
  if (home === 'water' && size === 'S') return <section className="surface atlas-panel intake-card" aria-label="Чистая вода">
    <h2>Чистая вода</h2>
    <strong className="widget-metric">{fmt.format(water / 1000)} л</strong>
    <progress className="guide-progress" value={percent} max={100} aria-label="Записано от ориентира по воде" />
  </section>
  const waterCard = (!home || home === 'water') && settings.water && <section className="surface atlas-panel intake-card intake-water" aria-label="Чистая вода">
    <h2><Droplets size={19} aria-hidden="true" /> Чистая вода</h2>
    <div className="water-readout">
      <button type="button" className="water-glass" aria-label="Добавить воду вручную"
        aria-description={'Записано ' + percent + '% от ориентира'} aria-haspopup="dialog" title="Добавить воду вручную"
        disabled={disabled} onClick={() => openWaterEditor()}
        style={{ '--water-level': percent + '%' } as CSSProperties}><span>{percent}%</span></button>
      <p className="intake-value">{fmt.format(water / 1000)} <small>/ {fmt.format(waterTarget / 1000)} л</small></p>
    </div>
    <div className="water-portions" role="group" aria-label="Быстро добавить воду">{[250, 500].map((ml) => <button key={ml}
      className="data-button" type="button" disabled={disabled} onClick={() => recordWater(ml)}>+{ml} мл</button>)}</div>
    <p className="data-description">Личный ориентир по чистой воде. Общая вода из еды и напитков показана в расчётах питания.</p>
    {home === 'water' && size === 'L' && <Link className="return-link" to="/nutrition">Питание за день</Link>}
  </section>
  const selectedWaterEntries = settings.water && waterEntries.length > 0 && <section className="water-day-records" aria-label="Порции за выбранную дату">
      {lastPortion && <div className="water-correction" role="group" aria-label="Последняя порция">
        <button type="button" className="data-button" disabled={disabled} onClick={() => void save(() => lastPortion.ml > 250 ?
          atlasRepository.saveWater({ ...lastPortion, ml: lastPortion.ml - 250 }) : atlasRepository.deleteWater(lastPortion.id))}>−{Math.min(250, lastPortion.ml)} мл</button>
        <button type="button" className="data-button water-undo" aria-label="Отменить последнюю порцию" title="Отменить последнюю порцию"
          disabled={disabled} onClick={() => void save(() => atlasRepository.deleteWater(lastPortion.id), () => setPortion(undefined))}>↶</button>
      </div>}
      <div className="water-entries-list">{waterEntries.map((entry) => <div className="log-row" key={entry.id}>
        <strong>{fmt.format(entry.ml)} мл</strong>
        <div className="data-actions">
          <button className="data-button" type="button" disabled={disabled} onClick={() => openWaterEditor(entry)}>Изменить</button>
          <button className="data-button" type="button" disabled={disabled} onClick={() => setRemove({ kind: 'water', id: entry.id })}>Удалить</button>
        </div></div>)}</div>
    </section>
  function write(next: CaloriesEntry | undefined) {
    void save(() => atlasRepository.replaceIntake(date, calories, next), () => {
      setUndo({ date, before: calories, after: next })
      setIntakeDirty(false)
      setEditing(false)
    })
  }
  function correct(key: IntakeKey, value?: number) {
    const next = { ...calories, date, complete: calories?.complete ?? false }
    if (value === undefined) delete next[key]
    else next[key] = value
    write(intakeKeys.some(k => next[k] !== undefined) ? next : undefined)
  }
  const calculated = calories && macroEnergy(calories)
  const calorieCard = (!home || home === 'calories') && settings.calories && <section className="surface atlas-panel intake-card" aria-label="Записанные калории">
    <header className="intake-title"><h2><Flame size={19} /> Питание за день</h2>{!home && <button type="button" className="data-button" aria-expanded={editing} onClick={()=>setEditing(!editing)}>Внести итоги</button>}</header>
    {!editing && intakeKeys.map(key => {
      const total = calories?.[key], goal = key === 'kcal' ? target : macros?.[key], unit = key === 'kcal' ? 'ккал' : 'г'
      const step = key === 'kcal' ? 100 : 5
      return <div key={key} data-macro={key} className={'intake-metric'+(key==='kcal'?' intake-energy':'')}>
        {home ? <><span>{intakeNames[key]}</span><strong>{total===undefined?'—':fmt.format(total)} {unit}</strong></> :
          <StepCounter label={intakeNames[key]} value={total} unit={unit} min={0} max={key==='kcal'?30000:5000} decimals={key!=='kcal'} disabled={disabled}
            {...(goal!==undefined ? {note:'Ориентир · '+fmt.format(goal)+' '+unit} : {})}
            minus={total ? ()=>correct(key,Math.max(0,total-step)) : undefined}
            plus={()=>correct(key,Math.min(key==='kcal'?30000:5000,(total??0)+step))}
            exact={v=>correct(key,v)} />}
        {goal!==undefined && <progress className="guide-progress" aria-label={intakeNames[key]} max={goal} value={Math.min(total??0,goal)} />}
      </div>
    })}
    {target !== undefined && calories?.kcal !== undefined && <p>Отклонение от ориентира · {fmt.format(calories.kcal-target)} ккал</p>}
    {calories && <p>{calories.complete ? 'Дневной итог отмечен как завершённый' : 'Промежуточная запись'}</p>}
    {home ? <Link to="/nutrition">Открыть питание</Link> : <form className="atlas-form intake-totals" hidden={!editing} key={date + calAction + JSON.stringify(calories)} onChange={event => {
      if (!(event.target instanceof HTMLInputElement)) return
      const inputs = event.currentTarget.querySelectorAll('input')
      setIntakeDirty(Array.from(inputs).some(input => input.type === 'checkbox' ? input.checked !== input.defaultChecked :
        input.validity.badInput || input.value !== input.defaultValue))
    }} onSubmit={event => {
      event.preventDefault()
      const input = new FormData(event.currentTarget)
      const next: CaloriesEntry = { ...calories, date, complete: input.has('complete') }
      for (const k of intakeKeys) if (input.get(k) !== '') next[k] = Number(input.get(k)) + (calAction === 'add' ? calories?.[k] ?? 0 : 0)
      if (intakeKeys.some(k => next[k] !== undefined)) write(next)
    }}><fieldset disabled={disabled}><Field label="Операция"><Choices value={calAction} options={{set:'Установить общий итог',add:'Прибавить к записанному итогу'}}
      onChange={event => { setCalAction(event.currentTarget.value === 'add' ? 'add' : 'set'); setIntakeDirty(false) }} /></Field><div className="atlas-fields">
      {intakeKeys.map(k => <Field key={k} label={k === 'kcal' ? (calAction === 'set' ? 'Всего за день, ккал' : 'Добавить к итогу, ккал') : intakeNames[k] + ', г'}>
        <input type="number" name={k} min="0" step={k === 'kcal' ? 1 : 'any'} max={k === 'kcal' ? 30000 : 5000} defaultValue={calAction === 'set' ? calories?.[k] : undefined} /></Field>)}</div>
      {calories && <details className="intake-clear"><summary>Очистить показатель</summary>
        <div className="intake-clear-actions">{intakeKeys.filter(k=>calories[k]!==undefined).map(k=>
          <button type="button" key={k} className="data-button" onClick={()=>correct(k)}>{intakeNames[k]}</button>)}</div>
      </details>}
      <label className="progression-check"><input type="checkbox" name="complete" defaultChecked={calories?.complete} /> Учёт за день завершён</label>
      <button className="data-button data-button-accent">{calAction === 'set' ? 'Записать итог' : 'Прибавить'}</button>
      {calculated !== undefined && <div className="intake-calculated">
        <p>По БЖУ ≈ {calculated} ккал. Разница возможна из-за округления, клетчатки или других источников энергии.</p>
        <button type="button" className="data-button" onClick={() => correct('kcal',calculated)}>Использовать расчёт из БЖУ</button>
      </div>}
      {calories && <button className="data-button" type="button" onClick={() => setRemove({kind:'calories',id:date})}>Удалить дневную запись</button>}
    </fieldset></form>}
    {undo?.date === date && <button type="button" className="data-button" disabled={disabled} onClick={() => void save(() => atlasRepository.replaceIntake(date,undo.after,undo.before),() => setUndo(undefined))}>Отменить изменение</button>}
  </section>

  return <div className="intake-layout">
    {layout ? <PersonalizedCards layout={layout} cards={[
      { id: 'intake', title: 'Питание за день', content: calorieCard || null },
      { id: 'water', title: 'Чистая вода', content: waterCard || null },
      { id: 'week', title: 'План питания на неделю', sizes: ['S', 'M', 'L'], optional: true, content: week || null },
      { id: 'hydration', title: 'Вода и электролиты', optional: true, content: help },
      ...(extraCards ?? []),
    ]} /> : <>{calorieCard}{waterCard}{week}</>}
    {!home && <>
      {!layout && help}
      <details className="surface atlas-panel workout-disclosure intake-settings">
        <summary>Настройки учёта воды и калорий</summary>
        <label className="starter-check"><input type="checkbox" checked={settings.water} disabled={busy}
          onChange={(event) => update({ water: event.currentTarget.checked })} /> Учёт чистой воды</label>
        <label className="starter-check"><input type="checkbox" checked={settings.calories} disabled={busy}
          onChange={(event) => update({ calories: event.currentTarget.checked })} /> Учёт калорий</label>
        <label className="starter-check"><input type="checkbox" checked={settings.electrolytes} disabled={busy}
          onChange={(event) => update({ electrolytes: event.currentTarget.checked })} /> Напоминания о жидкости и электролитах</label>
        {settings.electrolytes && <label className="starter-check"><input type="checkbox" checked={settings.hot} disabled={busy}
          onChange={(event) => update({ hot: event.currentTarget.checked })} /> Жара или обильное потоотделение на тренировках</label>}
        {settings.water && <form className="atlas-form" onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          update({ waterRest: Number(form.get('rest')), waterTraining: Number(form.get('training')) })
        }}>
          <fieldset disabled={busy}>
            <div className="atlas-fields">
              <Field label="Ориентир в день отдыха, мл"><input name="rest" type="number" min={100} max={6000} required defaultValue={settings.waterRest} /></Field>
              <Field label="Ориентир в тренировочный день, мл"><input name="training" type="number" min={100} max={6000} required defaultValue={settings.waterTraining} /></Field>
            </div>
            <button className="data-button">Сохранить ориентиры</button>
          </fieldset>
        </form>}
      </details>
      {(settings.water && waterLog.length > 0 || settings.calories && caloriesLog.length > 0) && <details className="surface atlas-panel intake-settings">
        <summary>История питьевой воды и калорий</summary>
        {[...new Set([...(settings.water ? waterLog.map((entry) => entry.date) : []),
          ...(settings.calories ? caloriesLog.map((entry) => entry.date) : [])])].sort().reverse().map((day) => {
          const amount = settings.water ? waterLog.filter((entry) => entry.date === day).reduce((sum, entry) => sum + entry.ml, 0) : 0
          const energy = settings.calories ? caloriesLog.find((entry) => entry.date === day) : undefined
          return <Fragment key={day}>
            <p className="log-row"><Link className="return-link" to={'/nutrition?date=' + day}>{formatDay(day)}</Link>
              <span>{[amount ? fmt.format(amount) + ' мл' : '', energy ? intakeKeys.filter(k => energy[k] !== undefined).map(k => intakeNames[k] + ' ' + fmt.format(energy[k]!)).join(' · ') + (energy.complete ? '' : ' (часть дня)') : ''].filter(Boolean).join(' · ')}</span></p>
            {day === date && selectedWaterEntries}
          </Fragment>
        })}
      </details>}
    </>}
    {waterEditor && <ExerciseDialog title={waterEditor.id ? 'Изменить порцию' : 'Добавить воду'} compact
      onClose={() => { if (!busy) closeWaterEditor() }}>
      <form className="water-quantity-form" onSubmit={(event) => {
        event.preventDefault()
        const ml = Number(new FormData(event.currentTarget).get('ml'))
        if (!disabled) recordWater(ml, waterEditor.id, closeWaterEditor)
      }}>
        <Field label="Количество воды, мл"><input autoFocus type="number" inputMode="numeric" name="ml" min={1} max={10000} required
          defaultValue={waterEditor.ml} disabled={disabled}
          onChange={(event) => setWaterDirty(event.currentTarget.value !== waterEditor.ml || event.currentTarget.validity.badInput)} /></Field>
        {failure && <p role="alert" className="storage-error">{failure}</p>}
        <div className="atlas-split-actions">
          <button type="submit" className="data-button data-button-accent" disabled={disabled}>{waterEditor.id ? 'Сохранить' : 'Добавить'}</button>
          <button type="button" className="data-button" disabled={busy} onClick={closeWaterEditor}>Отмена</button>
        </div>
      </form>
    </ExerciseDialog>}
    {failure && !remove && !waterEditor && <p role="alert" className="storage-error">{failure}</p>}
    <ConfirmDialog open={!!remove} title="Удалить запись?" confirmLabel="Удалить" error={failure} danger busy={busy} onCancel={() => { setRemove(undefined); setFailure(undefined) }}
      onConfirm={() => {
        if (!remove) return
        void save(() => remove.kind === 'water' ? atlasRepository.deleteWater(remove.id) : atlasRepository.replaceIntake(date, calories), () => {
          if (remove.kind === 'calories') {
            setUndo({ date, before: calories, after: undefined })
            setIntakeDirty(false)
          }
          setRemove(undefined)
        })
      }}>
      <p>Дневные показатели будут пересчитаны.</p>
    </ConfirmDialog>
  </div>
}
