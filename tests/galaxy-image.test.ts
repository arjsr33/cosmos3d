import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fieldImages, freshRequest } from '../src/galaxy-image.ts'

test('Galaxy 433912 can load the same 3 arcminute Sloan field from independent archives', () => {
  const url = 'https://skyserver.sdss.org/dr18/SkyServerWS/ImgCutout/getjpeg?ra=184.24612&dec=3.44873&scale=0.18&width=1000&height=1000'
  const [first, backup] = fieldImages(url)
  const q = new URL(first.url).searchParams
  assert.equal(q.get('hips'), 'CDS/P/SDSS9/color')
  assert.equal(q.get('ra'), '184.24612')
  assert.equal(q.get('dec'), '3.44873')
  assert.equal(q.get('width'), '1000')
  assert.equal(q.get('height'), '1000')
  assert.equal(Number(q.get('fov')) * 60, 3)
  assert.equal(backup.url, url)
})

test('2MASS alternatives preserve the sky centre, field size and survey and identify the band', () => {
  const url = 'https://alasky.cds.unistra.fr/hips-image-services/hips2fits?hips=CDS%2FP%2F2MASS%2Fcolor&width=900&height=900&fov=0.083333&projection=TAN&coordsys=icrs&ra=12.7&dec=-34.8&format=jpg'
  const [primary, secondary, mirror] = fieldImages(url)
  assert.equal(primary.url, url)
  const q = new URL(secondary.url).searchParams
  assert.equal(q.get('RA'), '12.7')
  assert.equal(q.get('DEC'), '-34.8')
  assert.equal(q.get('subsetsize'), '5')
  assert.equal(q.get('survey'), '2MASS')
  assert.equal(q.get('twomass_bands'), 'j')
  assert.match(secondary.source, /J band/)
  assert.equal(new URL(mirror.url).search, new URL(url).search)
  const csp = readFileSync('public/_headers', 'utf8').match(/img-src [^;]+/)![0]
  for (const image of [primary, secondary, mirror]) assert.ok(csp.split(' ').includes(new URL(image.url).origin))
  assert.equal(fieldImages(url.replace('0.083333', '1.5')).length, 2)
})

test('bundled images never trigger an unrelated survey lookup', () => {
  const url = './textures/galaxies/m31.webp'
  assert.deepEqual(fieldImages(url), [{ url, source: '' }])
  assert.equal(freshRequest(url, 2), url + '?retry=2')
})

test('repeated retries use distinct cache keys and preserve every archive parameter', () => {
  const fields = [
    ...fieldImages('https://skyserver.sdss.org/dr18/SkyServerWS/ImgCutout/getjpeg?ra=184.24612&dec=3.44873&scale=0.18&width=1000&height=1000'),
    ...fieldImages('https://alasky.cds.unistra.fr/hips-image-services/hips2fits?hips=CDS%2FP%2F2MASS%2Fcolor&width=900&height=900&fov=0.083333&projection=TAN&coordsys=icrs&ra=12.7&dec=-34.8&format=jpg')
  ]
  for (const { url } of fields) {
    const original = new URL(url)
    const entries = [...original.searchParams].sort()
    assert.equal(freshRequest(url, 1), url)
    const requests = new Set<string>()
    for (let attempt = 1; attempt <= 120; attempt++) {
      const request = new URL(freshRequest(url, attempt))
      assert.equal(request.origin + request.pathname, original.origin + original.pathname)
      assert.deepEqual([...request.searchParams].sort(), entries)
      assert.ok(!requests.has(request.href), 'Cache collision on attempt ' + attempt + ' for ' + original.hostname)
      requests.add(request.href)
    }
  }
})
