import { useState } from 'react'
import type { ReactNode } from 'react'
import { Activity, Check, ChevronDown, ChevronUp, CircleAlert, GripHorizontal, Minus, Plus, Smile, Meh, Frown, X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { SessionExercise, SetDraft } from '../../domain/sessions'
import { techniques } from '../../domain/sessions'
import { trainingRoles } from '../../domain/programPresets'
import { weightLabel } from './sessionLabels'

export function WorkoutTool({ title, icon: Icon, className = '', initial = false, children }: {
  title: string; icon: LucideIcon; className?: string; initial?: boolean; children: ReactNode
}) {
  return <details className={'workout-tool ' + className} name="workout-tools" open={initial || undefined}
    onToggle={event => {
      const element = event.currentTarget
      if (element.open) requestAnimationFrame(() => {
        if (element.open && element.isConnected) element.scrollIntoView({ block: 'start' })
      })
    }}>
    <summary><Icon size={21} aria-hidden /><span>{title}</span><X size={20} aria-hidden /></summary>
    {children}
  </details>
}

export function SetDetails({ draft, goal, onChange, timed, maxLength = 2000 }: {
  draft: SetDraft; goal?: number | undefined; onChange: (patch: Partial<SetDraft>) => void; timed: boolean; maxLength?: number
}) {
  const moods = { good: Smile, fair: Meh, poor: Frown }
  const exact = Number(draft.rir) >= 5
  return <div className="set-quality">
    {!timed && <div>
      <div className="quality-label">Повторов в запасе <small>{goal === undefined ? 'RIR' : 'Цель · ' + goal}</small></div>
      <div className="reserve-choices" role="group" aria-label="Повторов в запасе">
        {['0','1','2','3','4'].map(n => <button key={n} type="button" aria-pressed={draft.rir === n}
          onClick={() => onChange({ rir: draft.rir === n ? '' : n })}>{n}</button>)}
        <select aria-label="RIR" value={exact ? draft.rir : ''} onChange={event => onChange({ rir: event.currentTarget.value })}>
          <option value="">5+</option>
          {[5,6,7,8,9,10,...(Number(draft.rir) > 10 ? [Number(draft.rir)] : [])].map(n => <option key={n}>{n}</option>)}
        </select>
      </div>
    </div>}
    <div>
      <div className="quality-label">Техника</div>
      <div className="technique-choices" role="group" aria-label="Техника">
        {(Object.keys(moods) as (keyof typeof moods)[]).map(key => {
          const Icon = moods[key]
          return <button key={key} type="button" data-quality={key} aria-label={techniques[key]}
            aria-pressed={draft.technique === key} onClick={() => onChange({ technique: draft.technique === key ? '' : key })}>
            <Icon size={28} aria-hidden />{key === 'fair' ? 'С ошибками' : techniques[key]}</button>
        })}
      </div>
    </div>
    <label className="tool-switch"><CircleAlert size={19} aria-hidden /> Боль или дискомфорт
      <input type="checkbox" checked={draft.pain} onChange={event => onChange({ pain: event.currentTarget.checked })} /></label>
    <textarea aria-label="Заметки" placeholder="Заметка к подходу" rows={2} maxLength={maxLength} value={draft.notes}
      onChange={event => onChange({ notes: event.currentTarget.value })} />
  </div>
}

export function SessionTime({ title, value, min, max, change, remove }: {
  title: string; value: number | undefined; min: number; max: number; change: (seconds: number) => void; remove?: (() => void) | undefined
}) {
  return <div className="tool-time">
    <span>{title}{remove && <button type="button" aria-label={'Убрать этап · ' + title} onClick={remove}><X size={16} /></button>}</span>
    <button type="button" aria-label={title + ' −30 с'} disabled={value === undefined || value <= min}
        onClick={() => change(Math.max(min, (value ?? 0) - 30))}><Minus size={17} /></button>
    <label><input aria-label={title + ', с'} type="number" inputMode="numeric" min={min} max={max} placeholder="Нет"
      key={String(value)} defaultValue={value} onBlur={event => {
        const input = event.currentTarget
        const n = input.valueAsNumber
        if (Number.isInteger(n) && n >= min && n <= max) { if (n !== value) change(n) }
        else input.value = value?.toString() ?? ''
      }} />{value !== undefined && <small aria-hidden>с</small>}</label>
    <button type="button" aria-label={title + ' +30 с'} disabled={value === max}
      onClick={() => change(Math.min(max, (value ?? 0) + 30))}><Plus size={17} /></button>
  </div>
}

export function ExerciseOrder({ exercises, current, onInspect, move, blocked }: {
  exercises: SessionExercise[]; current: SessionExercise | undefined; onInspect?: (id: string) => void
  move?: ((id: string, to: number) => void) | undefined; blocked?: boolean
}) {
  const [selected, select] = useState<string>()
  const [drag, setDrag] = useState<{id: string; to: number}>()
  return <ol className="exercise-route">{exercises.map((exercise, index) => {
    const work = exercise.sets.filter(row => row.kind === 'work')
    const done = exercise.sets.some(row => row.status === 'done') && exercise.sets.every(row => row.status !== 'pending')
    const active = exercise.id === current?.id && !done
    const target = (work.find(row => row.status === 'pending') ?? work[0])?.target
    const count = work.filter(row => row.status === 'done').length
    const details = [exercise.skipped ? 'Пропущено' : count + '/' + work.length + ' подх.',
      !exercise.skipped && !done && target?.weight !== undefined && target.weight.toLocaleString('ru') + ' ' + weightLabel(exercise.adjusted),
      !exercise.skipped && !done && target?.seconds !== undefined && target.seconds + ' с',
      exercise.role && trainingRoles[exercise.role]].filter(Boolean).join(' · ')
    const caption = <><b>{exercise.name}</b><small>{details}</small></>
    const expanded = selected === exercise.id
    return <li key={exercise.id} aria-current={active ? 'step' : undefined} data-done={done}
      data-drop={drag?.to === index && drag.id !== exercise.id ? (exercises.findIndex(e => e.id === drag.id) < index ? 'below' : 'above') : undefined}>
      <span className="route-point">{done ? <Check size={16} /> : active ? <Activity size={17} /> : index + 1}</span>
      {done && onInspect ? <button className="order-title" type="button" aria-label={exercise.name}
        onClick={() => onInspect(exercise.id)}>{caption}</button> : <span className="order-title">{caption}</span>}
      {move && exercises.length > 1 && <button className="route-grip" type="button" disabled={blocked}
        aria-label={'Переместить · ' + exercise.name} aria-expanded={expanded}
        onClick={event => { if (!event.detail) select(expanded ? undefined : exercise.id) }}
        onPointerDown={event => {
          if (event.button !== 0 || !event.isPrimary) return
          event.currentTarget.setPointerCapture(event.pointerId)
          setDrag({id:exercise.id,to:index})
        }}
        onPointerMove={event => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
          const list = event.currentTarget.closest('ol')!
          const to = Array.from(list.children).findIndex(node => {
            const box = node.getBoundingClientRect()
            return event.clientY >= box.top && event.clientY < box.bottom
          })
          if (to >= 0 && to !== drag?.to) setDrag({id:exercise.id,to})
        }}
        onPointerCancel={() => setDrag(undefined)}
        onPointerUp={event => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
          if (drag && drag.to !== index) { move(exercise.id, drag.to); select(undefined) }
          else select(expanded ? undefined : exercise.id)
          setDrag(undefined)
        }}><GripHorizontal size={22} aria-hidden /></button>}
      {move && expanded && <div className="route-move">
        <button type="button" aria-label={exercise.name + ' раньше'} disabled={blocked || index === 0}
          onClick={() => move(exercise.id, index - 1)}><ChevronUp size={18} />Раньше</button>
        <button type="button" aria-label={exercise.name + ' позже'} disabled={blocked || index === exercises.length - 1}
          onClick={() => move(exercise.id, index + 1)}><ChevronDown size={18} />Позже</button>
      </div>}
    </li>
  })}</ol>
}
