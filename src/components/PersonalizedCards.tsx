import { GripVertical } from 'lucide-react'
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react'
import type { CardLayout, CardPosition, CardSize } from '../domain/cardLayouts'
import { AdaptiveCards } from './AdaptiveCards'
import type { LayoutController } from './useCardLayout'

const sizeContext = createContext<CardSize>('M')
export function useCardSize() { return useContext(sizeContext) }

export type Widget = {
  id: string
  title: string
  content: ReactNode
  defaultSize?: CardSize
  sizes?: readonly CardSize[]
  optional?: boolean
  visible?: boolean
  column?: 1 | 2
}

type Drop = { target?: string; after: boolean; column?: 1 | 2 }
type Gesture = {
  id: string; x: number; y: number; touchId: number | undefined; timer: number; held: boolean; dragging: boolean;
  slots: { id: string; top: number; center: number; bottom: number; left: number; right: number; column: 1 | 2 }[];
  drop: Drop | undefined; scrollStart: number
}

const sizeLabels = { S: 'Малый размер', M: 'Средний размер', L: 'Большой размер' }
const interactive = 'input, select, textarea, button, a, svg, label, [contenteditable], [role="slider"], [role="img"], [data-no-drag]'

export function PersonalizedCards({ cards, layout, className = '', columns = true, stackBeforeWideCard = false, alignedRows = false, wideFirstRow = false }: {
  cards: Widget[]; layout: LayoutController; className?: string; columns?: boolean; stackBeforeWideCard?: boolean; alignedRows?: boolean; wideFirstRow?: boolean
}) {
  const root = useRef<HTMLDivElement>(null)
  const gesture = useRef<Gesture | undefined>(undefined)
  const suppressClick = useRef(0)
  const restoreFocus = useRef<HTMLElement | null>(null)
  const [menu, setMenu] = useState<string>()
  const [moving, setMoving] = useState<string>()
  const [preview, setPreview] = useState<{ position: Drop; order: CardLayout }>()
  const [announcement, setAnnouncement] = useState('')
  const saved = layout.positions
  const lookup = new Map(cards.map(card => [card.id, card]))
  const stored = new Map(saved.map(position => [position.id, position]))
  const order = [...cards.map(({ id }) => stored.get(id) ?? { id }), ...saved.filter(position => !lookup.has(position.id))]
    .sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity))
  const show = (id: string) => {
    const card = lookup.get(id)
    return !!card && !(stored.get(id)?.hidden ?? (card.visible === false))
  }
  const visible = order.filter(position => show(position.id))
  const twoColumns = columns && layout.device === 'desktop'

  function change(id: string, patch: Partial<CardPosition>) {
    void layout.save(withLanes().map(position => position.id === id ? { ...position, ...patch } : position))
  }

  function withLanes() {
    // Preserve the current lanes of existing cards when the first explicit drop is made.
    return order.map(position => {
      const lane = gesture.current?.slots.find(slot => slot.id === position.id)?.column ??
        Number(root.current?.querySelector<HTMLElement>(`[data-widget="${position.id}"]`)?.style.getPropertyValue('--card-column'))
      return twoColumns && (lane === 1 || lane === 2) ? { ...position, column: position.column ?? lane } : position
    })
  }

  function arrange(id: string, drop: Drop): CardLayout {
    const current = withLanes()
    const source = current.find(position => position.id === id)
    if (!source) return order
    const rest = current.filter(position => position.id !== id)
    const index = drop.target ? rest.findIndex(position => position.id === drop.target) : -1
    rest.splice(index < 0 ? rest.length : index + Number(drop.after), 0,
      { ...source, ...(drop.column ? { column: drop.column } : {}) })
    return rest.map((position, rank) => ({ ...position, rank }))
  }

  function commit(id: string, drop: Drop) {
    restoreFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    void layout.save(arrange(id, drop)).then(saved => {
      if (saved) setAnnouncement(`${lookup.get(id)?.title} · положение изменено`)
    })
  }

  function step(id: string, delta: number) {
    const index = visible.findIndex(position => position.id === id)
    const other = visible[index + delta]
    if (other) {
      const target = root.current?.querySelector<HTMLElement>(`[data-widget="${other.id}"]`)
      const lane = Number(target?.style.getPropertyValue('--card-column'))
      commit(id, { target: other.id, after: delta > 0, ...(twoColumns && (lane === 1 || lane === 2) ? { column: lane } : {}) })
    }
  }

  useLayoutEffect(() => {
    if (layout.busy || !restoreFocus.current) return
    if (restoreFocus.current.isConnected && document.activeElement === document.body) restoreFocus.current.focus({ preventScroll: true })
    restoreFocus.current = null
  }, [saved, layout.busy])

  const latest = useRef({ commit })
  latest.current = { commit }
  useEffect(() => {
    const node = root.current
    if (!node || !layout.editing) {
      setMenu(undefined)
      setMoving(undefined)
      setPreview(undefined)
      return
    }

    let scrollFrame = 0
    let pointer: { x: number; y: number } | undefined
    function scrollWhileDragging() {
      scrollFrame = 0
      if (!pointer || !gesture.current?.dragging) return
      const edge = 80
      const available = window.innerHeight - edge
      const speed = pointer.y < edge ? -8 : pointer.y > available ? 8 : 0
      if (speed) {
        const before = window.scrollY
        window.scrollBy({ top: speed, behavior: 'instant' })
        if (window.scrollY !== before) move(pointer.x, pointer.y)
      }
      if (!scrollFrame) scrollFrame = requestAnimationFrame(scrollWhileDragging)
    }

    function start(target: EventTarget | null, x: number, y: number, touchId?: number) {
      if (gesture.current || !(target instanceof Element)) return
      suppressClick.current = 0
      if (target.closest(interactive) && !target.closest('[data-widget-grip]')) return
      const element = target.closest<HTMLElement>('[data-widget]')
      if (!element || !element.dataset.widget) return
      const id = element.dataset.widget
      const timer = window.setTimeout(() => {
        if (!gesture.current) return
        gesture.current.held = true
        setMenu(id)
        suppressClick.current = performance.now() + 500
      }, 400)
      gesture.current = { id, x, y, timer, held: false, dragging: false, touchId, slots: [], drop: undefined, scrollStart: window.scrollY }
    }

    function finish(apply: boolean) {
      const drag = gesture.current
      if (!drag) return
      clearTimeout(drag.timer)
      cancelAnimationFrame(scrollFrame)
      scrollFrame = 0
      pointer = undefined
      if (drag.dragging || drag.held) suppressClick.current = performance.now() + 350
      if (apply && drag.drop) latest.current.commit(drag.id, drag.drop)
      gesture.current = undefined
      setMoving(undefined)
      setPreview(undefined)
      if (!apply) setMenu(undefined)
    }

    function move(x: number, y: number) {
      const drag = gesture.current
      if (!drag || (!drag.dragging && Math.hypot(x - drag.x, y - drag.y) < 8)) return false
      if (drag.touchId !== undefined && !drag.held) { finish(false); return false }
      const grid = node?.querySelector('.adaptive-cards')
      if (!grid) return false
      if (!drag.dragging) {
        clearTimeout(drag.timer)
        drag.dragging = true
        if (drag.touchId === undefined) window.getSelection()?.removeAllRanges()
        drag.scrollStart = window.scrollY
        drag.slots = Array.from(grid.querySelectorAll<HTMLElement>(':scope > [data-widget]:not([hidden])'), item => {
          const rect = item.getBoundingClientRect()
          return { id: item.dataset.widget!, top: rect.top, bottom: rect.bottom, center: rect.top + rect.height / 2, left: rect.left, right: rect.right,
            column: item.style.getPropertyValue('--card-column') === '2' ? 2 as const : 1 as const }
        })
        setMenu(undefined)
        setMoving(drag.id)
      }
      pointer = { x, y }
      if (!scrollFrame) scrollFrame = requestAnimationFrame(scrollWhileDragging)
      const bounds = grid.getBoundingClientRect()
      if (x < bounds.left || x > bounds.right || y < bounds.top - 28 || y > bounds.bottom + 28) {
        drag.drop = undefined
        setPreview(undefined)
        return true
      }
      const column = twoColumns ? (x < bounds.left + bounds.width / 2 ? 1 : 2) : undefined
      const actualY = y + window.scrollY - drag.scrollStart
      const origin = drag.slots.find(slot => slot.id === drag.id)
      let drop: Drop | undefined
      if (origin && (!column || column === origin.column) && x >= origin.left && x <= origin.right && actualY >= origin.top && actualY <= origin.bottom) {
        drop = undefined
      } else {
        const targets = drag.slots.filter(slot => slot.id !== drag.id && (!column || slot.column === column))
        const hit = targets.find(slot => x >= slot.left && x <= slot.right && actualY >= slot.top && actualY <= slot.bottom)
        const before = targets.find(slot => actualY < slot.center)
        const target = hit ?? before ?? targets.at(-1)
        drop = { ...(target ? { target: target.id } : {}), after: hit ? actualY >= hit.center : !before, ...(column ? { column } : {}) }
      }
      if (JSON.stringify(drag.drop) !== JSON.stringify(drop)) {
        drag.drop = drop
        setPreview(drop ? { position: drop, order: latestArrange.current(drag.id, drop) } : undefined)
      }
      return true
    }

    const pointerDown = (event: PointerEvent) => { if (event.pointerType !== 'touch' && event.button === 0) start(event.target, event.clientX, event.clientY) }
    const pointerMove = (event: PointerEvent) => { if (event.pointerType !== 'touch' && move(event.clientX, event.clientY) && event.cancelable) event.preventDefault() }
    const pointerUp = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') {
        finish(true)
      }
    }
    const touchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) { finish(false); return }
      const touch = event.changedTouches[0]
      if (touch) start(event.target, touch.clientX, touch.clientY, touch.identifier)
    }
    const findTouch = (event: TouchEvent) => Array.from(event.changedTouches).find(touch => touch.identifier === gesture.current?.touchId)
    const touchMove = (event: TouchEvent) => {
      const touch = findTouch(event)
      if (touch && move(touch.clientX, touch.clientY) && event.cancelable) event.preventDefault()
    }
    const touchEnd = (event: TouchEvent) => {
      const touch = findTouch(event)
      if (!touch) return
      if (gesture.current?.held && event.cancelable) event.preventDefault()
      finish(true)
    }
    const cancel = () => finish(false)
    const pointerCancel = (event: PointerEvent) => { if (event.pointerType !== 'touch') cancel() }
    const keyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (gesture.current) cancel()
        else {
          const menu = node?.querySelector('.widget-menu')
          if (menu?.contains(document.activeElement)) menu.parentElement?.querySelector('button')?.focus()
          setMenu(undefined)
        }
      }
    }
    const context = (event: Event) => { if (gesture.current) event.preventDefault() }
    node.addEventListener('pointerdown', pointerDown)
    node.addEventListener('touchstart', touchStart, { passive: true })
    node.addEventListener('contextmenu', context)
    window.addEventListener('pointermove', pointerMove)
    window.addEventListener('pointerup', pointerUp)
    window.addEventListener('pointercancel', pointerCancel)
    window.addEventListener('touchmove', touchMove, { passive: false })
    window.addEventListener('touchend', touchEnd, { passive: false })
    window.addEventListener('touchcancel', cancel)
    window.addEventListener('keydown', keyDown)
    window.addEventListener('blur', cancel)
    return () => {
      cancelAnimationFrame(scrollFrame)
      if (gesture.current) clearTimeout(gesture.current.timer)
      gesture.current = undefined
      node.removeEventListener('pointerdown', pointerDown)
      node.removeEventListener('touchstart', touchStart)
      node.removeEventListener('contextmenu', context)
      window.removeEventListener('pointermove', pointerMove)
      window.removeEventListener('pointerup', pointerUp)
      window.removeEventListener('pointercancel', pointerCancel)
      window.removeEventListener('touchmove', touchMove)
      window.removeEventListener('touchend', touchEnd)
      window.removeEventListener('touchcancel', cancel)
      window.removeEventListener('keydown', keyDown)
      window.removeEventListener('blur', cancel)
    }
  }, [layout.editing, twoColumns])

  const latestArrange = useRef(arrange)
  latestArrange.current = arrange

  function cardClick(event: ReactMouseEvent<HTMLElement>, id: string) {
    if (performance.now() < suppressClick.current) {
      suppressClick.current = 0
      event.preventDefault()
      event.stopPropagation()
      return
    }
    const hit = event.target
    const summary = hit instanceof Element ? hit.closest('summary') : null
    if (summary?.parentElement?.parentElement?.classList.contains('widget-content') && !hitClosest(hit, 'a,button,input')) {
      const details = summary.parentElement as HTMLDetailsElement
      if (details.tagName === 'DETAILS') {
        layout.expand(id, !details.open)
      }
    }
  }

  function hitClosest(hit: EventTarget, selector: string) { return hit instanceof Element && hit.closest(selector) }

  const ordered = preview?.order ?? order
  return <div ref={root} className={`widget-layout ${className}`} data-editing={layout.editing || undefined} data-single-column={!columns || undefined}>
    {layout.editing && <div className="widget-tools data-actions" aria-label="Композиция страницы">
      <span>{layout.device === 'desktop' ? 'Компьютер' : 'Телефон'}</span>
      <button type="button" className="data-button" disabled={!layout.undo || layout.busy} onClick={() => void layout.save(layout.undo ?? [], 'undo')}>Отменить изменение</button>
      <button type="button" className="data-button" disabled={!saved.length || layout.busy} onClick={() => { setMenu(undefined); void layout.save([]) }}>Восстановить стандартную</button>
      {cards.filter(card => card.optional && !show(card.id)).map(card =>
        <button key={card.id} type="button" className="data-button" disabled={layout.busy} onClick={() => change(card.id, { hidden: false })}>Показать: {card.title}</button>)}
    </div>}
    {layout.error && <p role="alert" className="storage-error">{layout.error}</p>}
    <span className="sr-only" role="status">{announcement}</span>
    <AdaptiveCards className="widget-grid" stackBeforeWideCard={stackBeforeWideCard} alignedRows={alignedRows} wideFirstRow={wideFirstRow}>
      {ordered.map(position => {
        const card = lookup.get(position.id)
        if (!card) return null
        const sizes = card.sizes ?? ['M']
        const size = position.size && sizes.includes(position.size) ? position.size : card.defaultSize ?? (sizes.includes('M') ? 'M' : sizes[0]!)
        const index = visible.findIndex(item => item.id === card.id)
        const hidden = (card.optional && !show(card.id)) || card.content === null || card.content === undefined || card.content === false
        return <WidgetSlot key={card.id} card={card} size={size} open={stored.get(card.id)?.open} hidden={hidden}
          lane={twoColumns ? position.column ?? card.column : undefined} drag={moving === card.id}
          target={preview?.position.target === card.id} click={event => cardClick(event, card.id)}>
          {layout.editing && <div className="widget-editor">
            <button className="data-button widget-grip" type="button" data-widget-grip aria-label={`Настроить: ${card.title}`}
              aria-expanded={menu === card.id} disabled={layout.busy} onClick={() => setMenu(menu === card.id ? undefined : card.id)}>
              <GripVertical size={18} aria-hidden /><span>{card.title}</span>
            </button>
            {menu === card.id && <div className="widget-menu" role="group" aria-label={`Параметры: ${card.title}`}>
              {sizes.length > 1 && sizes.map(item => <button type="button" className="data-button" key={item}
                aria-label={sizeLabels[item]} aria-pressed={item === size} disabled={layout.busy} onClick={() => change(card.id, { size: item })}>{item}</button>)}
              <button type="button" className="data-button" aria-label="Переместить выше" disabled={index <= 0 || layout.busy} onClick={() => step(card.id, -1)}>↑</button>
              <button type="button" className="data-button" aria-label="Переместить ниже" disabled={index >= visible.length - 1 || layout.busy} onClick={() => step(card.id, 1)}>↓</button>
              {twoColumns && size !== 'L' && [1, 2].map(item => <button type="button" className="data-button" key={item}
                disabled={layout.busy} onClick={() => {
                  const anchor = [...visible].reverse().find(position => position.id !== card.id && root.current?.querySelector<HTMLElement>(`[data-widget="${position.id}"]`)?.style.getPropertyValue('--card-column') === String(item))
                  commit(card.id, { ...(anchor ? { target: anchor.id } : {}), column: item as 1 | 2, after: true })
                }}>{item === 1 ? 'Влево' : 'Вправо'}</button>)}
              {card.optional && <button type="button" className="data-button" disabled={layout.busy} onClick={() => { change(card.id, { hidden: true }); setMenu(undefined) }}>Скрыть</button>}
            </div>}
          </div>}
        </WidgetSlot>
      })}
    </AdaptiveCards>
  </div>
}

function WidgetSlot({ card, size, open, hidden, lane, drag, target, click, children }: {
  card: Widget; size: CardSize; open: boolean | undefined; hidden: boolean; lane: number | undefined;
  drag: boolean; target: boolean; click: (event: ReactMouseEvent<HTMLElement>) => void; children: ReactNode
}) {
  const content = useRef<HTMLDivElement>(null)
  const original = useRef<boolean | undefined>(undefined)
  const present = Boolean(card.content)
  useLayoutEffect(() => {
    const details = content.current?.firstElementChild
    if (!(details instanceof HTMLDetailsElement)) return
    original.current ??= details.open
    details.open = open ?? original.current
  }, [open, present])
  return <article data-widget={card.id} data-size={size} data-column={lane} data-dragging={drag || undefined}
    data-drop-target={target || undefined} className="widget-card" hidden={hidden} onClickCapture={click}>
    {children}
    <sizeContext.Provider value={size}><div className="widget-content" ref={content}>{card.content}</div></sizeContext.Provider>
  </article>
}
