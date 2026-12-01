import { useEffect, useId, useRef } from 'react'
import type { ReactNode } from 'react'

interface ConfirmDialogProps {
  open: boolean
  title: string
  children: ReactNode
  confirmLabel: string
  busy: boolean
  danger: boolean
  error: string | undefined
  extraActions?: ReactNode
  compactNavigation?: boolean
  onCancel: () => void
  onConfirm: () => void
}

export function ConfirmDialog({
  open, title, children, confirmLabel, busy, danger, error, extraActions, compactNavigation = false, onCancel, onConfirm,
}: ConfirmDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const detailId = useId()

  useEffect(() => {
    const element = dialog.current
    if (!element) return
    if (open && !element.open) element.showModal()
    if (!open && element.open) element.close()
  }, [open])

  return (
    <dialog className="confirm-dialog confirm-notice" data-compact-navigation={compactNavigation || undefined} ref={dialog} aria-labelledby={titleId} aria-describedby={detailId}
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onCancel()
      }}>
      <h2 id={titleId}>{title}</h2>
      <div id={detailId}>{children}</div>
      {error && <p className="storage-error" role="alert">{error}</p>}
      <div className="dialog-actions">
        <button type="button" className="data-button" onClick={onCancel} disabled={busy}
          aria-label={compactNavigation ? 'Остаться (Отмена)' : undefined}>{compactNavigation ? 'Остаться' : 'Отмена'}</button>
        {extraActions}
        <button type="button" className={`data-button ${danger ? 'data-button-danger' : 'data-button-accent'}`}
          onClick={onConfirm} disabled={busy} aria-label={compactNavigation && !busy ? confirmLabel : undefined}>
          {busy ? 'Подождите…' : compactNavigation ? 'Уйти' : confirmLabel}</button>
      </div>
    </dialog>
  )
}
