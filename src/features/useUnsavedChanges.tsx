import { useEffect, useState } from 'react'
import { useBlocker } from 'react-router-dom'
import { ConfirmDialog } from '../components/ConfirmDialog'

export type SaveBeforeLeave = () => Promise<boolean>

export function useUnsavedChanges(dirty: boolean, busy = false, save?: SaveBeforeLeave, allowSamePageReplace = false) {
  const [leaving, setLeaving] = useState(false)
  const [saveError, setSaveError] = useState(false)
  const blocker = useBlocker(({ currentLocation, nextLocation, historyAction }) =>
    (dirty || busy || leaving) && !(allowSamePageReplace && historyAction === 'REPLACE' && currentLocation.pathname === nextLocation.pathname))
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
    if (busy || leaving) return
    if (dirty) setPending(() => action)
    else action()
  }

  function continueNavigation() {
    setPending(undefined)
    setSaveError(false)
    if (blocker.state === 'blocked') blocker.proceed()
    else pending?.()
  }

  async function saveAndContinue() {
    if (!save || leaving || busy) return
    setLeaving(true)
    setSaveError(false)
    try {
      if (await save()) continueNavigation()
      else setSaveError(true)
    } catch {
      setSaveError(true)
    } finally { setLeaving(false) }
  }

  const compact = dirty && !!save
  const dialog = (
    <ConfirmDialog open={pending !== undefined || blocker.state === 'blocked'}
      title={dirty ? 'Уйти без сохранения?' : 'Покинуть редактор?'}
      compactNavigation={compact}
      confirmLabel={dirty ? 'Уйти без сохранения' : 'Продолжить'}
      busy={busy || leaving} error={saveError ? 'Сохранить не удалось. Вернись к форме и проверь введённые данные.' : undefined} danger={dirty}
      extraActions={dirty && save && <button className="data-button data-button-accent" type="button"
        disabled={busy || leaving} aria-label="Сохранить и уйти" onClick={() => void saveAndContinue()}>Сохранить</button>}
      onCancel={() => {
        setPending(undefined)
        setSaveError(false)
        if (blocker.state === 'blocked') blocker.reset()
      }}
      onConfirm={continueNavigation}>
      <p>{dirty ? (compact ? 'В форме есть несохранённые изменения.' : 'Есть несохранённые изменения. При выходе они будут потеряны.') : 'Подтвердите переход.'}</p>
    </ConfirmDialog>
  )
  return { request, dialog }
}
