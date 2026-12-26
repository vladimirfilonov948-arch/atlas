import { SetTargets } from './SetTargets'
import { AudioLines, Dumbbell, ListOrdered, SlidersHorizontal, Timer, Layers3 } from 'lucide-react'
import { ProgramPresetControls } from './ProgramPresetControls'
import { presetFieldNames } from '../../domain/programPresets'
import type { PresetField, ProgramGoal, TrainingRole } from '../../domain/programPresets'
import type { FormEvent } from 'react'
import { methods, methodNames, readTempo } from '../../domain/trainingMethods'
import type { Method } from '../../domain/trainingMethods'
import { useId, useRef, useState } from 'react'
import { defaultWorkGoal, loadKinds, parsePrescription, parseWorkGoals, progressionModes, weightBases, weightUnits } from '../../domain/workouts'
import type { LoadKind, Prescription, WorkGoal } from '../../domain/workouts'
import { Choices, Field, formNumber, formText } from '../formFields'

export function readPrescription(data: FormData, blankWeight = false) {
  const warmupSets = formNumber(data, 'warmupSets')
  const previousWarmup = formText(data, 'warmupGoals')
  const warmupGoals = previousWarmup ? JSON.parse(previousWarmup) as unknown[] : undefined
  const plan = parsePrescription({
    method:data.get('method') || undefined, tempo:data.get('tempo') || undefined,
    kind: formText(data, 'kind'), progression: formText(data, 'progression'),
    workSets: formNumber(data, 'workSets'), warmupSets,
    warmupSetSeconds: formText(data, 'warmupSetSeconds') ? formNumber(data, 'warmupSetSeconds') : undefined,
    ...(warmupGoals?.length === warmupSets && !formText(data, 'warmupSetSeconds') ? { warmupGoals } : {}),
    restSeconds: formNumber(data, 'restSeconds'), durationSeconds: formNumber(data, 'durationSeconds'),
    durationStep: formNumber(data, 'durationStep'), minReps: formNumber(data, 'minReps'),
    maxReps: formNumber(data, 'maxReps'), secondsPerRep: formNumber(data, 'secondsPerRep'),
    rir: formNumber(data, 'rir'), unit: formText(data, 'unit'), weightBasis: formText(data, 'weightBasis'),
    baseWeight: blankWeight && !formText(data, 'baseWeight') ? 0 : formNumber(data, 'baseWeight'), weightStep: formNumber(data, 'weightStep'),
  })
  if (data.has('invalidSet')) throw new Error('Проверьте значения в подходе № ' + data.get('invalidSet'))
  const previous = formText(data, 'previousWorkGoals')
  const original = previous ? parseWorkGoals(JSON.parse(previous)) : []
  function values(name: string, key: 'reps' | 'weight' | 'seconds') {
    const raw = formText(data, name).trim()
    if (!raw || raw === original.map(goal => goal[key]).join('/')) return undefined
    const tokens = raw.split(/[\s/]+/)
    if (tokens.length !== 1 && tokens.length !== plan.workSets ||
      tokens.some(token => !/^\d+(?:[.,]\d+)?$/.test(token))) {
      throw new Error('В целях подходов укажите одно число или отдельное значение для каждого подхода.')
    }
    return tokens.map(token => Number(token.replace(',', '.')))
  }
  // An explicit series takes priority. Otherwise a changed common value
  // replaces the old series, which would mask it when parsing the plan.
  const reps = values('workGoalReps', 'reps')
  const weights = values('workGoalWeights', 'weight') ??
    (original.length && 'baseWeight' in plan && plan.baseWeight !== original[0]?.weight ? [plan.baseWeight] : undefined)
  const seconds = values('workGoalSeconds', 'seconds') ??
    (original.length && plan.kind === 'timed' && plan.durationSeconds !== original[0]?.seconds ? [plan.durationSeconds] : undefined)
  if (!original.length && !reps && !weights && !seconds) return plan
  const fallback = defaultWorkGoal(plan)
  const workGoals = Array.from({ length: plan.workSets }, (_, index): WorkGoal => {
    const row = original[index]
    if (plan.kind === 'timed') return { seconds: seconds?.[index] ?? seconds?.[0] ?? row?.seconds ?? fallback.seconds! }
    const goal = reps?.[index] ?? reps?.[0] ?? Math.max(plan.minReps, Math.min(plan.maxReps, row?.reps ?? plan.minReps))
    if (goal < plan.minReps || goal > plan.maxReps) throw new Error('Цели подходов должны быть в диапазоне повторений.')
    return { reps: goal, ...('baseWeight' in plan ? { weight: weights?.[index] ?? weights?.[0] ?? row?.weight ?? plan.baseWeight } : {}) }
  })
  return parsePrescription({ ...plan, workGoals })
}

function NumberField({ name, label, min, max, value, step = 1, required = true, readOnly = false }: {
  name: string; label: string; min: number; max: number; value: number | undefined
  step?: number | 'any'; required?: boolean; readOnly?: boolean
}) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const decimal = name === 'baseWeight' || name === 'weightStep'
  const adjustable = ['baseWeight','workSets','restSeconds','durationSeconds'].includes(name)
  function adjust(direction:number) {
    const field=input.current
    if (!field) return
    const amount=name==='baseWeight' ? formNumber(new FormData(field.form!), 'weightStep') || 1 : name==='restSeconds' ? 15 : 1
    field.value=String(Math.min(max,Math.max(min,Number(((Number(field.value.replace(',', '.')) || 0)+direction*amount).toFixed(3)))))
    field.dispatchEvent(new Event('input',{bubbles:true}))
    field.dispatchEvent(new Event('change',{bubbles:true}))
  }
  return <div className="prescription-row" data-field={name}><label htmlFor={id}>
    {name === 'baseWeight' ? <Dumbbell size={17} aria-hidden /> : name === 'workSets' ? <Layers3 size={17} aria-hidden /> :
      name === 'restSeconds' || name === 'durationSeconds' ? <Timer size={17} aria-hidden /> : null}{label}</label><div className="numeric-field">
    {adjustable && <button type="button" aria-label={'Уменьшить: '+label} onClick={()=>adjust(-1)}>−</button>}
    <input id={id} ref={input} name={name} type={decimal ? 'text' : 'number'} inputMode={decimal ? 'decimal' : 'numeric'}
      pattern={decimal ? '[0-9]+([.,][0-9]+)?' : undefined} onFocus={event => event.currentTarget.select()}
      min={min} max={max} step={step} defaultValue={value} required={required} readOnly={readOnly} />
    {adjustable && <button type="button" aria-label={'Увеличить: '+label} onClick={()=>adjust(1)}>+</button>}
  </div></div>
}

export function PrescriptionFields({ value, source, fixed = false, compact = false, initialMethod, optionalWeight = false, weightUnset = false, builder, plannedReps, separateRepGoals = false, repsReadOnly = false }: {
  plannedReps?: number[] | undefined; repsReadOnly?: boolean; separateRepGoals?: boolean;
  builder?: { goal: ProgramGoal | ''; role?: TrainingRole; fields: PresetField[]; onEdit: () => void };
  optionalWeight?: boolean; weightUnset?: boolean; initialMethod?:Method | ''; value?: Prescription; source?: { kind: LoadKind; weightBasis: keyof typeof weightBases }; fixed?: boolean; compact?: boolean
}) {
  const defaults = true
  const [role, setRole] = useState<TrainingRole | ''>(builder?.role ?? '')
  const [eligible, setEligible] = useState(builder?.fields ?? [])
  const [editedRange, setEditedRange] = useState<Partial<Record<'minReps' | 'maxReps', number>>>({})
  const [kind, setKind] = useState<LoadKind>(value?.kind ?? source?.kind ?? 'external')
  const [progression, setProgression] = useState<Prescription['progression'] | ''>(
    value?.progression ?? (defaults ? source?.kind === 'timed' ? 'manual' : 'double' : ''),
  )
  const [warmupSets, setWarmupSets] = useState(String(value?.warmupSets ?? (defaults ? 0 : '')))
  const [unit, setUnit] = useState(value && 'unit' in value ? value.unit : 'kg')
  const [basis, setBasis] = useState(value && 'weightBasis' in value ? value.weightBasis : source?.weightBasis ?? 'total')
  const timed = kind === 'timed'
  const repetitions = value?.kind === 'timed' ? undefined : value
  const [method, setMethod] = useState<Method | ''>(repetitions?.method ?? initialMethod ?? '')
  const [tempo, setTempo] = useState(repetitions?.tempo ?? (initialMethod ? methods[initialMethod].tempo : ''))
  const [estimate,setEstimate] = useState(repetitions?.secondsPerRep ?? 3)
  let previewSeconds: number | undefined
  try { previewSeconds = readTempo(tempo,estimate).secondsPerRep } catch { /* Incomplete tempo is checked when saving. */ }
  const duration = value?.kind === 'timed' ? value : undefined
  const weight = value && 'baseWeight' in value && value.kind === kind ? value : undefined
  const weighted = !timed && kind !== 'bodyweight'
  const assisted = kind === 'assisted'
  const effectiveBasis = assisted ? 'total' : basis
  const unchanged = weight?.unit === unit && weight.weightBasis === effectiveBasis
  const context = `${kind}:${unit}:${effectiveBasis}`
  const individual = value?.kind === kind && (!weighted || unchanged) ? value.workGoals : undefined
  const group = useId()
  const [inputs, setInputs] = useState<Record<string,string>>({})
  const count = Math.max(1, Math.min(50, Math.trunc(Number(inputs.workSets ?? value?.workSets ?? (initialMethod ? methods[initialMethod].workSets : 3))) || 1))
  function markManual(event: FormEvent) {
    if (event.target instanceof HTMLInputElement && ['workSets','minReps','durationSeconds','baseWeight','durationStep','weightStep'].includes(event.target.name)) {
      const field = event.target.name === 'baseWeight' ? context : event.target.name
      const raw = event.target.value.replace(',', '.')
      setInputs(previous => ({ ...previous, [field]: raw }))
    }
    if (!(event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement)) return
    const name = event.target.name
    if (name === 'minReps' || name === 'maxReps') {
      const current = event.target instanceof HTMLInputElement ? event.target.valueAsNumber : NaN
      setEditedRange(range => ({ ...range, [name]: current }))
    }
    if (builder && Object.hasOwn(presetFieldNames, name)) {
      setEligible(fields => fields.filter(field => field !== name))
      builder.onEdit()
    }
  }
  const range = {
    minReps: editedRange.minReps ?? repetitions?.minReps ?? (initialMethod ? methods[initialMethod].minReps : 8),
    maxReps: editedRange.maxReps ?? repetitions?.maxReps ?? (initialMethod ? methods[initialMethod].maxReps : 12),
  }
  const advanced = <>
    <Field label="Режим прогрессии">
      <Choices aria-label="Режим прогрессии" name="progression" required options={{ ...(!defaults ? { '': 'Выбрать режим' } : {}), ...(timed
        ? { timed: progressionModes.timed, manual: progressionModes.manual }
        : { double: progressionModes.double, linear: progressionModes.linear, manual: progressionModes.manual }) }}
        value={progression} onChange={(event) => setProgression(event.currentTarget.value as Prescription['progression'])} />
    </Field>
    <Field label="Разминочные подходы">
      <input name="warmupSets" type="number" min={0} max={30} value={warmupSets} required
        onChange={(event) => setWarmupSets(event.currentTarget.value)} />
    </Field>
    {Number(warmupSets) > 0 && <NumberField name="warmupSetSeconds" label="Секунд на разминочный подход (необязательно)"
      min={1} max={3600} value={value?.warmupSetSeconds} required={false} />}
    {timed ? progression === 'timed' && <NumberField name="durationStep" label="Шаг увеличения времени, с" min={1} max={3600}
      value={duration?.durationStep ?? (defaults && !builder ? 5 : undefined)} /> : <>
      <Field label="Секунд на повторение"><input name="secondsPerRep" type="number" required step="any" min={0.1} max={120}
        value={tempo && !tempo.toUpperCase().includes('X') && previewSeconds ? previewSeconds : estimate || ''} readOnly={!!tempo && !tempo.toUpperCase().includes('X') && previewSeconds !== undefined}
        onChange={e=>setEstimate(Number(e.currentTarget.value))} /></Field>
      <NumberField name="rir" label="Целевой RIR" min={0} max={10} value={repetitions?.rir ?? (initialMethod ? methods[initialMethod].targetRir : 2)} />
    </>}
    {weighted && <>
      {assisted || fixed
        ? <input type="hidden" name="weightBasis" value={effectiveBasis} />
        : <Field label="Способ учёта веса"><Choices name="weightBasis" options={weightBases} value={basis}
          onChange={(event) => setBasis(event.currentTarget.value as keyof typeof weightBases)} /></Field>}
      <Field label="Единица веса"><Choices name="unit" options={weightUnits} value={unit}
        onChange={(event) => setUnit(event.currentTarget.value as keyof typeof weightUnits)} /></Field>
      <NumberField key={context} name="weightStep" label={assisted ? 'Шаг изменения противовеса' : 'Шаг увеличения веса'}
        min={0.001} max={500} step="any" value={unchanged ? weight.weightStep : value ? undefined : 2.5} />
    </>}
  </>

  return <div className={compact ? 'prescription-compact load-studio' : 'atlas-fields prescription-full'} onInputCapture={markManual} onChangeCapture={markManual}>
    {builder && <ProgramPresetControls kind={kind} goal={builder.goal} role={role} fields={eligible}
      onRole={setRole} onFields={setEligible} onProgression={setProgression} onApply={values => {
        setEditedRange(range => ({ ...range,
          ...(values.minReps !== undefined ? { minReps: values.minReps } : {}),
          ...(values.maxReps !== undefined ? { maxReps: values.maxReps } : {}),
        }))
        builder.onEdit()
      }} range={range} />}
    {kind === value?.kind && value.warmupGoals && (kind === 'bodyweight' || unchanged) &&
      <input type="hidden" name="warmupGoals" value={JSON.stringify(value.warmupGoals)} />}
    {!timed && <details name={group} className="prescription-advanced cadence" onInvalidCapture={event => { event.currentTarget.open = true }}><summary><AudioLines size={18} aria-hidden /><span>Метод тренировки{method && ' · ' + methodNames[method]}</span></summary>
      <Field label="Метод"><Choices name="method" options={{'':'Ручной режим',...methodNames}} value={method}
        onChange={event => setMethod(event.currentTarget.value as Method | '')} /></Field>
      {method && <><p>{methods[method].reps} повт. · {methods[method].sets} подх. · отдых {methods[method].rest} · RIR {methods[method].rir}</p>
        <button type="button" className="data-button" disabled={repsReadOnly} onClick={event => {
          const form = event.currentTarget.form
          if (!form) return
          const preset = methods[method]
          for (const [name,v] of Object.entries({workSets:preset.workSets,restSeconds:preset.restSeconds,minReps:preset.minReps,maxReps:preset.maxReps,rir:preset.targetRir,secondsPerRep:3})) {
            const field = form.elements.namedItem(name)
            if (field instanceof HTMLInputElement) { field.value=String(v); field.dispatchEvent(new Event('input',{bubbles:true})) }
          }
          if (builder) { setEligible([]); builder.onEdit() }
          setEstimate(3); setTempo(preset.tempo); setProgression('double')
        }}>Применить параметры</button></>}
      <Field label="Темп повторения"><input name="tempo" placeholder="2–0–1–0" value={tempo} onChange={e => setTempo(e.currentTarget.value)} /></Field>
      <div className="tempo-controls">{['Опускание','Пауза внизу','Подъём','Пауза вверху'].map((label,i) => {
        const values = /^\d{1,2}[-–]\d{1,2}[-–](X|\d{1,2})[-–]\d{1,2}$/i.test(tempo) ? tempo.split(/[-–]/) : ['2','0','1','0']
        const value=values[i]!
        const adjust=(delta:number)=>{values[i]=String(Math.max(0,Math.min(30,(Number(value)||0)+delta)));setTempo(values.join('–'))}
        return <div key={label}><small>{label}</small><button type="button" className="data-button" aria-label={'Увеличить: '+label} onClick={()=>adjust(1)}>+</button>
          <strong>{value.toUpperCase() === 'X' ? <>
            <span className="tempo-fast" aria-hidden="true">X</span><span className="sr-only">Быстрый контролируемый подъём</span>
          </> : `${value} с`}</strong><button className="data-button" type="button" aria-label={'Уменьшить: '+label} onClick={()=>adjust(-1)}>−</button></div>
      })}</div>
      {previewSeconds !== undefined && <p>{tempo.toUpperCase().includes("X") ? "Оценка" : "По плану"}: {previewSeconds} с/повт. · 10 повторений за {previewSeconds*10} с</p>}
    </details>}
    <div className={compact ? 'atlas-fields load-basics' : 'prescription-basic'}>
      {fixed ? <>
        <input type="hidden" name="kind" value={kind} />
        <p className="data-description prescription-kind">{loadKinds[kind]}{weighted && ` · ${weightUnits[unit]}, ${weightBases[effectiveBasis].toLowerCase()}`}</p>
      </> : <Field label="Тип нагрузки">
        <Choices name="kind" options={loadKinds} value={kind} onChange={(event) => {
          const next = event.currentTarget.value as LoadKind
          if (next === 'timed' && !timed) setProgression(defaults ? 'timed' : '')
          if (next !== 'timed' && timed) setProgression(defaults ? 'double' : '')
          setKind(next)
        }} />
      </Field>}
      {weighted && <NumberField key={context} name="baseWeight" label={assisted ? 'Вес противовеса' : 'Базовый рабочий вес'}
        min={0} max={2000} step="any" required={!optionalWeight} value={unchanged && !weightUnset ? weight.baseWeight : undefined} />}
      <NumberField name="workSets" label="Рабочие подходы" min={1} max={50} value={value?.workSets ?? (initialMethod ? methods[initialMethod].workSets : 3)} />
      <NumberField name="restSeconds" label="Отдых между подходами, с" min={0} max={3600} value={value?.restSeconds ?? (initialMethod ? methods[initialMethod].restSeconds : 90)} />
      {timed ? <NumberField name="durationSeconds" label="Длительность подхода, с" min={1} max={3600}
        value={duration?.durationSeconds ?? (builder ? undefined : 30)} /> : <>
        <NumberField name="minReps" label="Минимум повторений" readOnly={repsReadOnly} min={1} max={1000} value={repetitions?.minReps ?? (initialMethod ? methods[initialMethod].minReps : 8)} />
        <NumberField name="maxReps" label="Максимум повторений" readOnly={repsReadOnly} min={1} max={1000} value={repetitions?.maxReps ?? (initialMethod ? methods[initialMethod].maxReps : 12)} />
      </>}
    </div>
    {(!weightUnset || separateRepGoals) && (weighted || timed || !repsReadOnly) && <details name={group} className="prescription-advanced round-editor" key={context}
      onToggle={event => { if (event.currentTarget.open) event.currentTarget.scrollIntoView({ block: 'nearest' }) }}>
      <summary><ListOrdered size={18} aria-hidden />Цели отдельных подходов</summary>
      <SetTargets
        step={timed ? Number(inputs.durationStep) || duration?.durationStep : Number(inputs.weightStep) || (weight?.weightStep ?? 2.5)}
        min={range.minReps} max={range.maxReps} count={count}
        unit={weightUnits[unit] + (effectiveBasis === 'perDumbbell' ? ' на гантель' : assisted ? ' противовеса' : '')}
        initial={individual} separate={separateRepGoals} planned={plannedReps}
        base={{
          ...(weighted && !weightUnset ? { weight: inputs[context] ?? (unchanged ? String(weight.baseWeight) : '') } : {}),
          ...(timed ? { seconds: inputs.durationSeconds ?? String(duration?.durationSeconds ?? (builder ? '' : 30)) }
            : !repsReadOnly ? { reps: inputs.minReps ?? String(range.minReps) } : {}),
        }} />
    </details>}
    {compact ? <details name={group} className="prescription-advanced tuning" onInvalidCapture={(event) => { event.currentTarget.open = true }}>
      <summary><SlidersHorizontal size={18} aria-hidden />Расширенные настройки</summary>
      <div className="prescription-options">{advanced}</div>
    </details> : advanced}
  </div>
}
