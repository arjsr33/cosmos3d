import { elapsedDays, elapsedLabel, spinAngle, spinPeriod } from './playback.ts'
import { motion, reducedMotion } from './motion.ts'
import { planetData } from './planets.ts'
import './mount.tsx'
import { flushSync } from 'react-dom'
import { actions, belts, catalog, focus, loading, status, system, toolbar, tooltip as tip } from './view.ts'
import { objectRow, renderFacts, renderLabels } from './solar-ui.tsx'
import { fixedEllipse, guideCircle, MoonBatch } from './moon-batch.ts'
import { SolarLabels } from './solar-labels.ts'
import { Pinch } from './pinch.ts'
import type { Specification, Inspection, SolarBody } from './bodies.ts'
import type { AtlasNode, Pointer } from './atlas.ts'
import type { Route, Routes } from './routes.ts'
import type { Quality } from './performance.ts'
import type { PositionTable } from './ephemeris.ts'
import { byId } from './dom.ts'
import * as THREE from 'three'
import { Solar } from './solar.ts'
import { Placement } from './placement.ts'
import { surfaces, uploads } from './surface-textures.ts'
import { Surfaces } from './surfaces.ts'
import { createDebris, createCometTail } from './debris.ts'
import { SpaceRoutes } from './routes.ts'
import { createNavigation } from './navigation.ts'
import { Appearance } from './appearance.ts'
import { createMoonCache, moonDate, LunarGuide, type OrbitGuide } from './moon-tracks.ts'
import { MoonFits } from './catalogues/moon-fits.ts'
import { Catalog } from './catalog.ts'
import { Orbits } from './orbits.ts'
import { Ephemeris } from './ephemeris.ts'
import { JupiterWeather } from './jupiter.ts'
import { catalogueLoader } from './catalogue-loader.ts'
import { createPositionCache } from './position-cache.ts'
import { FrameBudget, pixelRatio, WheelZoom, easeZoom } from './performance.ts'
import { renderQuality } from './ui.tsx'

type Target = THREE.Object3D | AtlasNode


let prepareRoute: ReturnType<typeof catalogueLoader>, ephemeris: PositionTable | undefined
let quality: Quality = 'auto'
let frameBudget = new FrameBudget()
const trackFiles = import.meta.glob<string>('/src/catalogues/tracks/*.bin', { query: '?url&no-inline', import: 'default', eager: true })
const moonCache = createMoonCache(async key => {
  const response = await fetch(trackFiles['/src/catalogues/tracks/' + key + '.bin'])
  if (!response.ok) throw new Error('Satellite data HTTP ' + response.status)
  return response.arrayBuffer()
}, () => {
  // An earlier system may have finished loading after navigation. Never
  // switch focus, reset the clock or interrupt a flight when data arrives.
  if (!systemHost || voyage?.active) return
  for (const body of activeBodies) if (body.host) updatePlanetPosition(body)
  if (infoTarget?.host === systemHost && (byId('planetModal') as HTMLDialogElement).open) {
    renderPlanetInfo(infoTarget)
  }
})
let infoTarget: SolarBody | undefined
const positionFiles = import.meta.glob<string>('/.generated/de440-*.bin', { query: '?url', import: 'default', eager: true })
let scene: THREE.Scene, camera: THREE.PerspectiveCamera, renderer: THREE.WebGLRenderer
let sun: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>, clock: THREE.Timer
const planets: SolarBody[] = []
const bodies: SolarBody[] = []
// The Sun has no heliocentric orbit. Include it in browsing and inspection
// without putting it through the orbital element or trail calculations.
const star = { data: Solar.data, get radius () { return sun.scale.x } } as SolarBody
let solarBodies: SolarBody[], activeBodies: SolarBody[], debris: ReturnType<typeof createDebris>
let systemHost: SolarBody | null = null
let spaceNav: ReturnType<typeof createNavigation>
let solarRoutes: ReturnType<Routes['addSystem']>
let voyage: ReturnType<typeof import('./spaceflight.tsx').createSpaceflight> | undefined
let solarGroup: THREE.Group, moonGroup: THREE.Group
let flight: { progress: number, start: number, entering: true } | { from: number, angle: number, phi: number, progress: number, start: number, entering: false } | null = null
let solarView: { position: THREE.Vector3, radius: number, axis: number, angle: number, phi: number, distance: number }
let moonSpeed = 1
let moonSpin = 1
let systemDistance = 41
let zoomTarget: number | null = null
let catalogRevision = 0
const datePicker = byId('datePicker')
const searchBodies = byId('searchBodies')
const bodyGroup = byId('bodyGroup')
let pendingDate = false
let isPaused = false
let globalSpeedMultiplier = 1.0
let cameraAngle = 0.5 // Horizontal rotation angle
let cameraPhi = Math.PI / 3 // Vertical angle (60 degrees from top)
let cameraDistance = 56
let cameraAnimation: number | null = null
const trailLength = 200
const planetLabels = byId('planetLabels')
const labels = new SolarLabels()
const projected = new THREE.Vector3()
const viewportSize = new THREE.Vector2()
let inspectionTop = 0
let inspectionBottom = 0
const overlayBounds: { x: number, y: number, w: number, h: number }[] = []
let frameCount = 0
let lastFpsTime = 0
let currentFps = 60
let lastDay: number
let lastTick = -1
let contextLost = false
let simulationTime = 0 // Earth days since the chosen epoch
const initialEpoch = Date.now()
let epoch = initialEpoch
const radians = Math.PI / 180
let inspection: Inspection | null = null

// Initialization
function init () {
  Placement.render(byId('solarPlacement'), Placement.overview())
  try {
    const canvas = byId('spaceCanvas') as HTMLCanvasElement
    const context = canvas.getContext('webgl2', { antialias: true, alpha: true })
    if (!context) return showTextCatalogue()
    renderer = new THREE.WebGLRenderer({ canvas, context, antialias: true, alpha: true })
  } catch (error) {
    showTextCatalogue()
    return
  }

  scene = new THREE.Scene()
  camera = new THREE.PerspectiveCamera(75, 1, 0.05, 1000)

  // Set initial camera position using spherical coordinates
  updateCameraPosition()

  try {
    const preference = localStorage.getItem('space.graphics')
    if (preference === 'high' || preference === 'economy') quality = preference
  } catch { /* Storage can be disabled. */ }
  renderQuality(byId('qualityPicker'), quality, option => {
    quality = option
    frameBudget = new FrameBudget()
    try { localStorage.setItem('space.graphics', option) } catch {}
    setResolution()
  })
  // Our shaders, palettes and image samples already use display RGB. Keep
  // the same numeric values for built-in lines, rings and vertex colours.
  THREE.ColorManagement.enabled = false
  uploads.maxTextureSize = renderer.capabilities.maxTextureSize
  // Prime the state cache before drawing. The first strip transfer saves
  // these unpack settings and would otherwise force five GPU round trips.
  function initTextureState () {
    const gl = renderer.getContext() as WebGL2RenderingContext
    for (const field of [gl.UNPACK_ROW_LENGTH, gl.UNPACK_IMAGE_HEIGHT, gl.UNPACK_SKIP_PIXELS,
      gl.UNPACK_SKIP_ROWS, gl.UNPACK_SKIP_IMAGES]) renderer.state.pixelStorei(field, 0)
    renderer.capabilities.getMaxAnisotropy()
  }
  initTextureState()
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace
  renderer.setClearColor(0x000000, 0)
  resizeViewport()

  clock = new THREE.Timer()

  solarGroup = new THREE.Group()
  moonGroup = new THREE.Group()
  scene.add(solarGroup, moonGroup)
  sun = Surfaces.createSun()
  star.mesh = sun as SolarBody['mesh']
  sun.userData = star.data
  solarGroup.add(sun)
  debris = createDebris(solarGroup, renderer.getPixelRatio())
  createPlanets()
  const sky = createStarField()
  // Start linking shaders together before routing and building controls.
  renderer.compile(scene, camera)
  const routes = SpaceRoutes.create()
  const galaxy = routes.add(routes.root, 'Milky Way')
  solarRoutes = routes.addSystem(galaxy, {
    name: 'Solar System', bodies: [star, ...bodies], open: openSolarRoute
  })
  prepareRoute = catalogueLoader(solarRoutes.system.href, ({ createSpaceflight }, catalogues) => {
    voyage = createSpaceflight(routes, galaxy, solarRoutes.system, sky, {
      spaceNav, scene, renderer, camera, selectCameraView, togglePause,
      get paused () { return isPaused },
      leaveSystem () { if (systemHost || inspection) switchSystem(null) },
      resetCamera () { cameraDistance = 56; updateCameraPosition() }
    }, catalogues)
  })
  spaceNav = createNavigation(routes, solarRoutes.system, prepareRoute)
  setupControls()
  setupEventListeners(initTextureState)
  spaceNav.start().then(hideLoadingScreen)

  lastFpsTime = performance.now()
  animate()
}

const cameraCenter = new THREE.Vector3()
function updateCameraPosition () {
  const center = cameraCenter.set(0, 0, 0)
  let distance = cameraDistance
  let fov = 75
  let offsetY = 0
  if (flight) {
    // Transform the solar scene into local units without moving the host on screen.
    const t = flight.progress
    const ratio = systemHost!.radius / solarView.radius
    const start = solarView.distance * ratio
    center.copy(solarView.position).multiplyScalar(-ratio * (1 - t))
    distance = start * Math.pow(cameraDistance / start, t)
    const scale = ratio / Math.max(0.015, 1 - t * t)
    solarGroup.scale.setScalar(scale)
    solarGroup.position.copy(solarView.position).multiplyScalar(-scale)
    moonGroup.scale.setScalar(t)
  }
  if (inspection) {
    const { planet, progress, zoom } = inspection
    const { x: clientWidth, y: clientHeight } = viewportSize
    const hidden = document.body.classList.contains('controls-hidden')
    const top = hidden ? 0 : inspectionTop
    const bottom = hidden ? 0 : inspectionBottom
    const minorAxis = Math.min(clientHeight, clientWidth)
    // Fit the default disc between the actual controls. Deliberate zoom can fill the screen.
    const fraction = Math.min(0.75, Math.max(1, clientHeight - top - bottom) / minorAxis)
    offsetY = progress * (top - bottom) / clientHeight
    const fit = Math.hypot(1, 1 / (Math.tan(22.5 * radians) * fraction))
    const range = fit * (planet.mesh.userData.ringSize || 1)
    // Keep the lens outside even the equatorial radius and the near clip plane.
    const close = planet.radius * (planet === star || planet === planets[4]
      ? 1 + (range - 1) / zoom : Math.max(1.08, range / zoom))
    center.copy(planet.mesh.position).multiplyScalar(Math.min(1, progress * 1.55))
    distance = THREE.MathUtils.lerp(cameraDistance, close, progress)
    fov = THREE.MathUtils.lerp(75, 45, progress)
  }
  const near = inspection ? inspection.planet.radius * 0.02
    : systemHost ? Math.min(0.05, systemHost.radius * 0.04) : 0.05
  const far = flight ? Math.max(1000, distance * 3) : 1000
  if (camera.fov !== fov || camera.near !== near || camera.far !== far) {
    camera.far = far
    camera.fov = fov
    camera.near = near
    camera.updateProjectionMatrix()
  }
  if (camera.projectionMatrix.elements[9] !== offsetY) {
    camera.projectionMatrix.elements[9] = offsetY
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
  }
  camera.position.set(
    distance * Math.sin(cameraPhi) * Math.cos(cameraAngle),
    distance * Math.cos(cameraPhi),
    distance * Math.sin(cameraPhi) * Math.sin(cameraAngle)
  ).add(center)
  camera.lookAt(center)
  camera.updateMatrixWorld()
}

function registerCache () {
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('./space-cache.js', { type: 'module', updateViaCache: 'none' }).then(registration => {
      // Check on a return visit even when the browser defers its automatic
      // check. Let old tabs finish using their own cache before activation.
      if (registration.active && !registration.installing && !registration.waiting && navigator.onLine) {
        return registration.update()
      }
    }).catch(() => {
      // Rendering and the normal HTTP cache work without service workers.
    })
  }
}

function showTextCatalogue () {
  loading.update({ error: 'Text catalogue' })
  registerCache()
}

function hideLoadingScreen () {
  loading.update({ fading: true })
  registerCache()
  setTimeout(() => {
    loading.update({ done: true })
  }, reducedMotion.matches ? 0 : 180)
}

function quietMoon (body: SolarBody) {
  return body.host?.dense && body.data.simplified
}

function mountLabels () {
  // The renderer needs button refs immediately for the first projected frame.
  flushSync(() => renderLabels([star, ...bodies.filter(body => body.mesh && !quietMoon(body))], inspectPlanet, (body, delta) => {
    if (delta < 0 && body !== systemHost) inspectPlanet(body)
    else if (delta < 0) zoomBy(1.13)
  }))
}

// Orbit paths with the same appearance can reuse uniforms and render state.
const orbitMaterials = new Map<string, THREE.LineBasicMaterial>()
const smallGuide = guideCircle(96)

// Keep clocks and routes for every moon. Allocate its render resources
// only on the first visit to a system that displays it.
function createBodyGraphics (state: SolarBody) {
  const { data, minor } = state
  const mesh = Surfaces.create(data)
  const opacity = data.simplified ? (state.host?.dense ? 0.035 : 0.17)
    : data.type === 'Dwarf planet' ? 0.21 : 0.4
  const color = minor ? data.color : 0x8496ba
  const key = color + '/' + opacity
  let material = orbitMaterials.get(key)
  if (!material) {
    material = new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false })
    orbitMaterials.set(key, material)
  }
  // Both fitted and fallback paths of dense satellites are transformed
  // unit circles. Never allocate or populate a second copy per satellite.
  const geometry = quietMoon(state) ? smallGuide : new THREE.BufferGeometry().setAttribute('position',
    new THREE.BufferAttribute(new Float32Array((data.simplified ? 96 : 512) * 3), 3))
  const path = new THREE.LineLoop(geometry, material)
  path.matrixAutoUpdate = false
  Object.assign(state, { mesh, path })
  if (!data.parent) solarGroup.add(mesh, path)
  if (data.type === 'Comet') {
    state.tail = createCometTail()
    solarGroup.add(state.tail)
  }
}

// Allocate history only when trails are requested. A hidden trail has no
// history and need not participate in scene traversal or matrix updates.
function setTrail (body: SolarBody, visible: boolean) {
  if (!visible) {
    if (body.trail) {
      body.trail.removeFromParent()
      body.trail.geometry.setDrawRange(0, 0)
    }
    return
  }
  if (!body.trail) {
    const geometry = new THREE.BufferGeometry()
    const positions = new THREE.BufferAttribute(new Float32Array(trailLength * 3), 3)
    geometry.setAttribute('position', positions.setUsage(THREE.DynamicDrawUsage))
    geometry.setDrawRange(0, 0)
    body.trail = new THREE.Line(geometry, new THREE.LineBasicMaterial({
      color: body.data.color, transparent: true, opacity: 0.95, depthWrite: false
    }))
    body.trail.matrixAutoUpdate = body.trail.frustumCulled = false
  }
  if (!body.trail.parent) (body.host ? moonGroup : solarGroup).add(body.trail)
}

function createPlanets () {
  const records = [...planetData.map(Appearance.apply), ...Catalog]
  records.forEach(data => {
    const minor = ['Asteroid', 'Comet'].includes(data.type ?? '')
    const state = { data, minor, days: 0, speedMultiplier: 1 } as SolarBody
    if (!data.parent) createBodyGraphics(state)
    if (!data.type) planets.push(state)
    bodies.push(state)
  })
  solarBodies = bodies.filter(body => !body.data.parent)
  solarBodies.forEach(host => {
    host.moons = bodies.filter(body => body.data.parent === host.data.name)
    host.featured = host.moons.filter(moon => !moon.data.simplified)
    host.dense = host.moons.length > 50
    host.showAll = !host.dense
    host.moons.forEach(moon => { moon.host = host })
  })
  activeBodies = solarBodies
  mountLabels()
  setEpoch(initialEpoch)
}

function setEpoch (timestamp: number) {
  epoch = timestamp
  simulationTime = 0
  sun.rotation.y = 0
  pendingDate = false
  datePicker.value = new Date(epoch).toISOString().slice(0, 10)
  for (const state of bodies) {
    state.days = 0
    // Keep all clocks running, but construct moon orbits only for systems
    // the visitor opens. Existing systems follow date changes immediately.
    if (!state.host || state.orbit) initializeOrbit(state)
  }
  setOrbitScale()
  clock.reset()
}

// In a host close-up the planet's equator is horizontal. Use one near-equatorial
// moon per host to approximate that plane. Preserve relative 3D directions and
// keep the unrotated J2000 orbit for numerical readouts.
const planeGuide: Record<string, string> = {
  Mars: 'Phobos', Jupiter: 'Io', Saturn: 'Enceladus', Uranus: 'Ariel',
  Neptune: 'Proteus', Pluto: 'Charon'
}
function initializeOrbit (state: SolarBody) {
  const { data } = state
  const orbit = data.elements
    ? Orbits.fromElements(data.elements, epoch)
    : Orbits.atDate(data.name as Parameters<typeof Orbits.atDate>[0], epoch)
  state.orbit = orbit
  state.axisRotation = new THREE.Quaternion()
    .setFromAxisAngle(new THREE.Vector3(0, 1, 0), orbit.node * radians)
    .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), orbit.tilt * radians))
    .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), data.obliquity * radians))
  if (data.parent && MoonFits[data.name]) {
    const [tilt, node] = MoonFits[planeGuide[data.parent]]
    const view = new THREE.Quaternion()
      .setFromAxisAngle(new THREE.Vector3(1, 0, 0), -tilt * radians)
      .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -node * radians))
    state.viewRotation = view
    state.axisRotation.premultiply(view)
  }
}

function compactMoonAxis (planet: SolarBody, moons: SolarBody[]) {
  if (moons.length === 1) return 13
  const { host, orbit } = planet
  if (!host) return orbit.a
  const index = host.featured.indexOf(planet)
  if (host.dense && index >= 0) return 8 + 16 * index / (host.featured.length - 1)
  const inner = moons[0].orbit.a
  const outer = moons[moons.length - 1].orbit.a
  const fraction = Math.log(orbit.a / inner) / Math.log(outer / inner)
  const axis = 7 + 18 * fraction
  // Keep eccentric orbits clear of the enlarged central body.
  return Math.max(Math.min(axis, 29 / (1 + orbit.e)), (host.radius + planet.data.displayRadius) / (1 - orbit.e))
}

let compactSpacing = true
function setOrbitScale (refresh = true) {
  zoomTarget = null
  const compact = byId('orbitScale').value === 'compact'
  compactSpacing = compact
  sun.scale.setScalar(compact ? 1.8 : 0.15)
  const moons = systemHost ? deferredMoons ?? activeBodies.slice(1) : []
  const kmScale = moons.length ? 30 / Math.max(...moons.map(({ orbit }) => orbit.a * (1 + orbit.e))) : 1
  const scaled = systemHost && deferredMoons ? [systemHost, ...deferredMoons] : activeBodies
  scaled.forEach(planet => {
    const { orbit, data, mesh, trail } = planet
    if (planet === systemHost) {
      planet.axis = 0
      const radiusKm = data.diameter ? data.diameter / 2 : data.equatorial
      const limit = moons[0].orbit.a * kmScale * (data.name === 'Saturn' ? 0.35 : 0.7)
      const size = data.name === 'Saturn' ? (planet.showAll ? 1.95 : 2.8)
        : moons.length <= 2 || data.name === 'Neptune' ? 3.5 : 4.4
      planet.radius = compact ? size : Math.min(size, radiusKm * kmScale * 2, limit)
    } else if (planet.host) {
      planet.axis = compact ? compactMoonAxis(planet, moons) : orbit.a * kmScale
      planet.radius = compact ? data.displayRadius : Math.min(data.displayRadius, planet.axis * 0.048)
    } else {
      planet.axis = compact ? (data.compactAxis ?? orbit.a) : orbit.a
      planet.radius = compact ? data.displayRadius : data.displayRadius * Math.min(0.5, orbit.a * 0.1)
    }
    if (deferredMoons && !activeBodies.includes(planet)) return
    mesh.material.uniforms.localSystem.value = !!systemHost
    mesh.scale.set(1, data.polar / data.equatorial, data.depth ?? 1).multiplyScalar(planet.radius)
    trail?.geometry.setDrawRange(0, 0)
    updatePlanetPosition(planet)
  })
  if (systemHost) {
    const extent = Math.max(...moons.map(body => body.axis * (1 + body.orbit.e) + body.radius))
    systemDistance = Math.max(41, extent * 1.69)
  }
  if (!inspection) cameraDistance = systemHost ? systemDistance : 56
  updateCameraPosition()
  if (refresh) updateVisibility()
}

const tailAxis = new THREE.Vector3(0, -1, 0)
const tailDirection = new THREE.Vector3()
function loadPositions () {
  if (ephemeris) return
  let loaded = false
  ephemeris = createPositionCache(async page => {
    const url = positionFiles['/.generated/de440-' + page + '.bin']
    const response = await fetch(url)
    if (!response.ok) throw new Error('DE440 HTTP ' + response.status)
    return response.arrayBuffer()
  }, () => {
    const available = !!Ephemeris.sample(ephemeris, planets[2], epoch)
    if (available !== loaded) {
      loaded = available
      Placement.render(byId('solarPlacement'), Placement.overview(loaded))
    }
    // Reposition even when paused. Do not reset clocks or camera on a data arrival.
    if (!voyage?.active) for (const body of activeBodies) updatePlanetPosition(body)
  })
  for (const body of activeBodies) updatePlanetPosition(body)
}

function orbitPosition (body: SolarBody, axis: number) {
  const xyz = Ephemeris.sample(ephemeris, body, epoch)
  if (!xyz) return body.orbit.position(body.days, axis)
  const scale = axis / body.orbit.a
  return [xyz[0] * scale, xyz[1] * scale, xyz[2] * scale]
}

const lunarGuide = new LunarGuide()
const guideRotation = new THREE.Matrix4()
const guideOrientation = new THREE.Quaternion()
const spinAxis = new THREE.Vector3(0, 1, 0)
const spinRotation = new THREE.Quaternion()
function setOrbitGuide (body: SolarBody, track: OrbitGuide | null, scale: number, rotation?: THREE.Quaternion) {
  const { orbit, path, axis } = body
  const dynamic = !!track
  if (body.plottedOrbit !== orbit || body.plottedTrack !== dynamic || (!dynamic && body.plottedAxis !== axis)) {
    const shared = path.geometry === smallGuide
    if (!shared) {
      const vertices = path.geometry.getAttribute('position')
      for (let j = 0; j < vertices.count; j++) {
        const t = 2 * Math.PI * j / vertices.count
        if (dynamic) vertices.setXYZ(j, Math.cos(t), Math.sin(t), 0)
        else vertices.setXYZ(j, ...orbit.point(t, axis))
      }
      vertices.needsUpdate = true
      path.geometry.boundingSphere = null
    }
    body.plottedOrbit = orbit
    body.plottedAxis = axis
    body.plottedTrack = dynamic
    body.trail?.geometry.setDrawRange(0, 0)
    path.matrix.identity()
    if (rotation) path.matrix.makeRotationFromQuaternion(rotation)
    if (!dynamic && shared) path.matrix.multiply(fixedEllipse(orbit, axis))
    path.matrixWorldNeedsUpdate = true
  }
  if (track) {
    track.path(path.matrix, scale, true)
    if (rotation) {
      // Sibling tracks share a reference frame. Rebuild only on a change.
      if (!guideOrientation.equals(rotation)) {
        guideRotation.makeRotationFromQuaternion(rotation)
        guideOrientation.copy(rotation)
      }
      path.matrix.premultiply(guideRotation)
    }
    path.matrixWorldNeedsUpdate = true
  }
}

function updatePlanetPosition (planet: SolarBody) {
  const { mesh, orbit, days, axis, data, tail } = planet
  if (planet === systemHost) mesh.position.set(0, 0, 0)
  else {
    if (batch) batch.dirty = true
    const jd = planet.host ? moonDate(epoch, days) : 0
    const satellite = planet.host ? moonCache.tracks.get(data.name)?.at(jd) : null
    const track = satellite ?? (data.name === 'Moon' && ephemeris ? lunarGuide.at(ephemeris, jd) : null)
    const scale = satellite && compactSpacing
      ? satellite.compactScale(axis / orbit.a, planet.host!.radius + planet.radius)
      : axis / orbit.a
    const rotation = track ? planet.host?.systemRotation : planet.viewRotation
    if (track) mesh.position.copy(track.position).multiplyScalar(scale)
    else mesh.position.fromArray(orbitPosition(planet, axis))
    if (rotation) mesh.position.applyQuaternion(rotation)
    setOrbitGuide(planet, track, scale, rotation)
  }
  if (tail) {
    const au = mesh.position.length() * orbit.a / axis
    const length = Math.max(0, 3.5 - au) * planet.radius * 9
    tail.position.copy(mesh.position)
    tail.quaternion.setFromUnitVectors(tailAxis, tailDirection.copy(mesh.position).normalize())
    tail.scale.set(length * 0.26, length, length * 0.26)
    tail.visible = mesh.visible && !inspection && length > 0
  }
  if (inspection?.planet !== planet) {
    const period = spinPeriod(data)
    if (!period && planet !== systemHost) {
      // Most small moons have no measured spin. Their axes change only
      // on a date reset or when returning from a rotated inspection.
      if (!mesh.quaternion.equals(planet.axisRotation)) mesh.quaternion.copy(planet.axisRotation)
    } else {
      spinRotation.setFromAxisAngle(spinAxis, spinAngle(days, period))
      if (planet !== systemHost) spinRotation.premultiply(planet.axisRotation)
      mesh.quaternion.copy(spinRotation)
    }
  }
}

function updateVisibility () {
  const showOrbits = byId('showOrbits').checked
  const showTrails = byId('showTrails').checked
  const dwarfs = byId('showDwarfs').checked
  const minor = byId('showMinor').checked
  const extra = byId('minorLabels').checked
  const showSolar = (!systemHost || !!flight) && !inspection
  // Mercury, Venus and small bodies stay under this group in close-up.
  solarGroup.visible = showSolar || inspection?.planet.mesh.parent === solarGroup
  moonGroup.visible = !!systemHost
  batch?.setEnabled(!inspection)
  sun.visible = showSolar || inspection?.planet === star
  star.label.hidden = !showSolar || !!flight
  debris.show(showSolar, byId('orbitScale').value === 'compact', belts.read())
  system.update({ visible: !!systemHost && !inspection })
  // A direct surface route never draws the sibling labels. Mount them
  // when the system is actually visible, including the first zoom out.
  if (!inspection && systemHost && activeBodies.some(body => !body.label && !quietMoon(body))) mountLabels()
  const active = new Set(activeBodies)
  bodies.forEach(planet => {
    if (!planet.mesh) return
    const enabled = planet.minor ? minor : planet.data.type !== 'Dwarf planet' || dwarfs
    const visible = !inspection && (active.has(planet) ? !!systemHost || enabled : showSolar && !planet.host && enabled)
    const showPath = visible && planet !== systemHost
    const named = !planet.minor || extra || bodyGroup.value === planet.data.type
    planet.mesh.visible = visible || inspection?.planet === planet
    if (planet.mesh.visible) Surfaces.prepare(planet.mesh)
    planet.path.visible = showPath && showOrbits && named
    setTrail(planet, showPath && showTrails && named)
    if (planet.tail) planet.tail.visible = visible && planet.tail.scale.y > 0
    // In crowded systems keep the prominent labels and allow picking any moon.
    planet.named = visible && named && !quietMoon(planet) && !flight
    if (planet.label) planet.label.hidden = !planet.named
  })
}

// Project into screen space so labels stay legible even directly overhead.
function positionPlanetLabels () {
  if (flight) return
  const labelsVisible = !planetLabels.hidden && !inspection
  const { x: width, y: height } = viewportSize
  const focalLength = height * camera.projectionMatrix.elements[5] / 2
  const point = projected
  if (inspection) {
    if (inspection.planet !== star) {
      const body = inspection.planet
      Surfaces.refine(body.mesh, body.radius * focalLength * renderer.getPixelRatio() / camera.position.distanceTo(body.mesh.position))
    }
    return
  }
  const sunRadius = sun.scale.x * focalLength / cameraDistance
  if (!systemHost) Surfaces.refineSun(sun.material.uniforms, sunRadius * renderer.getPixelRatio())
  labels.begin()
  if (labelsVisible && !systemHost) labels.add(star.label, width / 2, height / 2, sunRadius)
  if (labelsVisible && !document.body.classList.contains('controls-hidden')) {
    for (const { x, y, w, h } of overlayBounds) labels.reserve(x, y, w, h)
  }

  let candidate: SolarBody['mesh'] | undefined
  let largest = 80
  const ratio = renderer.getPixelRatio()
  // Reserve the projected disks before placing names around them.
  activeBodies.forEach(({ mesh, radius: bodyRadius, label, named, data }) => {
    // Unlabelled procedural moons have no streamed maps or variable mesh levels.
    if (!mesh.visible || (!named && data.simplified && data.procedural && !data.model)) return
    point.copy(mesh.position).applyMatrix4(camera.matrixWorldInverse)
    const radius = bodyRadius * focalLength / -point.z
    if (radius > 0) {
      const pixels = radius * ratio
      Surfaces.refine(mesh, pixels)
      if (pixels > largest && mesh !== systemHost?.mesh && !data.procedural &&
        Math.abs(point.x) * focalLength < -point.z * (width / 2 + radius) &&
        Math.abs(point.y) * focalLength < -point.z * (height / 2 + radius)) {
        candidate = mesh
        largest = pixels
      }
    }
    if (!labelsVisible || !named) return
    point.applyMatrix4(camera.projectionMatrix)
    if (Math.abs(point.x) > 1 || Math.abs(point.y) > 1 || Math.abs(point.z) > 1) {
      if (!label.hidden) label.hidden = true
      return
    }

    const x = Math.round((point.x + 1) * width / 2)
    const y = Math.round((1 - point.y) * height / 2)
    labels.add(label, x, y, radius, !!data.simplified && activeBodies.length > 12)
  })
  Surfaces.approach(candidate)
  labels.draw(width, height)
}

function createStarField () {
  const starsGeo = new THREE.BufferGeometry()
  const starVertices = new Float32Array(4600 * 3)
  const starColors = new Float32Array(starVertices.length)
  const star = new THREE.Vector3()
  const color = new THREE.Color()
  for (let i = 0; i < starVertices.length; i += 3) {
    star.setFromSphericalCoords(
      360 + Math.random() * 120, Math.acos(2 * Math.random() - 1), Math.random() * Math.PI * 2
    )
    star.toArray(starVertices, i)

    // Random star colors
    color.setHSL(Math.random() * 0.2 + 0.5, 0.55, Math.random() * 0.25 + 0.55)
    color.toArray(starColors, i)
  }

  starsGeo.setAttribute(
    'position',
    new THREE.BufferAttribute(starVertices, 3)
  )
  starsGeo.setAttribute(
    'color',
    new THREE.BufferAttribute(starColors, 3)
  )

  const starsMat = new THREE.PointsMaterial({
    size: 1.0,
    sizeAttenuation: false,
    vertexColors: true,
    transparent: true,
    opacity: 0.8
  })

  const sky = new THREE.Points(starsGeo, starsMat)
  scene.add(sky)
  return sky
}

function browseCatalog () {
  const term = searchBodies.value.trim().toLowerCase()
  const group = bodyGroup.value
  const rows = []
  const aliases: Record<string, string> = { Sun: 'sol sunspots solar flare photosphere corona', Halley: '1p', '67P': 'churyumov gerasimenko', Moon: 'luna', Hiʻiaka: 'hiiaka hi’iaka hi\'iaka', 'MK 2': 'mk2 s/2015 (136472) 1' }
  for (const [index, planet] of [star, ...bodies].entries()) {
    const { data } = planet
    const type = data.type || 'Planet'
    if (term) {
      const text = [data.name, type, data.parent, aliases[data.name]].join(' ').toLowerCase()
      if (!text.includes(term) && !(term.startsWith('s/') &&
        data.name.toLowerCase().replaceAll(' ', '').includes(term.replaceAll(' ', '')))) continue
    } else {
      if (group === data.parent && systemHost && !systemHost.showAll && data.simplified) continue
      if (group !== type && group !== data.parent && group !== 'all' &&
        !(group === 'overview' && (type === 'Star' || type === 'Planet'))) continue
    }
    rows.push(objectRow({
      planet, index: planet === star ? bodies.length : index - 1,
      href: solarRoutes.objects.get(planet)!.href,
      satellites: solarRoutes.moons.get(planet)?.href,
      preview: Surfaces.previewURL(data.name)
    }, catalogRevision))
  }
  const inSystem = !term && group === systemHost?.data.name
  // A replacement list needs a fresh first chunk, even when both lists are long.
  const listKey = term ? 'filter:' + term : group + (inSystem && systemHost?.showAll ? ':all' : '')
  catalog.update({ listKey, rows, empty: !rows.length, count: inSystem ? '' : String(rows.length),
    hint: inSystem ? moonStatus(systemHost!) + '. Adjust individual orbit speeds below.'
      : 'Zoom into the Sun to explore a flare. Zoom toward a planet to see its moons.' })
  updateVisibility()
}

function moonStatus (host: SolarBody) {
  const total = host.data.info.moons ?? host.moons.length
  const noun = total === 1 ? 'moon' : 'moons'
  if (!total) return '0 known moons'
  const count = host.showAll ? host.moons.length : host.featured.length
  const shown = count === total ? 'showing all' : 'showing ' + count + ' selected moons'
  return `${total} known ${noun} · ${shown}`
}

const batches = new WeakMap<SolarBody, MoonBatch>()
let batch: MoonBatch | undefined

// A direct surface link only needs the target mesh. Compute scale from the
// complete orbit list so its size is identical when returning to the system.
let deferredMoons: SolarBody[] | undefined
function refreshSystem (surface?: SolarBody) {
  const host = systemHost!
  void moonCache.prepare(host.data.name, host.showAll)
  const moons = (host.showAll ? host.moons : host.featured).slice()
  for (const moon of moons) if (!moon.orbit) initializeOrbit(moon)
  host.systemRotation = host.featured.find(body => body.viewRotation)?.viewRotation
  moons.sort((a, b) => a.orbit.a - b.orbit.a)
  batch?.setEnabled(false)
  batch = undefined
  moonGroup.clear()
  deferredMoons = surface ? moons : undefined
  const visible = surface ? moons.filter(moon => moon === surface) : moons
  for (const moon of visible) {
    if (!moon.mesh) createBodyGraphics(moon)
    moonGroup.add(moon.mesh, moon.path)
  }
  if (host.dense && host.showAll && !surface) {
    batch = batches.get(host)
    if (!batch) {
      const small = visible.filter(({ data }) => data.simplified && data.procedural && !data.model)
      if (small.length) {
        batch = new MoonBatch(small)
        batches.set(host, batch)
      }
    }
    batch?.attach(moonGroup)
  }
  activeBodies = [host, ...visible]
  system.update({ name: host.data.name, moons: moonStatus(host), dense: host.dense,
    selection: host.showAll ? 'Selected only' : 'Show all ' + host.moons.length })
  toolbar.update({ info: host.data.name + ' · ' + moonStatus(host) +
    (host.showAll && host.dense ? '. Only the main moons are labeled. Use search to find any moon.' : '. Select a moon for a close-up.') })
  // The final route decides which maps and labels are visible.
  setOrbitScale(false)
}

function switchSystem (host: SolarBody|null, animate = false, surface?: SolarBody) {
  leaveInspection(false)
  selectCameraView(null)
  const previous = systemHost
  flight = null
  if (previous) {
    batch?.setEnabled(false)
    batch = undefined
    moonGroup.clear()
    deferredMoons = undefined
    solarGroup.add(previous.mesh)
    systemHost = null
    solarGroup.scale.setScalar(1)
    solarGroup.position.setScalar(0)
    activeBodies = solarBodies
    setOrbitScale()
    cameraDistance = solarView.distance
    cameraAngle = solarView.angle
    cameraPhi = solarView.phi
    Surfaces.inspect(null)
    updateCameraPosition()
  }
  document.body.classList.toggle('moon-system', !!host)
  if (host) {
    solarView = {
      position: host.mesh.position.clone(), radius: host.radius, axis: host.axis,
      angle: cameraAngle, phi: cameraPhi, distance: cameraDistance
    }
    systemHost = host
    scene.add(host.mesh)
    if (animate) flight = { progress: 0, start: performance.now(), entering: true }
    else moonGroup.scale.setScalar(1)
    refreshSystem(surface)
    if (!surface) Surfaces.inspect(host.mesh)
  } else {
    toolbar.update({ info: 'Choose an object to explore its surface.' })
  }
}

function inspectPlanet (body: SolarBody) {
  if (!body) return
  // Zooming through the scene passes the moon system on the way to the body.
  const moons = solarRoutes.moons.get(body)
  spaceNav.go(moons && body !== systemHost ? moons : solarRoutes.objects.get(body)!)
}

function browseSystem (host: SolarBody|null, animate = true) {
  spaceNav.go(host ? solarRoutes.moons.get(host)! : solarRoutes.system, animate)
}

function returnToSystem () {
  if (inspection) browseSystem(systemHost, false)
}

// Resolve the complete destination before changing the scene. A direct moon
// link needs its host and a surface link must not create an extra history step.
function openSolarRoute (route: Route, animate: boolean) {
  loadPositions()
  animate = animate && !reducedMotion.matches
  voyage?.openSolar(route, animate)
  const body = route.body as SolarBody | undefined
  const parent = (route.host as SolarBody | undefined) || body?.host
  const host = parent || (body?.moons?.length ? body : null)
  const type = body?.data.type
  const group = route.group || parent?.data.name || (!type || type === 'Star' ? 'overview' : type)
  searchBodies.value = ''
  bodyGroup.value = group
  if (group === 'Dwarf planet') byId('showDwarfs').checked = true
  if (group === 'Asteroid' || group === 'Comet') byId('showMinor').checked = true

  if (animate && route === solarRoutes.system && systemHost && !inspection) {
    if (flight && !flight.entering) return
    selectCameraView(null)
    const progress = flight?.progress ?? 1
    flight = { from: progress, progress, start: performance.now(), entering: false, angle: cameraAngle, phi: cameraPhi }
  } else {
    if (body?.host && body.data.simplified) body.host.showAll = true
    if (host !== systemHost || (flight && !body) || (!host && !body)) {
      switchSystem(host, animate && !body, body)
    } else {
      leaveInspection(!body)
      if (deferredMoons || (body?.host && !activeBodies.includes(body))) refreshSystem(body)
    }
  }
  if (body) showBody(body)
  browseCatalog()
  if (route.group || route.host) {
    // Make a linked list of moons or minor bodies visible on short screens.
    const panel = byId('mainPanel')
    panel.scrollTop = searchBodies.closest<HTMLElement>('.control-section')!.offsetTop - panel.querySelector<HTMLElement>('.location-bar')!.offsetHeight - 8
  }
}

function updateFlight () {
  if (!flight || !systemHost) return
  const elapsed = Math.min(1, (performance.now() - flight.start) / 900)
  const progress = easeInOutCubic(elapsed)
  flight.progress = flight.entering ? progress : flight.from * (1 - progress)
  solarView.position.fromArray(orbitPosition(systemHost, solarView.axis))
  for (const body of solarBodies) {
    if (body !== systemHost) updatePlanetPosition(body)
  }
  systemHost.mesh.quaternion.identity().slerp(systemHost.axisRotation, 1 - flight.progress)
  systemHost.mesh.rotateY(spinAngle(systemHost.days, spinPeriod(systemHost.data)))
  if (flight.entering) {
    cameraPhi = THREE.MathUtils.lerp(solarView.phi, Math.PI / 3, progress)
  } else {
    cameraAngle = THREE.MathUtils.lerp(flight.angle, solarView.angle, progress)
    cameraPhi = THREE.MathUtils.lerp(flight.phi, solarView.phi, progress)
  }
  if (elapsed === 1) {
    if (!flight.entering) {
      switchSystem(null)
      browseCatalog()
      return
    }
    moonGroup.scale.setScalar(1)
    flight = null
    updateVisibility()
  }
  updateCameraPosition()
}

function setupControls () {
  flushSync(() => catalog.update({ hosts: solarBodies.filter(body => body.moons.length).map(body => body.data.name) }))
  actions.searchBodies = browseCatalog
  actions.bodyGroup = () => {
    const host = solarBodies.find(body => body.data.name === bodyGroup.value)
    if (host) browseSystem(host)
    else spaceNav.go(solarRoutes.groups.get(bodyGroup.value) || solarRoutes.system)
  }
  actions.datePicker = () => { pendingDate = true }
  actions.dateForm = () => {
    if (!isPaused) togglePause()
    setEpoch(datePicker.valueAsNumber)
  }
  actions.nowBtn = () => setEpoch(Date.now())
  actions.layers = updateVisibility
  actions.backToSolar = () => browseSystem(null)
  actions.systemSurface = () => inspectPlanet(systemHost!)
  actions.systemInfo = () => showPlanetInfo(systemHost!)
  actions.solarIn = () => zoomBy(1.38)
  actions.solarOut = () => zoomBy(1 / 1.38)
  actions.systemIn = actions.zoomIn = () => zoomBy(1.28)
  actions.systemOut = actions.zoomOut = () => zoomBy(1 / 1.28)
  actions.moonSelection = () => {
    if (!systemHost) return
    systemHost.showAll = !systemHost.showAll
    searchBodies.value = ''
    bodyGroup.value = systemHost.data.name
    refreshSystem()
    browseCatalog()
  }
  actions.moonSpeed = value => {
    moonSpeed = value
    toolbar.update({ moonSpeed })
  }
  actions.moonSpin = value => {
    moonSpin = value
    toolbar.update({ moonSpin })
    if (inspection?.planet.host) setSpin(moonSpin > 0)
  }
  actions.globalSpeed = value => {
    globalSpeedMultiplier = value
    toolbar.update({ global: value })
  }
  actions.pauseBtn = togglePause
  actions.resetBtn = resetSimulation
  actions.view = setCameraView
  actions.orbitScale = setOrbitScale
  actions.backToSystem = returnToSystem
  actions.solar = band => Solar.select(band)
  JupiterWeather.setup()
  actions.stormFocus = () => focusStorm(!inspection!.focused)
  actions.solarFocus = () => focusSun(!inspection!.focused)
  actions.pauseSolar = Solar.toggleMotion
  actions.solarSpeed = Solar.setSpeed
  actions.triggerSolar = () => {
    focusSun(inspection!.zoom > 1.6)
    Solar.trigger()
  }
  actions.playFlare = () => {
    if (inspection && !inspection.transition && !inspection.focused) focusSun(inspection.zoom > 1.6)
    Solar.play()
  }
  actions.solarFrame = frame => Solar.select('flare', frame)
  actions.titanVisible = () => Surfaces.titanView(false)
  actions.titanInfrared = () => Surfaces.titanView(true)
  actions.planetDetails = () => showPlanetInfo(inspection!.planet)
  actions.spinPlanet = () => setSpin(!inspection!.spin)
  actions.showOrbits = updateVisibility
  actions.showNames = togglePlanetNames
  actions.showTrails = toggleOrbitTrails
  actions.hideTooltip = hideTooltip
}

function setupEventListeners (initTextureState: () => void) {
  // Keep Space available after a pointer click, while preserving Tab focus.
  document.addEventListener('click', e => {
    if (e.detail > 0 && e.target instanceof Element) e.target.closest('button')?.blur()
  }, true)
  setupPointerControls()

  // Keyboard controls
  document.addEventListener('keydown', handleKeyboard)

  document.addEventListener('visibilitychange', () => clock.reset())

  renderer.domElement.addEventListener('webglcontextlost', event => {
    event.preventDefault()
    contextLost = true
    // Release idle textures while their original context is still lost.
    // Disposing their old GPU handles after restoration is invalid in WebGL.
    surfaces.trim(Infinity)
    loading.update({ graphicsLost: true })
  })
  renderer.domElement.addEventListener('webglcontextrestored', () => {
    // Three has recreated its renderer state. Restart partial texture uploads
    // at row zero and retain the current camera, selection and quality.
    initTextureState()
    uploads.maxTextureSize = renderer.capabilities.maxTextureSize
    uploads.restore()
    setResolution(true)
    clock.reset()
    contextLost = false
    loading.update({ graphicsLost: false })
  })

  // The canvas also changes size when the panel is toggled.
  const viewport = byId('viewport')
  const display = byId('displayControls')
  const caption = byId('planetView')
  const controls = [display, byId('solarZoom'), byId('beltLegend'), byId('systemView')]
  new ResizeObserver(resizeViewport).observe(viewport)
  // Measure only on layout changes, never in the animation loop.
  const framing = new ResizeObserver(() => {
    const sky = viewport.getBoundingClientRect()
    inspectionTop = display.getBoundingClientRect().bottom - sky.top + 10
    inspectionBottom = caption.hidden ? 0 : sky.bottom - caption.getBoundingClientRect().top + 10
    overlayBounds.length = 0
    for (const control of controls) {
      const box = control.getBoundingClientRect()
      if (box.width && box.height) overlayBounds.push({
        x: box.left - sky.left + box.width / 2, y: box.top - sky.top + box.height / 2,
        w: box.width / 2 + 2, h: box.height / 2 + 2
      })
    }
  })
  for (const node of [viewport, caption, ...controls]) framing.observe(node, { box: 'border-box' })

}

function showBody (planet: SolarBody) {
  selectCameraView(null)
  if (flight) {
    flight = null
    moonGroup.scale.setScalar(1)
    updateCameraPosition()
  }
  const { name, obliquity, surface } = planet.data
  // Start on the better imaged hemisphere for spacecraft mosaics with gaps.
  const longitude = {
    Sun: 0, Earth: -2.24, Mars: -1.5, Pluto: 1.66, Eros: 0,
    Haumea: 0, '67P': 0, Phobos: -0.7, Deimos: 0, Halley: 0, Nix: 0
  }[name] ?? (planet.data.procedural && !planet.data.model ? 0.16 : -1.57)
  const latitude = planet.data.parent === 'Uranus' && !planet.data.procedural ? -1.15
    : { Sun: 0, Pluto: 0.37, Triton: -0.78, Charon: 0.64, Saturn: 0.4, Haumea: 0.25, Titan: 0.21 }[name] ?? 0.12
  inspection = {
    planet,
    progress: 0,
    started: performance.now(),
    zoom: 1,
    orientation: new THREE.Quaternion().setFromEuler(new THREE.Euler(
      latitude, longitude, name === 'Pluto' ? 0 : -obliquity * radians, 'ZXY'
    ))
  }
  const period = spinPeriod(planet.data)
  setSpin(!!period && (!planet.host || moonSpin > 0))
  if (name === 'Jupiter') {
    setFeatureFocus(false)
    // Preserve the incoming hemisphere, then turn toward the storm as we zoom.
    inspection.arrival = camera.quaternion.clone().invert().multiply(planet.mesh.quaternion)
    inspection.trackStorm = true
  }
  document.body.classList.add('inspecting')
  focus.update({ name, surface: surface || '', satellite: !!planet.host, canSpin: !!period,
    moons: planet.moons?.length ? moonStatus(planet) : '', inSystem: !!systemHost, infrared: false })
  toolbar.update({ info: planet.data.info.facts })
  if (planet === star) {
    setFeatureFocus(false)
    Solar.enter(sun, Surfaces.base)
  } else Surfaces.inspect(planet.mesh)
  // ResizeObserver supplies the caption size without a forced layout here.
  updateInspection(0)
}

function setFeatureFocus (active: boolean) {
  if (!inspection) return
  inspection.focused = active
  focus.update({ feature: active })
}

function focusStorm (active: boolean) {
  if (!inspection) return
  inspection.trackStorm = true
  const angles = JupiterWeather.orientation(inspection.planet.data, active ? 5 : 1)
  const target = new THREE.Quaternion().setFromEuler(new THREE.Euler(...angles, 'ZXY'))
  focusFeature(active, target)
}

function focusSun (active: boolean) {
  // AR 3842, measured relative to disk center in the aligned SDO exposures.
  const region = Solar.spotDirection()
  const target = new THREE.Quaternion()
  if (active) target.setFromUnitVectors(region, new THREE.Vector3(0, 0, 1))
  focusFeature(active, target)
}

function focusFeature (active: boolean, target: THREE.Quaternion) {
  const view = inspection!
  view.zoomGoal = null
  setSpin(false)
  setFeatureFocus(active)
  view.transition = {
    start: performance.now(), from: view.orientation.clone(), target,
    zoom: view.zoom, end: active ? 5 : 1
  }
}

function setSpin (spin: boolean) {
  if (!inspection) return
  if (spin) {
    inspection.trackStorm = false
    inspection.transition = null
    if (inspection.focused) setFeatureFocus(false)
  }
  inspection.spin = spin
  focus.update({ spinning: spin })
}

const spinStep = new THREE.Quaternion()
const stormAngles = new THREE.Euler()
function updateInspection (seconds: number, deltaDays = 0) {
  const view = inspection!
  if (view.zoomGoal != null) {
    view.zoom = easeZoom(view.zoom, view.zoomGoal, seconds)
    if (view.zoom === view.zoomGoal) view.zoomGoal = null
  }
  const elapsed = reducedMotion.matches ? 1 : (performance.now() - view.started) / 850
  view.progress = easeInOutCubic(Math.min(1, elapsed))
  if (view.transition) {
    const change = view.transition
    const t = reducedMotion.matches ? 1 : easeInOutCubic(Math.min(1, (performance.now() - change.start) / 670))
    view.orientation.copy(change.from).slerp(change.target, t)
    view.zoom = change.zoom * Math.pow(change.end / change.zoom, t)
    if (t === 1) view.transition = null
  } else if (view.trackStorm && view.trackedZoom !== view.zoom) {
    const angles = JupiterWeather.orientation(view.planet.data, view.zoom)
    view.orientation.setFromEuler(stormAngles.set(...angles, 'ZXY'))
    if (view.progress < 1) view.orientation.slerp(view.arrival!, 1 - view.progress)
    else view.trackedZoom = view.zoom
    if (view.focused !== (view.zoom >= 4)) setFeatureFocus(view.zoom >= 4)
  }
  const planet = view.planet
  const rate = planet === star ? 1 : planet.speedMultiplier * (planet.host ? moonSpin : 1)
  const angle = view.spin ? spinAngle(deltaDays * rate, spinPeriod(planet.data)) : 0
  if (planet === star) Solar.advance(deltaDays ? seconds : 0, angle)
  if (angle) {
    view.orientation.multiply(spinStep.setFromAxisAngle(spinAxis, angle)).normalize()
  }
  updateCameraPosition()
  view.planet.mesh.quaternion.copy(camera.quaternion).multiply(view.orientation)
}

function rotatePlanet (dx: number, dy: number) {
  if (!inspection) return
  inspection.trackStorm = false
  inspection.transition = null
  if (inspection.focused) setFeatureFocus(false)
  const { clientWidth, clientHeight } = renderer.domElement
  const speed = 3 / (Math.min(clientWidth, clientHeight) * inspection.zoom)
  const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(dy * speed, dx * speed, 0))
  inspection.orientation.premultiply(turn).normalize()
  setSpin(false)
}

function leaveInspection (returning: boolean) {
  if (!inspection) return
  const { planet } = inspection
  inspection = null
  focus.update({ name: '' })
  Surfaces.inspect(returning ? systemHost?.mesh : null)
  document.body.classList.remove('inspecting')
  if (planet === star) {
    Solar.leave()
    sun.rotation.set(0, spinAngle(simulationTime, spinPeriod(star.data)), 0)
  }
  // Hidden orbits kept their clocks during inspection. Restore their current
  // transforms even when the user paused while looking at a surface.
  for (const body of activeBodies) updatePlanetPosition(body)
  updateCameraPosition()
}

function zoomBy (factor: number) {
  if (voyage?.active) return voyage.zoom(factor)
  if (inspection) {
    inspection.transition = null
    const max = inspection.planet === star || inspection.planet === planets[4] ? 12 : inspection.planet.data.ringSize ? 7.5 : 3.25
    const next = (inspection.zoomGoal ?? inspection.zoom) * factor
    if (!systemHost && next < 0.55) return returnToSystem()
    if (systemHost && next < 0.55) {
      if (inspection.planet === systemHost) {
        // Preserve apparent size when leaving the 45-degree surface lens.
        const r = systemHost.radius
        const distance = camera.position.length()
        const lensRatio = Math.tan(22.5 * radians) / Math.tan(37.5 * radians)
        cameraDistance = Math.hypot(r, Math.sqrt(Math.max(0, distance ** 2 - r ** 2)) * lensRatio)
      }
      return returnToSystem()
    }
    inspection.zoomGoal = THREE.MathUtils.clamp(next, 0.55, max)
    if (reducedMotion.matches) inspection.zoom = inspection.zoomGoal
  } else {
    const start = zoomTarget ?? cameraDistance
    if (zoomTarget === null) selectCameraView(null)
    const min = byId('orbitScale').value === 'au' ? 0.6 : 4
    const next = start / factor
    const limit = byId('orbitScale').value === 'au' ? 222 : 120
    if (!systemHost && factor < 1) {
      const galaxy = solarRoutes.system.parent!
      if (next > limit) return spaceNav.zoomOut(galaxy)
      // Don't wait for an idle frame when the user is already heading out.
      if (!voyage) spaceNav.warm(galaxy.href)
    }
    // Carry the approach into inspection when the host fills the frame.
    if (systemHost && !flight && factor > 1 && next < systemHost.radius * 2.05) {
      return inspectPlanet(systemHost!)
    }
    if (systemHost && factor < 1 && next > systemDistance * 1.2) {
      if (flight) return
      browseSystem(null)
      return
    }
    zoomTarget = THREE.MathUtils.clamp(next, systemHost ? systemHost.radius * 1.1 : min, 255)
  }
  // updateInspection and the distance interpolator commit the final camera
  // once per animation frame, after both fingers have been sampled.
}

let applyZoomInput: () => void
function setupPointerControls () {
  const canvas = renderer.domElement
  const pointer = new THREE.Vector2()
  const raycaster = new THREE.Raycaster()
  const hits: THREE.Intersection[] = []
  let drag: { id: number, x: number, y: number, moved: boolean } | null = null
  let pendingSelection: Target | null | undefined = null
  const pinch = new Pinch()
  const wheel = new WheelZoom()
  // A full overview is a stop even though it shares the URL of its
  // neighbourhood. A new gesture can leave it in either direction.
  function zoomScope () {
    return voyage?.overview ? location.hash + ':overview' : location.hash
  }
  function applyPinch (final = false) {
    const step = pinch.sample(location.hash, voyage?.overview, final)
    if (!step) return
    if (step.first || voyage?.active) zoomAt(step.point, step.factor)
    else zoomBy(step.factor)
  }

  applyZoomInput = () => {
    const route = zoomScope()
    const step = wheel.sample(route)
    if (step) {
      // As with a pinch, pick once while moving toward a point. A planet
      // crossing under a stationary cursor must not hijack the gesture.
      if (step.pick || voyage?.active) zoomAt(step.point, step.factor)
      else zoomBy(step.factor)
    }
    applyPinch()
  }

  function bodyAt (event: Pointer) {
    if (voyage?.active) return voyage.pick(event)
    const rect = canvas.getBoundingClientRect()
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
    pointer.y = 1 - ((event.clientY - rect.top) / rect.height) * 2
    raycaster.setFromCamera(pointer, camera)
    hits.length = 0
    batch?.preparePicking()
    for (const { mesh } of activeBodies) if (mesh.visible) mesh.raycast(raycaster, hits)
    if (sun.visible) sun.raycast(raycaster, hits)
    let nearest: THREE.Intersection | undefined
    for (const hit of hits) if (!nearest || hit.distance < nearest.distance) nearest = hit
    return nearest?.object
  }

  function inspectMesh (target: Target) {
    if (voyage?.active) return voyage.activate(target as AtlasNode)
    inspectPlanet(target === sun ? star : activeBodies.find(planet => planet.mesh === target)!)
  }

  function zoomAt (event: Pointer, factor: number) {
    if (voyage?.active) return voyage.zoom(factor, event)
    if (!inspection && !flight && factor > 1) {
      const target = bodyAt(event)
      if (target && target !== systemHost?.mesh) {
        inspectMesh(target)
        return
      }
    }
    zoomBy(factor)
  }

  function endDrag () {
    drag = null
    document.body.classList.remove('grabbing')
  }

  function startTouch (e: PointerEvent) {
    if (e.pointerType !== 'touch') return false
    if (!pinch.start(e, location.hash, voyage?.overview)) return false
    pendingSelection = null
    endDrag()
    hideTooltip()
    // A pinch may straddle a planet name and the canvas. Keep both fingers
    // captured even when the label disappears during the flight.
    for (const id of pinch.ids()) canvas.setPointerCapture(id)
    return true
  }

  for (const layer of [byId('stellarLabels'), planetLabels]) {
    layer.addEventListener('pointerdown', startTouch)
    layer.addEventListener('pointerup', e => pinch.end(e.pointerId))
    layer.addEventListener('pointercancel', e => pinch.end(e.pointerId))
  }

  canvas.addEventListener('pointerdown', e => {
    if (e.button !== 0 || startTouch(e)) return
    if (!e.isPrimary) return
    pendingSelection = null
    hideTooltip()
    canvas.setPointerCapture(e.pointerId)
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false }
  })

  canvas.addEventListener('pointermove', e => {
    if (pinch.move(e)) return
    if (!drag) {
      if (e.pointerType === 'touch') return
      if (voyage?.active) {
        canvas.style.cursor = voyage.pick(e) ? 'zoom-in' : ''
      } else if (!inspection && e.pointerType === 'mouse') {
        canvas.style.cursor = ''
        updateTooltip(e, bodyAt(e))
      }
      return
    }
    if (drag.id !== e.pointerId) return
    const dx = e.clientX - drag.x
    const dy = e.clientY - drag.y
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < 4) return
      drag.moved = true
      document.body.classList.add('grabbing')
      selectCameraView(null)
    }
    if (voyage?.active) {
      voyage.rotate(dx, dy)
    } else if (inspection) {
      rotatePlanet(dx, dy)
    } else {
      cameraAngle -= dx * 0.01
      cameraPhi = Math.max(0.1, Math.min(Math.PI - 0.1, cameraPhi - dy * 0.01))
      updateCameraPosition()
    }
    drag.x = e.clientX
    drag.y = e.clientY
  })

  canvas.addEventListener('pointerup', e => {
    if (e.pointerType === 'touch') {
      applyPinch(true)
      pinch.end(e.pointerId)
    }
    if (drag?.id !== e.pointerId) return
    if (!inspection && !drag.moved) pendingSelection = bodyAt(e)
    endDrag()
  })

  // Consume the click before exposing any close-up controls under the pointer.
  canvas.addEventListener('click', () => {
    const body = pendingSelection
    pendingSelection = null
    if (body) inspectMesh(body)
  })

  function cancelPointer (e: PointerEvent) {
    pinch.end(e.pointerId)
    if (drag?.id === e.pointerId) endDrag()
  }
  canvas.addEventListener('pointercancel', cancelPointer)
  canvas.addEventListener('lostpointercapture', cancelPointer)
  function resetInput () {
    pinch.clear()
    wheel.clear()
    pendingSelection = null
    endDrag()
  }
  window.addEventListener('blur', resetInput)
  canvas.addEventListener('webglcontextlost', resetInput)
  canvas.addEventListener('webglcontextrestored', resetInput)
  canvas.addEventListener('pointerleave', hideTooltip)

  // Label layers retain their explicit inward target, but outward impulses
  // share the canvas accumulator and its momentum boundary.
  function scroll (e: WheelEvent) {
    if (contextLost || !e.deltaY || (e.currentTarget !== canvas && e.deltaY < 0)) return
    e.preventDefault()
    wheel.push(e, zoomScope(), e.timeStamp)
  }
  for (const layer of [canvas, planetLabels, byId('stellarLabels')]) {
    layer.addEventListener('wheel', scroll, { passive: false })
  }
}

function hideTooltip () {
  byId('tooltip').style.display = 'none'
}

function updateTooltip (e: MouseEvent, object?: Target | null) {
  if (!(object instanceof THREE.Object3D)) return hideTooltip()
  const tooltip = byId('tooltip')
  const text = object === sun
    ? 'Our star · Zoom in for sunspots and the X9.0 flare'
    : object.userData.type
      ? [object.userData.type, object.userData.parent, object.userData.info.diameter].filter(Boolean).join(' • ')
      : `Distance: ${object.userData.info.distance} • Day: ${object.userData.info.day}`
  if (tip.read().title !== object.name || tip.read().text !== text) {
    flushSync(() => tip.update({ title: object.name, text }))
  }
  tooltip.style.display = 'block'
  const x = Math.min(e.clientX + 15, window.innerWidth - tooltip.offsetWidth - 8)
  const y = Math.min(e.clientY + 15, window.innerHeight - tooltip.offsetHeight - 8)
  tooltip.style.left = x + 'px'
  tooltip.style.top = y + 'px'
}

function handleKeyboard (e: KeyboardEvent) {
  if (!(e.target instanceof Element) || e.ctrlKey || e.metaKey || e.altKey) return
  if (e.target.matches('input, select, textarea, [contenteditable="true"]')) return
  if (document.querySelector<HTMLElement>('dialog[open]')!) return
  if (e.code === 'Space') {
    if (e.target.matches?.('input[type="checkbox"], button, select')) return
    e.preventDefault()
    if (!e.repeat) {
      if (voyage?.exploring) voyage.toggle()
      else togglePause()
    }
    return
  }
  if (['Equal', 'Minus', 'NumpadAdd', 'NumpadSubtract'].includes(e.code)) {
    zoomBy(['Equal', 'NumpadAdd'].includes(e.code) ? 1.15 : 1 / 1.15)
    return
  }
  if (e.repeat) return
  if (voyage?.exploring && !['KeyH', 'KeyF'].includes(e.code)) {
    if (e.code === 'Escape') voyage.back()
    else if (e.code === 'KeyR') resetSimulation()
    return
  }
  switch (e.code) {
    case 'Escape':
      if (inspection) returnToSystem()
      else if (systemHost) browseSystem(null)
      break
    case 'KeyH':
      byId('toggleControls').click()
      break
    case 'KeyF':
      byId('fullscreenBtn').click()
      break
    case 'KeyR':
      resetSimulation()
      break
    case 'Digit1':
      setCameraView('default')
      break
    case 'Digit2':
      setCameraView('top')
      break
    case 'Digit3':
      setCameraView('side')
      break
  }
}

function togglePause () {
  isPaused = !isPaused
  if (!isPaused) clock.reset()
  toolbar.update({ paused: isPaused })
}

function resetSimulation () {
  moonSpeed = moonSpin = globalSpeedMultiplier = 1
  actions.weatherSpeed?.(1)
  toolbar.update({ moonSpeed, moonSpin, global: 1 })
  for (const planet of bodies) {
    if (planet.dense) planet.showAll = false
    planet.speedMultiplier = 1
  }
  catalogRevision++
  browseSystem(null, false)
  setEpoch(initialEpoch)
}

function selectCameraView (view: string|null) {
  zoomTarget = null
  hideTooltip()
  if (cameraAnimation !== null) {
    cancelAnimationFrame(cameraAnimation)
    cameraAnimation = null
  }
  toolbar.update({ camera: view })
}

function setCameraView (view: string) {
  returnToSystem()
  selectCameraView(view)
  const duration = 1000 // Animation duration in ms
  let targetDistance: number, targetAngle: number, targetPhi: number

  switch (view) {
    case 'fit': {
      const farthest = Math.max(...activeBodies.filter(body => body.mesh.visible)
        .map(body => body.axis * (1 + body.orbit.e) + body.radius))
      targetDistance = Math.max(12, farthest * 1.77)
      targetAngle = cameraAngle
      targetPhi = cameraPhi
      break
    }
    case 'top':
      targetDistance = 60
      targetAngle = cameraAngle // Keep current horizontal angle
      targetPhi = 0.1 // Almost straight down
      break
    case 'side':
      targetDistance = 60
      targetAngle = cameraAngle // Keep current horizontal angle
      targetPhi = Math.PI / 2 // Side view
      break
    default: // Slight angle for nice default view
      targetDistance = systemHost ? systemDistance : 56
      targetAngle = 0.5
      targetPhi = Math.PI / 3 // 60 degrees from top
  }

  // Store initial values
  const startDistance = cameraDistance
  const startAngle = cameraAngle
  const startPhi = cameraPhi
  const turn = targetAngle - startAngle
  const shortestTurn = Math.atan2(Math.sin(turn), Math.cos(turn))

  // Smooth camera transition
  const startTime = performance.now()
  function animateCamera () {
    const elapsed = performance.now() - startTime
    const progress = reducedMotion.matches ? 1 : Math.min(elapsed / duration, 1)
    const eased = easeInOutCubic(progress)

    // Interpolate spherical coordinates
    cameraDistance = startDistance + (targetDistance - startDistance) * eased
    cameraAngle = startAngle + shortestTurn * eased
    cameraPhi = startPhi + (targetPhi - startPhi) * eased

    // Update camera position using spherical coordinates
    updateCameraPosition()

    cameraAnimation = progress < 1 ? requestAnimationFrame(animateCamera) : null
  }
  animateCamera()
}

function easeInOutCubic (t: number) {
  return t < 0.5 ? 4 * t * t * t : (t - 1) * (2 * t - 2) * (2 * t - 2) + 1
}

function togglePlanetNames () {
  planetLabels.hidden = !byId('showNames').checked
}

function toggleOrbitTrails () {
  updateVisibility()
  activeBodies.forEach(({ trail }) => {
    // Start a fresh segment after any gap in recording.
    trail?.geometry.setDrawRange(0, 0)
  })
}

function renderPlanetInfo (planet: SolarBody) {
  const solar = planet === star ? Solar.details() : null
  const details = solar ? 'Courtesy of NASA/SDO and the AIA, EVE, and HMI science teams.' : (planet.mesh.material.uniforms.seeThrough?.value
    ? 'Near-infrared brightness at 938 nm, separate from visible color' : planet.data.surface)
  const placement = Placement.solar(planet, epoch, byId('orbitScale').value === 'compact', ephemeris,
    moonCache.tracks.get(planet.data.name))
  flushSync(() => renderFacts({ planet, solar: solar?.explanation, details, placement,
    moons: planet.moons ? moonStatus(planet) : '', sources: solar?.sources || Appearance.sources(planet.data) }))
}

function showPlanetInfo (planet: SolarBody) {
  infoTarget = planet
  renderPlanetInfo(planet)
  hideTooltip()
  const modal = byId('planetModal')
  modal.showModal()
  modal.scrollTop = 0
}

function updateStats () {
  frameCount++
  const now = performance.now()

  if (now >= lastFpsTime + 1000) {
    currentFps = Math.round((frameCount * 1000) / (now - lastFpsTime))
    status.update({ fps: currentFps })
    frameCount = 0
    lastFpsTime = now
  }

  const day = Math.floor(epoch / 86400000 + simulationTime)
  if (day !== lastDay) {
    lastDay = day
    const iso = new Date(day * 86400000).toISOString().slice(0, 10)
    status.update({ date: iso })
    if (!pendingDate && document.activeElement !== datePicker) datePicker.value = iso
  }
  // The counter changes once per simulated second, or day beyond 24 h.
  const tick = Math.floor(simulationTime * 86400)
  if (tick !== lastTick) {
    lastTick = tick
    const elapsed = elapsedLabel(simulationTime)
    if (status.read().elapsed !== elapsed) status.update({ elapsed })
  }
}

function updateOrbitTrail (planet: SolarBody) {
  const geometry = planet.trail!.geometry
  const positions = geometry.getAttribute('position')
  let count = geometry.drawRange.count
  if (count === positions.count) {
    const buffer = positions.array as Float32Array
    buffer.copyWithin(0, 3)
    count--
  }
  const { x, y, z } = planet.mesh.position
  positions.setXYZ(count, x, y, z)
  positions.needsUpdate = true
  geometry.setDrawRange(0, count + 1)
}

function setResolution (resized = false) {
  const { x: w, y: h } = viewportSize
  const ratio = pixelRatio(w, h, devicePixelRatio || 1, quality, frameBudget.level)
  if (!resized && Math.abs(ratio - renderer.getPixelRatio()) < .005) return
  renderer.setDrawingBufferSize(w, h, ratio)
  debris?.resolution(ratio)
  voyage?.resize()
}

function resizeViewport () {
  const { clientWidth: width, clientHeight: height } = renderer.domElement
  if (!width || !height) return
  // ResizeObserver also delivers an initial notification after the first paint.
  if (width === viewportSize.x && height === viewportSize.y) {
    setResolution()
    return
  }
  frameBudget.resetWindow()
  viewportSize.set(width, height)
  hideTooltip()
  camera.aspect = width / height
  camera.zoom = Math.min(1, camera.aspect)
  camera.updateProjectionMatrix()
  setResolution(true)
  updateCameraPosition()
}

const overlays = document.getElementsByClassName('cosmos-dialog') as HTMLCollectionOf<HTMLDialogElement>

function animate (timestamp?: number) {
  requestAnimationFrame(animate)

  // Use the display clock for zoom easing. A timer reset can occur after
  // the current frame's timestamp (for example on a tab switch).
  clock.update(timestamp)
  const seconds = Math.max(0, clock.getDelta())
  if (document.hidden || contextLost) return
  for (let i = 0; i < overlays.length; i++) if (overlays[i].open) return
  applyZoomInput()
  if (quality === 'auto' && loading.read().done) {
    const moving = voyage?.moving || !!flight || cameraAnimation !== null || zoomTarget !== null ||
      !!inspection && (inspection.progress < 1 || inspection.zoomGoal != null || !!inspection.transition)
    if (frameBudget.sample(seconds * 1000, moving || uploads.busy)) setResolution()
  }
  Surfaces.uploadPreviews(renderer)
  uploads.step(renderer)
  if (voyage?.active) {
    voyage.draw(seconds)
    return
  }
  const delta = isPaused || motion.read().frozen ? 0 : elapsedDays(seconds, globalSpeedMultiplier)
  if (delta > 0) {
    simulationTime += delta
    if (inspection?.planet !== star) sun.rotation.y += spinAngle(delta, spinPeriod(star.data))
    for (const body of bodies) body.days += delta * body.speedMultiplier * (body.host ? moonSpeed : 1)
    // Only the inspected mesh needs a live position. Keep its lighting
    // and the arrival path correct without projecting invisible siblings.
    if (inspection) {
      if (inspection.planet !== star && inspection.planet !== systemHost) updatePlanetPosition(inspection.planet)
    } else for (const planet of activeBodies) {
      if (planet.speedMultiplier === 0 || (planet.host && moonSpeed === 0)) continue
      updatePlanetPosition(planet)
      if (planet.trail?.parent) updateOrbitTrail(planet)
    }
  }
  if (zoomTarget !== null) {
    cameraDistance = reducedMotion.matches ? zoomTarget : easeZoom(cameraDistance, zoomTarget, seconds)
    if (Math.abs(cameraDistance - zoomTarget) < 0.001) {
      cameraDistance = zoomTarget
      zoomTarget = null
    }
    updateCameraPosition()
  }
  if (flight) updateFlight()
  if (sun.visible && !inspection) {
    if (!isPaused && !motion.read().frozen && !document.hidden) {
      sun.material.uniforms.seconds.value += Math.min(seconds, .1)
    }
    const jupiter = systemHost === planets[4] ? solarView.position : planets[4].mesh.position
    debris.update((epoch - initialEpoch) / 86400000 + simulationTime, jupiter)
  }
  if (delta > 0 && systemHost === planets[4] && systemHost.mesh.visible) {
    JupiterWeather.advance(systemHost.mesh.material.uniforms, seconds)
  }
  if (inspection) updateInspection(seconds, delta)

  updateStats()
  positionPlanetLabels()
  batch?.update()
  renderer.render(scene, camera)
}

if (new URLSearchParams(location.search).get('mode') !== 'text') init()
else showTextCatalogue()
