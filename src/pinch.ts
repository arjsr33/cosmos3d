import type { Pointer } from './atlas.ts'

type Touch = Pointer & { pointerId: number }

// Pointer events arrive separately for each finger, often several times
// between paints. Measure the pair once per frame, including its midpoint.
export class Pinch {
  private touches = new Map<number, Pointer>()
  private baseline = 0
  private changed = false
  private route = ''
  private first = true
  private canLeaveOverview = false

  private measure () {
    const [a, b] = this.touches.values()
    return {
      clientX: (a.clientX + b.clientX) / 2,
      clientY: (a.clientY + b.clientY) / 2,
      distance: Math.max(12, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY))
    }
  }

  start (touch: Touch, route: string, overview = false) {
    this.touches.set(touch.pointerId, touch)
    if (this.touches.size === 2) {
      this.baseline = this.measure().distance
      this.changed = false
      this.first = true
      this.canLeaveOverview = overview
      this.route = route
    }
    return this.touches.size >= 2
  }

  ids () { return this.touches.keys() }

  move (touch: Touch) {
    if (!this.touches.has(touch.pointerId)) return false
    this.touches.set(touch.pointerId, touch)
    this.changed = this.touches.size >= 2
    return this.changed
  }

  sample (route: string, overview = false, final = false) {
    if ((!this.changed && !final) || this.touches.size < 2) return
    this.changed = false
    // Do not select a second destination under fingers still on the glass.
    if (route !== this.route) return
    const { clientX, clientY, distance } = this.measure()
    const factor = distance / this.baseline
    // A pinch can approach from a full overview without losing the
    // second finger. Only a new outward pinch may leave that overview.
    if (!overview) this.canLeaveOverview = false
    if (overview && !this.canLeaveOverview && factor < 1) {
      this.baseline = distance
      return
    }
    // Suppress jitter while tracking. On lift, consume the exact remainder
    // of an established gesture without starting a new one from a tap.
    if (factor === 1 || ((!final || this.first) && Math.abs(Math.log(factor)) < .003)) return
    const first = this.first
    this.first = false
    this.baseline = distance
    return { point: { clientX, clientY }, factor, first }
  }

  end (id: number) {
    if (!this.touches.delete(id)) return
    this.changed = false
    if (this.touches.size >= 2) this.baseline = this.measure().distance
  }

  clear () {
    this.changed = false
    this.touches.clear()
  }
}

// Short, repeatedly retargeted gestures need initial velocity. Long flights
// and route changes retain their original acceleration and deceleration.
export function zoomProgress (t: number) {
  return 1 - (1 - Math.min(1, Math.max(0, t))) ** 4
}
