import test from 'node:test'
import assert from 'node:assert/strict'
import { canWarm, nextCatalogue } from '../src/catalogue-hints.ts'

test('only overview routes warm the next catalogue boundary', () => {
  const home = '#/milky-way/solar-system'
  const next = (path: string) => nextCatalogue(path, home, '#/milky-way')
  assert.equal(next(home), '#/milky-way')
  assert.equal(next('#/virgo-supercluster'), '#/nearby-superclusters')
  assert.equal(next('#/nearby-superclusters'), '#/cosmic-web')
  for (const path of [home + '/sun', home + '/planets/saturn/moons', '#/milky-way', '#/black-holes/sagittarius-a',
    '#/nearby-superclusters/laniakea', '#/cosmic-web', '#/privacy']) assert.equal(next(path), undefined)
})

test('honor data saving and very slow connections when warming catalogues', () => {
  assert.equal(canWarm(undefined), true)
  assert.equal(canWarm({ effectiveType: '4g' }), true)
  assert.equal(canWarm({ saveData: true, effectiveType: '4g' }), false)
  for (const effectiveType of ['slow-2g', '2g']) assert.equal(canWarm({ effectiveType }), false)
})
