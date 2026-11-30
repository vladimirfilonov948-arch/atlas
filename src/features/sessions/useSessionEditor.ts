import { useRef, useState } from 'react'
import { atlasRepository } from '../../data/repository'
import type { WorkoutSession } from '../../domain/sessions'
import { errorMessage } from '../formFields'

export function useSessionEditor(initial: WorkoutSession) {
  const [session, setSession] = useState(initial)
  const [committed, setCommitted] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const latest = useRef(initial)
  const saved = useRef(initial)
  const writing = useRef(false)

  async function flush() {
    if (writing.current || latest.current === saved.current) return
    writing.current = true
    setBusy(true)
    setError(undefined)
    try {
      while (latest.current !== saved.current) {
        const snapshot = latest.current
        const result = await atlasRepository.saveSession(snapshot, saved.current.revision)
        saved.current = result
        setCommitted(result)
        // Keep the user's edits made during the IndexedDB transaction.
        if (latest.current === snapshot) {
          latest.current = result
          setSession(result)
        }
      }
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      writing.current = false
      setBusy(false)
    }
  }

  function change(update: (current: WorkoutSession) => WorkoutSession) {
    const next = update(latest.current)
    if (next === latest.current) return
    latest.current = next
    setSession(next)
    void flush()
  }

  return { session, committed, busy, error, dirty: session !== committed, change, retry: flush }
}
