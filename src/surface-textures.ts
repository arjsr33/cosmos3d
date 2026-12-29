import * as THREE from 'three'

interface Pixels { width: number, height: number, pixels: Uint8Array }
// WebGL can read directly from the blocks transferred by the decoder.
// Only a full re-upload (e.g. after a context loss) needs a contiguous copy.
class SurfaceRows {
  readonly blocks: { start: number, pixels: Uint8Array }[] = []
  available = 0

  constructor (readonly width: number, readonly height: number) {}

  append (pixels: Uint8Array) {
    this.blocks.push({ start: this.available, pixels })
    this.available += pixels.byteLength / (4 * this.width)
  }

  get data () {
    if (this.available !== this.height) return null
    if (this.blocks.length === 1) return this.blocks[0].pixels
    const full = new Uint8Array(this.width * this.height * 4)
    for (const block of this.blocks) full.set(block.pixels, block.start * this.width * 4)
    this.blocks.splice(0, this.blocks.length, { start: 0, pixels: full })
    return full
  }
}

// Only completed, unbound textures can be reused. Account for CPU backing
// pixels here. With mipmaps the corresponding GPU storage is about 4/3 as large.
export class SurfaceCache {
  private readonly idle = new Map<string, { map: THREE.Texture, bytes: number }>()
  private readonly complete = new WeakMap<THREE.Texture, string>()
  private bytes = 0

  constructor (private readonly budget: number) {}

  remember (url: string, map: THREE.Texture) {
    this.complete.set(map, url)
  }

  take (url: string) {
    const hit = this.idle.get(url)
    if (!hit) return
    this.idle.delete(url)
    this.bytes -= hit.bytes
    return hit.map
  }

  trim (incoming = 0) {
    for (const [url] of this.idle) {
      if (this.bytes + incoming <= this.budget) break
      this.take(url)!.dispose()
    }
  }

  release (map?: THREE.Texture | null) {
    if (!map) return
    const url = this.complete.get(map)
    if (!url || !map.image) return map.dispose()
    const { width, height } = map.image as { width: number, height: number }
    const bytes = width * height * 4
    if (!(bytes > 0 && bytes <= this.budget)) return map.dispose()
    this.take(url)?.dispose()
    this.trim(bytes)
    this.idle.set(url, { map, bytes })
    this.bytes += bytes
  }
}

// Room for Jupiter and its storm tile. Reserve space as the next map arrives.
export const surfaces = new SurfaceCache(36 * 1024 * 1024)

type Job = { map: THREE.DataTexture, row: number, rows: SurfaceRows, ready: (map: THREE.Texture) => void }

// A 4096 × 2048 map is 32 MiB after decoding. Submit at most one strip
// across all pending maps each frame, even if several downloads finish at once.
export class SurfaceUploads {
  maxTextureSize = 0
  private stripMiB = 2
  private readonly queue: Job[] = []
  private readonly region = new THREE.Box2(new THREE.Vector2())
  private readonly offset = new THREE.Vector2()
  private readonly source = new THREE.DataTexture()

  get busy () { return this.queue.length > 0 }

  add (map: THREE.DataTexture, { width, height, pixels }: Pixels, ready: Job['ready']) {
    surfaces.trim(width * height * 4)
    const rows = new SurfaceRows(width, height)
    rows.append(pixels)
    map.image = rows
    map.source.dataReady = false
    map.needsUpdate = true
    const job = { map, row: 0, rows, ready: (texture: THREE.Texture) => {
      map.removeEventListener('dispose', cancel)
      ready(texture)
    } }
    this.queue.push(job)
    const cancel = () => {
      const index = this.queue.indexOf(job)
      if (index !== -1) this.queue.splice(index, 1)
      map.removeEventListener('dispose', cancel)
    }
    map.addEventListener('dispose', cancel)
    return {
      cancel,
      append (block: Uint8Array) { rows.append(block) },
      get complete () { return rows.available === height }
    }
  }

  restore () {
    surfaces.trim(Infinity)
    // A restored context has none of the previously submitted rows.
    for (const job of this.queue) job.row = 0
  }

  step (renderer: Pick<THREE.WebGLRenderer, 'copyTextureToTexture'>) {
    const job = this.queue[0]
    if (!job || job.row === job.rows.available) return
    const { map, row, rows } = job
    const { width, height } = rows
    const stride = 4 * width
    const block = rows.blocks.find(b => row < b.start + b.pixels.byteLength / stride)!
    const startByte = (row - block.start) * stride
    // The first write also commits the GPU backing store. Keep it small
    // on large surfaces, then ramp up as the driver accepts rows.
    const first = row === 0 && height * stride >= 8 * 1024 * 1024
    const bytes = first ? 64 * 1024 : this.stripMiB * 1024 * 1024
    const budget = Math.max(1, Math.floor(bytes / stride))
    const strip = block.pixels.subarray(startByte, startByte + budget * stride)
    const count = strip.byteLength / stride
    const end = row + count
    // The source starts at zero, the destination advances down the map.
    this.source.image = { width, height: count, data: strip }
    this.region.max.set(width, count)
    this.offset.set(0, row)
    // Allocate the complete mip chain once. Only generate it after the final strip.
    map.mipmapsAutoUpdate = end === height
    const start = performance.now()
    renderer.copyTextureToTexture(this.source, map, this.region, this.offset)
    // Bound the next submission using the time spent on this driver.
    const cost = performance.now() - start
    if (first || cost > 2) this.stripMiB = 2
    else if (cost < 1) this.stripMiB = 4
    this.source.image = { width: 0, height: 0, data: null }
    job.row = end
    if (end === height) {
      this.queue.shift()
      map.source.dataReady = true
      job.ready(map)
    }
  }
}

const loader = new THREE.TextureLoader()
const pending = new Map<number, (data?: Pixels) => void>()
let worker: Worker | undefined
let serial = 0
let disabled = false
export const uploads = new SurfaceUploads()

function decoder () {
  // Below the largest surface width use the built-in texture loader, which
  // handles device-specific size limits before uploading the image.
  if (uploads.maxTextureSize < 4096) return
  if (worker) return worker
  if (disabled || typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' ||
    typeof createImageBitmap === 'undefined') return
  try {
    worker = new Worker(new URL('./surface.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }: MessageEvent<Pixels & { id: number }>) => {
      pending.get(data.id)?.(data.pixels ? data : undefined)
    }
    worker.onmessageerror = worker.onerror = (event: Event) => {
      event.preventDefault()
      disabled = true
      worker?.terminate()
      worker = undefined
      for (const finish of pending.values()) finish()
    }
    return worker
  } catch {
    disabled = true
  }
}

// Only promote the surface once the last strip and its mipmaps are ready.
// Browsers without offscreen decoding retain the standard Three.js path.
export function detailMap (url: string, ready: Job['ready'], failed?: () => void) {
  const cached = surfaces.take(url)
  if (cached) {
    // Match the asynchronous loader contract even for an already resident map.
    queueMicrotask(() => ready(cached))
    return cached
  }
  const onReady = (texture: THREE.Texture) => {
    surfaces.remember(url, texture)
    ready(texture)
  }
  const thread = decoder()
  if (!thread) return loader.load(url, onReady, undefined, failed)
  const map = new THREE.DataTexture()
  map.generateMipmaps = true
  map.minFilter = THREE.LinearMipmapLinearFilter
  map.magFilter = THREE.LinearFilter
  const id = ++serial
  const request = new AbortController()
  const cancel = () => {
    pending.delete(id)
    request.abort()
  }
  map.addEventListener('dispose', cancel)
  let transfer: ReturnType<SurfaceUploads['add']> | undefined
  pending.set(id, data => {
    if (data) {
      if (transfer) transfer.append(data.pixels)
      else transfer = uploads.add(map, data, onReady)
      if (transfer.complete) pending.delete(id)
      return
    }
    pending.delete(id)
    transfer?.cancel()
    // An individual format or worker can be unavailable even on WebGL 2.
    const image = new Image()
    image.onload = () => {
      if (request.signal.aborted) return
      try {
        const { naturalWidth: width, naturalHeight: height } = image
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const ctx = canvas.getContext('2d')!
        ctx.setTransform(1, 0, 0, -1, 0, height)
        ctx.drawImage(image, 0, 0)
        const pixels = new Uint8Array(ctx.getImageData(0, 0, width, height).data.buffer)
        uploads.add(map, { width, height, pixels }, onReady)
      } catch { failed?.() }
    }
    image.onerror = () => { if (!request.signal.aborted) failed?.() }
    image.src = url
  })
  fetch(url, { signal: request.signal }).then(async response => {
    if (!response.ok) throw new Error('Surface unavailable')
    const blob = await response.blob()
    if (pending.has(id)) thread.postMessage({ id, blob })
  }).catch(() => pending.get(id)?.())
  return map
}
