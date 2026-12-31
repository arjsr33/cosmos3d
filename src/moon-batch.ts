import * as THREE from 'three'
import type { SolarBody } from './bodies.ts'

// The fixed-element fallback has the form C + A cos(E) + B sin(E).
// Recover those vectors in the original orbit frame only on a change of
// orbit or scale. This preserves the same vertices when a track is missing.
export function fixedEllipse (orbit: SolarBody['orbit'], axis: number) {
  const a = new THREE.Vector3(...orbit.point(0, axis))
  const b = new THREE.Vector3(...orbit.point(Math.PI / 2, axis))
  const c = new THREE.Vector3(...orbit.point(Math.PI, axis)).add(a).multiplyScalar(.5)
  a.sub(c)
  b.sub(c)
  return new THREE.Matrix4().makeBasis(a, b, new THREE.Vector3().crossVectors(a, b).normalize()).setPosition(c)
}

export function guideCircle (sides: number, strip = false) {
  const points = new THREE.BufferAttribute(new Float32Array((sides + Number(strip)) * 3), 3)
  for (let j = 0; j < sides; j++) {
    const t = 2 * Math.PI * j / sides
    points.setXYZ(j, Math.cos(t), Math.sin(t), 0)
  }
  // Explicit closure avoids LINE_LOOP conversion for the instanced draw.
  if (strip) points.copyAt(sides, points, 0)
  return new THREE.BufferGeometry().setAttribute('position', points)
}

// The smaller moons share a globe mesh and the same rock shader in system view.
// Keep their individual meshes for ray picking and for detailed inspection.
function instances (base: THREE.BufferGeometry, count: number) {
  const geometry = new THREE.InstancedBufferGeometry()
  geometry.instanceCount = count
  geometry.setIndex(base.index)
  for (const [key, attribute] of Object.entries(base.attributes)) geometry.setAttribute(key, attribute)
  const transforms = new THREE.InstancedBufferAttribute(new Float32Array(16 * count), 16)
  transforms.setUsage(THREE.DynamicDrawUsage)
  geometry.setAttribute('moonTransform', transforms)
  return { geometry, transforms }
}

export class MoonBatch {
  private readonly bodies: SolarBody[]
  private readonly globes: THREE.Mesh
  private readonly guides: THREE.Line<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>
  private readonly poses: THREE.InstancedBufferAttribute
  private readonly ellipses: THREE.InstancedBufferAttribute
  private readonly axes: { rotation: THREE.Quaternion, scale: THREE.Vector3 }[]
  private resetPoses = true
  private enabled = false
  dirty = true

  constructor (bodies: SolarBody[]) {
    this.bodies = bodies
    this.axes = bodies.map(() => ({ rotation: new THREE.Quaternion(), scale: new THREE.Vector3() }))
    const { mesh, path } = bodies[0]
    const surfaces = instances(mesh.geometry, bodies.length)
    this.poses = surfaces.transforms
    const tones = new THREE.InstancedBufferAttribute(new Float32Array(4 * bodies.length), 4)
    const relief = new THREE.InstancedBufferAttribute(new Float32Array(bodies.length), 1)
    for (const [i, body] of bodies.entries()) {
      const { tint, seed, roughness } = body.mesh.material.uniforms
      const { r, g, b } = tint.value
      tones.setXYZW(i, r, g, b, seed.value)
      relief.setX(i, roughness.value)
    }
    surfaces.geometry.setAttribute('moonTone', tones)
    surfaces.geometry.setAttribute('moonRoughness', relief)
    const material = mesh.material.clone()
    material.defines.MOON_BATCH = 1
    material.uniforms.localSystem.value = true
    material.uniforms.inspecting.value = false
    this.globes = new THREE.Mesh(surfaces.geometry, material)

    // Dynamic guides are oriented unit circles. Keep their original chord
    // count and the first vertex at each moon's current eccentric anomaly.
    const sides = path.geometry.getAttribute('position').count
    const lines = instances(guideCircle(sides, true), bodies.length)
    this.ellipses = lines.transforms
    this.guides = new THREE.Line(lines.geometry, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { ink: { value: new THREE.Vector4(...path.material.color.toArray(), path.material.opacity) } },
      vertexShader: `
        attribute mat4 moonTransform;
        void main() {
          gl_Position = projectionMatrix * modelViewMatrix * (moonTransform * vec4(position, 1.0));
        }`,
      fragmentShader: 'uniform vec4 ink; void main() { gl_FragColor = ink; }'
    }))
    this.globes.frustumCulled = this.guides.frustumCulled = false
  }

  attach (group: THREE.Group) {
    group.add(this.globes, this.guides)
  }

  setEnabled (enabled: boolean) {
    this.dirty = true
    this.globes.visible = enabled
    if (!enabled) this.guides.visible = false
    if (enabled === this.enabled) return
    this.enabled = enabled
    this.resetPoses = true
    const group = this.globes.parent!
    for (const { mesh, path } of this.bodies) {
      if (enabled) {
        mesh.removeFromParent()
        path.removeFromParent()
      } else group.add(mesh, path)
    }
  }

  // Detached originals need the rendered group's transform only on a pick.
  // The local matrices are the very same ones packed by update() below.
  preparePicking () {
    if (!this.enabled) return
    const world = this.globes.matrixWorld
    for (const { mesh } of this.bodies) mesh.matrixWorld.multiplyMatrices(world, mesh.matrix)
  }

  update () {
    if (!this.enabled || !this.dirty) return
    this.dirty = false
    let n = 0
    for (let i = 0; i < this.bodies.length; i++) {
      const { mesh, path } = this.bodies[i]
      // Unmeasured spins keep a fixed orientation. Translation alone changes
      // in that case. Keep the double-precision picking matrix in sync too.
      const { rotation, scale } = this.axes[i]
      const offset = i * 16
      if (this.resetPoses || !rotation.equals(mesh.quaternion) || !scale.equals(mesh.scale)) {
        mesh.updateMatrix()
        this.poses.set(mesh.matrix.elements, offset)
        rotation.copy(mesh.quaternion)
        scale.copy(mesh.scale)
      } else {
        mesh.matrix.setPosition(mesh.position)
        const poses = this.poses.array
        poses[offset + 12] = mesh.position.x
        poses[offset + 13] = mesh.position.y
        poses[offset + 14] = mesh.position.z
      }
      if (path.visible) this.ellipses.set(path.matrix.elements, n++ * 16)
    }
    this.resetPoses = false
    this.poses.needsUpdate = true
    this.guides.visible = n > 0
    this.guides.geometry.instanceCount = n
    if (n) this.ellipses.needsUpdate = true
  }
}
