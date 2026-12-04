import { PassportLink } from '../passport/PassportLink'
import { Dumbbell, Flame, HeartPulse, Minus, Plus, Wind } from 'lucide-react'
import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { atlasRepository } from '../../data/repository'
import { equipmentNames, filterCatalog, stageNames } from '../../domain/exerciseCatalog'
import type { CatalogExercise, Equipment } from '../../domain/exerciseCatalog'
import type { Phase } from '../../domain/workoutStages'
import { loadKinds, muscles, weightBases } from '../../domain/workouts'
import type { Muscle } from '../../domain/workouts'
import { Choices, Field, errorMessage } from '../formFields'
import { useLibraryPreferences } from '../library/useLibraryPreferences'

const icons = { strength: Dumbbell, warmup: Flame, cardio: HeartPulse, cooldown: Wind }
const shortcuts = ['chest', 'lats', 'frontDelts', 'quads', 'glutes', 'abs'] as const
const shortcutLabels = ['Грудь', 'Спина', 'Плечи', 'Ноги', 'Ягодицы', 'Кор']
const groups: Muscle[][] = [['chest'], ['lats', 'upperBack', 'lowerBack'], ['frontDelts', 'sideDelts', 'rearDelts'],
  ['quads', 'hamstrings', 'calves', 'glutes'], ['glutes'], ['abs']]

export function CatalogList({ fixedStage, selected, onToggle, onCopy, canEdit, onEdit, passport }: {
  passport?: boolean; canEdit?: (source: CatalogExercise) => boolean; onEdit?: (source: CatalogExercise) => void;
  fixedStage?: Phase; selected: string[]; onToggle: (item: CatalogExercise) => void; onCopy?: (item: CatalogExercise) => void
}) {
  const { data, error } = useLibraryPreferences()
  const location = useLocation()
  const [query, setQuery] = useState(() => passport ? new URLSearchParams(location.search).get('q') ?? '' : '')
  const [stage, setStage] = useState<Phase | ''>(fixedStage ?? '')
  const [equipment, setEquipment] = useState<Equipment | ''>('')
  const [muscle, setMuscle] = useState<Muscle | ''>('')
  const [group, setGroup] = useState<number>()
  const [hidden, showHidden] = useState(false)
  const [failure, setFailure] = useState<string>()
  const rows = filterCatalog(query, muscle || undefined, equipment || undefined, stage || undefined)
    .filter((row) => hidden === data.hiddenCatalog.includes(row.id) && (group === undefined ||
      groups[group]!.some((id) => row.primaryMuscles.includes(id) || row.secondaryMuscles.includes(id))))

  return <div className="catalog-list">
    <input type="search" className="catalog-search" aria-label="Поиск в каталоге" placeholder="Найти упражнение…" value={query}
      onChange={(event) => setQuery(event.target.value)} />
    <div className="catalog-chips" role="group" aria-label="Группы каталога">
      <button type="button" aria-pressed={group === undefined} onClick={() => { setGroup(undefined); setMuscle('') }}>Все</button>
      {shortcuts.map((id, index) => <button key={id} type="button" aria-pressed={group === index}
        onClick={() => { setGroup(index); setMuscle('') }}>{shortcutLabels[index]}</button>)}
    </div>
    <details className="workout-disclosure catalog-filters">
      <summary>Фильтры</summary>
      <div className="atlas-fields">
        <Field label="Мышцы"><Choices value={muscle} options={{ '': 'Все группы', ...muscles }}
          onChange={(event) => { setMuscle(event.target.value as Muscle | ''); setGroup(undefined) }} /></Field>
        <Field label="Оборудование"><Choices value={equipment} options={{ '': 'Любое', ...equipmentNames }}
          onChange={(event) => setEquipment(event.target.value as Equipment | '')} /></Field>
        {!fixedStage && <Field label="Этап"><Choices value={stage} options={{ '': 'Все этапы', ...stageNames }}
          onChange={(event) => setStage(event.target.value as Phase | '')} /></Field>}
        {onCopy && <label className="catalog-hide"><input type="checkbox" checked={hidden} onChange={(event) => showHidden(event.target.checked)} /> Скрытые упражнения</label>}
      </div>
    </details>
    {!rows.length && <p className="data-description">Упражнений с такими фильтрами нет.</p>}
    {rows.map((row) => {
      const Icon = icons[row.stage]
      const checked = selected.includes(row.id)
      return <article className="catalog-row" key={row.id} aria-label={row.name}>
        <span className="catalog-icon"><Icon size={16} aria-hidden="true" /></span>
        <div>
          <h3>{onEdit && canEdit?.(row) ? <button className="data-button exercise-position-link" type="button"
            aria-haspopup="dialog" onClick={() => onEdit(row)}>{row.name}</button> : row.name}</h3>
          <p>{[row.primaryMuscles.map((id) => muscles[id]).join(', ') || stageNames[row.stage], equipmentNames[row.equipment]].join(' · ')}</p>
          {row.secondaryMuscles.length > 0 && <p>Дополнительно: {row.secondaryMuscles.map((id) => muscles[id]).join(', ')}</p>}
          {onCopy && <details className="catalog-row-details"><summary>Подробнее</summary>
            <p>{row.notes} {loadKinds[row.kind]}{row.kind === 'external' || row.kind === 'weighted' ? ` · ${weightBases[row.weightBasis]}` : ''}</p>
            <div className="data-actions">
              {passport && <PassportLink id={row.id} from={'/workouts?' + new URLSearchParams({ view: 'exercises', library: 'catalog', q: query })} />}
              <button type="button" className="data-button" onClick={() => onCopy(row)}>Создать копию</button>
              <button type="button" className="data-button" onClick={() => {
                setFailure(undefined)
                void atlasRepository.setCatalogHidden(row.id, !hidden).catch((cause) => setFailure(errorMessage(cause)))
              }}>{hidden ? 'Показать в каталоге' : 'Скрыть'}</button>
            </div>
          </details>}
        </div>
        {!hidden && <button type="button" className="catalog-pick" aria-pressed={checked}
          aria-label={`${checked ? 'Убрать из выбора' : 'Выбрать'}: ${row.name}`} onClick={() => onToggle(row)}>
          {checked ? <Minus size={16} /> : <Plus size={16} />}
        </button>}
      </article>
    })}
    {(failure || error) && <p className="storage-error" role="alert">{failure ?? error}</p>}
  </div>
}
