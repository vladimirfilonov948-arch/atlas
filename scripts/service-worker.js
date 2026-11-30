// The production build prepends BUILD with the release ID and asset integrity hashes.
const scope = self.registration.scope
const prefix = 'atlas-assets:' + scope + ':'
const cacheName = prefix + BUILD.release
const shellURL = new URL('index.html', scope).href
const resources = new Map(BUILD.entries.map(([path, integrity]) => [new URL(path, scope).href, integrity]))

function requestFor(url) {
  return new Request(url, { mode: 'same-origin', credentials: 'same-origin', cache: 'reload', integrity: resources.get(url) })
}

async function prepare() {
  const cache = await caches.open(cacheName)
  const keys = new Set((await cache.keys()).map(({ url }) => url))
  if ([...resources.keys()].some((url) => !keys.has(url))) {
    await cache.addAll([...resources.keys()].map(requestFor))
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(prepare())
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const old = (await caches.keys()).filter((name) => name.startsWith(prefix) && name !== cacheName)
    await Promise.allSettled(old.map((name) => caches.delete(name)))
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || !request.url.startsWith(scope)) return
  if (new URL(request.url).pathname === new URL('sw.js', scope).pathname) return
  const url = request.mode === 'navigate' && !resources.has(request.url) ? shellURL : request.url
  if (!resources.has(url)) return
  event.respondWith((async () => {
    const saved = await caches.match(url, { cacheName }).catch(() => undefined)
    if (saved) return saved
    // Use the same build's bytes even if a deployment changed on the server.
    return fetch(requestFor(url))
  })())
})

self.addEventListener('message', (event) => {
  const reply = event.ports[0]
  if (!reply || !event.source?.url?.startsWith(scope)) return
  if (event.data === 'atlas:release') reply.postMessage(JSON.stringify({ version: BUILD.version, notes: BUILD.notes }))
  if (event.data === 'atlas:status') {
    event.waitUntil(prepare().then(() => reply.postMessage('ready'), () => reply.postMessage('incomplete')))
  }
  if (event.data === 'atlas:activate') {
    event.waitUntil((async () => {
      const tabs = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
        .filter((tab) => tab.url.startsWith(scope))
      if (tabs.length !== 1 || tabs[0].id !== event.source.id) {
        reply.postMessage('other-tabs')
        return
      }
      try {
        await prepare()
        await self.skipWaiting()
        reply.postMessage('accepted')
      } catch {
        reply.postMessage('incomplete')
      }
    })())
  }
})
