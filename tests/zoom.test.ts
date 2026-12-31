import test from 'node:test'
import assert from 'node:assert/strict'
import { WheelZoom } from '../src/performance.ts'
import { holeLimit, holeRegion, holeZoom } from '../src/black-hole-zoom.ts'
import { SolarLabels } from '../src/solar-labels.ts'

const wheel = { deltaMode: 0, deltaY: -5, clientX: 16, clientY: 42, ctrlKey: false }

test('many fractional inputs produce one pick with the full distance at the latest pointer', () => {
  const zoom = new WheelZoom()
  for (let i = 0; i < 20; i++) zoom.push({ ...wheel, clientX: i }, 'solar')
  const step = zoom.sample('solar')!
  assert.deepEqual(step.point, { clientX: 19, clientY: 42 })
  assert.ok(Math.abs(step.factor - 1.13) < 1e-12)
  assert.equal(zoom.sample('solar'), undefined)
})

test('reversed input, blur and route changes discard stale wheel movement', () => {
  const zoom = new WheelZoom()
  zoom.push(wheel, 'solar')
  zoom.push({ ...wheel, deltaY: 5 }, 'solar')
  assert.equal(zoom.sample('solar'), undefined)
  zoom.push(wheel, 'solar')
  zoom.clear()
  assert.equal(zoom.sample('solar'), undefined)
  zoom.push(wheel, 'solar')
  assert.equal(zoom.sample('saturn'), undefined)
  zoom.push(wheel, 'solar')
  zoom.push({ ...wheel, deltaY: 3, deltaMode: 1 }, 'saturn')
  assert.equal(zoom.sample('saturn')!.factor, 1 / 1.13)
})

function button () {
  const changes: string[] = []
  const label = {
    hidden: true, textContent: 'Moon',
    style: {
      set transform (value: string) { changes.push(value) },
      setProperty (key: string, value: string) { changes.push(key + ' ' + value) }
    },
    classList: { toggle (name: string, enabled: boolean) { changes.push(name + ' ' + enabled) } }
  }
  return { label: label as unknown as HTMLButtonElement, changes }
}

test('stable labels cause no style writes and a moving label changes only its transform', () => {
  const layout = new SolarLabels()
  const { label, changes } = button()
  for (const x of [60, 60, 64]) {
    layout.begin()
    layout.add(label, x, 80, 10)
    layout.draw(160, 160)
  }
  assert.equal(label.hidden, false)
  assert.deepEqual(changes, [
    'translate3d(60px, 55px, 0) translate(-50%, -50%)', '--leader 0', 'below false',
    'translate3d(64px, 55px, 0) translate(-50%, -50%)'
  ])
})

test('labels avoid reserved space, prioritize named bodies and recover after clipping', () => {
  const layout = new SolarLabels()
  const moon = button()
  const planet = button()
  layout.begin()
  layout.reserve(50, 30, 30, 8)
  layout.add(moon.label, 50, 50, 10, true)
  layout.add(planet.label, 50, 50, 10)
  layout.draw(100, 100)
  assert.ok(planet.changes.includes('below true'))
  assert.ok(planet.changes[0].includes('50px, 75px'))
  assert.notEqual(moon.changes[0], planet.changes[0])
  for (const blocked of [true, false]) {
    layout.begin()
    if (blocked) layout.reserve(50, 50, 60, 60)
    layout.add(moon.label, 50, 50, 10)
    layout.draw(100, 100)
    assert.equal(moon.label.hidden, blocked)
  }
})

test('outward momentum cannot cross into the next view until a pause or reversal', () => {
  const zoom = new WheelZoom()
  const out = { ...wheel, deltaY: 100 }
  zoom.push(out, 'solar', 0)
  assert.ok(zoom.sample('solar'))
  for (let ms = 15; ms <= 1500; ms += 15) {
    zoom.push(out, 'galaxy', ms)
    assert.equal(zoom.sample('galaxy'), undefined)
  }
  zoom.push(out, 'galaxy', 1800)
  assert.ok(zoom.sample('galaxy'))
  zoom.push(wheel, 'group', 1820)
  assert.ok(zoom.sample('group'))
  zoom.push(out, 'group', 1830)
  assert.ok(zoom.sample('group'))
})

test('a wheel approach only picks a target again after the cursor moves or scrolling restarts', () => {
  const zoom = new WheelZoom()
  const pick = (time: number, x: number) => {
    zoom.push({ ...wheel, clientX: x }, 'solar', time)
    return zoom.sample('solar')?.pick
  }
  assert.equal(pick(0, 56), true)
  assert.equal(pick(10, 56), false)
  assert.equal(pick(20, 60), true)
  assert.equal(pick(400, 60), true)
})

test('finishing a galaxy overview consumes the scroll tail even when its URL stays the same', () => {
  const zoom = new WheelZoom()
  const out = { ...wheel, deltaY: 60 }
  zoom.push(out, '#/milky-way', 10)
  assert.ok(zoom.sample('#/milky-way'))
  zoom.push(out, '#/milky-way:overview', 20)
  assert.equal(zoom.sample('#/milky-way:overview'), undefined)
  zoom.push(out, '#/milky-way:overview', 400)
  assert.ok(zoom.sample('#/milky-way:overview'))
})

test('a disk, image and diagram each zoom out locally before leaving on a new gesture', () => {
  for (const [disk, image] of [[true, true], [false, true], [false, false]]) {
    const min = holeLimit(disk, image)
    const step = holeZoom(1, 1 / 1.45, disk, image)!
    assert.ok(step < 1 && step > min)
    assert.equal(holeZoom(step, .001, disk, image), min)
    assert.equal(holeZoom(min, 1.5, disk, image), 1.5 * min)
    assert.equal(holeZoom(min, .99, disk, image), null)
  }
  for (const field of [32, 2384, 38000]) {
    assert.ok(holeRegion(field) > Math.log(field) && holeRegion(field) < Math.log(158000))
  }
})
