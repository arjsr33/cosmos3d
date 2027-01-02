import type { PlanetRow } from '../src/datasets.ts'
import { targetAt } from './target.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { SpaceRoutes } from '../src/routes.ts'
import { Stellar } from '../src/stellar.ts'
import { Exoplanets } from '../src/catalogues/exoplanets.ts'
import { Color } from 'three'
import type { AtlasNode } from '../src/atlas.ts'
import { stellarField } from '../src/stellar-field.ts'

const routes = SpaceRoutes
const data = Exoplanets
const hosts = Stellar.catalogue(data)

test('an interrupted star map warmup preserves coordinates, colors and nearest hosts', () => {
  const local = Stellar.catalogue(data)
  const sun: AtlasNode = { ...local[0], id: 'Sun', position: [0, 0, Stellar.centerDistance], color: '#ffc776' }
  const field = stellarField(sun, local)
  assert.equal(field.prepareSlice(), false)
  assert.equal(local[local.length - 1].point, undefined)
  const result = field.finish()
  assert.equal(field.prepareSlice(), true)
  assert.equal(result.positions.length, (1 + local.length) * 3)
  assert.deepEqual(result.positions, Float32Array.from([sun, ...local].flatMap(s => s.position)))
  assert.deepEqual(result.colors, Float32Array.from([sun, ...local].flatMap(s => new Color(s.color).toArray())))
  assert.equal(result.systemsNear(sun), field.finish().systemsNear(sun))
  for (const origin of [sun, local[100]]) {
    const distance = (p: AtlasNode) => Math.hypot(...p.position.map((n, i) => n - origin.position[i]))
    const expected = local.filter(s => s !== origin).sort((a, b) => distance(a) - distance(b))
    assert.deepEqual(result.systemsNear(origin).slice(0, 16), expected.slice(0, 16))
  }
})

function near (actual: number, expected: number, tolerance = 1e-8) {
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} should be near ${expected}`)
}

test('galactic axes place the Sun on the Orion Spur side of the map', () => {
  const d = Stellar.centerDistance
  const [x, y, z] = Stellar.position(0, 0, d)
  near(x, 0)
  near(y, 0)
  near(z, 0)
  near(Stellar.position(90, 0, 10)[0], -10)
  near(Stellar.position(0, 90, 10)[1], 10)
  near(Stellar.position(180, 0, 10)[2], d + 10)
})

test('all mapped hosts preserve their heliocentric distances and valid planet data', () => {
  assert.equal(hosts.length, 4849)
  assert.equal(hosts.reduce((n, host) => n + host.worlds.length, 0), 6460)
  for (const host of hosts) {
    const [x, y, z] = host.position
    assert.ok(host.distance > 0 && host.worlds.length > 0)
    near(Math.hypot(x, y, z - Stellar.centerDistance), host.distance)
    for (const world of host.worlds) {
      for (const value of [world.period, world.axis, world.radius]) {
        assert.ok(value === null || (Number.isFinite(value) && value > 0), world.name)
      }
      assert.ok(world.e === null || (world.e >= 0 && world.e < 1), world.name)
    }
  }
})

test('common and catalogue names both find nearby stars and planets', () => {
  const proxima = hosts.find(h => h.id === 'Proxima Cen')!
  near(proxima.distance, 4.244, .001)
  const b = proxima.worlds.find(w => w.name === 'Proxima Centauri b')!
  assert.ok(b.search.includes(Stellar.searchKey('proxima cen b')))
  assert.ok(b.search.includes(Stellar.searchKey('Proxima Centauri B')))
  const trappist = hosts.find(h => h.id === 'TRAPPIST-1')!
  near(trappist.distance, 40.54, .01)
  assert.equal(trappist.worlds.length, 7)
})

test('every host, star and planet resolves to its own target alongside the Solar System', () => {
  const map = routes.create()
  const galaxy = map.add(map.root, 'Milky Way')
  map.add(galaxy, 'Solar System')
  let opened: unknown[] = []
  Stellar.register(map, galaxy, hosts, (star, item) => { opened = [star, item] })
  for (const host of hosts) {
    for (const [route, target] of [[host.route, undefined], [host.star, host], ...host.worlds.map(w => [w.route, w] as const)] as const) {
      const resolved = map.resolve(route.href)
      assert.equal(resolved, route)
      resolved.open!(resolved, false)
      assert.equal(opened[0], host)
      assert.equal(opened[1], target)
    }
  }
  assert.equal(targetAt(map, '#/milky-way/trappist-1/planets/trappist-1-e').name, 'TRAPPIST-1 e')
})

test('orbital estimates are flagged and require enough data for Kepler’s third law', () => {
  const worlds: PlanetRow[] = [
    ['Sample b', 365.25, null, 0, 1, ''],
    ['Sample c', null, 4, null, null, ''],
    ['Sample d', null, null, null, null, '']
  ]
  const sample = (mass: number | null) => Stellar.catalogue([['Sample', 0, 0, 10, 5600, mass, 1, worlds]])[0].worlds
  const [b, c, d] = sample(1)
  near(b.axis, 1)
  assert.equal(b.estimated, 'axis')
  near(c.period, 8 * 365.25)
  assert.equal(c.estimated, 'period')
  assert.equal(d.period, null)
  assert.equal(d.axis, null)
  assert.equal(d.estimated, null)
  assert.equal(sample(null)[0].axis, null)
  assert.equal(sample(null)[1].period, null)
})
