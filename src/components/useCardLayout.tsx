import { LockKeyhole, LockKeyholeOpen } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { CardLayout, CardLayouts, LayoutDevice, LayoutSection } from '../domain/cardLayouts'
import { atlasRepository } from '../data/repository'

const empty: CardLayout = []
const currentDevice = (): LayoutDevice => window.innerWidth >= 900 ? 'desktop' : 'mobile'
export function useCardLayout(section: LayoutSection) {
  const [layouts, setLayouts] = useState<CardLayouts>()
  const [device, setDevice] = useState(currentDevice)
  const [editing, setEditing] = useState(false)
  const [undo, setUndo] = useState<Partial<Record<LayoutDevice, CardLayout>>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const saving = useRef(false)

  useEffect(() => atlasRepository.watchCardLayouts((value) => { setLayouts(value); setError(undefined) },
    () => setError('Не удалось прочитать композицию.')), [])
  useEffect(() => {
    const query = window.matchMedia('(min-width: 900px)')
    let previous: LayoutDevice | undefined
    function change() {
      const next = currentDevice()
      if (next === previous) return
      previous = next
      setDevice(next)
    }
    change()
    query.addEventListener('change', change)
    window.addEventListener('resize', change)
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(change)
    observer?.observe(document.documentElement)
    return () => {
      query.removeEventListener('change', change)
      window.removeEventListener('resize', change)
      observer?.disconnect()
    }
  }, [])

  const positions = layouts?.[section]?.[device] ?? empty
  async function save(next: CardLayout, action: 'edit' | 'undo' = 'edit') {
    if (saving.current || !layouts || JSON.stringify(next) === JSON.stringify(positions)) return false
    saving.current = true
    setBusy(true)
    setError(undefined)
    try {
      setLayouts(await atlasRepository.saveCardLayout(section, device, next))
      setUndo(previous => ({ ...previous, [device]: action === 'edit' ? positions : undefined }))
      return true
    } catch {
      setError('Не удалось сохранить композицию. Повтори изменение.')
      return false
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  function expand(id: string, open: boolean) {
    if (!layouts) return
    void atlasRepository.saveCardLayout(section, device, current => current.some(position => position.id === id)
      ? current.map(position => position.id === id ? { ...position, open } : position)
      : [...current, { id, open }]).catch(() => setError('Не удалось сохранить состояние карточки.'))
  }

  const action = <button type="button" className="data-button layout-lock" aria-pressed={editing} aria-label={editing ? 'Готово' : 'Настроить карточки'} disabled={!layouts || busy}
    onClick={() => setEditing(!editing)}>
    {editing ? <LockKeyholeOpen size={17} aria-hidden /> : <LockKeyhole size={17} aria-hidden />}
    <span>{editing ? 'Готово' : 'Настроить карточки'}</span>
  </button>
  return { positions, editing, action, save, expand, device, busy, error, undo: undo[device] }
}

export type LayoutController = ReturnType<typeof useCardLayout>
