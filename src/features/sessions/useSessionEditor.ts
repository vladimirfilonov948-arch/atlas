import type { MemoryChoice } from '../../domain/memory'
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
  const inheritance = useRef<MemoryChoice[]>([])

  async function flush() {
    if (writing.current || latest.current === saved.current) return
    writing.current = true
    setBusy(true)
    setError(undefined)
    try {
      while (latest.current !== saved.current) {
        const snapshot = latest.current
        const decisions = inheritance.current
        let result: WorkoutSession
        try {
          result = await atlasRepository.saveSession(snapshot, saved.current.revision, decisions, true)
        } catch (cause) {
          if (decisions.length && latest.current === snapshot) {
            inheritance.current = []
            latest.current = saved.current
            setSession(saved.current)
          }
          throw cause
        }
        inheritance.current = inheritance.current.filter(choice => !decisions.includes(choice))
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

  function change(update: (current: WorkoutSession) => WorkoutSession, choice?: MemoryChoice) {
    const next = update(latest.current)
    if (next === latest.current) return
    if (choice) inheritance.current = [...inheritance.current, choice]
    latest.current = next
    setSession(next)
    void flush()
  }

  return { session, committed, busy, error, dirty: session !== committed, change, retry: flush }
}
