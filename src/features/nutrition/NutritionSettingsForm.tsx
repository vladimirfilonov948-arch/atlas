import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { atlasRepository } from '../../data/repository'
import { defaultNutrition, nutritionLimits, parseNutritionSettings } from '../../domain/nutrition'
import type { NutritionSettings } from '../../domain/nutrition'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { Field, errorMessage, formNumber, formText } from '../formFields'

export function NutritionSettingsForm({ settings, onSaved }: { settings: NutritionSettings; onSaved: () => void }) {
  const [mode, setMode] = useState(settings.mode)
  const [busy, setBusy] = useState(false)
  const [reset, setReset] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)
  const [notice, setNotice] = useState<string>()
  const [error, setError] = useState<string>()
  const lock = useRef(false)
  const advanced = [
    ['activityFactor', 'Коэффициент активности', 0.01, 'Из профиля'],
    ['proteinPerKg', 'Белки, г/кг', 0.1, 'По цели цикла'],
    ['fatPerKg', 'Жиры, г/кг', 0.1, ''],
    ['surplusPercent', 'Ручной профицит при массонаборе, %', 1, 'Авто: 5–10'],
    ['deficitPercent', 'Дефицит при сушке, %', 1, 'Авто: 10–15'],
    ['dayDifference', 'Разница между днями, ккал', 1, ''],
    ['trainingWater', 'Дополнительная жидкость при тренировке, л', 0.1, 'По потерям'],
  ] as const

  async function run(operation: () => Promise<void>, message: string) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setNotice(undefined)
    setError(undefined)
    try {
      await operation()
      onSaved()
      setReset(false)
      setNotice(message)
    } catch (cause) { setError(errorMessage(cause)) }
    finally { lock.current = false; setBusy(false) }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    void run(() => {
      const numeric = Object.fromEntries(Object.keys(nutritionLimits).flatMap((key) =>
        formText(form, key) ? [[key, formNumber(form, key)]] : []))
      const next = parseNutritionSettings({ ...(mode === 'automatic' && settings.manualMaintenance !== undefined
        ? { manualMaintenance: settings.manualMaintenance } : {}), ...numeric, mode, varyByDay: form.has('varyByDay'),
        showOnHome: form.has('showOnHome'), pauseRecommendations: form.has('pauseRecommendations') })
      return atlasRepository.saveNutrition(next)
    }, 'Настройки питания сохранены.')
  }

  return <section className="surface atlas-panel nutrition-settings" aria-label="Настройки питания">
    <h2>Настройки питания</h2>
    <p className="data-description">Вес, рост, возраст и активность берутся из профиля. Цель определяется по циклу на выбранную дату.</p>
    <form ref={formRef} className="atlas-form" onSubmit={save}>
      <fieldset disabled={busy} key={JSON.stringify(settings)}>
        <legend className="nutrition-setting-title">Режим расчёта</legend>
        <label className="progression-check"><input type="radio" name="nutrition-mode" value="automatic"
          checked={mode === 'automatic'} onChange={() => setMode('automatic')} />Автоматический расчёт</label>
        <label className="progression-check"><input type="radio" name="nutrition-mode" value="manual"
          checked={mode === 'manual'} onChange={() => setMode('manual')} />Ручная калорийность поддержания</label>
        <div hidden={mode !== 'manual'}>
          <Field label="Калорийность поддержания, ккал"><input name="manualMaintenance" type="number" inputMode="numeric"
            min={nutritionLimits.manualMaintenance[0]} max={nutritionLimits.manualMaintenance[1]}
            defaultValue={settings.manualMaintenance} disabled={mode !== 'manual'} required={mode === 'manual'} /></Field>
        </div>
        <label className="progression-check"><input type="checkbox" name="varyByDay" defaultChecked={settings.varyByDay} />
          Разные цели в дни тренировок и отдыха</label>
        <label className="progression-check"><input type="checkbox" name="showOnHome" defaultChecked={settings.showOnHome} />
          Показывать питание на главной</label>
        <label className="progression-check"><input type="checkbox" name="pauseRecommendations" defaultChecked={settings.pauseRecommendations} />
          Отключить рекомендации при особых потребностях</label>
        <p className="data-description">При беременности, грудном вскармливании, назначенной диете или ограничении жидкости ориентиры нужно подбирать индивидуально.</p>
        <details className="workout-disclosure">
          <summary>Расширенные настройки</summary>
          <div className="atlas-fields">
            {advanced.map(([key, label, step, placeholder]) => <Field key={key} label={label}>
              <input name={key} type="number" inputMode="decimal" step={step} min={nutritionLimits[key][0]}
                max={nutritionLimits[key][1]} placeholder={placeholder} defaultValue={settings[key]}
                required={key === 'fatPerKg' || key === 'dayDifference'} />
            </Field>)}
          </div>
          <p className="data-description">Оставь поле профицита пустым для автоматических 5–10%. Больший профицит может ускорить набор жировой массы.</p>
        </details>
      </fieldset>
      {error && !reset && <p className="storage-error" role="alert">{error}</p>}
      {notice && <p className="data-feedback" role="status">{notice}</p>}
      <div className="atlas-split-actions">
        <button className="data-button data-button-accent atlas-primary" disabled={busy}>Сохранить настройки</button>
        <button className="data-button" type="button" disabled={busy} onClick={() => setReset(true)}>Сбросить настройки</button>
      </div>
    </form>
    <ConfirmDialog open={reset} busy={busy} error={reset ? error : undefined} danger={false} title="Сбросить настройки питания?"
      confirmLabel="Сбросить настройки" onCancel={() => { setError(undefined); setReset(false) }}
      onConfirm={() => void run(async () => {
        if (settings.pauseRecommendations) {
          await atlasRepository.saveNutrition({ ...defaultNutrition, pauseRecommendations: true })
        } else await atlasRepository.resetNutrition()
        formRef.current?.reset()
        setMode('automatic')
      }, 'Настройки питания сброшены.')}>
      <p>АТЛАС вернёт автоматический расчёт и исходные коэффициенты. Отключение рекомендаций при особых потребностях сохранится.</p>
    </ConfirmDialog>
  </section>
}
