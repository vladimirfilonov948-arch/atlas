import { useEffect, useState } from 'react'
import { atlasRepository } from '../../data/repository'
import { todayDate } from '../../domain/dates'
import { errorMessage } from '../formFields'

export function useNutrition() {
  const [state, setState] = useState<{ data?: Awaited<ReturnType<typeof atlasRepository.getNutritionData>>; error?: string }>({})
  const [revision, setRevision] = useState(0)
  const [today, setToday] = useState(todayDate)
  useEffect(() => atlasRepository.watchNutrition(
    (data) => setState({ data }),
    (cause) => setState({ error: errorMessage(cause) }),
  ), [revision])
  useEffect(() => {
    const update = () => setToday(todayDate())
    const timer = window.setInterval(update, 30_000)
    document.addEventListener('visibilitychange', update)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', update)
    }
  }, [])
  return { ...state, today, reload: () => setRevision((count) => count + 1) }
}
