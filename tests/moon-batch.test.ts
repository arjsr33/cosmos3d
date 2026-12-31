import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import type { SolarBody } from '../src/bodies.ts'
import { Orbits } from '../src/orbits.ts'
import { MoonBatch, fixedEllipse } from '../src/moon-batch.ts'

test('fixed moon guide reproduces all fallback vertices for circular and tilted eccentric paths', () => {
  for (const e of [0, .62]) {
    const orbit = Orbits.fromElements({ a: 234500, e, tilt: 136, argument: 87, node: 11, period: 3.2, mean: 20 }, 0)
    const matrix = fixedEllipse(orbit, 17)
    for (let i = 0; i < 96; i++) {
      const t = i * 2 * Math.PI / 96
      const vertex = new THREE.Vector3(Math.cos(t), Math.sin(t), 0).applyMatrix4(matrix)
      assert.ok(vertex.distanceTo(new THREE.Vector3(...orbit.point(t, 17))) < 1e-12)
    }
  }
})

function moon (seed: number) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 7), new THREE.ShaderMaterial({
    defines: { ROCK: 1 }, uniforms: {
      seed: { value: seed }, inspecting: { value: false }, localSystem: { value: false },
      tint: { value: new THREE.Color(.1, .25, .5) }, roughness: { value: .25 * seed }
    }
  }))
  mesh.position.set(2 * seed, 1, -1)
  mesh.scale.set(.3, .2, .4)
  mesh.rotateY(1)
  const path = new THREE.LineLoop(new THREE.BufferGeometry().setAttribute('position',
    new THREE.BufferAttribute(new Float32Array(288), 3)), new THREE.LineBasicMaterial())
  path.matrix.makeTranslation(2 * seed - 1, 1, -1)
  path.matrixAutoUpdate = false
  return { mesh, path } as unknown as SolarBody
}

test('instanced moons retain shape, individual surface parameters, pick targets and guide anchors', () => {
  const bodies = [moon(1), moon(2)]
  const batch = new MoonBatch(bodies)
  const group = new THREE.Group()
  batch.attach(group)
  const [globes, guides] = group.children as THREE.Mesh<THREE.InstancedBufferGeometry>[]
  for (const { mesh, path } of bodies) group.add(mesh, path)
  batch.setEnabled(true)
  batch.update()
  group.updateMatrixWorld()
  assert.equal(globes.geometry.instanceCount, 2)
  assert.equal(globes.geometry.index?.count, 360)
  assert.equal(guides.geometry.instanceCount, 2)
  assert.equal(group.children.length, 2)
  assert.equal(guides.type, 'Line')
  const ring = guides.geometry.getAttribute('position')
  assert.equal(ring.count, 97)
  for (let j = 0; j <= 96; j++) {
    const t = 2 * Math.PI * (j % 96) / 96
    assert.equal(ring.getX(j), Math.fround(Math.cos(t)))
    assert.equal(ring.getY(j), Math.fround(Math.sin(t)))
  }
  group.scale.setScalar(1.5)
  group.updateMatrixWorld()
  batch.preparePicking()
  const poses = globes.geometry.getAttribute('moonTransform') as THREE.InstancedBufferAttribute
  for (const [i, { mesh }] of bodies.entries()) {
    assert.deepEqual(Array.from(poses.array.slice(16 * i, 16 * (i + 1))), mesh.matrix.elements.map(Math.fround))
    assert.equal(globes.geometry.getAttribute('moonTone').getW(i), i + 1)
    assert.equal(globes.geometry.getAttribute('moonRoughness').getX(i), .25 * (i + 1))
    const orbit = new THREE.Matrix4().fromArray(guides.geometry.getAttribute('moonTransform').array, 16 * i)
    assert.deepEqual(new THREE.Vector3(1, 0, 0).applyMatrix4(orbit), mesh.position)
    assert.equal(mesh.parent, null)
    assert.ok(mesh.matrixWorld.equals(new THREE.Matrix4().multiplyMatrices(group.matrixWorld, mesh.matrix)))
    const hits: THREE.Intersection[] = []
    mesh.raycast(new THREE.Raycaster(new THREE.Vector3(mesh.position.x * 1.5, 1.5, 2), new THREE.Vector3(0, 0, -1)), hits)
    assert.equal(hits[0]?.object, mesh)
  }
  const version = poses.version
  batch.update()
  assert.equal(poses.version, version, 'no redundant uploads while paused')
  bodies[0].path.visible = false
  batch.setEnabled(true)
  batch.update()
  assert.equal(guides.geometry.instanceCount, 1)
  batch.setEnabled(false)
  assert.ok(!globes.visible && !guides.visible)
  for (const { mesh, path } of bodies) {
    assert.equal(mesh.parent, group)
    assert.equal(path.parent, group)
    assert.ok(mesh.matrixAutoUpdate && mesh.layers.isEnabled(0) && path.layers.isEnabled(0))
  }
})

test('moving moons keep exact picking and rendering transforms across spin, rescaling and inspection', () => {
  const bodies = [moon(1), moon(2)]
  const batch = new MoonBatch(bodies)
  const group = new THREE.Group()
  batch.attach(group)
  const globes = group.children[0] as THREE.Mesh
  const poses = globes.geometry.getAttribute('moonTransform')
  const { mesh } = bodies[1]
  const check = () => {
    batch.dirty = true
    batch.update()
    group.updateMatrixWorld()
    batch.preparePicking()
    const exact = new THREE.Matrix4().compose(mesh.position, mesh.quaternion, mesh.scale)
    assert.deepEqual(mesh.matrix.elements, exact.elements)
    assert.deepEqual(mesh.matrixWorld.elements, exact.premultiply(group.matrixWorld).elements)
    assert.deepEqual(Array.from(poses.array.slice(16, 32)), mesh.matrix.elements.map(Math.fround))
  }
  batch.setEnabled(true)
  check()
  mesh.position.set(.123456789, 7, -3)
  group.rotateX(.3)
  check()
  mesh.rotateZ(.12)
  check()
  mesh.scale.set(.6, .41, .78)
  check()
  batch.setEnabled(false)
  mesh.matrix.identity()
  batch.setEnabled(true)
  check()
})
