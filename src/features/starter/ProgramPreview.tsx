import { useState } from 'react'
import { Dumbbell } from 'lucide-react'
import { equipmentNames } from '../../domain/workouts'
import type { prepareProgram } from '../../domain/starterPrograms'

export function ProgramPreview({ program, showHeading = true }: { program: ReturnType<typeof prepareProgram>; showHeading?: boolean }) {
  const [selected, setSelected] = useState(0)
  const day = program.days[selected] ?? program.days[0]
  return <div className="starter-preview">
    {showHeading && <div className="starter-preview-head"><h3>{program.name}</h3>
      <p>{program.focus} · {program.format}</p></div>}
    <div className="catalog-chips" role="group" aria-label="Тренировочные дни">{program.days.map(({ title }, index) =>
      <button type="button" key={title} aria-pressed={selected === index} onClick={() => setSelected(index)}>{title}</button>)}</div>
    <ol className="starter-exercise-list">
      {day?.rows.map(({ source, sets, min, max, rest, order }) => <li key={order}>
        <div><strong>{source.name}</strong>
          <span>{sets} × {min}–{max}{source.kind === 'timed' ? ' с' : ' повт.'} · отдых {rest} с</span>
          <small>{equipmentNames[source.equipment]}</small>
        </div><Dumbbell size={15} aria-hidden="true" />
      </li>)}
    </ol>
    {day?.cardio && <p className="data-description">{day.cardio.name} · 10 мин умеренной активности</p>}
    {program.noPull && <p className="data-description">В выбранных условиях не хватает оборудования для полноценной тяги.</p>}
    <p className="starter-inset"><strong>Рабочие веса подбираются индивидуально</strong><span>Выбери вес, с которым получается выполнить повторы с контролем и небольшим запасом.</span></p>
  </div>
}
