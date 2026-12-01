import { useId, useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'

export function ExerciseDialog({ title, scope, onClose, children }: {
  title: string; scope: string; onClose: () => void; children: ReactNode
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

  return <dialog className="confirm-dialog exercise-dialog" ref={ref} aria-labelledby={titleId} aria-describedby={scopeId}
    onCancel={(event) => {
      if (event.target !== event.currentTarget) return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }}>
    <h2 id={titleId}>{title}</h2>
    <p id={scopeId} className="exercise-dialog-scope">{scope}</p>
    {children}
  </dialog>
}
