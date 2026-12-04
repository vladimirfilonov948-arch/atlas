import { useLayoutEffect, useRef, useState } from 'react'
import { dayNumber, dayString, formatDay } from '../../domain/dates'

export const insightNumber = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })
export const signedNumber = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2, signDisplay: 'exceptZero' })

export interface ChartPoint { date: string; value: number; note?: string; breakBefore?: boolean }
export interface ChartLine { name: string; tone: 'fact' | 'accent' | 'gold' | 'green' | 'muted'; points: ChartPoint[]; dashed?: boolean; interactive?: boolean }
export type ChartMarker = { date: string; end?: string; label: string }

export function InsightChart({ lines, label, compact = false, boundary, selectByDate = false, unit, markers = [], initialDate, onDateChange }: {
  lines: ChartLine[]; label: string; compact?: boolean; boundary?: string | undefined; selectByDate?: boolean; unit?: string
  markers?: ChartMarker[]; initialDate?: string; onDateChange?: (date: string) => void
}) {
  const [picked, setPicked] = useState<{ point: ChartPoint; name: string }>()
  const [pickedDate, setPickedDate] = useState(initialDate)
  const series = lines.filter((line) => line.points.length)
  const points = series.flatMap((line) => line.points)
  const container = useRef<HTMLDivElement>(null)
  const [plotWidth, setPlotWidth] = useState(550)
  const populated = points.length > 0
  useLayoutEffect(() => {
    const chart = container.current
    if (!chart || !populated || compact || typeof ResizeObserver === 'undefined') return
    const resize = () => {
      if (chart.clientWidth) setPlotWidth(Math.max(240, chart.clientWidth))
    }
    const observer = new ResizeObserver(resize)
    observer.observe(chart)
    resize()
    return () => observer.disconnect()
  }, [populated, compact])
  if (!points.length) return <p className="data-description">Пока нет данных для графика.</p>
  const lowDate = Math.min(...points.map(({ date }) => dayNumber(date)))
  const highDate = Math.max(...points.map(({ date }) => dayNumber(date)))
  const low = Math.min(...points.map(({ value }) => value))
  const high = Math.max(...points.map(({ value }) => value))
  const padding = Math.max(0.1, (high - low) * 0.08)
  const rawStep = (high - low + 2 * padding) / 4
  const magnitude = 10 ** Math.floor(Math.log10(rawStep))
  const interval = magnitude * ([1, 2, 2.5, 5, 10].find((step) => step * magnitude >= rawStep) ?? 10)
  const min = Math.floor((low - padding) / interval) * interval
  const max = Math.ceil((high + padding) / interval) * interval
  const levels = Math.round((max - min) / interval) + 1
  const left = compact ? 6 : 47
  const canvasWidth = compact ? 550 : plotWidth
  const right = canvasWidth - 12
  const top = 14
  const floor = compact ? 62 : 211
  const width = right - left
  const height = floor - top
  const x = (date: string) => left + width * (highDate === lowDate ? 0.5 : (dayNumber(date) - lowDate) / (highDate - lowDate))
  const y = (value: number) => top + height * (max - value) / (max - min)
  const ticks = highDate === lowDate ? [lowDate] : [...new Set(Array.from({ length: Math.min(4, highDate - lowDate + 1) }, (_, i) =>
    Math.round(lowDate + i * (highDate - lowDate) / Math.min(3, highDate - lowDate))))]
  const readingsByDate = new Map<string, { point: ChartPoint; name: string }[]>()
  if (!compact && selectByDate) {
    for (const line of series.filter(({ interactive }) => interactive)) for (const point of line.points) {
      const readings = readingsByDate.get(point.date) ?? []
      readings.push({ point, name: line.name })
      readingsByDate.set(point.date, readings)
    }
  }
  const dates = [...readingsByDate.keys()].sort()
  const activeDate = pickedDate && readingsByDate.has(pickedDate) ? pickedDate : ''
  const dateLabel = (date: string) => `${formatDay(date)} ${date.slice(0, 4)}`
  const dateReading = (date: string) => [dateLabel(date), ...readingsByDate.get(date)!.map(({ point, name }) =>
    `${name}: ${insightNumber.format(point.value)}${unit ? ' ' + unit : ''}${point.note ? ' · ' + point.note : ''}`)].join(' · ')
  const selectDate = (date: string) => { setPickedDate(date); onDateChange?.(date) }
  const visibleMarkers = markers.filter(marker => dayNumber(marker.date) <= highDate && dayNumber(marker.end ?? marker.date) >= lowDate)

  return <div ref={container} className="insight-chart" data-compact={compact}>
    <svg viewBox={`0 0 ${canvasWidth} ${floor + (compact ? 10 : 43)}`} role={compact ? 'img' : 'group'} aria-label={label}>
      {!compact && visibleMarkers.map(marker => {
        const from = Math.max(left, x(marker.date))
        const to = marker.end ? Math.min(right, x(marker.end)) : from
        return <g key={marker.date + marker.label}><title>{marker.label}</title>{marker.end
          ? <rect className="passport-deload" x={from} y={top} width={Math.max(3, to - from)} height={height} />
          : <line className="insight-boundary" x1={from} x2={from} y1={top} y2={floor} />}</g>
      })}
      {!compact && Array.from({ length: levels }, (_, i) => {
        const value = max - i * interval
        const level = y(value)
        return <g key={i}><line className="insight-gridline" x1={left} x2={right} y1={level} y2={level} />
          <text x={left - 8} y={level + 5} textAnchor="end">{insightNumber.format(value)}</text></g>
      })}
      {!compact && ticks.map((tick, index) => <text key={tick} x={x(dayString(tick))} y={floor + 26}
        textAnchor={index === 0 ? 'start' : index === ticks.length - 1 ? 'end' : 'middle'}>{formatDay(dayString(tick))}</text>)}
      {!compact && boundary && dayNumber(boundary) > lowDate && dayNumber(boundary) < highDate &&
        <line className="insight-boundary" x1={x(boundary)} x2={x(boundary)} y1={top} y2={floor} />}
      {series.map((line) => <g key={line.name} data-tone={line.tone}>
        <path d={line.points.map((point, index) => `${index === 0 || point.breakBefore ? 'M' : 'L'}${x(point.date)},${y(point.value)}`).join(' ')} fill="none"
          className="insight-path" data-dashed={!!line.dashed} />
        {line.points.map((point, index) => {
          if (line.points.length > 1 && (!line.interactive || compact)) return null
          const interactive = line.interactive && !selectByDate
          const isButton = interactive && !compact
          const choose = () => setPicked({ point, name: line.name })
          return <circle key={index} cx={x(point.date)} cy={y(point.value)} r={compact ? 4 : 5}
            className="insight-dot" role={isButton ? 'button' : undefined} tabIndex={isButton ? 0 : undefined}
            aria-hidden={selectByDate || undefined}
            aria-label={selectByDate ? undefined : `${line.name}, ${formatDay(point.date)}, ${insightNumber.format(point.value)}`}
            onClick={interactive ? choose : undefined} onKeyDown={(event) => {
              if (isButton && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); choose() }
            }} />
        })}
      </g>)}
      {dates.map((date, index) => {
        const center = x(date)
        const previous = dates[index - 1]
        const next = dates[index + 1]
        // Adjacent dates share the midpoint so their hit areas never overlap.
        const start = Math.max(0, center - 22, previous ? (center + x(previous)) / 2 : 0)
        const end = Math.min(canvasWidth, center + 22, next ? (center + x(next)) / 2 : canvasWidth)
        return <rect key={date} className="insight-date-target" x={start} y={top - 6} width={end - start} height={height + 12}
          fill="transparent" role="button" tabIndex={0} aria-label={dateReading(date)} onClick={() => selectDate(date)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectDate(date) }
          }} />
      })}
    </svg>
    {!compact && <div className="insight-legend">{series.map((line) =>
      <span key={line.name} data-tone={line.tone} data-dashed={!!line.dashed}>{line.name}</span>)}</div>}
    {dates.length > 0 && <>
      <label className="insight-date-picker"><span>Дата на графике</span>
        <select className="data-button" value={activeDate} onChange={(event) => selectDate(event.currentTarget.value)}>
          <option value="" disabled>Выберите дату</option>
          {[...dates].reverse().map((date) => <option key={date} value={date}>{dateLabel(date)}</option>)}
        </select>
      </label>
      <p className="insight-date-reading data-description" role="status">{activeDate && dateReading(activeDate)}</p>
    </>}
    {!compact && picked && points.includes(picked.point) && <p className="data-description" role="status">
      {formatDay(picked.point.date)} · {picked.name} · {insightNumber.format(picked.point.value)}{picked.point.note && ' · ' + picked.point.note}
    </p>}
  </div>
}
