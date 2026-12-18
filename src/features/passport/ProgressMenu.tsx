import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronDown, X } from 'lucide-react'
import './progress.css'

export function ProgressMenu({ title, label, children }: {
  title: string; label: string; children: (close: () => void) => ReactNode
}) {
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const close = () => {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }
  useEffect(() => {
    if (!open) return
    const outside = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open])
  return <div ref={root} className="progress-menu" onKeyDown={event => {
    if (event.key === 'Escape' && open) { event.preventDefault(); close() }
  }}>
    <button type="button" className="data-button" ref={trigger} aria-expanded={open} aria-haspopup="dialog"
      onClick={() => setOpen(!open)}>{label}<ChevronDown size={16} aria-hidden /></button>
    {open && <div role="dialog" aria-label={title} className="surface progress-dropdown" data-no-drag="">
      <div className="progress-row"><h2>{title}</h2><button type="button" onClick={close} aria-label="Закрыть" className="icon-button"><X size={18} /></button></div>
      {children(close)}
    </div>}
  </div>
}
