import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Theme } from '../data/model'
import { atlasRepository } from '../data/repository'

const preferenceQuery = '(prefers-color-scheme: dark)'

interface ThemeState {
  theme: Theme
  resolvedTheme: Exclude<Theme, 'system'>
  busy: boolean
  storageError: string | undefined
  setTheme: (theme: Theme) => Promise<boolean>
  reloadTheme: () => void
}

const ThemeContext = createContext<ThemeState | null>(null)

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setSavedTheme] = useState<Theme>('system')
  const [systemDark, setSystemDark] = useState(() => window.matchMedia(preferenceQuery).matches)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const lock = useRef(false)
  const [storageError, setStorageError] = useState<string>()
  const [revision, setRevision] = useState(0)
  const resolvedTheme = theme === 'system' ? (systemDark ? 'dark' : 'light') : theme

  useEffect(() => {
    const media = window.matchMedia(preferenceQuery)
    const synchronize = () => setSystemDark(media.matches)
    media.addEventListener('change', synchronize)
    synchronize()
    return () => media.removeEventListener('change', synchronize)
  }, [])

  useEffect(() => atlasRepository.watchTheme(
    (saved) => {
      setSavedTheme(saved)
      setStorageError(undefined)
      setLoading(false)
    },
    (error) => {
      setStorageError(error.message)
      setLoading(false)
    },
  ), [revision])

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme
  }, [resolvedTheme])

  function reloadTheme() {
    setLoading(true)
    setRevision((value) => value + 1)
  }

  async function setTheme(next: Theme) {
    if (lock.current) return false
    lock.current = true
    setSaving(true)
    try {
      await atlasRepository.saveTheme(next)
      setSavedTheme(next)
      if (storageError) reloadTheme()
      return true
    } catch {
      setStorageError('Не удалось сохранить тему. Попробуйте ещё раз.')
      return false
    } finally {
      lock.current = false
      setSaving(false)
    }
  }

  return (
    <ThemeContext.Provider value={{ theme, resolvedTheme, busy: loading || saving, storageError, setTheme, reloadTheme }}>
      {children}
    </ThemeContext.Provider>
  )
}

export function useTheme() {
  const context = useContext(ThemeContext)
  if (!context) throw new Error('Тема доступна внутри ThemeProvider')
  return context
}
