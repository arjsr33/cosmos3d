// Optical magnification, relative to Fit view. A disk at 1/8 still has
// a ~15 px shadow on a 390 px screen. Keep text diagrams readable.
export function holeLimit (disk: boolean, image: boolean) {
  return disk ? .125 : image ? .25 : .55
}

// The first gesture can reach the widest framing, never skip through it.
// A fresh outward gesture at that framing can enter the surrounding map.
export function holeZoom (current: number, factor: number, disk: boolean, image: boolean) {
  const minimum = holeLimit(disk, image)
  if (factor < 1 && current <= minimum) return null
  return Math.max(minimum, Math.min(disk ? 4.8 : 2.3, current * factor))
}

// Leave a second stopping point between a sparse neighbourhood and the
// full Milky Way. The scale is the log of the short side in light-years.
export function holeRegion (span: number) {
  return Math.log(Math.min(60000, span * 4))
}
