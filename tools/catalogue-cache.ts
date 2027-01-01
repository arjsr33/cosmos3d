import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

// The edge rule accepts only these public catalogues with an eight-character
// Vite fingerprint. New families require a deliberate change on both sides.
const families = ['black-holes', 'cosmic-catalog', 'exoplanets', 'index', 'stellar-surveys', 'survey-catalog', 'virgo-catalog']

export function cataloguePaths (paths: unknown): string[] {
  assert.ok(Array.isArray(paths) && paths.length === families.length, 'Expected seven catalogue paths')
  const missing = new Set(families)
  for (const path of paths) {
    assert.equal(typeof path, 'string')
    const match = /^assets\/([a-z-]+)-[A-Za-z0-9_-]{8}\.json$/.exec(path)
    assert.ok(match && missing.delete(match[1]), 'Malformed, duplicate or unexpected catalogue name')
  }
  return paths
}

export function catalogueManifest (paths: unknown, read: (path: string) => Buffer) {
  return Object.fromEntries(cataloguePaths(paths).map(path => {
    const bytes = read(path)
    JSON.parse(bytes.toString('utf8'))
    return [path, createHash('sha256').update(bytes).digest('hex')]
  }))
}

// Treat build output as data. Never follow redirects or take an origin from
// the manifest. The verification job has no publisher credentials.
export async function verifyCatalogues (manifest: Record<string, string>, request = fetch, waits = [0, 2, 5, 10, 20]) {
  const paths = cataloguePaths(Object.keys(manifest))
  for (const path of paths) {
    const hash = manifest[path]
    assert.ok(typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash), 'Invalid catalogue digest')
  }
  const pending = new Map<string, string>()
  for (const origin of ['https://cosmos3d.org', 'https://www.cosmos3d.org']) {
    for (const path of paths) pending.set(origin + '/' + path, manifest[path])
  }

  // A first request can warm a cold edge. Retry only outstanding files.
  for (const wait of waits) {
    if (wait) await delay(wait * 1000)
    await Promise.all([...pending].map(async ([url, hash]) => {
      try {
        const response = await request(url, {
          redirect: 'error', signal: AbortSignal.timeout(15000),
          headers: { 'User-Agent': 'Cosmos3D release verification' }
        })
        const type = response.headers.get('content-type')?.split(';')[0].trim()
        const policy = response.headers.get('cache-control')?.toLowerCase().split(/\s*,\s*/)
        if (response.status !== 200 || type !== 'application/json' ||
            !policy?.includes('public') || !policy.includes('immutable')) {
          await response.body?.cancel()
          console.warn('Unexpected HTTP status or catalogue headers', response.status, url)
          return
        }
        const digest = createHash('sha256').update(new Uint8Array(await response.arrayBuffer())).digest('hex')
        if (digest !== hash) {
          console.warn('Catalogue content mismatch', url)
        } else if (response.headers.get('cf-cache-status') === 'HIT') {
          pending.delete(url)
        } else {
          console.warn('Waiting for an edge cache hit', url)
        }
      } catch {
        console.warn('Catalogue request failed', url)
      }
    }))
    if (!pending.size) return
  }
  throw new Error('Could not verify cached release bytes for ' + [...pending.keys()].join(', '))
}
