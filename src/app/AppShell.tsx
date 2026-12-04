import { ContextHelp } from "../features/wellness/ContextHelp"
import { CalendarDays, CircleCheck, Ellipsis, LoaderCircle, Moon, Settings, Sun, TriangleAlert, Wifi, WifiOff, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, matchPath, NavLink, Outlet, useLocation } from 'react-router-dom'
import { moreNavigation, navigation, primaryNavigation, sections, settings } from './sections'
import { connectionLabels, useOffline } from './offline'
import { useTheme } from './theme'
import { useScreenKeyboard } from './useScreenKeyboard'

const weekday = new Intl.DateTimeFormat('ru-RU', { weekday: 'long' })
const dayAndMonth = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' })
const progressionPath = '/workouts/progression/:templateId/:positionId'

function Brand() {
  return (
    <Link to="/" className="brand" aria-label="АТЛАС, главная">
      <img src={`${import.meta.env.BASE_URL}atlas.svg`} width="38" height="38" alt="" />
      <span className="brand-wordmark">АТЛАС</span>
    </Link>
  )
}

function ThemeToggle() {
  const { resolvedTheme, setTheme, busy } = useTheme()
  const dark = resolvedTheme === 'dark'
  const Icon = dark ? Sun : Moon
  const label = dark ? 'Включить светлую тему' : 'Включить тёмную тему'
  return (
    <button type="button" className="icon-button" aria-label={label} title={label} disabled={busy}
      onClick={() => setTheme(dark ? 'light' : 'dark')}>
      <Icon size={19} aria-hidden="true" />
    </button>
  )
}

function Sidebar() {
  const session = useLocation().pathname.startsWith("/workouts/session/")
  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <Brand />
        <p>Дневник тренировок</p>
      </div>
      <nav className="sidebar-nav" aria-label="Основные разделы">
        {navigation.map(({ path, title, icon: Icon }) => (
          <NavLink key={path} to={path} end={session || path !== sections.workouts.path} className={session && path === "/" ? "sidebar-link active" : "sidebar-link"}>
            <Icon size={19} aria-hidden="true" />
            {title}
          </NavLink>
        ))}
      </nav>
      <div className="sidebar-footer">
        <NavLink to={settings.path} end className="sidebar-link">
          <Settings size={19} aria-hidden="true" />
          {settings.title}
        </NavLink>
      </div>
    </aside>
  )
}

function MobileNavigation() {
  const dialog = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const { pathname } = useLocation()
  const onProgression = matchPath(progressionPath, pathname) !== null
  const moreActive = onProgression || [...moreNavigation, settings].some(({ path }) => matchPath(path, pathname) !== null)

  function showMore() {
    dialog.current?.showModal()
    setOpen(true)
  }

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 768px)')
    const closeOnDesktop = () => {
      if (desktop.matches && dialog.current?.open) dialog.current.close()
    }
    desktop.addEventListener('change', closeOnDesktop)
    return () => desktop.removeEventListener('change', closeOnDesktop)
  }, [])

  useEffect(() => {
    if (dialog.current?.open) dialog.current.close()
  }, [pathname])

  return (
    <>
      <nav className="mobile-nav" aria-label="Основные разделы">
        {primaryNavigation.map(({ path, title, icon: Icon }) => (
          <NavLink key={path} to={path} end className={pathname.startsWith("/workouts/session/") && path === "/" ? "mobile-link active" : "mobile-link"}>
            <Icon size={20} aria-hidden="true" />
            {title}
          </NavLink>
        ))}
        <button className="mobile-link" type="button" ref={trigger} onClick={showMore}
          data-section-active={moreActive} aria-expanded={open} aria-haspopup="dialog" aria-controls="more-menu">
          <Ellipsis size={21} aria-hidden="true" />
          Ещё
        </button>
      </nav>

      <dialog id="more-menu" ref={dialog} className="more-dialog" aria-labelledby="more-title"
        onClose={() => {
          setOpen(false)
          if (document.activeElement === document.body) trigger.current?.focus()
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close()
        }}>
        <div className="more-content">
          <div className="flex items-center justify-between gap-3">
            <h2 id="more-title">Ещё разделы</h2>
            <button type="button" className="icon-button" aria-label="Закрыть меню" autoFocus
              onClick={() => dialog.current?.close()}>
              <X size={20} aria-hidden="true" />
            </button>
          </div>
          {[...moreNavigation, settings].map(({ path, title, icon: Icon }) => (
            <NavLink key={path} to={path} end={path !== sections.workouts.path || !onProgression}
              className="sidebar-link" onClick={() => dialog.current?.close()}>
              <Icon size={19} aria-hidden="true" />
              {title}
            </NavLink>
          ))}
        </div>
      </dialog>
    </>
  )
}

export function AppShell() {
  const { pathname, search } = useLocation()
  const readingGuide = pathname === settings.path && new URLSearchParams(search).has('guide')
  const previousPath = useRef(pathname)
  const { storageError } = useTheme()
  const offline = useOffline()
  const disconnected = offline.connection === 'offline' || offline.connection === 'unreachable'
  const connectionLabel = disconnected && offline.status === 'ready' ? 'Автономный режим'
    : offline.status === 'preparing' ? 'Подготовка автономных ресурсов'
    : offline.status === 'incomplete' ? 'Ошибка подготовки автономных ресурсов'
    : offline.status === 'ready' ? 'Готов к автономной работе' : connectionLabels[offline.connection]
  const NetworkIcon = disconnected && offline.status === 'ready' ? WifiOff
    : offline.status === 'preparing' ? LoaderCircle
    : offline.status === 'incomplete' ? TriangleAlert
    : offline.status === 'ready' ? CircleCheck : disconnected ? WifiOff : Wifi
  const currentPage = [...navigation, settings].find(({ path }) => matchPath(path, pathname) !== null)
  const title = currentPage?.title ?? (pathname === '/start' ? 'Персональный старт' :
    matchPath('/workouts/session/:sessionId', pathname) ? 'Тренировка' :
    matchPath(progressionPath, pathname) ? 'Прогрессия' : 'Страница не найдена'
  )
  const now = new Date()
  useScreenKeyboard()

  useEffect(() => {
    document.title = `${title} · АТЛАС`
    if (previousPath.current !== pathname) {
      previousPath.current = pathname
      window.scrollTo({ top: 0 })
      document.getElementById('page-title')?.focus({ preventScroll: true })
    }
  }, [title, pathname])

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">К содержанию</a>
      <Sidebar />
      <div className="app-body">
        <header className="topbar">
          <div className="topbar-inner">
            <div className="mobile-brand"><Brand /></div>
            <div className="topbar-date">
              <CalendarDays size={17} aria-hidden="true" />
              <span>{weekday.format(now)}, {dayAndMonth.format(now)}</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="atlas-network-status" role="img" aria-label={connectionLabel} title={connectionLabel}>
                <NetworkIcon size={17} aria-hidden="true" />
              </span>
              <ThemeToggle />
              <NavLink to={settings.path} end className="icon-button mobile-settings" aria-label={settings.title}>
                <Settings size={19} aria-hidden="true" />
              </NavLink>
            </div>
          </div>
        </header>
        <main id="main-content" tabIndex={-1} className="main-content">
          {storageError && <p className="storage-error" role="alert">{storageError}</p>}
          {offline.connectionNotice && <p className="app-release-notice" role="status">{offline.connectionNotice}</p>}
          {offline.update && !offline.deferred && currentPage !== settings && !matchPath('/workouts/session/:sessionId', pathname) && <p className="app-release-notice">
            <Link to={settings.path}>Доступно обновление АТЛАСА</Link>
          </p>}
          {!readingGuide && <ContextHelp key={pathname + ":intro"} path={pathname} intro />}
          <Outlet />
          {pathname !== sections.workouts.path && <ContextHelp key={pathname} path={pathname} />}
          {pathname === '/' && offline.status === 'ready' && <p className="app-release-notice" role="status">АТЛАС готов к работе без интернета</p>}
        </main>
      </div>
      <MobileNavigation />
    </div>
  )
}
