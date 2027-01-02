import { Color, Vector3 } from 'three'
import type { AtlasNode } from './atlas.ts'
import { starIndex } from './star-index.ts'

const featured = new Set(['Proxima Cen', 'TRAPPIST-1', "Barnard's star", 'TOI-700', 'K2-18', '55 Cnc',
  'eps Eri', 'Kepler-186', 'KOI-351', 'Kepler-917', 'Gaia23braL', 'CoRoT-31', 'OGLE-2008-BLG-092L'])

// The idle path and a direct visit share the same work. Map textures, dust
// and WebGL resources are still created only when the user enters the map.
export function stellarField (home: AtlasNode, hosts: AtlasNode[]) {
  const stars = [home, ...hosts]
  const positions = new Float32Array(stars.length * 3)
  const colors = new Float32Array(stars.length * 3)
  const tint = new Color()
  let offset = 0
  let projectVisible: ReturnType<typeof starIndex<AtlasNode>> | undefined
  let nearest: AtlasNode[] | undefined

  function ordered (origin: AtlasNode) {
    return hosts.filter(host => host !== origin).sort((a, b) =>
      origin.point.distanceToSquared(a.point) - origin.point.distanceToSquared(b.point))
  }

  function prepareSlice () {
    if (offset < stars.length) {
      const end = Math.min(stars.length, offset + 256)
      for (; offset < end; offset++) {
        const star = stars[offset]
        positions.set(star.position, offset * 3)
        tint.set(star.color).toArray(colors, offset * 3)
        star.point = new Vector3(...star.position)
        star.favorite = featured.has(star.id)
      }
      return false
    }
    if (!projectVisible) {
      projectVisible = starIndex(stars)
      return false
    }
    nearest ??= ordered(home)
    return true
  }

  function finish () {
    while (!prepareSlice()) { /* Finish only the remaining batches. */ }
    return { home, stars, positions, colors, projectVisible: projectVisible!,
      systemsNear: (origin: AtlasNode) => origin === home ? nearest! : ordered(origin) }
  }
  return { prepareSlice, finish }
}
