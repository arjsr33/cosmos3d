import assert from 'node:assert/strict'
import test from 'node:test'
import { catalogueManifest, verifyCatalogues } from '../tools/catalogue-cache.ts'

const names = ['black-holes', 'exoplanets', 'stellar-surveys', 'virgo-catalog', 'cosmic-catalog', 'survey-catalog', 'index']
const paths = names.map(name => 'assets/' + name + '-Ab_94-dZ.json')
const data = Buffer.from('{"example":1}')
const manifest = catalogueManifest(paths, () => data)

function response (status = 'HIT', body = data.toString()) {
  return new Response(body, { headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'public, max-age=31536000, immutable',
    'CF-Cache-Status': status
  } })
}

test('a new fingerprint for every catalogue is picked up on both hosts without redirects', async () => {
  const next = paths.map(path => path.replace('Ab_94-dZ', 'B5AFR79w'))
  const updated = catalogueManifest(next, () => data)
  const seen: string[] = []
  const cold = 'https://www.cosmos3d.org/' + next[0]
  await verifyCatalogues(updated, async (url, init) => {
    assert.equal(init?.redirect, 'error')
    seen.push(String(url))
    return response(url === cold && seen.indexOf(cold) === seen.length - 1 ? 'MISS' : 'HIT')
  }, [0, 0])
  const expected = ['cosmos3d.org', 'www.cosmos3d.org'].flatMap(host => next.map(path => 'https://' + host + '/' + path))
  assert.deepEqual(seen.sort(), [...expected, cold].sort())
})

test('only one correctly named file per catalogue is accepted before reading or fetching anything', async () => {
  let requests = 0
  for (const invalid of [
    paths.slice(1), [...paths, 'assets/deep-Ab_94-dZ.json'],
    ...['assets/index-12345678.json', 'assets/nearby-12345678.json', 'assets/black-holes-short.json',
      'assets/black-holes-12345678.json?x', 'assets/black-holes-12345678.json\n', 'assets/black-holes-123/5678.json',
      '../index.html', 'https://example.org/file.json'].map(path => [path, ...paths.slice(1)])
  ]) {
    assert.throws(() => catalogueManifest(invalid, () => { requests++; return data }))
    const untrusted = Object.fromEntries(invalid.map(path => [path, '0'.repeat(64)]))
    await assert.rejects(verifyCatalogues(untrusted, async () => { requests++; return response() }, [0]))
  }
  assert.equal(requests, 0)
  assert.throws(() => catalogueManifest(paths, () => Buffer.from('<html>error</html>')))
})

test('wrong bytes, a bypass and a non-JSON response each fail the live check', async () => {
  for (const bad of [() => response('HIT', '{}'), () => response('DYNAMIC'), () => new Response('not JSON')]) {
    await assert.rejects(verifyCatalogues(manifest, async url =>
      url === 'https://cosmos3d.org/' + paths[0] ? bad() : response(), [0]), /Could not verify cached release bytes/)
  }
})
