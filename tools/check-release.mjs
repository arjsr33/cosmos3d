import { createHash } from 'node:crypto'
import { appendFileSync, readFileSync, readdirSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { tsImport } from 'tsx/esm/api'

const read = path => readFileSync('dist/' + path, 'utf8')
const assets = readdirSync('dist/assets')
const html = read('index.html')
const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))
assert.equal(lock.version, version)
assert.equal(lock.packages[''].version, version)
assert.ok(html.includes('name="application-version" content="' + version + '"'))
assert.ok(read('about/index.html').includes('Version ' + version))
assert.doesNotMatch(html, /<meta\b[^>]*\bname=["']build-commit["']/i)
const cache = read('space-cache.js')
const shell = JSON.parse(cache.match(/^const shell = (.+)$/m)[1])
for (const file of shell) assert.ok(read(file).length > 0, file)
const catalogues = JSON.parse(cache.match(/^const catalogues = (.+)$/m)[1])
const { catalogueManifest } = await tsImport('./catalogue-cache.ts', import.meta.url)
const manifest = catalogueManifest(catalogues, path => readFileSync('dist/' + path))
for (const path of catalogues) assert.ok(!shell.includes(path), path + ' must migrate without precaching')
const projectEmails = ['contact', 'privacy', 'security']
const contacts = { privacy: ['privacy'], about: projectEmails, contribute: projectEmails, accessibility: ['contact'] }
for (const [section, recipients] of Object.entries(contacts)) {
  const page = read(section + '/index.html')
  assert.match(page, /<title>[^<]+Cosmos3D<\/title>/)
  assert.match(page, /<h1>/)
  for (const recipient of recipients) {
    const address = recipient + '@cosmos3d.org'
    const link = `<a href="mailto:${address}">${address}</a>`
    assert.ok(page.includes(`<!--email_off-->${link}<!--/email_off-->`), `${section} should link to ${address} without JavaScript`)
  }
  assert.ok(read('sitemap.xml').includes('/' + section + '/'))
}
const script = html.match(/src="\.\/(assets\/index-[\w-]+\.js)"/)[1]
const bytes = gzipSync(read(script)).length
assert.ok(bytes < 310 * 1024, 'Inspect startup JS growth before raising the budget')
const paths = new Set()
const names = new Set()
for (const shard of ['nearby', 'deep']) {
  const file = 'assets/' + assets.find(f => f.startsWith(shard + '-') && f.endsWith('.json'))
  assert.ok(!shell.includes(file) && !catalogues.includes(file) && !html.includes(file), 'Search data must load on demand')
  const data = read(file)
  assert.ok(gzipSync(data).length < 2500000, 'Review search transfer size')
  for (const [name, kind, href] of JSON.parse(data)) {
    assert.ok(name && kind && href.startsWith('#/') && !paths.has(href), href)
    if (name === 'GW170817') assert.equal(kind, 'Merger event')
    if (name === 'Gaia BHOI-027') assert.equal(kind, 'Black hole candidate')
    if (name === 'Sagittarius A*') assert.equal(kind, 'Black hole')
    paths.add(href)
    names.add(name)
  }
}
for (const name of ['Earth', 'Titan', 'Andromeda', 'Sagittarius A*', 'GW170817', 'Gaia BHOI-027', 'Cosmic microwave background']) assert.ok(names.has(name), name)
console.log(paths.size, 'distinct destinations,', bytes, 'gzip bytes in entry JavaScript')

// Check the published page and its release-specific offline cache without
// adding source control metadata to the HTML.
if (process.env.GITHUB_OUTPUT) {
  const workerHash = createHash('sha256').update(cache).digest('hex')
  appendFileSync(process.env.GITHUB_OUTPUT, `entry=${script}\nworker_hash=${workerHash}\n`)
  appendFileSync(process.env.GITHUB_OUTPUT, `catalogues=${JSON.stringify(manifest)}\n`)
}
