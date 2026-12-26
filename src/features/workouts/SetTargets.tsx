import { useId, useRef, useState } from 'react'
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
  unify?: boolean
  manual?: boolean
  unit?: string
  step?: number | undefined
  min?: number | undefined
  max?: number | undefined
}

const names = { weight: 'Вес', reps: 'Повторы', seconds: 'Время' }
const numeric = (text: string) => Number(text.replace(',', '.'))
const format = (text: string) => text.replace('.', ',')

export function SetTargets({ controlled, focusMetric, start = 0, count, base, initial, planned, separate, manual, unify, unit, step, min, max }: Props) {
  const [changes, setChanges] = useState<Record<number, Values>>({})
  const [selected, setSelected] = useState(start)
  const [copied, setCopied] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  const active = Math.min(selected, count - 1)
  const columns = (Object.keys(base) as Metric[]).filter(key => base[key] !== undefined)
  const main = columns[0]!
  const [expanded, setExpanded] = useState(false)
  const shared = unify && !expanded && count > 1 && initial?.length &&
    initial.every(goal => columns.every(key => goal[key] === initial[0]?.[key]))
  const rows = Array.from({ length: shared ? 1 : count }, (_, i) => i)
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
  const copyLabel = copied ? 'Применено ко всем' : 'Применить ко всем'
  return <div className="round-targets" ref={root}>
    {issue !== undefined && <input type="hidden" name="invalidSet" value={number(issue)} />}
    {!controlled && <>
      {!manual && initial && <input type="hidden" name="previousWorkGoals" value={JSON.stringify(initial)} />}
      {separate && <input type="hidden" name="initialPlannedReps" value={planned?.join('/') ?? ''} />}
      {columns.map(key => <input type="hidden" key={key} name={fields[key]} value={payload(key)} />)}
    </>}
    <div className="target-grid" data-dual={columns.length>1} data-shared={!!shared}>
      <div className="target-actions">
        {shared ? <button type="button" onClick={() => {
          const first = Object.fromEntries(columns.map(key => [key, value(0, key)]))
          update(Object.fromEntries(Array.from({ length: count }, (_, i) => [i, first])))
          setExpanded(true)
        }}>По подходам</button> : count > 1 && <button type="button" disabled={columns.some(key=>invalid(active,key))}
          aria-label={copyLabel} title={copyLabel} onClick={()=>{
            const chosen = Object.fromEntries(columns.map(key=>[key,value(active,key)]))
            update(Object.fromEntries(rows.map(i=>[i,chosen])),true)
          }}>{copied ? <Check size={17}/> : <Copy size={17}/>}<span aria-live="polite">{copyLabel}</span></button>}
        <button type="button" aria-label="Сбросить" title="Сбросить" disabled={!Object.keys(changes).length}
          onClick={()=>update({})}><RotateCcw size={18}/></button>
      </div>
      <div className="target-line target-legend" aria-hidden>
        <span>№</span>{columns.map(key => <span key={key}>{key === 'weight' ? 'Вес, '+unit : key === 'seconds' ? 'Время, с' : names[key]}</span>)}
      </div>
      <div ref={strip} className="target-rows" role="group" aria-label="Цели по подходам">
        {rows.map(i => <div key={i} className="target-line" data-active={active===i}>
          <span aria-hidden>{number(i)}</span>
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
          {i > 0 && <button type="button" aria-label={'Скопировать предыдущий · подход '+number(i)}
            title="Как в предыдущем" disabled={columns.some(key => invalid(i-1,key))}
            onClick={()=>{
              setSelected(i)
              update({ ...changes,[i]:Object.fromEntries(columns.map(key=>[key,value(i-1,key)])) })
            }}><Copy size={16}/></button>}
        </div>)}
      </div>
    </div>
    {issue !== undefined && bad && <button type="button" className="set-error" id={issueId} aria-live="polite"
      onClick={()=>strip.current?.children[issue]?.querySelector<HTMLInputElement>('[aria-invalid=true]')?.focus()}>
      Подход {number(issue)} · {names[bad]} от {limits[bad][0]} до {limits[bad][1]}
    </button>}
  </div>
}
