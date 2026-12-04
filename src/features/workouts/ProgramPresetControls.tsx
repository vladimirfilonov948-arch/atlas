import { useId } from 'react'
import { presetFieldNames, presetFields, programPreset, protectTargetFields, trainingRoles } from '../../domain/programPresets'
import type { PresetField, ProgramGoal, TrainingRole } from '../../domain/programPresets'
import { progressionModes } from '../../domain/workouts'
import type { LoadKind, PendingWeight, WorkoutItem } from '../../domain/workouts'
import { Choices, Field } from '../formFields'

type Fields = ReturnType<typeof programPreset>

export function PresetValues({ values }: { values: Fields }) {
  const { workSets, restSeconds, minReps, maxReps, rir, progression } = values
  const reps = minReps !== undefined && maxReps !== undefined ? minReps + '–' + maxReps + ' повт.'
    : minReps !== undefined ? 'От ' + minReps + ' повт.' : maxReps !== undefined ? 'До ' + maxReps + ' повт.' : undefined
  return <ul className="program-preset-values" aria-label="Поля из пресета">
    {[
      reps, workSets !== undefined ? workSets + ' подх.' : undefined,
      restSeconds !== undefined ? 'Отдых ' + restSeconds + ' с' : undefined,
      rir !== undefined ? 'RIR ' + rir : undefined, progression && progressionModes[progression],
    ].filter(Boolean).map(value => <li key={value}>{value}</li>)}
  </ul>
}

export function ProgramPresetControls({ kind, goal, role, fields, onRole, onFields, onProgression, onApply, range }: {
  kind: LoadKind; goal: ProgramGoal | ''; role: TrainingRole | ''; fields: PresetField[]
  onRole: (role: TrainingRole | '') => void; onFields: (fields: PresetField[]) => void
  onProgression: (progression: 'double') => void; onApply: (values: Fields) => void
  range: { minReps: number; maxReps: number }
}) {
  const title = useId()
  const supported = kind === 'timed' ? presetFields.filter(field => field === 'workSets' || field === 'restSeconds') : presetFields
  const values = goal && role ? programPreset(kind === 'timed' ? { kind } : { kind, ...range }, goal, role, fields) : undefined
  const available = !!values && Object.keys(values).length > 0
  return <div className="program-preset-controls">
    <Field label="Роль упражнения"><Choices name="role" options={{ '': 'Без роли', ...trainingRoles }} value={role}
      onChange={event => onRole(event.currentTarget.value as TrainingRole | '')} /></Field>
    {fields.map(field => <input type="hidden" name="presetField" value={field} key={field} />)}
    {goal && role && <details className="program-preset-options">
      <summary>Пресет позиции</summary>
      <p id={title} className="data-description">Отметьте поля для подбора. Остальные значения сохраняются.</p>
      <div className="program-preset-checks" role="group" aria-labelledby={title}>
        {supported.map(field => <label key={field}>
          <input type="checkbox" aria-label={'Из пресета — ' + presetFieldNames[field]} checked={fields.includes(field)} onChange={event =>
            onFields(event.currentTarget.checked ? [...fields, field] : fields.filter(value => value !== field))} />
          {presetFieldNames[field]}
        </label>)}
      </div>
      {available && <PresetValues values={values} />}
      <button type="button" className="data-button" disabled={!available} onClick={(event) => {
        if (!values) return
        const form = event.currentTarget.form
        for (const [name, value] of Object.entries(values)) {
          const field = form?.elements.namedItem(name)
          if (field instanceof HTMLInputElement) field.value = String(value)
        }
        if (values.progression) onProgression(values.progression)
        onApply(values)
      }}>Подставить пресет</button>
    </details>}
  </div>
}

type PreviewRow = { item: WorkoutItem | PendingWeight; name: string; selectedMemory: boolean }
export function ProgramPresetPreview({ goal, rows, apply, edit }: {
  goal: ProgramGoal; rows: PreviewRow[]; apply: (rows: Map<string, Fields>) => void; edit: (id: string) => void
}) {
  if (!rows.length) return null
  const proposed = new Map<string, Fields>()
  return <details className="program-preset-preview">
    <summary>Предпросмотр пресетов</summary>
    <ul className="program-preset-rows">
      {rows.map(({ item, name, selectedMemory }) => {
        const { presetFields: eligible } = protectTargetFields(item, !!item.prescription.workGoals)
        const values = item.role && !selectedMemory ? programPreset(item.prescription, goal, item.role, eligible ?? []) : {}
        const count = Object.keys(values).length
        if (count) proposed.set(item.id, values)
        return <li key={item.id}>
          <div className="program-preset-row-title">
            <div><strong>{name}</strong><span>{item.role ? trainingRoles[item.role] : 'Без роли'}</span></div>
            <button type="button" className="data-button" aria-label={'Изменить параметры — ' + name}
              onClick={() => edit(item.id)}>Изменить</button>
          </div>
          {count > 0 ? <PresetValues values={values} /> : <p className="data-description">{selectedMemory ? 'Выбрана цель MEMORY'
            : item.role ? 'Сохранены параметры позиции' : 'Выберите роль в параметрах упражнения'}</p>}
          {count > 0 && <p className="data-description">{count === (item.prescription.kind === 'timed' ? 2 : 6)
            ? 'Пресет' : 'Пресет · остальные поля сохранены'}</p>}
        </li>
      })}
    </ul>
    <div className="program-preset-actions">
      <button className="data-button" type="button" disabled={!proposed.size}
        onClick={() => apply(proposed)}>Применить пресеты</button>
    </div>
  </details>
}
