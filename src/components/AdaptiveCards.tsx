import { useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'

export function AdaptiveCards({ children, className = '' }: { children: ReactNode; className?: string }) {
  const container = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const element = container.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const grid = element
    const children = () => Array.from(grid.children) as HTMLElement[]
    const desktop = window.matchMedia('(min-width: 900px)')
    const compact = window.matchMedia('(min-width: 390px)')

    const previous = new Map<HTMLElement, { left: number; top: number }>()
    let frame = 0


    function arrange() {
      const items = children().filter(item => !item.hidden && item.getClientRects().length > 0)
      const widgetGrid = grid.classList.contains('widget-grid')
      const smallPair = !desktop.matches && widgetGrid && compact.matches &&
        items.some((item, i) => item.dataset.size === 'S' && items[i + 1]?.dataset.size === 'S')
      const dual = items.length > 1 && (desktop.matches || smallPair) &&
        !grid.parentElement?.hasAttribute('data-single-column')
      grid.dataset.dual = String(dual)
      const tracks = dual ? (desktop.matches && widgetGrid && grid.clientWidth >= 640 &&
        items.some(item => item.dataset.size === 'S') ? 4 : 2) : 1
      grid.style.setProperty('--widget-columns', String(tracks))
      const gap = parseFloat(getComputedStyle(grid).getPropertyValue('--panel-gap')) || 0
      type Placement = { item: HTMLElement; column: number; span: number; start: number; end: number }
      const placements: Placement[] = []
      let secondInPair = false
      for (const [i, item] of items.entries()) {
        const size = item.dataset.size
        const paired: boolean = smallPair && size === 'S' && (secondInPair || items[i + 1]?.dataset.size === 'S')
        secondInPair = paired && !secondInPair
        const span = !dual ? 1 : smallPair ? (paired ? 1 : tracks) : size === 'L' ? tracks :
          tracks === 4 && size !== 'S' ? 2 : 1
        item.dataset.wide = String(dual && span === tracks)
        if (!dual) {
          for (const key of ['--card-column', '--widget-track', '--card-row']) item.style.removeProperty(key)
          continue
        }
        // Measure at the target width before checking which open rectangle fits.
        item.style.setProperty('--widget-track', '1 / span ' + span)
        const height = item.getBoundingClientRect().height
        const lane = Number(item.dataset.column)
        const starts = Array.from({length: tracks - span + 1}, (_, index) => index).filter(column => column % span === 0).filter(column =>
          span === tracks || !desktop.matches || !lane ||
          (lane === 1 ? column + span <= tracks / 2 : column >= tracks / 2))
        let best = { column: starts[0] ?? 0, start: Infinity }
        for (const column of starts) {
          let start = 0
          const occupied = placements.filter(rect => rect.column < column + span && column < rect.column + rect.span)
            .sort((a, b) => a.start - b.start)
          for (const rect of occupied) {
            if (!lane && start + height + gap <= rect.start) break
            start = Math.max(start, rect.end + gap)
          }
          if (start < best.start) best = { column, start }
        }
        placements.push({ item, span, ...best, end: best.start + height })
        item.style.setProperty('--widget-track', (best.column + 1) + ' / span ' + span)
        item.style.setProperty('--card-column', span === tracks ? '1 / -1' : String(best.column < tracks / 2 ? 1 : 2))
      }
      const lines = [...new Set(placements.flatMap(({ start, end }) => [start, end]))].sort((a, b) => a - b)
      if (dual) {
        grid.style.setProperty('--card-row-gap', '0px')
        grid.style.setProperty('--card-tracks', lines.slice(1).map((line, i) => (line - lines[i]!) + 'px').join(' '))
        for (const { item, start, end } of placements) {
          item.style.setProperty('--card-row', (lines.indexOf(start) + 1) + ' / ' + (lines.indexOf(end) + 1))
        }
      } else {
        grid.style.removeProperty('--card-tracks')
        grid.style.removeProperty('--card-row-gap')
      }
      const animate = widgetGrid && grid.parentElement?.hasAttribute('data-editing') &&
        !window.matchMedia('(prefers-reduced-motion: reduce)').matches
      for (const item of items) {
        const old = previous.get(item)
        // Layout offsets are unaffected by scrolling and by the animation itself.
        const position = { left: item.offsetLeft, top: item.offsetTop }
        previous.set(item, position)
        if (animate && old && item.animate && item.dataset.dragging !== 'true' &&
          (Math.abs(old.left - position.left) > 1 || Math.abs(old.top - position.top) > 1)) {
          item.getAnimations().forEach(animation => animation.cancel())
          item.animate([{ transform: `translate(${old.left - position.left}px, ${old.top - position.top}px)` }, { transform: 'none' }],
            { duration: 160, easing: 'ease-out' })
        }
      }
      for (const item of previous.keys()) if (!items.includes(item)) previous.delete(item)
    }

    function schedule() {
      if (frame) return
      frame = requestAnimationFrame(() => { frame = 0; arrange() })
    }

    const sizes = new ResizeObserver(schedule)
    function observeCards() {
      sizes.disconnect()
      sizes.observe(grid)
      for (const item of children()) sizes.observe(item)
      schedule()
    }
    const changes = new MutationObserver(observeCards)
    changes.observe(grid, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'data-size', 'data-column'] })
    desktop.addEventListener('change', schedule)
    compact.addEventListener('change', schedule)
    observeCards()
    arrange()
    return () => {
      sizes.disconnect()
      changes.disconnect()
      desktop.removeEventListener('change', schedule)
      compact.removeEventListener('change', schedule)
      cancelAnimationFrame(frame)
    }
  }, [])

  return <div ref={container} className={`adaptive-cards ${className}`}>{children}</div>
}
