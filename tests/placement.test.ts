import { Vector3 } from 'three'
import test from 'node:test'
import assert from 'node:assert/strict'
import { Placement } from '../src/placement.ts'
import { Stellar } from '../src/stellar.ts'
import { SpaceRoutes } from '../src/routes.ts'
import { Orbits } from '../src/orbits.ts'
import { Catalog } from '../src/catalog.ts'
import { CosmicWeb } from '../src/cosmic.ts'
import { Virgo } from '../src/virgo.ts'
import { Exoplanets } from '../src/catalogues/exoplanets.ts'
import { locateBlackHoles } from '../src/beyond.tsx'
import { BlackHoles } from '../src/catalogues/black-holes.ts'
import { LocalGroup } from '../src/local-group.ts'
import { registerDistantStars } from '../src/distant-stars.ts'
import { StellarSurveys } from '../src/catalogues/stellar-surveys.ts'
import { VirgoCatalog } from '../src/catalogues/virgo-catalog.ts'
import { CosmicCatalog } from '../src/catalogues/cosmic-catalog.ts'
import { Sloan } from '../src/survey.ts'
import { SurveyCatalog } from '../src/catalogues/survey-catalog.ts'
import { Horizon } from '../src/horizon.ts'

const sky = Stellar
const routes = SpaceRoutes
const orbit = Orbits
const catalog = Catalog
const cosmic = CosmicWeb
const virgo = Virgo

function validate (report: ReturnType<typeof Placement.overview>) {
  assert.ok(report.method && report.notes.length && report.sources.length)
  for (const [label, href] of report.sources) {
    assert.ok(label && href && href.startsWith('https://'), label)
  }
  assert.doesNotMatch(JSON.stringify(report), /undefined|NaN|Infinity/)
}

test('every Solar System member has a source, a frame and a physical position independent of compact mode', () => {
  const epoch = Date.UTC(2026, 11, 20)
  validate(Placement.overview())
  validate(Placement.solar({ data: { name: 'Sun' } }, epoch))
  const model = { data: { name: 'Earth' }, orbit: orbit.atDate('Earth', epoch), days: 0 }
  assert.match(Placement.solar(model, epoch).notes.join(' '), /barycenter/)
  let count = 0
  for (const data of catalog) {
    const body = { data, orbit: orbit.fromElements(data.elements, epoch), days: 1.25 }
    const result = Placement.solar(body, epoch, false)
    validate(result)
    const compact = Placement.solar(body, epoch, true)
    assert.deepEqual(result.rows, compact.rows)
    assert.match(Object.fromEntries(result.rows)['Model XYZ'], data.parent ? /km$/ : /AU$/)
    if (result.sources[0][1].endsWith('/sats/elem/')) count++
  }
  const irregulars = catalog.filter(d => d.parent === 'Saturn' && d.simplified && d.plane === 'J2000 ecliptic')
  assert.equal(irregulars.length, 128)
  for (const data of irregulars) {
    const position = Placement.solar({ data, orbit: orbit.fromElements(data.elements, epoch) }, epoch)
    assert.equal(position.method, 'Osculating 2026 ellipse')
    assert.ok(position.sources.some(([, url]) => url.endsWith(data.name === 'S/2023 S38' ? 'sat481.log' : 'sat482.log')))
    assert.doesNotMatch(position.notes.join(' '), /heliocentric/)
  }
  assert.equal(count, 460 - irregulars.length)
  const ring = catalog.find(r => r.name === 'S/2009 S1')!.elements
  assert.ok(Math.abs(4 * Math.PI ** 2 * ring.a ** 3 / (ring.period * 86400) ** 2 - 37931206.23) < .001)
})

test('exoplanet reports disclose synthetic geometry for every archive planet', () => {
  validate(Placement.system())
  for (const host of sky.catalogue(Exoplanets)) {
    validate(Placement.system(host, host))
    for (const planet of host.worlds) {
      const info = Placement.system(host, planet)
      validate(info)
      assert.equal(info.method, 'Illustrative orbit')
      assert.equal(!!Object.fromEntries(info.rows)['Estimated value'], !!planet.estimated)
    }
  }
})

test('black-hole depth can be reproduced from the displayed donors and angular weights', () => {
  const holes = locateBlackHoles(BlackHoles, sky)
  let estimated = 0
  for (const b of holes) {
    const info = Placement.cosmos('record', b)
    validate(info)
    if (!b.position) assert.equal(info.method, 'Unplaced')
    if (!b.contributors) continue
    estimated++
    assert.equal(info.method, 'Estimated depth')
    assert.ok(b.contributors.length >= 3 && b.contributors.length <= 5)
    let distance = 0, sum = 0
    for (const { name, pc, angle } of b.contributors) {
      const donor = holes.find(h => h.name === name)!
      assert.equal(donor.pc, pc)
      assert.ok(!donor.contributors)
      const weight = 1 / Math.sqrt(angle * angle + .25)
      distance += weight * pc
      sum += weight
    }
    assert.equal(Math.round(distance / sum), b.pc)
  }
  assert.ok(estimated > 0)
})

test('nearby galaxy, survey and cosmic web positions disclose their depth models', () => {
  const map = routes.create()
  const members = LocalGroup.members(sky)
  const local = map.add(map.root, 'Local Group')
  for (const g of members) g.route = map.add(local, g.name)
  registerDistantStars(members, map, () => {}, StellarSurveys)
  for (const g of members.slice(1)) {
    validate(Placement.cosmos('photo', g))
    for (const star of g.stars) validate(Placement.cosmos('stellar', star))
  }
  const atlas = virgo.build(VirgoCatalog, sky, map, () => {})
  for (const g of atlas.galaxies) {
    const info = Placement.cosmos('photo', g)
    validate(info)
    assert.equal(info.method, 'Group distance')
    assert.equal(parseFloat(Object.fromEntries(info.rows)['Map distance']), Number(g.region.distance.toPrecision(7)))
  }
  const web = cosmic.build(CosmicCatalog, sky, virgo, map, () => {})
  for (const basin of web.basins) {
    validate(Placement.cosmos('web', basin))
    basin.route.expand!()
    validate(Placement.cosmos('cluster', basin.groups[0]))
  }
  const survey = Sloan.build(SurveyCatalog, sky, map, () => {}, cosmic.unit)
  survey.route.expand!()
  for (const item of [survey, survey.clusters[0], survey.voids[0], survey.filaments[0]]) validate(Placement.cosmos('web', item))
  const { globe, sky: cmb } = Horizon.build(map, () => {}, new Vector3(0, 0, 26000))
  for (const item of [globe, cmb]) validate(Placement.cosmos('horizon', item))
})

test('two foreground sources retain their survey routes without inheriting NGC 6822 depth', () => {
  const map = routes.create()
  const members = LocalGroup.members(sky)
  const local = map.add(map.root, 'Local Group')
  for (const g of members) g.route = map.add(local, g.name)
  registerDistantStars(members, map, () => {}, StellarSurveys)
  const stars = members.slice(1).flatMap(g => g.stars)
  const foreground = stars.filter(s => s.foreground)
  assert.deepEqual(foreground.map(s => s.name), ['NGC 6822 244-2', 'NGC 6822 4794-6'])
  for (const star of foreground) {
    assert.equal(map.resolve(star.route.href)?.target, star)
    const result = Placement.cosmos('stellar', star)
    assert.equal(result.method, 'Milky Way foreground')
    assert.ok(result.rows.every(([k]) => !/distance/i.test(k)))
    assert.ok(result.sources.some(([label]) => label.includes(star.foreground!.source)))
  }
  const citations = stars.flatMap(s => Placement.cosmos('stellar', s).sources.map(([, url]) => url))
  assert.equal(citations.filter(url => url.includes('vizier.cds.unistra.fr/viz-bin/VizieR')).length, 0)
  const catalogues = citations.filter(url => url.startsWith('https://cdsarc.cds.unistra.fr/viz-bin/cat/J/'))
  assert.equal(catalogues.length, 1603)
  assert.equal(new Set(catalogues).size, 6)
})

test('named binaries use published distances, and ambiguous positions can stay unplaced', () => {
  const entries = locateBlackHoles(BlackHoles, sky)
  for (const [name, expected] of Object.entries({ 'CI Cam': 4100, 'HD 130298': 2425, G3425: 1786, 'M87*': 16800000 })) {
    const item = entries.find(b => b.name === name)!
    assert.equal(item.pc, expected)
    assert.ok(item.position && !item.neighbors)
    const info = Placement.cosmos('record', item)
    assert.equal(info.method, 'Published distance')
    assert.ok(info.sources.some(([, url]) => url.includes(name === 'M87*' ? 'eso1907' : 'Gaia%20DR3')))
  }
  const map = routes.create()
  const dir = map.add(map.root, 'Black holes')
  const ci = map.add(dir, 'CI Cam')
  assert.equal(map.resolve('#/black-holes/cl-cam'), ci)
  assert.equal(map.resolve('#/black-holes/ci-cam'), ci)
  const igr = entries.find(b => b.name === 'IGR J11321-5311')!
  assert.ok(igr.lb && !igr.position && !igr.pc)
  const info = Placement.cosmos('record', igr)
  assert.equal(info.method, 'Unplaced')
  assert.ok(!JSON.stringify(info).includes('undefined'))
})

test('unusual satellite solutions name their actual fit and source', () => {
  for (const name of ['Namaka', 'Hiʻiaka', 'MK 2', 'Dysnomia', 'Eris', 'Io', 'Halley', '67P', 'Bennu']) {
    const data = catalog.find(d => d.name === name)!
    const epoch = Date.UTC(2026, 0, 1)
    const info = Placement.solar({ data, orbit: orbit.fromElements(data.elements, epoch) }, epoch)
    if (data.parent === 'Haumea') assert.equal(info.method, 'Osculating 2008 ellipse')
    if (name === 'MK 2') assert.match(info.sources[0][0], /^Bamberger \(2025\)/)
    if (name === 'Eris' || name === 'Dysnomia') assert.ok(info.sources.some(([, url]) => url.includes('arxiv.org')))
    if (name === 'Io') {
      assert.equal(info.method, 'Horizons phase fit')
      assert.match(info.notes.join(' '), /2,922 dates held out.*0\.86°.*0\.95°/)
    }
    if (data.type === 'Comet' || name === 'Bennu') assert.equal(info.method, 'Osculating 2026 ellipse')
  }
  const s2 = catalog.find(d => d.name === 'S/2009 S2')!
  const s2Fallback = Placement.solar({ data: s2, orbit: orbit.fromElements(s2.elements, Date.UTC(1850, 5, 15)) }, Date.UTC(1850, 5, 15))
  assert.match(s2Fallback.notes.join(' '), /SAT480.*eight minutes/i)
  assert.ok(s2Fallback.sources.some(([, url]) => url.endsWith('/sat480.log')))
})

test('merger records retain versioned measurements alongside static GWOSC sources', () => {
  const events = locateBlackHoles(BlackHoles, sky).filter(b => b.kind === 'Merger')
  assert.equal(events.length, 492)
  for (const event of events) {
    const info = Placement.cosmos('record', event)
    const links = info.sources.map(([, url]) => url)
    assert.equal(info.method, 'Unplaced')
    assert.equal(links[0], event.name === 'GW170817' ? 'https://gwosc.org/events/GW170817/'
      : 'https://gwosc.org/' + event.source.split('-confident')[0] + '/')
    assert.ok(links.includes('https://gwosc.org/api/v2/event-versions/' + event.name + '-v' + event.version))
    assert.ok(links.some(url => url.endsWith('/' + event.source + '/' + event.name + '/v' + event.version + '/')))
  }
})
