import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'

export function HorizontalBrowse({ label, children, action, className = '' }: {
  label: string; children: ReactNode; action?: ReactNode; className?: string
}) {
  const track = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ before: false, after: false })
  useEffect(() => {
    const element = track.current
    if (!element) return
    const update = () => {
      const before = element.scrollLeft > 1
      const after = element.scrollWidth - element.clientWidth - element.scrollLeft > 1
      setEdges(current => current.before === before && current.after === after ? current : { before, after })
    }
    const observer = new ResizeObserver(update)
    observer.observe(element)
    element.addEventListener('scroll', update, { passive: true })
    update()
    return () => {
      observer.disconnect()
      element.removeEventListener('scroll', update)
    }
  }, [children])

  const move = (direction: 1 | -1) => {
    const element = track.current
    const item = element?.firstElementChild
    if (!element || !item) return
    const gap = Number.parseFloat(getComputedStyle(element).columnGap) || 0
    element.scrollBy({ left: direction * (item.getBoundingClientRect().width + gap),
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  }

  const canScroll = edges.before || edges.after
  return <div className={'horizontal-browse ' + className}>
    {(action || canScroll) && <div className="horizontal-browse-toolbar">
      {action}
      {canScroll && <div className="horizontal-browse-controls" role="group" aria-label={'Прокрутка · ' + label}>
        <button className="data-button" type="button" aria-label="Прокрутить влево" disabled={!edges.before} onClick={() => move(-1)}><ChevronLeft size={18} aria-hidden="true" /></button>
        <button className="data-button" type="button" aria-label="Прокрутить вправо" disabled={!edges.after} onClick={() => move(1)}><ChevronRight size={18} aria-hidden="true" /></button>
      </div>}
    </div>}
    <div className="horizontal-browse-track" role="region" aria-label={label} ref={track}
      tabIndex={canScroll ? 0 : undefined}>{children}</div>
  </div>
}
