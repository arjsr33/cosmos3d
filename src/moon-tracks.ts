import { Vector3, type Matrix4 } from 'three'
import { Ephemeris, type PositionTable } from './ephemeris.ts'

// See tools/build_moons.py. Dates are Julian days TDB, distances are km.
// A page contains one or more tracks for a single planet.
interface Header {
  name: string
  code: number
  kernel: string
  start: number
  end: number
  rate: number
  unit: number
  intervals: number
  samples: number
  p95: number
  maximum: number
  url: string
}

export function moonDate (epoch: number, days: number) {
  return Ephemeris.dynamicalDate(2440587.5 + epoch / 86400000 + days)
}

const tau = 2 * Math.PI

export interface OrbitGuide {
  position: Vector3
  path(matrix: Matrix4, scale: number, anchor: boolean): Matrix4
}

// Relative Earth–Moon GM (km³/s²), https://ssd.jpl.nasa.gov/astro_par.html.
// Construct an instantaneous ellipse using the same DE440 page as the marker.
// Its first vertex is r. The second basis vector is dr/dE = v |r| sqrt(a/GM).
export class LunarGuide implements OrbitGuide {
  readonly position = new Vector3()
  private readonly velocity = new Vector3()
  private readonly pole = new Vector3()
  private readonly center = new Vector3()
  private readonly radial = new Vector3()

  at (table: PositionTable, jd: number) {
    const r = table.position('Moon', jd)
    if (!r) return null
    const step = 1 / 1024 // days. Use a one-sided difference at the coverage limits.
    const prev = table.position('Moon', jd - step)
    const next = table.position('Moon', jd + step)
    if (!prev && !next) return null
    const { position, velocity, pole, center, radial } = this
    position.fromArray(r)
    velocity.fromArray(next ?? r).sub(radial.fromArray(prev ?? r))
      .divideScalar(step * 86400 * (prev && next ? 2 : 1))
    const mu = 398600.435507 + 4902.800118
    const distance = position.length()
    const axis = 1 / (2 / distance - velocity.lengthSq() / mu)
    pole.crossVectors(position, velocity)
    // Center relative to the focus is minus the eccentricity vector times a.
    center.crossVectors(velocity, pole).multiplyScalar(-axis / mu).addScaledVector(position, axis / distance)
    pole.normalize()
    radial.subVectors(position, center)
    velocity.multiplyScalar(distance * Math.sqrt(axis / mu))
    return this
  }

  path (matrix: Matrix4, scale: number) {
    const { radial: a, velocity: b, pole: n, center: c } = this
    return matrix.set(
      a.x * scale, b.x * scale, n.x, c.x * scale,
      a.y * scale, b.y * scale, n.y, c.y * scale,
      a.z * scale, b.z * scale, n.z, c.z * scale,
      0, 0, 0, 1)
  }
}

// These vectors are reused in the animation loop. The path is the same
// affine image of a unit circle as the instantaneous Kepler solution.
export class MoonTrack {
  private readonly frame = new Float64Array(9)
  private readonly p = new Vector3()
  private readonly q = new Vector3()
  private readonly pole = new Vector3()
  private readonly major = new Vector3()
  private readonly minor = new Vector3()
  private readonly center = new Vector3()
  readonly position = new Vector3()
  // Consecutive frames almost always use the same two catalogue samples.
  // Cache the cubic, never the evaluated position, across distinct dates.
  private interval = -1
  private readonly cubic = new Float64Array(9 * 4)
  private last = NaN
  private cosE = 1
  private sinE = 0
  private periapsis = 0
  anomaly = 0

  constructor (readonly meta: Header, private readonly values: Int16Array,
    private readonly charon?: MoonTrack) {}

  // Only the immutable coefficients are shared. Sibling clocks must never
  // overwrite the publicly visible Charon position, guide or last sample.
  privateEvaluator () {
    return new MoonTrack(this.meta, this.values)
  }

  // A changing eccentricity can invalidate the catalogue periapsis. Apply
  // one common scale to both mesh and guide, only in compact mode.
  compactScale (scale: number, clearance: number) {
    return Math.max(scale, 1.01 * clearance / this.periapsis)
  }

  // Samples are mutable. Copy the position if retaining it across dates.
  at (jd: number) {
    const { start, end, intervals, unit, rate } = this.meta
    if (!(jd >= start && jd <= end)) return null
    if (this.last === jd) return this
    this.last = jd
    const index = (jd - start) / (end - start) * intervals
    const k = Math.min(intervals - 1, Math.floor(index))
    const t = index - k
    const { frame, values, cubic, p, q, pole, major, minor, center, position } = this
    if (k !== this.interval) {
      this.interval = k
      for (let i = 0; i < 9; i++) {
        const offset = 9 * k + i
        const a = values[offset], b = values[offset + 9]
        const m = k === 0 ? b - a : (b - values[offset - 9]) / 2
        const d = k === intervals - 1 ? b - a : (values[offset + 18] - a) / 2
        cubic[4 * i] = a
        cubic[4 * i + 1] = m
        cubic[4 * i + 2] = 3 * (b - a) - 2 * m - d
        cubic[4 * i + 3] = 2 * (a - b) + m + d
      }
    }
    for (let i = 0; i < 9; i++) {
      const j = 4 * i
      const v = cubic[j] + t * (cubic[j + 1] + t * (cubic[j + 2] + t * cubic[j + 3]))
      frame[i] = i === 8 ? v * unit : v / 32767
    }
    // J2000 ecliptic (X,Y,Z) maps to the scene's (X,Z,-Y).
    p.set(frame[0], frame[2], -frame[1]).normalize()
    q.set(frame[3], frame[5], -frame[4])
    pole.crossVectors(p, q).normalize()
    q.crossVectors(pole, p)
    const e = Math.hypot(frame[6], frame[7])
    const w = Math.atan2(frame[7], frame[6])
    const a = frame[8], c = Math.cos(w), s = Math.sin(w)
    major.copy(p).multiplyScalar(c).addScaledVector(q, s).multiplyScalar(a)
    minor.copy(q).multiplyScalar(c).addScaledVector(p, -s).multiplyScalar(a * Math.sqrt(1 - e * e))
    center.copy(major).multiplyScalar(-e)
    // Small circumbinary moons have a shared Pluto reflex term. Use the
    // target's own clock even when Charon's animation speed has been changed.
    this.periapsis = a * (1 - e)
    if (this.charon) {
      const reflex = this.charon.at(jd)!.position
      center.addScaledVector(reflex, .1085)
      this.periapsis -= .1085 * reflex.length()
    }
    const mean = ((rate * (jd - start) - w + Math.PI) % tau) - Math.PI
    let E = e > .8 ? (mean < 0 ? -Math.PI : Math.PI) : mean
    for (let step = 0; step < 16; step++) {
      const delta = (E - e * Math.sin(E) - mean) / (1 - e * Math.cos(E))
      E -= delta
      if (Math.abs(delta) < 1e-12) break
    }
    this.anomaly = E
    this.cosE = Math.cos(E)
    this.sinE = Math.sin(E)
    position.copy(center).addScaledVector(major, this.cosE).addScaledVector(minor, this.sinE)
    return this
  }

  path (matrix: Matrix4, scale: number, anchor = false) {
    const { major: a, minor: b, pole: n, center: c } = this
    // Shift the unit circle's parameter origin to the current anomaly.
    // Even a 96-segment guide then has a vertex exactly at the marker.
    if (anchor) {
      const { position: r, sinE: s, cosE: t } = this
      return matrix.set(
        (r.x - c.x) * scale, (b.x * t - a.x * s) * scale, n.x, c.x * scale,
        (r.y - c.y) * scale, (b.y * t - a.y * s) * scale, n.y, c.y * scale,
        (r.z - c.z) * scale, (b.z * t - a.z * s) * scale, n.z, c.z * scale,
        0, 0, 0, 1)
    }
    return matrix.set(
      a.x * scale, b.x * scale, n.x, c.x * scale,
      a.y * scale, b.y * scale, n.y, c.y * scale,
      a.z * scale, b.z * scale, n.z, c.z * scale,
      0, 0, 0, 1)
  }
}

export function decodeMoonTracks (bytes: ArrayBuffer) {
  const view = new DataView(bytes)
  if (view.getUint32(0) !== 0x4d4f4e31) throw new Error('Invalid satellite file')
  const size = view.getUint32(4, true)
  const headers: Header[] = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 8, size)))
  const result = new Map<string, MoonTrack>()
  let offset = 8 + size
  for (const header of headers) {
    const { start, end, rate, intervals, unit, code, name, maximum } = header
    const binary = code >= 902 && code <= 905
    if (!name || result.has(name) || !(end > start && rate > 0 && unit > 0 && maximum >= 0 && maximum < 1) ||
        !Number.isInteger(intervals) || intervals < 2 || (binary && !result.has('Charon'))) {
      throw new Error('Invalid satellite entry')
    }
    const data = new Int16Array(bytes, offset, 9 * (intervals + 1))
    offset += data.byteLength
    result.set(name, new MoonTrack(header, data, binary ? result.get('Charon')!.privateEvaluator() : undefined))
  }
  if (offset !== bytes.byteLength) throw new Error('Incorrect satellite file length')
  return result
}

export function createMoonCache (load: (key: string) => Promise<ArrayBuffer>, changed: () => void) {
  const tracks = new Map<string, MoonTrack>()
  const requests = new Map<string, Promise<void>>()
  function request (key: string) {
    if (!requests.has(key)) {
      requests.set(key, load(key).then(bytes => {
        const page = decodeMoonTracks(bytes)
        for (const [name, track] of page) tracks.set(name, track)
        changed()
      }).catch(error => {
        requests.delete(key)
        console.warn('Using approximate satellite orbits', error)
      }))
    }
    return requests.get(key)!
  }
  return {
    tracks,
    prepare (host: string, all: boolean) {
      if (host === 'Earth' || host === 'Makemake') return
      const featured = request(host)
      if (all && (host === 'Jupiter' || host === 'Saturn')) {
        return Promise.all([featured, request(host + '-extra')])
      }
      return featured
    }
  }
}
