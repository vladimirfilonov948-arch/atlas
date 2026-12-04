import { ContextHelp } from '../wellness/ContextHelp'
import type { MemoryChoice } from '../../domain/memory'
import { MemoryPanel, templateMemoryPositions } from '../memory/MemoryPanel'
import { catalogById } from '../../domain/exerciseCatalog'
import { HorizontalBrowse } from '../../components/HorizontalBrowse'
import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { atlasRepository } from '../../data/repository'
import { defaultAnswers, fullKit, prepareProgram, programs, requiresManual, starterTemplates } from '../../domain/starterPrograms'
import type { ProgramId, StartAnswers } from '../../domain/starterPrograms'
import { equipmentNames } from '../../domain/workouts'
import { errorMessage } from '../formFields'
import { useStoredData } from '../useStoredData'
import { ProgramPreview } from './ProgramPreview'

const load = () => atlasRepository.getStarterContext()
const kits = {
  none: 'Собственный вес', dumbbells: 'Гантели', band: 'Резинки', gym: 'Полный зал',
} as const

export function ProgramLibrary({ onCopied, onCreate }: { onCopied: () => void; onCreate: () => void }) {
  const [inheritance, setInheritance] = useState<MemoryChoice[]>([])
  const [selected, setSelected] = useState<ProgramId>()
  const [kit, setKit] = useState<keyof typeof kits>('none')
  const [practiced, setPracticed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<string>()
  const [failure, setFailure] = useState<string>()
  const lock = useRef(false)
  const { data } = useStoredData(load)
  const profile = data?.onboarding?.answers
  const guarded = !!(profile && requiresManual(profile)) || !!(data?.profile && data.profile.age < 18)
  function options(id: ProgramId, min: number): StartAnswers {
    const home = id === 'spartacus' || id === 'apollo'
    const equipment = home && kit !== 'gym' ? kit === 'none' ? [] : [kit] : fullKit
    return { ...defaultAnswers, equipment, experience: 'regular', basicSkill: practiced, venue: home && kit !== 'gym' ? 'home' : 'gym',
      frequency: min, minutes: 120 }
  }

  async function useProgram(id: ProgramId, frequency: number) {
    if (guarded || lock.current) return
    lock.current = true
    setSaving(true)
    setNotice(undefined)
    setFailure(undefined)
    try {
      await atlasRepository.applyStarter(id, options(id, frequency), true, false, selected === id ? inheritance : [])
      setNotice('Программа доступна в разделе «Программы».')
    } catch (cause) { setFailure(errorMessage(cause)) }
    finally { lock.current = false; setSaving(false) }
  }

  return <section className="starter-library" aria-label="Готовые программы">
    <header className="starter-library-head"><h2>Готовые программы</h2></header>
    {guarded && <p className="starter-inset">Тебе доступна ручная настройка. Обсуди подходящую нагрузку со специалистом.</p>}
    {notice && <p role="status" className="data-feedback">{notice} <button type="button" className="return-link" onClick={onCopied}>Открыть программы</button></p>}
    {failure && <p role="alert" className="storage-error">{failure}</p>}
    <HorizontalBrowse label="Каталог готовых программ" className="program-browse"
      action={<button type="button" className="data-button" aria-label="Создать свою программу" onClick={onCreate}>Создать программу</button>}>
      {programs.map((entry) => {
        const { id, min, max, name, level, description } = entry
        const source = prepareProgram(entry, options(id, min))
        const kitText = [...new Set(source.days.flatMap(({ rows, cardio }) => [...rows.map(({ source }) => source.equipment), ...(cardio ? [cardio.equipment] : [])]))]
          .filter((key) => key !== 'none').map((key) => equipmentNames[key]).join(', ') || 'Без оборудования'
        return <article className="surface atlas-panel starter-program" key={id} aria-label={name}>
          <div className="starter-program-heading">
            <p className="atlas-kicker">{entry.focus}</p>
            <div className="starter-program-name">
              <img src={import.meta.env.BASE_URL + 'atlas.svg'} alt="" width="32" height="32" />
              <h3>{name}</h3>
            </div>
            <small>{entry.format}</small>
          </div>
          <div className="starter-program-metrics">
            <span>{min === max ? min : min + '–' + max} в неделю</span><span>До {source.maxMinutes} мин</span>
          </div>
          <p className="starter-program-level data-description">{level}</p>
          <p>{description}</p>
          <p className="data-description">{kitText}</p>
          <div className="data-actions">
            <button type="button" className="data-button" aria-label="Посмотреть программу" aria-expanded={selected === id}
              onClick={() => { setInheritance([]); setSelected(selected === id ? undefined : id) }}>Подробнее</button>
            <button type="button" className="data-button data-button-accent" disabled={saving || guarded || !data}
              onClick={() => ['spartacus','apollo','hercules'].includes(id) && selected !== id ? setSelected(id) : void useProgram(id, min)}>Использовать</button>
          </div>
          {selected === id && <div className="starter-program-details">
            {(id === 'spartacus' || id === 'apollo') && <div className="catalog-chips starter-program-equipment" role="group" aria-label="Комплект оборудования">
              {Object.entries(kits).map(([key, label]) => <button type="button" key={key} aria-pressed={kit === key}
                onClick={() => { setInheritance([]); setKit(key as keyof typeof kits) }}>{label}</button>)}
            </div>}
            {id === 'hercules' && <label className="starter-check">
              <input type="checkbox" checked={practiced} onChange={(event) => { setInheritance([]); setPracticed(event.target.checked) }} />Освоена техника базовых упражнений
            </label>}
            <ProgramPreview program={source} showHeading={false} />
            {!source.reason && <MemoryPanel positions={templateMemoryPositions(starterTemplates(id, options(id, min)),
              Object.fromEntries([...catalogById].map(([key, item]) => [key, item.name])))}
              choices={inheritance} onChange={setInheritance} />}
          </div>}
        </article>
      })}
    </HorizontalBrowse>
    <ContextHelp path="/workouts" action={<Link className="data-button" aria-label="Подобрать программу и расписание" to="/start">
      Подобрать программу
    </Link>} />
  </section>
}
