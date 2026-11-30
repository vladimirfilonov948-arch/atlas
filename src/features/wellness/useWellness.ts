import { useEffect, useState } from 'react'
import { atlasRepository } from '../../data/repository'
import { errorMessage } from '../formFields'

export type WellnessData = Awaited<ReturnType<typeof atlasRepository.getWellness>>
export function useWellness() {
  const [state, setState] = useState<{ data?: WellnessData; error?: string }>({})
  useEffect(() => atlasRepository.watchWellness((data) => setState({ data }),
    (cause) => setState({ error: errorMessage(cause) })), [])
  return state
}
