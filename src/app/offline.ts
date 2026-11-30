import { useSyncExternalStore } from 'react'
import { atlasRepository } from '../data/repository'

type Connection = 'checking' | 'online' | 'offline' | 'unreachable'
type UpdateStatus = 'downloading' | 'ready' | 'installing' | 'installed' | 'failed'
type Release = { version: string; notes: string[] }
type Status = 'unavailable' | 'preparing' | 'ready' | 'incomplete'
interface OfflineState {
  status: Status
  update: boolean
  busy: boolean
  notice?: string | undefined
  connection: Connection
  connectionNotice?: string | undefined
  updateStatus?: UpdateStatus | undefined
  release?: Release | undefined
  deferred?: boolean | undefined
}

let state: OfflineState = { status: 'unavailable', update: false, busy: false, connection: 'checking' }
const listeners = new Set<() => void>()
let registration: ServiceWorkerRegistration | undefined
let starting = false
let reloading = false
let checkRevision = 0
let lastUpdateCheck = 0
let monitoring = false
let connectionRevision = 0
let connectionTimer: number | undefined
let preparationRetry: number | undefined
const observedRegistrations = new WeakSet<ServiceWorkerRegistration>()
const observedWorkers = new WeakSet<ServiceWorker>()
const installMarker = 'atlas:verify-installed-update'

export const connectionLabels: Record<Connection, string> = {
  checking: 'Проверяется',
  online: 'Подключено',
  offline: 'Автономный режим',
  unreachable: 'Сервер недоступен',
}

export function deferOfflineUpdate() {
  setState({ deferred: true })
}

function setState(next: Partial<OfflineState>) {
  state = { ...state, ...next }
  listeners.forEach((listener) => listener())
  if (state.status === 'incomplete' && preparationRetry === undefined) {
    preparationRetry = window.setTimeout(() => {
      preparationRetry = undefined
      if (!navigator.onLine || document.visibilityState === 'hidden') return
      void startOffline()
    }, 30000)
  }
  if (state.status === 'ready' && preparationRetry !== undefined) {
    window.clearTimeout(preparationRetry)
    preparationRetry = undefined
  }
}

export function useOffline() {
  return useSyncExternalStore((listener) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }, () => state)
}

function supported() {
  return import.meta.env.PROD && window.isSecureContext && 'serviceWorker' in navigator
}

function ask(worker: ServiceWorker, message: string, timeout = 12000) {
  return new Promise<string>((resolve, reject) => {
    const channel = new MessageChannel()
    const timer = window.setTimeout(() => finish(), timeout)
    function finish(response?: string) {
      window.clearTimeout(timer)
      channel.port1.close()
      if (response === undefined) reject(new Error('Нет ответа от автономного хранилища.'))
      else resolve(response)
    }
    channel.port1.onmessage = (event: MessageEvent<string>) => finish(event.data)
    try { worker.postMessage(message, [channel.port2]) } catch { finish() }
  })
}

async function verify(worker: ServiceWorker) {
  const revision = ++checkRevision
  const status = await ask(worker, 'atlas:status').catch(() => 'incomplete')
  if (revision !== checkRevision) return
  setState({ status: status === 'ready' ? 'ready' : 'incomplete' })
  let expected: string | null
  try { expected = sessionStorage.getItem(installMarker) } catch { return }
  if (!expected) return
  try {
    await atlasRepository.getActiveSession()
    if (revision !== checkRevision) return
    if (status !== 'ready' || (expected !== 'unknown' && expected !== __ATLAS_VERSION__)) throw new Error('Версия или кэш не подтверждены')
    sessionStorage.removeItem(installMarker)
    setState({ updateStatus: 'installed', release: { version: __ATLAS_VERSION__, notes: [] } })
  } catch {
    setState({ updateStatus: 'failed', notice: 'Не удалось проверить автономные ресурсы или локальные данные после обновления.' })
  }
}

async function readRelease(worker: ServiceWorker) {
  try {
    const result: Release = JSON.parse(await ask(worker, 'atlas:release', 2000))
    if (typeof result.version === 'string' && Array.isArray(result.notes) &&
      result.notes.every((note) => typeof note === 'string') &&
      (worker === registration?.installing || worker === registration?.waiting)) setState({ release: result })
  } catch { /* Older workers do not send this message. */ }
}

function markUpdateReady(worker: ServiceWorker) {
  setState({ update: true, updateStatus: 'ready' })
  void readRelease(worker)
}

function observe(worker: ServiceWorker | null | undefined) {
  if (!worker || observedWorkers.has(worker)) return
  observedWorkers.add(worker)
  const updating = !!navigator.serviceWorker.controller
  if (updating && worker.state === 'installing') {
    setState({ updateStatus: 'downloading', deferred: false, release: undefined, notice: undefined })
    void readRelease(worker)
  }
  worker.addEventListener('statechange', () => {
    if (worker.state === 'installed' && navigator.serviceWorker.controller) markUpdateReady(worker)
    if (worker.state === 'redundant') {
      if (!navigator.serviceWorker.controller) setState({ status: 'incomplete' })
      else if (updating && !registration?.waiting) {
        setState({ update: false, updateStatus: 'failed', notice: 'Новая версия пока не готова. Текущая версия продолжит работу.' })
      }
    }
  })
}

async function probeConnection(announce = false) {
  const revision = ++connectionRevision
  let connection: Connection = navigator.onLine ? 'online' : 'offline'
  if (connection === 'online' && supported()) {
    const abort = new AbortController()
    const timeout = window.setTimeout(() => abort.abort(), 5000)
    try {
      const response = await fetch(import.meta.env.BASE_URL + 'sw.js', {
        method: 'HEAD', cache: 'no-store', signal: abort.signal,
      })
      if (!response.ok || !/javascript|ecmascript/i.test(response.headers.get('Content-Type') ?? '')) connection = 'unreachable'
    } catch { connection = 'unreachable' }
    finally { window.clearTimeout(timeout) }
  }
  if (revision !== connectionRevision) return
  const previous = state.connection
  setState({ connection })
  if (!announce || previous === connection) return
  window.clearTimeout(connectionTimer)
  const connectionNotice = connection === 'online' ? 'Подключение восстановлено.'
    : state.status === 'ready' ? 'Автономный режим. Все изменения сохраняются на устройстве.'
      : 'Связь недоступна. Автономные ресурсы ещё не готовы.'
  setState({ connectionNotice })
  connectionTimer = window.setTimeout(() => setState({ connectionNotice: undefined }), 4500)
}

function monitorConnection() {
  if (monitoring) return
  monitoring = true
  void probeConnection()
  if (supported()) navigator.serviceWorker.addEventListener('controllerchange', () => void controllerChanged())
  window.addEventListener('offline', () => void probeConnection(true))
  window.addEventListener('online', () => {
    void probeConnection(true)
    if (!navigator.serviceWorker?.controller) void startOffline()
    else checkOnReturn(true)
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    void probeConnection()
    if (!navigator.serviceWorker?.controller) void startOffline()
    else checkOnReturn()
  })
}

async function controllerChanged() {
  const worker = navigator.serviceWorker.controller
  setState({ update: Boolean(registration?.waiting) })
  if (!worker) return
  if (reloading) {
    reloading = false
    try {
      if (!await atlasRepository.getActiveSession()) {
        try { sessionStorage.setItem(installMarker, state.release?.version ?? 'unknown') } catch { /* Storage may be restricted. */ }
        location.reload()
        return
      }
      setState({ notice: 'Тренировка продолжается. Открой АТЛАС заново после завершения.' })
    } catch {
      setState({ notice: 'Открой АТЛАС заново, когда закончишь работу.' })
    }
  }
  setState({ busy: false, updateStatus: registration?.waiting ? 'ready' : undefined })
  await verify(worker)
}

function checkOnReturn(force = false) {
  if (!registration || document.visibilityState === 'hidden') return
  const worker = navigator.serviceWorker.controller
  if (worker) void verify(worker)
  // Recheck on reopening the app without repeatedly polling in the background.
  if (navigator.onLine && (force || Date.now() - lastUpdateCheck >= 60000)) {
    lastUpdateCheck = Date.now()
    void registration.update().catch(() => { if (!worker) setState({ status: 'incomplete' }) })
  }
}

export async function startOffline() {
  monitorConnection()
  if (!supported() || starting) return
  if (registration && navigator.serviceWorker.controller) {
    await verify(navigator.serviceWorker.controller)
    return
  }
  starting = true
  setState({ status: 'preparing' })
  try {
    const base = import.meta.env.BASE_URL
    registration = await navigator.serviceWorker.register(base + 'sw.js', { scope: base, updateViaCache: 'none' })
    const registered = registration
    if (!observedRegistrations.has(registered)) {
      observedRegistrations.add(registered)
      registered.addEventListener('updatefound', () => observe(registered.installing))
    }
    if (!registration.installing && !registration.active) await registration.update()
    observe(registration.installing)
    const worker = navigator.serviceWorker.controller
    if (registration.waiting && worker) markUpdateReady(registration.waiting)
    lastUpdateCheck = Date.now()
    if (worker) await verify(worker)
    else if (!registration.installing && !registration.active) setState({ status: 'incomplete' })
  } catch {
    setState({ status: 'incomplete' })
  } finally {
    starting = false
  }
}

export async function applyOfflineUpdate() {
  const worker = registration?.waiting
  if (!worker || !state.update || state.busy) return
  setState({ busy: true, notice: undefined })
  try {
    if (await atlasRepository.getActiveSession()) {
      setState({ busy: false, notice: 'Сначала закончи текущую тренировку.' })
      return
    }
    setState({ updateStatus: 'installing' })
    reloading = true
    const result = await ask(worker, 'atlas:activate')
    if (result === 'accepted') return
    reloading = false
    setState({ busy: false, updateStatus: result === 'other-tabs' ? 'ready' : 'failed', notice: result === 'other-tabs'
      ? 'Закрой остальные вкладки АТЛАСА и попробуй снова.' : 'Новая версия пока не готова. Попробуй ещё раз с интернетом.' })
  } catch {
    reloading = false
    setState({ busy: false, updateStatus: 'failed', notice: 'Обновление пока недоступно. Текущая версия продолжит работу.' })
  }
}
