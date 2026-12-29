import { chromium } from 'playwright'
import { preview } from 'vite'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const server = await preview({ configFile: false, preview: { host: '127.0.0.1', port: 0 } })
const url = server.resolvedUrls.local[0]
let browser
try {
  browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--enable-unsafe-swiftshader'] })
  const page = await browser.newPage({ viewport: { width: 390, height: 800 }, reducedMotion: 'reduce', hasTouch: true })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error' && /THREE\.|WebGL|GL_INVALID|shader error/i.test(message.text())) errors.push(message.text())
  })
  page.setDefaultTimeout(60000)
  async function audit (label) {
    await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') })
    const result = await page.evaluate(async () => {
      const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } })
      return { passes: r.passes.length, review: r.incomplete.map(v => v.id),
        violations: r.violations.map(v => [v.id, v.nodes.slice(0, 4).map(n => n.target)]) }
    })
    console.log(label, result)
    assert.deepEqual(result.violations, [])
  }
  const opened = Date.now()
  await page.goto(url)
  await page.locator('#loadingScreen').waitFor({ state: 'hidden' })
  console.log('Local launch including splash, ms', Date.now() - opened)
  assert.equal(await page.evaluate(() => performance.getEntriesByType('resource').some(r => /assets\/(nearby|deep)-/.test(r.name))), false)
  await audit('Explorer')
  const speed = page.locator('#globalSpeed')
  assert.equal(await speed.getAttribute('aria-valuetext'), 'Real time')
  assert.match(await page.locator('#timeCounter').textContent(), /^\d\d:\d\d:\d\d$/)
  await page.locator('.moon-btn[aria-label^="Jupiter"]').tap()
  await page.waitForURL('**/planets/jupiter/moons')
  assert.equal(await page.locator('#moonSpeed').inputValue(), '1')
  assert.equal(await speed.getAttribute('aria-valuetext'), 'Real time')
  await page.locator('#pauseBtn').click()
  await page.locator('.planet-info[title="Zoom in on Io"]').tap()
  await page.waitForURL('**/planets/jupiter/moons/io')
  assert.equal(await page.locator('#moonSpin').inputValue(), '1')
  const pausedAt = await page.locator('#timeCounter').textContent()
  await page.locator('#backToSystem').click()
  await page.waitForURL('**/planets/jupiter/moons')
  await speed.press('ArrowRight')
  await page.waitForFunction(() => document.querySelector('#globalSpeedValue').textContent === '10×')
  assert.equal(await page.locator('#timeCounter').textContent(), pausedAt)
  await page.locator('#resetBtn').click()
  await page.waitForFunction(() => document.querySelector('#globalSpeed').getAttribute('aria-valuetext') === 'Real time')
  await page.locator('#pauseBtn').click()
  console.log('Real-time defaults, touch navigation to Io, pause, acceleration and reset passed')
  const choose = async (query, expected, inspect = false) => {
    await page.locator('#find-space').click()
    const input = page.locator('#universal-query')
    const start = Date.now()
    await input.fill(query)
    const option = page.locator('#sky-option-0')
    await option.locator('strong').filter({ hasText: expected }).waitFor()
    console.log(query, 'result ready, ms', Date.now() - start)
    if (inspect) await audit('Finder')
    const href = await option.getAttribute('href')
    await input.press('Enter')
    await page.waitForURL(url + href)
    assert.match(await page.title(), expected)
  }
  await choose('Jupitr', /Jupiter/, true)
  // Confirm that the detailed map eventually replaces its preview, including
  // browsers that use the standard texture loader instead of the worker.
  await page.waitForFunction(() => document.querySelector('#textureStatus')?.textContent === '')
  assert.equal(await page.evaluate(() => document.getElementById('spaceCanvas').getContext('webgl2').getError()), 0)
  // Exercise the renderer through real browser input. The storm control
  // switches labels when the camera crosses 4× in either direction.
  await page.keyboard.press('h')
  const canvas = page.locator('#spaceCanvas')
  const bounds = await canvas.boundingBox()
  const x = Math.round(bounds.x + bounds.width / 2)
  const y = Math.round(bounds.y + bounds.height / 2)
  const touch = await page.context().newCDPSession(page)
  const fingers = distance => [{ id: 1, x: x - distance, y }, { id: 2, x: x + distance, y }]
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(18) })
  for (const distance of [35, 60, 99]) {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(distance) })
  }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await page.waitForFunction(() => document.querySelector('#stormFocus')?.textContent === 'Full Jupiter')
  await page.mouse.move(x, y)
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 150)
  await page.waitForFunction(() => document.querySelector('#stormFocus')?.textContent === 'Great Red Spot')
  assert.match(page.url(), /\/planets\/jupiter$/)
  await touch.detach()
  await page.keyboard.press('h')
  console.log('Jupiter pinch in and wheel out passed')
  // One large wheel impulse should stop in the immediate surroundings,
  // even with reduced motion and a mobile-sized viewport.
  const solar = url + '#/milky-way/solar-system'
  const out = async () => {
    await canvas.evaluate(node => {
      for (let i = 0; i < 12; i++) {
        node.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 150 }))
      }
    })
    await page.waitForURL(url + '#/milky-way')
  }
  await page.goto(solar)
  await page.waitForFunction(() => document.title.startsWith('Solar System'))
  await out()
  await page.locator('#stellarLabels button').filter({ hasText: 'Proxima Centauri' }).waitFor()
  assert.match(await page.locator('#stellarLabels').textContent(), /Solar System/)
  await page.goBack()
  await page.waitForURL(solar)
  await page.goto(url + '#/black-holes/sagittarius-a')
  await page.waitForFunction(() => document.title.startsWith('Sagittarius A'))
  // Use the toolbar for the second exit to exercise both input paths.
  await page.locator('#atlasOut').click()
  await page.waitForURL(url + '#/milky-way')
  await page.waitForFunction(() => document.querySelectorAll('#stellarLabels button:not(.black-hole)').length > 0)
  assert.match(await page.locator('#stellarLabels').textContent(), /Sagittarius A/)
  assert.match(await page.locator('#starCount').textContent(), /distance from Sagittarius A/)
  console.log('Solar neighbourhood, history and Galactic centre exits passed')
  await choose('Titan', /Titan/)
  await page.getByRole('link', { name: 'Privacy', exact: true }).click()
  await page.locator('dialog[open] #page-title').waitFor()
  const privacyEmail = page.getByRole('link', { name: 'privacy@cosmos3d.org', exact: true })
  assert.equal(await privacyEmail.getAttribute('href'), 'mailto:privacy@cosmos3d.org')
  await audit('Privacy')
  await page.keyboard.press('Escape')
  await page.waitForURL('**/moons/titan')
  await page.waitForFunction(() => document.title.startsWith('Titan'))
  // A direct surface link defers sibling labels until the moon system
  // becomes visible, including after closing a dialog.
  const sibling = page.locator('#planetLabels button').filter({ hasText: /^Rhea$/ })
  assert.equal(await sibling.count(), 0)
  await page.locator('#backToSystem').click()
  await page.waitForURL('**/planets/saturn/moons')
  await sibling.waitFor({ state: 'attached' })
  await page.locator('#planetLabels button').filter({ hasText: /^Titan$/ }).waitFor({ state: 'attached' })
  await page.waitForFunction(() => document.querySelector('#textureStatus')?.textContent === '')
  assert.equal(await page.evaluate(() => document.querySelector('#spaceCanvas').getContext('webgl2').getError()), 0)
  console.log('Direct Titan link, deferred moon labels and return to Saturn passed')
  // Exercise a real unbundled field without depending on survey availability.
  const field = 'https://skyserver.sdss.org/**'
  let attempts = 0
  await page.route(field, route => ++attempts === 1
    ? route.abort()
    : route.fulfill({ path: 'textures/galaxies/s21394.webp', contentType: 'image/webp' }))
  await page.goto(url + '#/cosmic-web/scl-61/group-914/galaxy-19628')
  const finder = page.locator('.field-finder')
  await finder.getByRole('button', { name: 'Retry image' }).waitFor()
  assert.match(await finder.textContent(), /Galaxy 19628.*202.7959.*-1.7273/)
  await finder.getByRole('button').click()
  await page.locator('.galaxy-image.expanded.loaded[alt="Galaxy 19628"]').waitFor()
  assert.equal(await finder.count(), 0)
  assert.equal(attempts, 2)
  await page.unroute(field)
  console.log('Survey outage, catalogue position and successful retry passed')
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await page.goto(url + '?mode=text')
  await page.keyboard.press('/')
  await page.locator('#universal-query').fill('M31')
  await page.locator('#sky-option-0 strong').filter({ hasText: 'Andromeda' }).waitFor()
  await page.locator('#universal-query').press('Enter')
  await page.getByRole('heading', { name: 'Andromeda' }).waitFor()
  await audit('Text catalogue')
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await page.context().setOffline(true)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('#find-space').click()
  await page.locator('#universal-query').fill('Titan')
  await page.locator('#sky-option-0 strong').filter({ hasText: /^Titan$/ }).waitFor()
  await page.context().setOffline(false)
  // Shared links must still resolve without a WebGL 2 context.
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (name, ...options) {
      if (name === 'webgl2') return null
      return getContext.call(this, name, ...options)
    }
  })
  await page.goto(url + '#/milky-way/solar-system/planets/saturn/moons/titan')
  await page.getByRole('heading', { name: 'Titan', exact: true }).waitFor()
  await page.goto(url + '#/local-group/andromeda')
  await page.getByRole('heading', { name: 'Andromeda', exact: true }).waitFor()
  await page.goBack()
  await page.getByRole('heading', { name: 'Titan', exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log('Keyboard, mobile, route restoration and offline catalogue passed')
} finally {
  await browser?.close()
  await server.close()
}
