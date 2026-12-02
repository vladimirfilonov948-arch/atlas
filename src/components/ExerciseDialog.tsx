import { useId, useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'

export function ExerciseDialog({ title, scope, onClose, children, compact = false, plan = false }: {
  title: string; scope?: string; onClose: () => void; children: ReactNode; compact?: boolean; plan?: boolean
}) {
  const titleId = useId()
  const scopeId = useId()
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    const opener = document.activeElement
    dialog.showModal()
    return () => {
      dialog.close()
      queueMicrotask(() => {
        if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
      })
    }
  }, [])

  return <dialog className={`confirm-dialog exercise-dialog${compact ? ' exercise-dialog-compact' : ''}${plan ? ' plan-dialog' : ''}`}
    ref={ref} aria-labelledby={titleId} aria-describedby={scope ? scopeId : undefined}
    onCancel={(event) => {
      if (event.target !== event.currentTarget) return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }}>
    {plan ? <header className="atlas-balanced-heading"><h2 id={titleId}>{title}</h2>
      <button className="data-button" type="button" aria-label="Закрыть редактор занятия" onClick={onClose}>×</button>
    </header> : <h2 id={titleId}>{title}</h2>}
    {scope && <p id={scopeId} className="exercise-dialog-scope">{scope}</p>}
    {children}
  </dialog>
}
