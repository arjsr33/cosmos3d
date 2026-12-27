import { BufferAttribute, BufferGeometry, Sphere, Vector3 } from 'three'

// Full unit spheres only. Write straight to GPU-sized arrays and reuse the
// longitude samples across latitude bands. Preserve the UV seam, half-column
// pole offsets, winding and triangle order used by Three.js SphereGeometry.
export function globeGeometry (columns: number, rows: number) {
  const stride = columns + 1
  const count = stride * (rows + 1)
  const position = new Float32Array(count * 3)
  const normal = new Float32Array(count * 3)
  const uv = new Float32Array(count * 2)
  const indices = new (count > 65535 ? Uint32Array : Uint16Array)(6 * columns * (rows - 1))
  const sinPhi = new Float64Array(stride)
  const minusCosPhi = new Float64Array(stride)
  for (let col = 0; col <= columns; col++) {
    const longitude = col / columns * (2 * Math.PI)
    sinPhi[col] = Math.sin(longitude)
    minusCosPhi[col] = -Math.cos(longitude)
  }
  let index = 0
  for (let row = 0; row <= rows; row++) {
    const v = row / rows
    const y = Math.cos(v * Math.PI)
    const radius = Math.sqrt(1 - y * y)
    const offset = (row === 0 ? .5 : row === rows ? -.5 : 0) / columns
    for (let col = 0; col <= columns; col++) {
      const vertex = row * stride + col
      const x = radius * minusCosPhi[col], z = radius * sinPhi[col]
      const inv = 1 / Math.sqrt(x * x + y * y + z * z)
      const k = vertex * 3
      position[k] = x
      position[k + 1] = y
      position[k + 2] = z
      normal[k] = x * inv
      normal[k + 1] = y * inv
      normal[k + 2] = z * inv
      uv[vertex * 2] = col / columns + offset
      uv[vertex * 2 + 1] = 1 - v
      if (row === rows || col === columns) continue
      const diagonal = vertex + stride + 1
      if (row > 0) {
        indices[index++] = vertex + 1
        indices[index++] = vertex
        indices[index++] = diagonal
      }
      if (row < rows - 1) {
        indices[index++] = vertex
        indices[index++] = diagonal - 1
        indices[index++] = diagonal
      }
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(position, 3))
  geometry.setAttribute('normal', new BufferAttribute(normal, 3))
  geometry.setAttribute('uv', new BufferAttribute(uv, 2))
  geometry.setIndex(new BufferAttribute(indices, 1))
  geometry.boundingSphere = new Sphere(new Vector3(), 1)
  return geometry
}
