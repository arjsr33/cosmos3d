/// <reference lib="webworker" />

// The compiler injects the release identifier. Scope cache names by site
// path as several sites can share one origin.
declare const revision: string
declare const shell: string[]
declare const catalogues: string[]
const worker = self as unknown as ServiceWorkerGlobalScope
const scope = worker.registration.scope
const prefix = 'cosmos3d:' + scope + ':'
const store = prefix + revision
const origin = new URL(scope)
worker.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(store)
    // Vite fingerprints these URLs. Reuse the module, font and styles
    // already downloaded by the first navigation. Refresh unversioned files.
    await cache.addAll(shell.map(name => new Request(new URL(name, scope), {
      cache: name.startsWith('assets/') ? 'force-cache' : 'reload'
    })))
  })())
})

worker.addEventListener('activate', event => {
  event.waitUntil((async () => {
    try {
      const previous = (await caches.keys()).filter(name => name !== store &&
        (name.startsWith(prefix) || name.startsWith('3dspace:' + scope + ':')))
      if (previous.length) {
        const current = await caches.open(store)
        // Activation can see the final contents of the outgoing worker. Never
        // download missing catalogues, copy unversioned files or cross site scopes.
        const old = await Promise.all(previous.reverse().map(name => caches.open(name)))
        await Promise.allSettled(catalogues.map(async path => {
          const url = new URL(path, scope).href
          for (const cache of old) {
            const response = await cache.match(url, { ignoreVary: true })
            if (response?.url === url && response.status === 200 && response.type === 'basic' &&
                !/no-store/i.test(response.headers.get('cache-control') || '')) {
              await current.put(url, response)
              return
            }
          }
        }))
        await Promise.allSettled(previous.map(name => caches.delete(name)))
      }
    } catch { /* Cache migration is optional even if storage is unavailable. */ }
    await worker.clients.claim()
  })())
})

// Fetch navigation online first. The installed release is an offline fallback.
worker.addEventListener('fetch', event => {
  const request = event.request
  if (request.method !== 'GET' || !request.url.startsWith(scope) || request.headers.has('Range')) return
  const relative = request.url.slice(scope.length)
  if (request.cache === 'no-store') return
  const url = new URL(request.url)
  if (request.mode === 'navigate' && (url.pathname === origin.pathname || url.pathname === origin.pathname + 'index.html')) {
    event.respondWith(fetch(request).catch(async () =>
      (await caches.open(store)).match(new URL('index.html', scope)).then(r => r || Response.error())))
    return
  }
  if (shell.includes(relative) && relative !== 'index.html') {
    // Precache uses a synthetic request. A browser module fetch may include
    // Origin even on the same host. Only these build-listed static files are
    // identical for every client, regardless of the server's Vary header.
    event.respondWith(caches.match(request, { cacheName: store, ignoreVary: true }).then(r => r || fetch(request), () => fetch(request)))
    return
  }
  // The search worker already retains its own catalogue in IndexedDB.
  if (/^assets\/(nearby|deep)-.*\.json$/.test(relative)) return
  if (!/^api\/entry-[a-f0-9]{32}\.bin$/.test(relative) &&
      !/^(?:assets|textures)\/[\w./%-]+\.(?:bin|json|webp|png|jpg)(?:\?v=17)?$/i.test(relative)) return
  event.respondWith((async () => {
    let storage: Cache | undefined
    try {
      storage = await caches.open(store)
      if (request.cache !== 'reload' && request.cache !== 'no-cache') {
        const saved = await storage.match(request)
        if (saved) return saved
      }
    } catch { /* Use the network when storage isn't available. */ }
    const response = await fetch(request)
    if (storage && response.status === 200 && response.type === 'basic' &&
        !/no-store/i.test(response.headers.get('cache-control') || '')) {
      event.waitUntil(storage.put(request, response.clone()).catch(() => {}))
    }
    return response
  })())
})

export {}
