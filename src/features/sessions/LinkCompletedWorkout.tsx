import { useState } from 'react'
import { atlasRepository } from '../../data/repository'
import { formatDay } from '../../domain/dates'
import { workoutDate, type WorkoutSession } from '../../domain/sessions'
import { useScheduleData } from '../calendar/PlannedWorkout'
import { Choices, Field, errorMessage } from '../formFields'

export function LinkCompletedWorkout({ session }: { session: WorkoutSession }) {
  const { data } = useScheduleData()
  const [selected, setSelected] = useState('')
  const [failure, setFailure] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const eligible = data?.planned.filter((plan) => plan.status === 'planned' &&
    plan.templateId === session.templateId && plan.date === workoutDate(session)) ?? []

  if (saved) return <p role="status">Тренировка учтена в расписании.</p>
  if (!eligible.length || data?.allPlans.some((plan) => plan.sessionId === session.id)) return null

  return <details>
    <summary>Связать с расписанием</summary>
    <form className="atlas-form" onSubmit={async (event) => {
      event.preventDefault()
      if (!selected || busy) return
      setBusy(true)
      setFailure(undefined)
      try {
        await atlasRepository.linkCompletedSession(session.id, selected)
        setSaved(true)
      } catch (cause) { setFailure(errorMessage(cause)) }
      finally { setBusy(false) }
    }}>
      <Field label="Запланированная тренировка"><Choices value={selected} onChange={(event) => setSelected(event.currentTarget.value)}
        options={{ '': 'Выберите занятие', ...Object.fromEntries(eligible.map((plan, i) => [
          plan.id, formatDay(plan.date) + ' · ' + (data?.cycles.find((cycle) => cycle.id === plan.cycleId)?.name ?? 'Календарь') + ' · ' + (i + 1),
        ])) }} /></Field>
      <button className="data-button" disabled={!selected || busy}>Учесть в расписании</button>
      {failure && <p className="storage-error" role="alert">{failure}</p>}
    </form>
  </details>
}
