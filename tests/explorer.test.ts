import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Explorer, GalaxyPanel, InspectionTools, SolarPanel, Viewport } from '../src/explorer.tsx'
import { Article, repository, sections, type Section } from '../src/pages.tsx'
import { atlas, belts, focus, model, system, toolbar } from '../src/view.ts'

function render (component: () => React.JSX.Element) {
  return renderToStaticMarkup(createElement(component))
}

test('project pages share the educational mission and privacy directs requests only to the project inbox', () => {
  const privacy = renderToStaticMarkup(createElement(Article, { section: 'privacy' }))
  const about = renderToStaticMarkup(createElement(Article, { section: 'about' }))
  for (const page of [about, privacy]) {
    assert.match(page, /non-commercial astronomy project/)
    assert.match(page, /3D model of the observable universe/)
  }
  assert.match(privacy, /Clear recent/)
  assert.match(privacy, /cookieless analytics/)
  assert.match(privacy, /aggregate reports/)
  assert.deepEqual(Array.from(privacy.matchAll(/href="([^"]+)"/g), m => m[1]), ['mailto:privacy@cosmos3d.org'])
})

test('project pages keep the repository owner in link targets only', () => {
  const owner = new URL(repository).pathname.split('/')[1]
  for (const section of Object.keys(sections) as Section[]) {
    const page = renderToStaticMarkup(createElement(Article, { section }))
    const text = page.replace(/<[^>]*>/g, '')
    assert.ok(!text.includes(owner), section)
    if (section === 'contribute' || section === 'about') {
      assert.ok(page.includes(`href="${repository}"`))
    }
  }
})

test('the React shell exposes one canvas and unique controls for the renderer', () => {
  const html = render(Explorer)
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1])
  assert.equal(new Set(ids).size, ids.length)
  for (const id of ['spaceCanvas', 'planetLabels', 'stellarLabels', 'deepSky', 'solarPanel', 'galaxyPanel']) {
    assert.ok(ids.includes(id), id)
  }
  assert.equal(html.match(/<canvas\b/g)?.length, 1)
  assert.match(html, /Loading Space/)
})

test('detail controls follow the active body and retain moon spin across navigation', () => {
  const previous = [focus.read(), toolbar.read(), system.read()] as const
  try {
    system.update({ name: 'Saturn' })
    focus.update({ name: 'Titan', inSystem: true, satellite: true, spinning: true })
    toolbar.update({ moonSpin: 2.5 })
    const titan = render(InspectionTools)
    assert.match(titan, /id="titanSpectrum"[^>]*label="Titan observation wavelength">/)
    assert.match(titan, /id="spinPlanet" aria-pressed="true"/)
    assert.match(titan, /id="moonSpinValue">2.5×/)
    focus.update({ name: 'Sun', inSystem: false, satellite: false })
    const sun = render(InspectionTools)
    assert.match(sun, /id="titanSpectrum"[^>]*hidden/)
    assert.match(sun, /id="moonSpinControl" hidden/)
    assert.match(sun, /id="solarTools">/)
    assert.equal(toolbar.read().moonSpin, 2.5)
  } finally {
    focus.update(previous[0])
    toolbar.update(previous[1])
    system.update(previous[2])
  }
})

test('belt legend and checkboxes reflect the same layer selection', () => {
  const previous = belts.read()
  try {
    belts.update({ showTrojans: false })
    assert.match(render(Viewport), /data-layer="showTrojans" aria-pressed="false"/)
    assert.doesNotMatch(render(SolarPanel), /id="showTrojans"[^>]*checked/)
    belts.update({ showTrojans: true })
    assert.match(render(Viewport), /data-layer="showTrojans" aria-pressed="true"/)
    assert.match(render(SolarPanel), /id="showTrojans"[^>]*checked/)
  } finally {
    belts.update(previous)
  }
})

test('the deep catalogue takes over the star browser during navigation', () => {
  const previous = atlas.read()
  try {
    atlas.update({ visible: true, deep: true, name: 'Andromeda' })
    const html = render(GalaxyPanel)
    assert.match(html, /id="atlasName">Andromeda/)
    assert.match(html, /id="galaxyList" hidden/)
    assert.match(html, /id="deepPanel">/)
    atlas.update({ departing: true })
    assert.match(render(Viewport), /id="deepSky">/)
    atlas.update({ deep: false })
    assert.match(render(Viewport), /id="deepSky">/)
    assert.match(render(GalaxyPanel), /id="deepPanel" hidden/)
  } finally {
    atlas.update(previous)
  }
})

test('repeated frame values reuse the existing React snapshot', () => {
  const panel = model({ fps: 60, date: '2026-01-01' })
  const initial = panel.read()
  panel.update({ fps: 60 })
  assert.equal(panel.read(), initial)
  panel.update({ fps: 59 })
  assert.notEqual(panel.read(), initial)
  assert.equal(initial.fps, 60)
  assert.equal(panel.read().date, initial.date)
})
