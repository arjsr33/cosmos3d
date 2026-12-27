import assert from 'node:assert/strict'
import test from 'node:test'
import { SphereGeometry } from 'three'
import { globeGeometry } from '../src/globe.ts'

test('every surface mesh retains the exact reference vertices, shading, UVs and triangles', () => {
  for (const [cols, rows] of [[10, 7], [16, 12], [48, 32], [64, 40], [96, 64], [192, 128]]) {
    const reference = new SphereGeometry(1, cols, rows)
    const mesh = globeGeometry(cols, rows)
    for (const name of ['position', 'normal', 'uv']) {
      assert.deepEqual(mesh.getAttribute(name).array, reference.getAttribute(name).array, name)
    }
    assert.deepEqual(mesh.index!.array, reference.index!.array)
  }
})
