import { useEffect, useState } from 'react'
import { atlasRepository } from '../../data/repository'
import { defaultLibraryPreferences } from '../../domain/libraryPreferences'
import type { LibraryPreferences } from '../../domain/libraryPreferences'
import { errorMessage } from '../formFields'

export function useLibraryPreferences() {
  const [data, setData] = useState<LibraryPreferences>(defaultLibraryPreferences)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string>()
  const [revision, setRevision] = useState(0)
  useEffect(() => atlasRepository.watchLibraryPreferences((preferences) => { setData(preferences); setReady(true) }, (cause) => setError(errorMessage(cause))), [revision])
  return { data, setData, error, ready, refresh: () => setRevision((value) => value + 1) }
}
