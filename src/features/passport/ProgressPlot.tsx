import { useId, useLayoutEffect, useRef, useState } from 'react'
import { dayNumber, formatDay } from '../../domain/dates'
import type { ChartMarker } from '../insights/InsightChart'
import { lineSegments, number } from './progress'
import type { ProgressPoint } from './progress'

function scale(values: number[], bars: boolean) {
  const high = Math.max(...values)
  const low = bars ? 0 : Math.min(...values)
  const raw = (high - low || high * .2 || 1) / 4
  const factor = 10 ** Math.floor(Math.log10(raw))
  const step = Math.max(.001, factor * ([1, 2, 2.5, 5, 10].find(n => n * factor >= raw) ?? 10))
  const min = Math.max(0, Math.floor(low / step) - Number(high === low && !bars)) * step
  const max = Math.max(min + step, Math.ceil(high / step) * step + (high === low ? step : 0))
  const ticks = Array.from({ length: Math.round((max - min) / step) + 1 }, (_, i) => min + step * i)
  return { min, max, ticks }
}

function labels(points: ProgressPoint[], x: (i: number) => number, gap: number) {
  const indices = [0]
  const end = points.length - 1
  const fullYear = points[0]!.row.date.slice(0, 4) !== points[end]!.row.date.slice(0, 4)
  const last = x(end)
  for (let i = 1; i < end; i++) {
    if (x(i) - x(indices.at(-1)!) >= gap && last - x(i) >= gap && points[i]!.row.date !== points[end]!.row.date) indices.push(i)
  }
  if (end && points[0]!.row.date !== points[end]!.row.date) indices.push(end)
  return indices.map(i => {
    const date = points[i]!.row.date
    return { i, label: formatDay(date).replace('.', '') + (fullYear ? ' ’' + date.slice(2, 4) : '') }
  })
}

type PlotProps = {
  points: ProgressPoint[]; active: number; select: (i: number) => void; preview: (i: number | undefined) => void
  bars: boolean; unit: string; markers: ChartMarker[]
}

export function ProgressPlot({ points, active, select, preview, bars, unit, markers }: PlotProps) {
  const root = useRef<SVGSVGElement>(null)
  const gradient = useId()
  const [width, setWidth] = useState(320)
  const drag = useRef<{ x: number; y: number; moving: boolean } | null>(null)
  useLayoutEffect(() => {
    const element = root.current!
    const resize = () => { if (element.clientWidth) setWidth(element.clientWidth) }
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    resize()
    return () => observer.disconnect()
  }, [])
  const { min, max, ticks } = scale(points.flatMap(p => p.value ?? []), bars)
  const first = points[0]!.day
  const last = points.at(-1)!.day
  const pad = bars ? Math.max(12, Math.min(24, width / (points.length + 2) / 2)) : 12
  const left = Math.max(...ticks.map(tick => number.format(tick).length)) * 8 + 12 + pad
  const right = width - pad
  const top = 14
  const floor = Math.min(256, Math.max(160, width * .41))
  const y = (v: number) => top + (max - v) / (max - min) * (floor - top)
  const byDay = (day: number) => left + (right - left) * (first === last ? .5 : (day - first) / (last - first))
  const x = (index: number) => byDay(points[index]!.day)
  const start = (i: number) => i ? (x(i - 1) + x(i)) / 2 : left - pad
  const end = (i: number) => i + 1 < points.length ? start(i + 1) : width
  const segments = bars ? [] : lineSegments(points, x, y)
  const dense = (right - left) / points.length < 10
  const ticksX = labels(points, x, points[0]!.row.date.slice(0, 4) !== points.at(-1)!.row.date.slice(0, 4) ? 108 : 82)
  const at = (clientX: number) => {
    const position = clientX - root.current!.getBoundingClientRect().left
    const index = points.findIndex((_, i) => end(i) >= position)
    return index === -1 ? points.length - 1 : index
  }
  const spans = markers.filter(marker => points.length > 1 && dayNumber(marker.date) <= last &&
    dayNumber(marker.end ?? marker.date) + 1 >= first)
  return <div className="progress-plot">
    <svg role="group" aria-label="Фактические результаты упражнения" ref={root} viewBox={`0 0 ${width} ${floor + 32}`}
      onPointerDown={e => {
        if (e.button !== 0 || !e.isPrimary) return
        if (e.pointerType === 'mouse') e.preventDefault()
        drag.current = { x: e.clientX, y: e.clientY, moving: false }
      }}
      onPointerMove={e => {
        const d = drag.current
        if (!d || !e.isPrimary) return
        if (!d.moving) {
          const dx = Math.abs(e.clientX - d.x)
          if (dx < 6 || dx < Math.abs(e.clientY - d.y)) return
          d.moving = true
          e.currentTarget.setPointerCapture(e.pointerId)
        }
        preview(at(e.clientX))
      }}
      onPointerUp={e => {
        if (drag.current?.moving) select(at(e.clientX))
        drag.current = null
        preview(undefined)
      }}
      onPointerCancel={() => { drag.current = null; preview(undefined) }}
      onPointerLeave={() => { if (!drag.current?.moving) drag.current = null }}>
      <defs><linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
        <stop stopColor="var(--accent)" stopOpacity=".16" /><stop offset="1" stopColor="var(--accent)" stopOpacity=".015" />
      </linearGradient></defs>
      {spans.map(marker => {
        const a = Math.max(left, byDay(dayNumber(marker.date)))
        const b = marker.end ? Math.min(right, byDay(dayNumber(marker.end) + 1)) : a
        return <g key={marker.date + marker.label}><title>{marker.label}</title>{marker.end
          ? <rect className="passport-deload" x={a} y={top} width={Math.max(2, b - a)} height={floor - top} />
          : <line className="insight-boundary" x1={a} x2={a} y1={top} y2={floor} />}</g>
      })}
      {ticks.map(v => <g key={v}>
        <text x={left - pad - 8} y={y(v) + 4} textAnchor="end">{number.format(v)}</text>
        <line x1={left - pad} x2={width} y1={y(v)} y2={y(v)} stroke="var(--edge)" strokeDasharray={v === min ? undefined : '3 4'} />
      </g>)}
      {ticksX.map(({ i, label }, j) => {
        const only = ticksX.length === 1
        const first = !only && !j
        const last = !only && j === ticksX.length - 1
        return <text key={i} x={only ? (left + right) / 2 : first ? left - pad : last ? width : x(i)} y={floor + 23}
          textAnchor={first ? 'start' : last ? 'end' : 'middle'}>{label}</text>
      })}
      {segments.map((line, i) => line.length > 1 && <g key={i}>
        <polygon points={line[0]!.split(',')[0] + ',' + floor + ' ' + line.join(' ') + ' ' + line.at(-1)!.split(',')[0] + ',' + floor}
          fill={`url(#${gradient})`} />
        <polyline stroke="var(--accent)" strokeLinejoin="round" fill="none" strokeWidth={dense ? 1.6 : 2.8} points={line.join(' ')} />
      </g>)}
      {points.map(({ row, value }, i) => {
        if (value === undefined) return null
        const bar = Math.max(.5, Math.min(36, 1.3 * Math.min(x(i) - start(i), end(i) - x(i))))
        return bars ? <rect key={row.key} x={x(i) - bar / 2} y={y(value)} width={bar} height={Math.max(2, floor - y(value))}
          rx={Math.min(4, bar / 3)} fill="var(--accent)" opacity={i === active ? 1 : .45} /> :
          <circle key={row.key} cx={x(i)} cy={y(value)} r={dense ? 1.7 : 3.8} fill="var(--accent)" />
      })}
      <line x1={x(active)} x2={x(active)} y1={top} y2={floor} stroke="var(--accent)" strokeDasharray="3 3" opacity=".8" />
      {points[active]!.value !== undefined && <g transform={`translate(${x(active)} ${y(points[active]!.value!)})`}>
        <circle r="11" fill="var(--accent)" opacity=".15" />
        <circle r="7" stroke="var(--accent)" strokeWidth="2" fill="var(--panel)" />
        <circle r="4" fill="var(--accent)" />
      </g>}
      {points.map(({ row, value, label }, i) => <rect key={row.key} className="progress-hit" x={start(i)} width={end(i) - start(i)}
        y={top - 10} height={floor - top + 20} fill="transparent" role="button" tabIndex={active === i ? 0 : -1}
        aria-label={label + (value === undefined ? ', нет значения' : ', Факт: ' + number.format(value) + ' ' + unit)}
        aria-pressed={i === active} onClick={e => { if (e.detail > 0) e.currentTarget.blur(); select(i) }}
        onKeyDown={e => {
          const target = e.key === 'Home' ? 0 : e.key === 'End' ? points.length - 1 :
            e.key === 'ArrowLeft' ? Math.max(0, i - 1) : e.key === 'ArrowRight' ? Math.min(points.length - 1, i + 1) :
              e.key === 'Enter' || e.key === ' ' ? i : undefined
          if (target === undefined) return
          e.preventDefault()
          select(target)
          root.current?.querySelectorAll<SVGRectElement>('.progress-hit')[target]?.focus({ preventScroll: true })
        }} />)}
    </svg>
    {!!spans.length && <p className="data-description">{spans.some(m => m.end) && 'Затенены разгрузочные недели. '}
      {spans.some(m => !m.end) && 'Пунктир отмечает границы циклов.'}</p>}
  </div>
}
