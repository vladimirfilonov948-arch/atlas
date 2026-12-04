import { trainingRoles } from '../../domain/programPresets'
import { useCallback, useState } from 'react'
import { Link } from 'react-router-dom'
import { atlasRepository } from '../../data/repository'
import { formatDay } from '../../domain/dates'
import { baseLoad } from '../../domain/progression'
import type { MemoryCandidate, MemoryChoice, MemoryRequest, MemoryView } from '../../domain/memory'
import type { WorkoutTemplate } from '../../domain/workouts'
import { actualLabel } from '../sessions/sessionLabels'
import { loadLabel } from '../progression/LoadFields'
import { useStoredData } from '../useStoredData'
import { Choices, Field } from '../formFields'

export type MemoryPosition = MemoryRequest & { name: string; locked?: boolean }

export function templateMemoryPositions(templates: WorkoutTemplate[], names: Record<string, string> = {}) {
  return templates.flatMap(template => [...template.items, ...(template.pendingWeights ?? [])].map(item => ({
    key: JSON.stringify([template.id, item.id]), templateId: template.id, positionId: item.id, exerciseId: item.exerciseId,
    ...(item.role ? { role: item.role } : {}),
    name: names[item.exerciseId] ?? template.name, locked: !('order' in item),
    prescription: 'order' in item ? { ...item.prescription, baseWeight: 0 } : item.prescription,
  })))
}

const labelFor = (candidate: MemoryCandidate) => candidate.mode === 'continue' ? 'Продолжить прогрессию' : 'Адаптировать нагрузку'

function History({ view }: { view: MemoryView }) {
  if (!view.history.length && !view.decisions.length) return null
  return <details className="workout-disclosure">
    <summary>История упражнения</summary>
    {view.history.map(row => <div key={row.key} className="insight-exercise-log">
      <Link to={'/workouts/session/' + encodeURIComponent(row.sessionId)}>{formatDay(row.date)} · {row.program}</Link>
      {row.cycle && <p className="data-description">{row.cycle}</p>}
      <p>{row.sets.map(set => actualLabel(row.plan, set.actual)).join(' / ')}</p>
      {row.sets[0]?.provisional && <p className="data-description">Тренировка ещё идёт.</p>}
    </div>)}
    {view.decisions.map(row => <p key={row.id} className="data-description">
      {new Date(row.at).toLocaleDateString('ru-RU')} · {row.program} · {row.status}{row.load && ' · ' + loadLabel(row.load)}
    </p>)}
  </details>
}

function MemoryRow({ position, name, view, choice, select, apply }: {
  position: MemoryPosition; name: string; view: MemoryView; choice?: MemoryChoice | undefined
  select: (choice?: MemoryChoice) => void
  apply?: ((choice: MemoryChoice, candidate: MemoryCandidate) => void) | undefined
}) {
  const [picked, setPicked] = useState('')
  const [replace, setReplace] = useState(false)
  const [equipmentChecked, setEquipmentChecked] = useState(false)
  const candidate = view.candidates.find(row => row.id === (choice?.candidate ?? picked))
  const proposed = candidate && loadLabel(baseLoad(candidate.plan, candidate.reps), candidate.plan)
  const source = candidate && loadLabel(candidate.sourceLoad, candidate.sourcePlan)
  return <section className="workout-stage" aria-label={name}>
    <h3>{name}</h3>
    {view.candidates.length > 0 ? <Field label="Решение MEMORY">
      <Choices value={candidate?.id ?? ''} options={{ '': 'Задать вручную',
        ...Object.fromEntries(view.candidates.map(item => [item.id,
          labelFor(item) + (view.candidates.length > 1 ? ' · ' + item.program + ' · ' + formatDay(item.date) : '')])) }}
        onChange={event => { setPicked(event.currentTarget.value); select(); setReplace(false); setEquipmentChecked(false) }} />
    </Field> : <p className="data-description">{view.reason}</p>}
    {candidate && <div className="analytics-next-goal">
      <strong>{proposed} · {candidate.plan.workSets} подх.</strong>
      <p className="data-description">{candidate.program} · {formatDay(candidate.date)}{candidate.cycle && ' · ' + candidate.cycle}{candidate.sourceRole && ' · ' + trainingRoles[candidate.sourceRole]}</p>
      <p className="data-description">{candidate.reason}</p>
      {candidate.mode === 'adapt' && (source !== proposed || candidate.sourcePlan.workSets !== candidate.plan.workSets) &&
        <p className="data-description">Источник · {source} · {candidate.sourcePlan.workSets} подх.</p>}
      {position.locked && !choice && <label className="progression-check"><input type="checkbox" checked={replace}
        onChange={event => setReplace(event.currentTarget.checked)} /> Заменить параметры этой позиции</label>}
      {candidate.needsEquipmentCheck && !choice && <label className="progression-check"><input type="checkbox" checked={equipmentChecked}
        onChange={event => setEquipmentChecked(event.currentTarget.checked)} /> Оборудование и вариант упражнения совпадают</label>}
      {!choice && <button className="data-button" type="button" disabled={(position.locked && !replace) ||
        (candidate.needsEquipmentCheck && !equipmentChecked)} onClick={() => {
        const next: MemoryChoice = { request: position, candidate: candidate.id, signature: candidate.signature, ...(replace ? { replace: true } : {}), ...(equipmentChecked ? { equipmentChecked: true } : {}) }
        if (apply) apply(next, candidate)
        else select(next)
      }}>{apply ? 'Применить цель' : 'Включить в сохранение'}</button>}
      {choice && <p role="status" className="data-feedback">Выбрано для сохранения</p>}
    </div>}
    <History view={view} />
  </section>
}

function MemoryContents({ positions, choices, onChange, apply }: {
  positions: MemoryPosition[]; choices: MemoryChoice[]
  onChange: (choices: MemoryChoice[]) => void
  apply?: ((choice: MemoryChoice, candidate: MemoryCandidate) => void) | undefined
}) {
  const serialized = JSON.stringify(positions)
  const load = useCallback(() => atlasRepository.getExerciseMemory(JSON.parse(serialized) as MemoryPosition[]), [serialized])
  const { data, error } = useStoredData(load)
  const batch = !apply && positions.length > 1 ? data?.flatMap(({ request, view }) => {
    const position = positions.find(row => JSON.stringify(row) === JSON.stringify(request))
    const candidate = view.candidates.length === 1 && view.candidates[0]?.mode === 'continue' ? view.candidates[0] : undefined
    return position && !position.locked && candidate && !choices.some(choice => choice.request.key === position.key)
      ? [{ request: position, candidate: candidate.id, signature: candidate.signature }] : []
  }) : undefined
  return <>
    {!!batch?.length && <button className="data-button" type="button" onClick={() =>
      onChange([...choices, ...batch])}>Выбрать совместимые цели ({batch.length})</button>}
    {error && <p role="alert" className="storage-error">{error}</p>}
    {!data && !error && <p role="status" className="data-description">Загрузка истории…</p>}
    {data?.map(({ request, view, name }) => {
      const position = positions.find(row => row.key === request.key)
      if (!position || JSON.stringify(position) !== JSON.stringify(request)) return null
      const choice = choices.find(row => row.request.key === position.key)
      return <MemoryRow key={JSON.stringify(position)} position={position} name={name ?? position.name} view={view} choice={choice} apply={apply}
        select={choice => onChange([...choices.filter(row => row.request.key !== position.key), ...(choice ? [choice] : [])])} />
    })}
  </>
}

export function MemoryPanel({ positions, choices = [], onChange = () => {}, apply }: {
  positions: MemoryPosition[]; choices?: MemoryChoice[]
  onChange?: (choices: MemoryChoice[]) => void
  apply?: (choice: MemoryChoice, candidate: MemoryCandidate) => void
}) {
  const [open, setOpen] = useState(false)
  if (!positions.length) return null
  return <details className="workout-disclosure" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Память упражнения{positions.length > 1 ? ' и цели программы' : ''}{choices.length > 0 ? ' · ' + choices.length : ''}</summary>
    {(open || choices.length > 0) && <MemoryContents positions={positions} choices={choices} onChange={onChange} apply={apply}/>}
  </details>
}
