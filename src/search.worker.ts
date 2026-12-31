import { createIndex, type Entry, type Query } from './search.ts'
import nearby from '../.generated/search/nearby.json?url'
import deep from '../.generated/search/deep.json?url'
import solar from '../.generated/search/solar.json?raw'

// Only parse the embedded rows on fallback or a direct Solar System link.
// A successful nearby shard already contains every one of these destinations.
const solarRows = (): Entry[] => JSON.parse(solar)

const index = createIndex()
let latest: Query
let started = false
let pending = true
let failed = false

function reply () {
  postMessage({ ...index.find(latest), pending, failed, kinds: [...index.labels.keys()].sort() })
}

// Use the release-hashed URLs as keys. This cache contains public catalogue
// records only. No queries or browsing history are written to IndexedDB.
async function load (url: string): Promise<Entry[]> {
  let db: IDBDatabase | undefined
  try {
    db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('cosmos3d-search-' + new URL('.', self.location.origin + self.location.pathname).pathname, 1)
      request.onupgradeneeded = () => request.result.createObjectStore('indexes')
      request.onsuccess = () => resolve(request.result)
      request.onerror = request.onblocked = () => reject()
    })
    const cached = await new Promise<string | undefined>((resolve, reject) => {
      const get = db!.transaction('indexes').objectStore('indexes').get(url)
      get.onsuccess = () => resolve(get.result)
      get.onerror = () => reject()
    })
    if (cached) { const rows = JSON.parse(cached); db.close(); return rows }
  } catch { /* A private browser can disable database access. */ }
  try {
    const response = await fetch(url)
    if (!response.ok) throw Error('Search catalogue unavailable')
    const text = await response.text()
    const rows = JSON.parse(text)
    if (!db) return rows
    try {
      const store = db.transaction('indexes', 'readwrite').objectStore('indexes')
      const scan = store.openKeyCursor()
      scan.onsuccess = () => {
        const cursor = scan.result
        if (!cursor) return
        if (cursor.key !== nearby && cursor.key !== deep) store.delete(cursor.key)
        cursor.continue()
      }
      store.put(text, url)
    } catch { /* A quota error must not prevent a search. */ }
    return rows
  } finally { db?.close() }
}

self.onmessage = async ({ data }: MessageEvent<Query | { href: string }>) => {
  // A shared 3D link can open on a device without WebGL 2. Resolve it
  // directly, without building the full search index or guessing by name.
  if ('href' in data) {
    if (data.href.startsWith('#/milky-way/solar-system')) {
      const row = solarRows().find(entry => entry[2] === data.href)
      if (row) { postMessage(row); return }
    }
    for (const url of [nearby, deep]) {
      try {
        const row = (await load(url)).find(entry => entry[2] === data.href)
        if (row) { postMessage(row); return }
      } catch { /* Another shard may be cached offline. */ }
    }
    postMessage(null)
    return
  }
  latest = data
  if (started) return reply()
  started = true
  for (const url of [nearby, deep]) {
    try { index.append(await load(url)) } catch {
      failed = true
      if (url === nearby) index.append(solarRows())
    }
    pending = url !== deep
    reply()
  }
}
