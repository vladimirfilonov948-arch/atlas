import { useState } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { atlasRepository } from '../../data/repository'
import { defaultPanels, panelNames } from '../../domain/libraryPreferences'
import type { HomePanel } from '../../domain/libraryPreferences'
import { errorMessage } from '../formFields'
import { useLibraryPreferences } from './useLibraryPreferences'

export function HomePanelSettings() {
  const { data, setData, error, ready } = useLibraryPreferences()
  const [pending, setPending] = useState<HomePanel[]>()
  const panels = (pending ?? data.panels).filter(p => p.id !== 'today' && p.id !== 'next')
  const busy = !ready || pending !== undefined
  const [message, setMessage] = useState<string>()
  const [failure, setFailure] = useState<string>()

  async function save(panels: HomePanel[], notice: string) {
    setPending(panels)
    setFailure(undefined)
    setMessage(undefined)
    try { setData(await atlasRepository.saveHomePanels(panels)); setMessage(notice) } catch (cause) { setFailure(errorMessage(cause)) }
    finally { setPending(undefined) }
  }
  function move(index: number, offset: number) {
    const next = [...panels]
    const [panel] = next.splice(index, 1)
    next.splice(index + offset, 0, panel!)
    void save(next, 'Порядок сохранён.')
  }

  return <section className="surface atlas-panel home-panel-settings" aria-label="Дашборд">
    <h2>Дашборд</h2>
    <p className="data-description">Стандартная композиция для обоих экранов. Индивидуальные настройки меняются на дашборде.</p>
    <ul>{panels.map(({ id, visible }, index) => <li key={id}>
      <label><input type="checkbox" checked={visible} disabled={busy} onChange={(event) => void save(panels.map((panel) =>
        panel.id === id ? { ...panel, visible: event.target.checked } : panel), 'Видимость сохранена.')} />{panelNames[id]}</label>
      <div className="data-actions">
        <button className="data-button" type="button" aria-label={`${panelNames[id]} выше`} disabled={busy || index === 0} onClick={() => move(index, -1)}><ArrowUp size={16} /></button>
        <button className="data-button" type="button" aria-label={`${panelNames[id]} ниже`} disabled={busy || index === panels.length - 1} onClick={() => move(index, 1)}><ArrowDown size={16} /></button>
      </div>
    </li>)}</ul>
    <div className="home-panel-footer"><span className="data-description">Включено {panels.filter((row) => row.visible).length} из {panels.length}</span>
      <button className="data-button" type="button" disabled={busy} onClick={() => void save(defaultPanels, 'Стандартный порядок восстановлен.')}>Сбросить панели</button>
    </div>
    {message && <p role="status" className="data-feedback">{message}</p>}
    {(failure || error) && <p role="alert" className="storage-error">{failure ?? error}</p>}
  </section>
}
