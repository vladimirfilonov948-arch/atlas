import { useSyncExternalStore } from 'react'
import { atlasRepository } from '../data/repository'

type Status = 'unavailable' | 'preparing' | 'ready' | 'incomplete'
interface OfflineState {
  status: Status
  update: boolean
  busy: boolean
  notice?: string | undefined
}

let state: OfflineState = { status: 'unavailable', update: false, busy: false }
const listeners = new Set<() => void>()
let registration: ServiceWorkerRegistration | undefined
let starting = false
let reloading = false
let checkRevision = 0
let lastUpdateCheck = 0

function setState(next: Partial<OfflineState>) {
  state = { ...state, ...next }
  listeners.forEach((listener) => listener())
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

function ask(worker: ServiceWorker, message: string) {
  return new Promise<string>((resolve, reject) => {
    const channel = new MessageChannel()
    const timer = window.setTimeout(() => finish(), 12000)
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
  if (revision === checkRevision) setState({ status: status === 'ready' ? 'ready' : 'incomplete' })
}

function observe(worker: ServiceWorker | null | undefined) {
  worker?.addEventListener('statechange', () => {
    if (worker.state === 'installed' && navigator.serviceWorker.controller) setState({ update: true })
    if (worker.state === 'redundant' && !navigator.serviceWorker.controller) setState({ status: 'incomplete' })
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
        location.reload()
        return
      }
      setState({ notice: 'Тренировка продолжается. Открой АТЛАС заново после завершения.' })
    } catch {
      setState({ notice: 'Открой АТЛАС заново, когда закончишь работу.' })
    }
  }
  setState({ busy: false })
  await verify(worker)
}

function checkOnReturn() {
  if (!registration || document.visibilityState === 'hidden') return
  const worker = navigator.serviceWorker.controller
  if (worker) void verify(worker)
  // Recheck on reopening the app without repeatedly polling in the background.
  if (navigator.onLine && Date.now() - lastUpdateCheck >= 60000) {
    lastUpdateCheck = Date.now()
    void registration.update().catch(() => undefined)
  }
}

export async function startOffline() {
  if (!supported() || starting) return
  if (registration) {
    if (navigator.serviceWorker.controller) await verify(navigator.serviceWorker.controller)
    else {
      setState({ status: 'preparing' })
      void registration.update().catch(() => setState({ status: 'incomplete' }))
    }
    return
  }
  starting = true
  setState({ status: 'preparing' })
  try {
    const base = import.meta.env.BASE_URL
    registration = await navigator.serviceWorker.register(base + 'sw.js', { scope: base, updateViaCache: 'none' })
    navigator.serviceWorker.addEventListener('controllerchange', () => void controllerChanged())
    document.addEventListener('visibilitychange', checkOnReturn)
    window.addEventListener('online', checkOnReturn)
    registration.addEventListener('updatefound', () => observe(registration?.installing))
    observe(registration.installing)
    const worker = navigator.serviceWorker.controller
    setState({ update: Boolean(registration.waiting && worker) })
    lastUpdateCheck = Date.now()
    if (worker) await verify(worker)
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
    reloading = true
    const result = await ask(worker, 'atlas:activate')
    if (result === 'accepted') return
    reloading = false
    setState({ busy: false, notice: result === 'other-tabs'
      ? 'Закрой остальные вкладки АТЛАСА и попробуй снова.' : 'Новая версия пока не готова. Попробуй ещё раз с интернетом.' })
  } catch {
    reloading = false
    setState({ busy: false, notice: 'Обновление пока недоступно. Текущая версия продолжит работу.' })
  }
}
