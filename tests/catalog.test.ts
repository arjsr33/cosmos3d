import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { Catalog } from '../src/catalog.ts'
import { planetData } from '../src/planets.ts'
import { Orbits } from '../src/orbits.ts'
import { Appearance } from '../src/appearance.ts'

const epoch = Date.UTC(2026, 11, 20)
const orbitOf = (name: string) => Orbits.fromElements(Catalog.find(body => body.name === name)!.elements, epoch)

test('catalog has unique names and the expected systems', () => {
  assert.equal(new Set(Catalog.map(item => item.name)).size, 478)
  for (const [type, count] of Object.entries({ Moon: 465, 'Dwarf planet': 5, Asteroid: 6, Comet: 2 })) {
    assert.equal(Catalog.filter(item => item.type === type).length, count)
  }
  const moons = Catalog.filter(body => body.type === 'Moon')
  const counts: Record<string, number> = {}
  for (const moon of moons) counts[moon.parent!] = (counts[moon.parent!] || 0) + 1
  assert.deepEqual(counts, {
    Earth: 1, Mars: 2, Jupiter: 115, Saturn: 293, Uranus: 29, Neptune: 16,
    Pluto: 5, Haumea: 2, Eris: 1, Makemake: 1
  })
})

test('additional satellites use valid elements and distinct names', () => {
  const extra = Catalog.filter(body => body.simplified)
  assert.equal(extra.length, 435)
  for (const { name, elements, displayRadius, procedural } of extra) {
    assert.ok(procedural && displayRadius > 0, name)
    assert.ok(Object.values(elements).every(Number.isFinite), name)
    assert.ok(elements.period > 0 && elements.a > 0 && elements.e >= 0 && elements.e < 1, name)
  }
  assert.equal(orbitOf('Puck').a, 86007)
  assert.equal(orbitOf('Hippocamp').a, 105300)
  assert.ok(orbitOf('S/2009 S1').a < orbitOf('S/2009 S2').a)
})

test('each object follows a closed ellipse at both display scales', () => {
  for (const { name, elements } of Catalog) {
    const orbit = orbitOf(name)
    for (const axis of [elements.a, 25]) {
      const start = orbit.position(0, axis)
      const end = orbit.position(elements.period, axis)
      assert.ok(Math.hypot(...end.map((n, i) => n - start[i])) < axis * 1e-9, name)
      const near = axis * (1 - elements.e)
      const far = axis * (1 + elements.e)
      for (let i = -100; i <= 100; i++) {
        const distance = Math.hypot(...orbit.position(elements.period * i / 200, axis))
        assert.ok(distance >= near - 1e-7 && distance <= far + 1e-7, name)
      }
    }
  }
})

test('Halley matches its Horizons osculating perihelion and the sign of orbital motion', () => {
  const comet = orbitOf('Halley')
  // JPL solution 75 at JD 2461041.5 TDB. This ellipse cannot predict the 1986 passage.
  const passage = 2474050.619308047 - (epoch / 86400000 + 2440587.5 + 69.184 / 86400)
  assert.ok(Math.abs(Math.hypot(...comet.position(passage)) - 0.57216643955) < 1e-8)
  // In the X, Z, -Y frame, the Y component of r × v is negative for retrograde motion.
  for (const name of ['Halley', 'Triton', 'Phoebe', 'Moon', 'Io']) {
    const orbit = orbitOf(name)
    const [x, , z] = orbit.position(0)
    const [x1, , z1] = orbit.position(orbit.period / 1000)
    assert.equal(z * x1 - x * z1 < 0, orbit.tilt > 90, name)
  }
})

test('jumping dates and advancing time yield the same small-body and moon positions', () => {
  for (const { name, elements } of Catalog) {
    const target = Date.UTC(2000, 0, 1, 12)
    const jumped = Orbits.fromElements(elements, target).position(0)
    const advanced = orbitOf(name).position((target - epoch) / 86400000)
    assert.ok(jumped.every((value, i) => Math.abs(value - advanced[i]) < 1e-8 * elements.a), name)
  }
})

test('maps exist and packed shapes have valid indices and safe zoom bounds', () => {
  for (const body of Catalog) {
    const name = body.name.toLowerCase()
    const dir = path.join(import.meta.dirname, '..', 'textures')
    for (const folder of body.procedural ? [] : ['', 'preview']) {
      assert.ok(fs.statSync(path.join(dir, folder, name + '.webp')).size > 0, name)
    }
    if (!body.model) continue
    const buffer = fs.readFileSync(path.join(dir, 'shapes', name + '.bin'))
    const count = buffer.readUInt32LE()
    for (let i = 4 + count * 12; i < 4 + count * 20; i += 4) {
      assert.ok(Number.isFinite(buffer.readFloatLE(i)), name)
    }
    const offset = 4 + count * 20
    assert.ok(count > 0 && offset < buffer.length && (buffer.length - offset) % 6 === 0)
    for (let i = offset; i < buffer.length; i += 2) assert.ok(buffer.readUInt16LE(i) < count, name)
    for (let i = 4; i < 4 + count * 12; i += 12) {
      const radius = Math.hypot(buffer.readFloatLE(i), buffer.readFloatLE(i + 4), buffer.readFloatLE(i + 8))
      assert.ok(radius <= 1.00001, name)
    }
  }
})

test('unresolved moons have labeled illustrations independent of orbital inclination', () => {
  const unresolved = Catalog.filter(b => b.look.unknown)
  assert.ok(unresolved.length > 300)
  for (const body of unresolved) {
    const reversed = Appearance.apply({ ...body, elements: { ...body.elements, tilt: 180 - body.elements.tilt } })
    assert.match(body.surface, /illustrative/i)
    assert.equal(body.color, reversed.color)
    assert.equal(body.look.seed, reversed.look.seed)
    assert.ok(body.polar > 0 && body.polar <= body.depth! && body.depth! <= 1)
  }
})

test('triaxial radii and measured shape models are not scaled twice', () => {
  const pan = Catalog.find(body => body.name === 'Pan')!
  assert.ok(pan.look.ridge)
  assert.deepEqual([pan.equatorial, pan.depth * pan.equatorial, pan.polar], [17.2, 15.4, 10.4])
  for (const name of ['Phobos', 'Deimos', '67P', 'Juno', 'Pallas', 'Hygiea']) {
    const body = Catalog.find(b => b.name === name)!
    assert.ok(body.model)
    assert.equal(body.polar / body.equatorial, 1)
    assert.equal(body.depth, 1)
  }
})

test('telescope colors and fitted dimensions are distinguished from mapped terrain', () => {
  const find = (name: string) => Catalog.find(b => b.name === name)!
  const redToBlue = (body: { color: number }) => (body.color >> 16) / (body.color & 255)
  assert.ok(redToBlue(find('Stephano')) > redToBlue(find('Leda')))
  assert.match(find('Stephano').surface, /illustrative shape/)
  assert.match(Appearance.sources(find('Stephano'))[0][0], /photometry/)
  for (const [name, a, b, c] of [['Naiad', 48, 30, 26], ['Juliet', 75, 37, 37]] as const) {
    const moon = find(name)
    assert.deepEqual([moon.equatorial, moon.depth, moon.polar], [a, b / a, c])
    assert.match(moon.surface, /illustrative terrain/)
  }
})

test('Uranus and Neptune link to the colour study and identify its PDF download', () => {
  for (const name of ['Uranus', 'Neptune']) {
    const planet = planetData.find(body => body.name === name)!
    const sources = Appearance.sources(Appearance.apply({ ...planet }))
    assert.ok(sources.some(([, url]) => url === 'https://doi.org/10.1093/mnras/stad3761'))
    assert.ok(sources.some(([label, url]) =>
      url === 'https://ndownloader.figshare.com/files/44406125' && /Download.*PDF/.test(label)))
  }
})

test('Titan has a separate Cassini infrared map and visible-light source', () => {
  const titan = Catalog.find(body => body.name === 'Titan')!
  assert.match(titan.surface, /visible-light haze/)
  assert.equal(Appearance.sources(titan).length, 2)
  const dir = path.join(import.meta.dirname, '..', 'textures')
  const infrared = fs.readFileSync(path.join(dir, 'titan-938nm.webp'))
  assert.equal(infrared.toString('ascii', 8, 12), 'WEBP')
  assert.ok(!infrared.equals(fs.readFileSync(path.join(dir, 'titan.webp'))))
})

test('major-moon directions follow planet-centered Horizons vectors at the fit epoch and a year later', () => {
  // Geometric XYZ in J2000 ecliptic km, TDB 2026-01-01 and 2027-01-01.
  // Angular tolerances in degrees cover the residuals of a fixed ellipse.
  const reference: [string, number, number[], number][] = [
    ['Phobos', 0, [-2628.223, -8831.189, 636.87], 0.001],
    ['Phobos', 365, [1260.447, 9182.557, -145.722], 4.1],
    ['Io', 0, [371182.963, -201293.566, -1969.157], 0.001],
    ['Io', 365, [37400.743, 420936.566, 15796.731], 1.0],
    ['Europa', 0, [82550.145, -669527.247, -19090.32], 0.001],
    ['Europa', 365, [-625710.791, -234396.109, -19450.421], 2.4],
    ['Ganymede', 0, [1011876.359, -343855.046, 1524.009], 0.001],
    ['Ganymede', 365, [1040945.71, -237929.436, 6158.944], 0.3],
    ['Callisto', 0, [10390.977, 1879128.386, 58951.185], 0.001],
    ['Callisto', 365, [1373711.109, 1269398.21, 58233.933], 0.2],
    ['Titan', 0, [1111851.357, -404179.012, 97784.025], 0.001],
    ['Titan', 365, [572658.65, -958198.885, 437090.908], 0.4],
    ['Ariel', 0, [173540.311, -27604.393, 74605.119], 0.001],
    ['Ariel', 365, [11282.894, 23783.486, 189202.222], 0.3],
    ['Triton', 0, [-284586.643, -30217.321, 209607.395], 0.001],
    ['Triton', 365, [-158057.399, 158572.927, 275130.188], 2.2],
    ['Charon', 0, [10162.773, 608.363, -16742.494], 0.001],
    ['Charon', 365, [-1865.103, -11742.894, -15578.7], 0.1]
  ]
  for (const [name, days, xyz, limit] of reference) {
    const body = Catalog.find(row => row.name === name)!
    assert.equal(body.plane, 'J2000 ecliptic')
    const fit = Orbits.fromElements(body.elements, Date.UTC(2026, 0, 1) - 69184)
    const [x, z, y] = fit.position(days)
    const dot = x * xyz[0] - y * xyz[1] + z * xyz[2]
    const error = Math.acos(Math.min(1, dot / (Math.hypot(x, y, z) * Math.hypot(...xyz)))) * 180 / Math.PI
    assert.ok(error < limit, name + ' on day ' + days + ' differs by ' + error)
  }
})

test('Eris spin matches Dysnomia and the ALMA diameter reaches the body facts', () => {
  const eris = Catalog.find(row => row.name === 'Eris')!
  const moon = Catalog.find(row => row.name === 'Dysnomia')!
  assert.equal(eris.spinHours, moon.elements.period * 24)
  assert.equal(moon.diameter, 615)
  assert.match(moon.info.diameter, /615/)
})
