import { chromium } from 'playwright'
import { preview } from 'vite'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'

// Compare the actual targets, including the strip above the sky on narrow phones.
async function checkHomeControls (page) {
  const cdp = await page.context().newCDPSession(page)
  try {
    for (const [width, height, side, bottom] of [[320, 568, 0, 0], [520, 360, 0, 0], [568, 320, 44, 21]]) {
      await page.setViewportSize({ width, height })
      await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, left: side, right: side, bottom } })
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      const boxes = await page.evaluate(() => {
        const zoom = document.querySelector('#solarZoom').getBoundingClientRect()
        const screen = document.querySelector('#displayControls').getBoundingClientRect()
        const belt = document.querySelector('#beltLegend').getBoundingClientRect()
        return { overlap: zoom.right > screen.left && zoom.top < screen.bottom, belt: belt.bottom }
      })
      assert.equal(boxes.overlap, false, 'Zoom overlaps display controls at ' + width)
      assert.ok(boxes.belt <= height - bottom, 'Belt legend outside safe area at ' + width)
      for (const id of ['solarIn', 'solarOut']) {
        const target = await page.evaluate(id => {
          const button = document.getElementById(id)
          const r = button.getBoundingClientRect()
          const x = r.left + r.width / 2
          const y = r.top + r.height / 2
          return { x, y, ownsCenter: button.contains(document.elementFromPoint(x, y)) }
        }, id)
        assert.ok(target.ownsCenter, id + ' centre obscured at ' + width)
        await page.touchscreen.tap(target.x, target.y)
        assert.equal(await page.locator('#toggleControls').getAttribute('aria-expanded'), 'true')
      }
      if (side) {
        await page.locator('#find-space').click()
        const finder = page.locator('dialog[open]:has(#universal-query)')
        const r = await finder.boundingBox()
        assert.ok(r && r.x >= side && r.x + r.width <= width - side && r.y + r.height <= height - bottom)
        await page.keyboard.press('Escape')
        await finder.waitFor({ state: 'hidden' })
      }
    }
  } finally {
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, left: 0, right: 0, bottom: 0 } })
    await cdp.detach()
    await page.setViewportSize({ width: 390, height: 800 })
  }
  console.log('Home zoom taps, belt legend and inset Finder passed')
}

async function checkColdSearch (browser, url) {
  // A separate profile has no search history, shard cache or prior worker.
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
  try {
    await page.goto(url + '?mode=text')
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
    await page.context().setOffline(true)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.locator('#find-space').click()
    const query = page.locator('#universal-query')
    await query.fill('S/2023 S38')
    const first = page.locator('#sky-option-0 strong')
    await first.filter({ hasText: /^S\/2023 S38$/ }).waitFor()
    await page.locator('.finder [role=alert]').waitFor()
    await query.fill('M31')
    await page.getByText('No matches in the available catalogues.').waitFor()
    await query.fill('Titan')
    await first.filter({ hasText: /^Titan$/ }).waitFor()
    await query.press('Enter')
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: 'Titan', exact: true }).waitFor()
    await page.locator('#find-space').click()
    await query.fill('M31')
    await page.getByText('No matches in the available catalogues.').waitFor()
    await page.context().setOffline(false)
    await page.getByRole('button', { name: 'Retry' }).click()
    await first.filter({ hasText: 'Andromeda' }).waitFor()
    await page.locator('.finder [role=alert]').waitFor({ state: 'hidden' })
    await query.fill('Titan')
    await first.filter({ hasText: /^Titan$/ }).waitFor()
    assert.equal(await page.locator('#sky-results strong').filter({ hasText: /^Titan$/ }).count(), 1)
  } finally {
    await page.context().close()
  }
  console.log('First offline search, direct Solar System text links and online retry passed')
}

async function checkLargeLists (page) {
  await page.locator('#moonSelection').click()
  await page.waitForFunction(() => document.getElementById('planetControls').childElementCount === 293)
  const speed = page.getByRole('slider', { name: 'Titan orbit speed', exact: true })
  await page.emulateMedia({ forcedColors: 'active' })
  assert.equal(await speed.evaluate(e => getComputedStyle(e).appearance), 'auto')
  await speed.press('ArrowRight')
  await page.emulateMedia({ forcedColors: 'none' })
  const changed = await speed.inputValue()
  assert.equal(changed, '1.1')
  for (const [value, count] of [['Moon', 465], ['all', 487]]) {
    // Observe commits directly. Timing a single animation frame can miss the first one.
    const sizes = await page.evaluate(({ value, count }) => new Promise((resolve, reject) => {
      const list = document.getElementById('planetControls')
      const sizes = []
      const observer = new MutationObserver(() => {
        sizes.push(list.childElementCount)
        if (list.childElementCount === count) {
          observer.disconnect()
          clearTimeout(timer)
          resolve(sizes)
        }
      })
      const timer = setTimeout(() => {
        observer.disconnect()
        reject(new Error('List did not finish rendering ' + value))
      }, 30000)
      observer.observe(list, { childList: true })
      const group = document.getElementById('bodyGroup')
      group.value = value
      group.dispatchEvent(new Event('change', { bubbles: true }))
    }), { value, count })
    assert.equal(sizes[0], 20)
    assert.ok(sizes.every((n, i) => n - (sizes[i - 1] || 0) <= 20))
    assert.equal(await speed.inputValue(), changed)
  }
  console.log('Large list switches kept 20-row batches and preserved moon speeds')
}

const require = createRequire(import.meta.url)
const server = await preview({ configFile: false, preview: { host: '127.0.0.1', port: 0 } })
const url = server.resolvedUrls.local[0]
let browser
try {
  browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--enable-unsafe-swiftshader'] })
  await checkColdSearch(browser, url)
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
  const credits = (await page.locator('.sources').allTextContents()).join(' ')
  for (const text of ['Way. Galaxy illustration by NASA', 'use JPL DE440 when', 'planet tables, Small-Body Database and',
    'NASA VTAD, ESA Rosetta / NASA NAIF and JPL radii. DAMIT', 'display. Solar System Scope', 'use CC BY']) {
    assert.ok(credits.includes(text), text)
  }
  await checkHomeControls(page)
  const earthMoon = page.locator('.moon-btn[aria-label^="Earth"]')
  assert.equal(await earthMoon.textContent(), 'Moon')
  assert.match(await earthMoon.getAttribute('aria-label'), /known moon/i)
  for (const selector of ['.checkbox-label', '#globalSpeed', '#moonSpeed', '#solarZoom button', '.moon-btn']) {
    const box = await page.locator(selector).first().boundingBox()
    assert.ok(box && box.width >= 36 && box.height >= 36, selector)
  }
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
  await audit('Jupiter close-up')
  // Confirm that the detailed map eventually replaces its preview, including
  // browsers that use the standard texture loader instead of the worker.
  await page.waitForFunction(() => document.querySelector('#textureStatus')?.textContent === '')
  assert.equal(await page.evaluate(() => document.getElementById('spaceCanvas').getContext('webgl2').getError()), 0)
  for (const [route, control] of [['sun', '#pauseSolar'], ['planets/jupiter', '#pauseWeather']]) {
    await page.goto(url + '#/milky-way/solar-system/' + route)
    await page.locator(control).waitFor()
    await page.waitForFunction(() => document.querySelector('#textureStatus')?.textContent === '')
    for (const [width, height] of [[460, 320], [519, 360], [520, 320], [530, 320], [568, 320], [660, 360]]) {
      await page.setViewportSize({ width, height })
      const geometry = await page.evaluate(() => {
        const group = document.querySelector('#planetView')
        const display = document.querySelector('#displayControls').getBoundingClientRect()
        return { space: group.getBoundingClientRect().top - display.bottom,
          overflow: group.scrollWidth - group.clientWidth, clipped: group.scrollHeight - group.clientHeight }
      })
      assert.ok(geometry.space >= 80 && geometry.overflow <= 1 && geometry.clipped <= 1,
        route + ' at ' + width + '×' + height + ' ' + JSON.stringify(geometry))
    }
    await audit(route + ' close-up 660x360')
    const enlarged = await page.addStyleTag({ content: 'html { font-size: 200% !important }' })
    const panel = page.locator('#mainPanel')
    assert.ok(await panel.evaluate(e => e.scrollWidth <= e.clientWidth + 1), route + ' panel overflow at 200%')
    for (const control of await panel.locator('.motion-options button').all()) {
      assert.ok(await control.evaluate(button => {
        button.scrollIntoView({ block: 'center' })
        const r = button.getBoundingClientRect()
        const p = button.closest('#mainPanel').getBoundingClientRect()
        return r.left >= p.left && r.right <= p.right && button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
      }), 'Motion control clipped or obscured at 200%')
    }
    await enlarged.evaluate(e => e.remove())
  }
  await page.setViewportSize({ width: 390, height: 800 })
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
  // Start a new wheel gesture. Within 210 ms of Jupiter's last wheel
  // event the input belongs to its momentum tail, even after a URL change.
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 250)))
  await out()
  await page.locator('#stellarLabels button').filter({ hasText: 'Proxima Centauri' }).waitFor()
  assert.match(await page.locator('#stellarLabels').textContent(), /Solar System/)
  await page.goBack()
  await page.waitForURL(solar)
  await page.goto(url + '#/black-holes/sagittarius-a')
  await page.waitForFunction(() => document.title.startsWith('Sagittarius A'))
  // A button press and even an oversized wheel fling must first widen
  // the disk. Only fresh input at the edge can leave the black hole.
  await page.locator('#atlasOut').click()
  assert.match(page.url(), /black-holes\/sagittarius-a$/)
  await canvas.evaluate(node => {
    for (let i = 0; i < 20; i++) {
      node.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 150 }))
    }
  })
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.match(page.url(), /black-holes\/sagittarius-a$/)
  await page.locator('#atlasOut').click()
  await page.waitForURL(url + '#/milky-way')
  await page.waitForFunction(() => document.querySelectorAll('#stellarLabels button:not(.black-hole)').length > 0)
  assert.match(await page.locator('#stellarLabels').textContent(), /Sagittarius A/)
  assert.match(await page.locator('#starCount').textContent(), /distance from Sagittarius A/)
  assert.equal(await page.locator('#mapScale').textContent(), '500 ly')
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
  await checkLargeLists(page)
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
  // The center pin is a separate canvas layer. Verify that the full quasar
  // point cloud is actually drawn after both display switches were disabled.
  await page.evaluate(() => {
    const gl = document.querySelector('#spaceCanvas').getContext('webgl2')
    const draw = gl.drawArrays.bind(gl)
    window.quasarFrames = 0
    gl.drawArrays = (mode, first, count) => {
      if (mode === gl.POINTS && count === 125000) window.quasarFrames++
      draw(mode, first, count)
    }
  })
  const web = url + '#/cosmic-web'
  const outer = url + '#/observable-universe'
  await page.goto(web)
  await page.locator('.web-tabs').waitFor()
  await page.locator('#atlasOut').click()
  await page.waitForURL(outer)
  await page.waitForFunction(() => window.quasarFrames > 0)
  const points = page.locator('input[data-layer="points"]')
  const cutaway = page.locator('input[data-layer="cutaway"]')
  await points.uncheck()
  await cutaway.uncheck()
  await page.locator('#atlasBack').click()
  await page.waitForURL(web)
  await page.locator('.web-tabs').waitFor()
  await page.evaluate(() => { window.quasarFrames = 0 })
  await page.locator('#atlasOut').click()
  await page.waitForURL(outer)
  await page.waitForFunction(() => window.quasarFrames > 0)
  assert.ok(await points.isChecked() && await cutaway.isChecked())
  console.log('Cosmic web exit restored both quasar cones')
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
