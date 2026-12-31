import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { Matrix4, Vector3 } from 'three'
import { Catalog } from '../src/catalog.ts'
import { createMoonCache, decodeMoonTracks, LunarGuide, moonDate } from '../src/moon-tracks.ts'
import { Placement } from '../src/placement.ts'
import { Ephemeris } from '../src/ephemeris.ts'
import { Orbits } from '../src/orbits.ts'

const dir = path.join(import.meta.dirname, '../src/catalogues/tracks')
function load (key: string) {
  const b = fs.readFileSync(path.join(dir, key + '.bin'))
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer
}
const tracks = new Map(fs.readdirSync(dir).filter(f => f.endsWith('.bin'))
  .flatMap(f => [...decodeMoonTracks(load(f.slice(0, -4)))]))

test('each moon has a checked time range, DE440 or an explicit phase assumption', () => {
  assert.equal(tracks.size, 462)
  const names = Catalog.filter(b => b.parent).map(b => b.name)
  assert.deepEqual(names.filter(n => !tracks.has(n)).sort(), ['MK 2', 'Moon', 'S/2009 S1'])
  const matrix = new Matrix4()
  for (const [name, track] of tracks) {
    const { start, end, samples, maximum, p95 } = track.meta
    assert.ok(names.includes(name) && samples > 5800 && p95 <= maximum && maximum < .5, name)
    assert.equal(track.at(start - .001), null)
    assert.equal(track.at(end + .001), null)
    for (const jd of [start, start + .34, end - 1.238, end]) {
      const s = track.at(jd)!
      assert.ok(s.position.length() > 1000, name)
      const p = new Vector3(Math.cos(s.anomaly), Math.sin(s.anomaly), 0).applyMatrix4(s.path(matrix, .0001))
      assert.ok(p.distanceTo(s.position.clone().multiplyScalar(.0001)) < 1e-8, name)
    }
  }
})

test('planet-centered Horizons vectors at independent sub-day times match the displayed tracks', () => {
  // JPL Horizons VECTORS, J2000 ecliptic XYZ (km), geometric, JD TDB.
  const vectors: [string, number, number, number, number][] = [
    ['Hyperion', 2458849.800694444, -1632413.3055, 360453.0327, -23788.3644],
    // December 2026 Saturn update, Horizons sat482_merged_DE440, center 699.
    ['S/2023 S14', 2461771.501855, -13507788.7766, -10969338.6764, 3547447.4084],
    ['S/2023 S19', 2461771.501855, -5313076.4942, 10836546.0156, 13811582.7619],
    ['S/2023 S24', 2461771.501855, 9138831.583, 10099249.8479, -1017793.8382],
    ['S/2023 S28', 2461771.501855, 12660361.3537, -2665451.1148, 1476700.2864],
    ['S/2023 S31', 2461771.501855, 7179890.1084, 16909930.2621, -4135127.2628],
    ['S/2023 S36', 2461771.501855, -15300270.1167, -2167811.0556, 1534609.6382],
    ['S/2023 S38', 2461771.501855, -8570990.5665, 19032901.2067, -4197099.023],
    ['S/2023 S41', 2461771.501855, -18993412.129, 12472369.9421, -2596989.7608],
    ['S/2023 S44', 2461771.501855, -27089636.6543, 9383657.1132, 4084431.9079],
    ['S/2023 S47', 2461771.501855, 11448917.3334, -18749752.3975, -5819079.305],
    ['Hyperion', 2459514.800694444, -576321.6291, -1133885.6486, 623703.7471],
    ['Hyperion', 2461015.800694444, -370941.2101, 1397785.6566, -667305.1168],
    ['Hyperion', 2461946.800694444, 1536642.5129, 369325.9091, -326973.6804],
    ['Hyperion', 2462877.800694444, 613145.7938, -1322329.5874, 609193.6790],
    ['Hyperion', 2464682.800694444, -1214039.5618, -951895.4709, 590592.4116],
    ['Io', 2460426.800694444, -411327.8255, 100074.2661, -2457.3730],
    ['Io', 2464682.800694444, 237146.3294, 346290.4798, 16064.1728],
    ['Hippocamp', 2460426.800694444, 91354.3559, 48088.3673, -20563.6749],
    ['Hippocamp', 2464682.800694444, -88023.6402, -55431.9145, 16524.3701],
    ['S/2025 U1', 2460426.800694444, 14342.4547, 6708.8298, 53449.5340],
    ['S/2025 U1', 2464682.800694444, 31314.5391, 88.5589, 45988.8996],
    ['Dysnomia', 2460426.800694444, 14570.9188, -27246.1789, 20450.0803],
    ['Dysnomia', 2462497.800694444, 29989.9591, -13814.3560, -17013.1323],
    ['Angrboda', 2460426.800694444, 10115020.5122, 19819041.3729, -656717.6626],
    ['Angrboda', 2464682.800694444, -11620606.8770, 12837876.3007, 428969.0439],
    ['Helene', 2460426.800694444, -7399.1913, 333824.6567, -174327.8860],
    ['Helene', 2464682.800694444, 96642.1092, 318050.3146, -175675.3928],
    ['S/2009 S2', 2460426.800694444, -71629.4512, 84683.5311, -37434.1123],
    ['S/2009 S2', 2464682.800694444, -5592.5125, -103347.3878, 54693.9917],
    ['Phobos', 2460426.800694444, 2519.3643, 9039.7150, -549.1380],
    ['Phobos', 2464682.800694444, -4945.1603, -7873.4525, 1936.8900],
    ['Europa', 2460426.800694444, -296143.7307, -603281.2382, -26873.4078],
    ['Europa', 2464682.800694444, 401718.1889, 544892.3900, 20724.5425],
    ['Titan', 2460426.800694444, -1008624.7710, 698294.1043, -259656.9522],
    ['Titan', 2464682.800694444, -482033.7770, 1033233.9837, -483745.4105]
  ]
  for (const [name, jd, x, y, z] of vectors) {
    const { position } = tracks.get(name)!.at(jd)!
    const ref = new Vector3(x, z, -y)
    assert.ok(position.angleTo(ref) * 180 / Math.PI < (name === 'Hyperion' ? .03 : .5), name)
    assert.ok(Math.abs(position.length() / ref.length() - 1) < .015, name)
  }
})

test('tracks respect per-moon clocks, dated coverage, and the fallback model', () => {
  const epoch = Date.UTC(2026, 0, 1)
  for (const name of ['Hyperion', 'Styx', 'Daphnis', 'Namaka']) {
    const data = Catalog.find(d => d.name === name)!
    const track = tracks.get(name)!
    const body = { data, orbit: Orbits.fromElements(data.elements!, epoch), days: 50.123 }
    const report = Placement.solar(body, epoch, false, undefined, track)
    if (name === 'Daphnis') {
      assert.match(report.notes.join(' '), /January 2018/)
      continue
    }
    assert.equal(report.method, 'JPL satellite ephemeris')
    assert.ok(report.sources.some(link => link[1] === track.meta.url))
    const jd = moonDate(epoch, body.days)
    const expected = track.at(jd)!.position.clone()
    tracks.get('Charon')!.at(jd + .35)
    track.at(jd + .5)
    assert.deepEqual(track.at(jd)!.position, expected)
    assert.notEqual(Placement.solar({ ...body, days: 5000 }, epoch, true, undefined, track).method, report.method)
  }
})

test('satellite data loads per system, deduplicates requests and retries malformed transfers', async () => {
  const calls: string[] = []
  const cache = createMoonCache(async key => {
    calls.push(key)
    return calls.length === 1 ? load(key).slice(0, 10) : load(key)
  }, () => {})
  await cache.prepare('Earth', true)
  await cache.prepare('Makemake', true)
  await cache.prepare('Saturn', false)
  assert.equal(cache.tracks.size, 0)
  await Promise.all([cache.prepare('Saturn', false), cache.prepare('Saturn', false)])
  assert.ok(cache.tracks.has('Hyperion') && !cache.tracks.has('Pan'))
  await cache.prepare('Saturn', true)
  assert.ok(cache.tracks.has('Pan'))
  assert.deepEqual(calls, ['Saturn', 'Saturn', 'Saturn-extra'])
})

test('both B-ring features retain uncertainty even when a numerical track exists', () => {
  const epoch = Date.UTC(2026, 0, 1)
  for (const name of ['S/2009 S1', 'S/2009 S2']) {
    const data = Catalog.find(b => b.name === name)!
    const report = Placement.solar({ data, orbit: Orbits.fromElements(data.elements!, epoch) },
      epoch, false, undefined, tracks.get(name))
    assert.match(data.info.facts, /may trace|uncertain/)
    if (name === 'S/2009 S2') {
      assert.match(report.notes.join(' '), /eight minutes.*2009.*phase remain unconfirmed/)
      assert.ok(report.sources.some(([, url]) => url.endsWith('sat480.log')))
    }
    assert.ok(report.sources.some(link => link[1].includes('baas.aas.org')))
    assert.equal(report.method, name === 'S/2009 S1' ? 'Assumed phase' : 'JPL satellite ephemeris')
  }
})


test('December Saturn update uses the correct kernel and epoch even for the fallback', () => {
  const saturn = [...tracks.values()].filter(t => t.meta.code >= 65158 && t.meta.code <= 65285)
  assert.equal(saturn.length, 128)
  const epoch = Date.UTC(2026, 0, 1) - 69184
  for (const t of saturn) {
    assert.equal(t.meta.kernel, t.meta.code === 65273 ? 'sat481' : 'sat482')
    const body = Catalog.find(b => b.name === t.meta.name)!
    const fallback = Orbits.fromElements(body.elements!, epoch)
    const xyz = t.at(2461041.5)!.position
    assert.ok(xyz.distanceTo(new Vector3(...fallback.position(0))) / xyz.length() < .01, body.name)
  }
})

test('compact guide protects the planet at close approaches and includes the marker as vertex zero', () => {
  const m = new Matrix4(), p = new Vector3()
  for (const [name, jd, axis, clearance] of [
    ['Margaret', 2463245.81, 17.66, 4.59], ['S/2023 S38', 2461041.5, 18.8, 2.14]
  ] as const) {
    const t = tracks.get(name)!.at(jd)!
    const initial = axis / Catalog.find(b => b.name === name)!.elements!.a
    const scale = t.compactScale(initial, clearance)
    if (name === 'Margaret') assert.ok(scale > initial)
    t.path(m, scale, true)
    assert.ok(p.set(1, 0, 0).applyMatrix4(m).distanceTo(t.position.clone().multiplyScalar(scale)) < 1e-10)
    for (let i = 0; i < 2048; i++) {
      const angle = i * Math.PI / 1024
      assert.ok(p.set(Math.cos(angle), Math.sin(angle), 0).applyMatrix4(m).length() > clearance, name)
    }
  }
})

test('independent Pluto moon clocks never overwrite the visible Charon state', () => {
  const charon = tracks.get('Charon')!.at(2461041.5)!
  const xyz = charon.position.clone()
  const guide = charon.path(new Matrix4(), 1)
  for (const name of ['Styx', 'Nix', 'Kerberos', 'Hydra']) {
    tracks.get(name)!.at(2461043.34)
    assert.deepEqual(charon.position, xyz)
    assert.deepEqual(charon.path(new Matrix4(), 1), guide)
  }
})

test('DE440 lunar guide contains the marker at all phases and both coverage boundaries', () => {
  const bin = fs.readFileSync(path.join(import.meta.dirname, '../textures/de440.bin'))
  const table = Ephemeris.decode(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length))
  const guide = new LunarGuide(), m = new Matrix4(), p = new Vector3()
  for (const jd of [table.start, table.end - .0001, ...Array.from({ length: 124 }, (_, i) => 2461041.5 + i / 4)]) {
    const pos = new Vector3(...table.position('Moon', jd)!)
    guide.at(table, jd)!.path(m, 1)
    assert.ok(p.set(1, 0, 0).applyMatrix4(m).distanceTo(pos) < 1e-8)
    assert.ok(p.set(0, 1, 0).applyMatrix4(m).length() > 300000)
    const normal = p.setFromMatrixColumn(m, 2)
    assert.ok(Math.abs(normal.dot(pos)) < 1e-7)
  }
  assert.equal(guide.at(table, table.end), null)
})
