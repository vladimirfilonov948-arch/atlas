import { useEffect, useState } from 'react'
import { useBlocker } from 'react-router-dom'
import { ConfirmDialog } from '../components/ConfirmDialog'

export function useUnsavedChanges(dirty: boolean, busy = false) {
  const blocker = useBlocker(dirty || busy)
  const [pending, setPending] = useState<(() => void) | undefined>()
  useEffect(() => {
    if (!dirty && !busy) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, busy])

  function request(action: () => void) {
    if (busy) return
    if (dirty) setPending(() => action)
    else action()
  }

  const dialog = (
    <ConfirmDialog open={pending !== undefined || blocker.state === 'blocked'}
      title={dirty ? 'Уйти без сохранения?' : 'Покинуть редактор?'}
      confirmLabel={dirty ? 'Уйти без сохранения' : 'Продолжить'}
      busy={busy} error={undefined} danger={dirty}
      onCancel={() => {
        setPending(undefined)
        if (blocker.state === 'blocked') blocker.reset()
      }}
      onConfirm={() => {
        setPending(undefined)
        if (blocker.state === 'blocked') blocker.proceed()
        else pending?.()
      }}>
      <p>{dirty ? 'Есть несохранённые изменения. При выходе они будут потеряны.' : 'Подтвердите переход.'}</p>
    </ConfirmDialog>
  )
  return { request, dialog }
}
