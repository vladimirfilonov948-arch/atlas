import { useEffect, useState } from 'react'
import { errorMessage } from './formFields'

export function useStoredData<T>(load: () => Promise<T>) {
  const [state, setState] = useState<{ data?: T; error?: string }>({})
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let active = true
    void load().then(
      (data) => { if (active) setState({ data }) },
      (cause: unknown) => { if (active) setState({ error: errorMessage(cause) }) },
    )
    return () => { active = false }
  }, [load, revision])
  function updateData(update: (current: T) => T) {
    setState((current) => current.data === undefined ? current : { data: update(current.data) })
  }
  return { ...state, updateData, reload: () => setRevision((value) => value + 1) }
}
