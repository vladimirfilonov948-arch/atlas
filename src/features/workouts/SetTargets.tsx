import { memo, useLayoutEffect, useId, useRef, useState } from 'react'
import { Check, Copy, RotateCcw } from 'lucide-react'
import type { WorkGoal } from '../../domain/workouts'

type Metric = 'weight' | 'reps' | 'seconds'
type Values = Partial<Record<Metric, string>>
type Props = {
  controlled?: {
    values: string[]
    onChange: (values: string[]) => void
    indices?: number[]
    labels?: string[]
  }
  focusMetric?: Metric | undefined
  start?: number
  count: number
  base: Values
  initial?: WorkGoal[] | undefined
  planned?: number[] | undefined
  separate?: boolean
  manual?: boolean
  unit?: string
  step?: number | undefined
  min?: number | undefined
  max?: number | undefined
}

const names = { weight: 'Вес', reps: 'Повторы', seconds: 'Время' }
const numeric = (text: string) => Number(text.replace(',', '.'))
const format = (text: string) => text.replace('.', ',')

export function ordinal(index: number) {
  return ['','X','XX','XXX','XL','L'][Math.floor(index / 10)]! +
    ['', 'I','II','III','IV','V','VI','VII','VIII','IX'][index % 10]
}

// Three cuts of the same stone. Keep the numbers as live text above the relief.
export const Marble = memo(function Marble({ index }: { index: number }) {
  const id = useId()
  const cut = [
    'M5 18 11 8 24 6 29 9 34 6 78 4 91 9 97 23 95 74 97 82 90 108 73 112 18 110 6 104 3 81 6 74Z',
    'M4 23 9 10 18 5 64 4 72 6 77 5 90 8 96 16 94 52 97 58 94 102 83 110 42 111 36 109 30 112 12 109 5 98Z',
    'M4 17 14 6 52 7 58 4 88 7 96 18 94 30 97 36 95 94 92 105 85 111 67 109 59 112 14 110 5 100 6 59 3 54Z',
  ][index % 3]
  return <svg className="marble" viewBox="0 0 100 116" preserveAspectRatio="none" aria-hidden>
    <defs>
      <linearGradient id={id+'tone'} x2=".6" y2="1">
        <stop stopColor="#fff8e9"/><stop offset=".48" stopColor="#efdec6"/><stop offset="1" stopColor="#c6a889"/>
      </linearGradient>
      <clipPath id={id+'cut'}><path d={cut}/></clipPath>
      <filter id={id+'grain'}><feTurbulence type="fractalNoise" baseFrequency=".48" numOctaves="3" seed={index%3+1} stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/></filter>
    </defs>
    <g clipPath={'url(#'+id+'cut)'}>
      <rect width="100" height="116" fill="#94735f"/>
      <path d="M0 0H100L90 16 70 13 16 17 0 30Z" fill="#fff5df"/>
      <path d="M0 0 13 15 11 93 0 108Z" fill="#e0c3a2"/>
      <path d="M96 0 100 36 91 72 86 43Z" fill="#bea184"/>
      <path d="M0 102 20 96 77 97 94 108 64 103 58 115 24 109Z" fill="#b0937e"/>
      <path d="M11 20 18 13 82 12 90 17 88 93 82 102 22 101 11 96 9 62Z" fill={'url(#'+id+'tone)'} stroke="#fff1d2" strokeWidth=".8"/>
      <g transform={index%2 ? 'translate(100 0) scale(-1 1)' : ''} fill="none" stroke="#997a69" opacity=".46">
        <path d="M4 78 18 86 24 87 30 92 40 95 48 110M24 87 27 91 36 96M62 0 69 20 79 25 84 34 106 40M79 25 87 24 98 29"/>
        <path d="M1 22 15 34 21 41 37 52 65 65 76 74 104 84M18 88 48 100 67 121" opacity=".3" strokeWidth="2"/>
      </g>
      <path d="M5 104 21 91 17 101 27 107 14 109M78 11 89 17 95 31 91 2" fill="#fff6df" opacity=".65"/>
      <rect width="100" height="116" filter={'url(#'+id+'grain)'} opacity=".34" style={{ mixBlendMode:'multiply' }}/>
    </g>
  </svg>
})

export function SetTargets({ controlled, focusMetric, start = 0, count, base, initial, planned, separate, manual, unit, step, min, max }: Props) {
  const [changes, setChanges] = useState<Record<number, Values>>({})
  const [selected, setSelected] = useState(start)
  const [copied, setCopied] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  const active = Math.min(selected, count - 1)
  useLayoutEffect(() => {
    const track = strip.current
    const stone = track?.children[active] as HTMLElement | undefined
    if (track && stone && track.scrollWidth > track.clientWidth) {
      track.scrollLeft = stone.offsetLeft - (track.clientWidth - stone.offsetWidth) / 2
    }
  }, [active, count])
  const columns = (Object.keys(base) as Metric[]).filter(key => base[key] !== undefined)
  const main = columns[0]!
  const rows = Array.from({ length: count }, (_, i) => i)
  function original(i: number, key: Metric) {
    return key === 'reps' && separate ? planned?.[i] : initial?.[i]?.[key]
  }
  function value(i: number, key: Metric) {
    if (controlled) return controlled.values[i] ?? ''
    const changedBase = !manual && key !== 'reps' && initial && Number(base[key]) !== original(0, key)
    const inherited = changedBase ? base[key] : original(i, key) ?? base[key]
    if (key === 'reps' && !manual && inherited !== undefined && min && max && min <= max) {
      return changes[i]?.[key] ?? String(Math.max(min, Math.min(max, Number(inherited))))
    }
    return changes[i]?.[key] ?? inherited?.toString() ?? ''
  }
  const originalValues = useRef(controlled?.values)
  const issueId = useId()
  function update(next: Record<number, Values>, copy = false) {
    controlled?.onChange(rows.map(i => next[i]?.[main] ?? originalValues.current?.[i] ?? value(i,main)))
    setChanges(next)
    setCopied(copy)
    root.current?.querySelector('input[type=hidden]')?.dispatchEvent(new Event('input',{ bubbles:true }))
  }
  const fields = manual ? { weight:'progressWeight', reps:'progressReps', seconds:'progressSeconds' }
    : { weight:'workGoalWeights', reps:separate ? 'plannedReps' : 'workGoalReps', seconds:'workGoalSeconds' }
  function payload(key: Metric) {
    if (!manual && !rows.some(i => changes[i]?.[key] !== undefined)) {
      return (key === 'reps' && separate ? planned : initial?.map(goal => goal[key]))?.join('/') ?? ''
    }
    const all = rows.map(i => value(i,key))
    if (manual && all.every(v => v === all[0])) return all[0]
    return all.join('/')
  }
  const limits = {
    reps: [manual ? 1 : min ?? 1, manual ? 1000 : max ?? 1000, 1],
    weight: [0, 2000, step || 1],
    seconds: [1, 3600, step || 5],
  } as const
  const invalid = (i: number, key: Metric) => {
    const raw = value(i,key)
    const [low,high] = limits[key]
    return !(key === 'weight' ? /^\d+([.,]\d+)?$/ : /^\d+$/).test(raw) || numeric(raw) < low || numeric(raw) > high
  }
  const issue = rows.find(i => columns.some(key => (controlled || manual || changes[i]?.[key] !== undefined) && invalid(i,key)))
  const bad = issue === undefined ? undefined : columns.find(key => invalid(issue,key))
  const number = (i: number) => controlled?.indices?.[i] ?? i+1
  const title = columns.map(key => key === 'weight' ? unit : key === 'seconds' ? 'с' : 'повт.').join(' × ')
  const copyLabel = copied ? 'Применено ко всем' : 'Применить ко всем'
  return <div className="round-targets" ref={root}>
    {issue !== undefined && <input type="hidden" name="invalidSet" value={number(issue)} />}
    {!controlled && <>
      {!manual && initial && <input type="hidden" name="previousWorkGoals" value={JSON.stringify(initial)} />}
      {separate && <input type="hidden" name="initialPlannedReps" value={planned?.join('/') ?? ''} />}
      {columns.map(key => <input type="hidden" key={key} name={fields[key]} value={payload(key)} />)}
    </>}
    <div className="stone-hall">
      <div className="day-art" aria-hidden/>
      <div className="stone-title">
        <strong aria-live="polite">{copied ? copyLabel : title}</strong>
        {count > 1 && <button type="button" disabled={columns.some(key=>invalid(active,key))}
          aria-label={copyLabel} title={copyLabel} onClick={()=>{
            const chosen = Object.fromEntries(columns.map(key=>[key,value(active,key)]))
            update(Object.fromEntries(rows.map(i=>[i,chosen])),true)
          }}>{copied ? <Check size={19}/> : <Copy size={18}/>}</button>}
        <button type="button" aria-label="Сбросить" title="Сбросить" disabled={!Object.keys(changes).length}
          onClick={()=>update({})}><RotateCcw size={18}/></button>
      </div>
      <div ref={strip} className="stone-strip" role="group" aria-label="Цели по подходам">
        {rows.map(i => <div key={i} className="set-stone" data-active={active===i} data-dual={columns.length>1}
          onClick={event => {
            if (!(event.target instanceof HTMLInputElement)) event.currentTarget.querySelector('input')?.focus()
          }}>
          <Marble index={i}/>
          <em aria-hidden>{ordinal(number(i))}</em>
          {columns.map(key => {
            const [low,high,delta] = limits[key]
            const raw = value(i,key)
            const edit = (next: string) => update({ ...changes,[i]:{ ...changes[i],[key]:next } })
            return <input key={key} autoFocus={focusMetric===key && start===i} aria-label={controlled?.labels?.[i] ?? names[key]+' · подход '+number(i)}
              inputMode={key==='weight' ? 'decimal' : 'numeric'} autoComplete="off" min={low} max={high}
              value={format(raw)} maxLength={8} data-size={raw.length > 6 ? 'xs' : raw.length > 4 ? 's' : 'm'}
              aria-invalid={invalid(i,key)} aria-describedby={i===issue && key===bad ? issueId : undefined} placeholder="·"
              onFocus={event=>{ setSelected(i); setCopied(false); event.currentTarget.select() }}
              onChange={event=>edit(event.currentTarget.value)}
              onKeyDown={event=>{
                if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() }
                if (event.key==='ArrowUp' || event.key==='ArrowDown') {
                  event.preventDefault()
                  const change = event.key==='ArrowUp' ? delta : -delta
                  edit(String(Math.min(high,Math.max(low,Math.round(((numeric(raw) || 0)+change)*1000)/1000))))
                }
              }} />
          })}
        </div>)}
      </div>
    </div>
    {issue !== undefined && bad && <button type="button" className="set-error" id={issueId} aria-live="polite"
      onClick={()=>strip.current?.children[issue]?.querySelector<HTMLInputElement>('[aria-invalid=true]')?.focus()}>
      Подход {number(issue)} · {names[bad]} от {limits[bad][0]} до {limits[bad][1]}
    </button>}
  </div>
}
