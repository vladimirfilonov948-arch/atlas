import { PersonalizedCards } from '../components/PersonalizedCards'
import { useCardLayout } from '../components/useCardLayout'
import { HelpSettings } from "./wellness/ContextHelp"
import { PeriodPanel } from './wellness/PeriodPanel'
import { useWellness } from './wellness/useWellness'
import { todayDate } from '../domain/dates'
import { Link, useSearchParams } from 'react-router-dom'
import { UserGuide } from './UserGuide'
import { HomePanelSettings } from './library/HomePanelSettings'
import { useCallback, useEffect, useState } from 'react'
import { Monitor, Moon, RotateCcw, Sun } from 'lucide-react'
import { useTheme } from '../app/theme'
import type { Theme } from '../data/model'
import { AthleteProfilePanel } from './AthleteProfilePanel'
import { DataManagement } from './DataManagement'
import { useUnsavedChanges } from './useUnsavedChanges'
import { PageHeading } from '../components/ui'
import { atlasRepository } from '../data/repository'
import { errorMessage } from './formFields'

const options = [
  { value: 'system', label: 'Как в системе', icon: Monitor },
  { value: 'light', label: 'Светлая', icon: Sun },
  { value: 'dark', label: 'Тёмная', icon: Moon },
] as const satisfies ReadonlyArray<{ value: Theme; label: string; icon: typeof Sun }>

export function SettingsPage() {
  const layout = useCardLayout('settings')
  const [search] = useSearchParams()
  const guide = search.get('guide')
  const profile = search.get('profile') === '1'
  useEffect(() => {
    if (profile) document.getElementById('athlete-heading')?.scrollIntoView()
  }, [profile])
  const wellness = useWellness().data
  const today = todayDate()
  const { theme, setTheme, busy } = useTheme()
  const [profileRevision, setProfileRevision] = useState(0)
  const [profileEdit, setProfileEdit] = useState({ dirty: false, busy: false })
  const [themeNotice, setThemeNotice] = useState<string>()
  const [assistantError, setAssistantError] = useState<string>()
  const [assistantSaving, setAssistantSaving] = useState(false)
  const reportEditState = useCallback((dirty: boolean, busy: boolean) => setProfileEdit({ dirty, busy }), [])
  const { dialog } = useUnsavedChanges(profileEdit.dirty, profileEdit.busy)

  async function changeTheme(value: Theme) {
    setThemeNotice(undefined)
    if (await setTheme(value)) setThemeNotice(value === 'system' ? 'Оформление сброшено к системному.' : 'Оформление сохранено.')
  }
  async function changeAssistant(key: 'assistantManualGoals' | 'assistantDetails', value: boolean) {
    setAssistantSaving(true)
    setAssistantError(undefined)
    try { await atlasRepository.saveWellness({ [key]: value }) }
    catch (cause) { setAssistantError(errorMessage(cause)) }
    finally { setAssistantSaving(false) }
  }
  if (guide !== null) return <>
    <PageHeading title="Руководство пользователя" />
    <UserGuide chapter={guide} />
    {dialog}
  </>
  return (
    <>
      <PageHeading title="Настройки" action={layout.action} />
      <PersonalizedCards layout={layout} cards={[
        { id: 'starter', title: 'Персональный старт', column: 1, content:
          <section className="surface atlas-panel atlas-center">
            <h2>Персональный старт</h2>
            <Link className="data-button" to="/start">Открыть мастер настройки</Link>
          </section> },
        { id: 'theme', title: 'Оформление', column: 1, content:
          <section className="surface theme-panel">
            <fieldset>
              <legend>Оформление</legend>
              <div className="theme-options">
                {options.map(({ value, label, icon: Icon }) => (
                  <label className="theme-option" key={value}>
                    <input type="radio" name="theme" value={value} aria-label={label} checked={theme === value} disabled={busy}
                      onChange={() => void changeTheme(value)} />
                    <Icon size={16} aria-hidden="true" />
                    <span>{value === 'system' ? 'По системе' : label}</span>
                  </label>
                ))}
                <button className="theme-option" type="button" aria-label="Сбросить оформление" disabled={busy || theme === 'system'}
                  onClick={() => void changeTheme('system')}><RotateCcw size={16} aria-hidden="true" />Сбросить</button>
              </div>
              {themeNotice && <p className="data-feedback" role="status">{themeNotice}</p>}
            </fieldset>
          </section> },
        { id: 'dashboard', title: 'Настройки дашборда', column: 1, content: <HomePanelSettings /> },
        { id: 'data', title: 'Управление данными', column: 2, content: <DataManagement profileDirty={profileEdit.dirty} profileBusy={profileEdit.busy} onDataChanged={() => {
            setProfileEdit({ dirty: false, busy: false })
            setThemeNotice(undefined)
            setProfileRevision((value) => value + 1)
          }} /> },
        { id: 'help', title: 'Руководство и подсказки', column: 2, content: <HelpSettings /> },
        { id: 'assistant', title: 'Ассистент', column: 2, content: wellness && <section className="surface atlas-panel assistant-preferences">
          <h2>Ассистент</h2>
          <label className="starter-check"><input type="checkbox" disabled={assistantSaving}
            checked={wellness.settings.assistantManualGoals === true} onChange={(event) => void changeAssistant('assistantManualGoals', event.currentTarget.checked)} />
            Подтверждать следующие цели вручную</label>
          <label className="starter-check"><input type="checkbox" disabled={assistantSaving}
            checked={wellness.settings.assistantDetails === true} onChange={(event) => void changeAssistant('assistantDetails', event.currentTarget.checked)} />
            Показывать детали плана и подсказки</label>
          {assistantError && <p className="storage-error" role="alert">{assistantError}</p>}
        </section> },
        { id: 'cycle', title: 'Менструальный цикл', column: 2, content: wellness ? <PeriodPanel data={wellness} today={today} date={today} /> : null },
        { id: 'athlete', title: 'Профиль спортсмена', column: 2, content: <AthleteProfilePanel key={profileRevision} onEditState={reportEditState} /> },
      ]} />
      {dialog}
    </>
  )
}
