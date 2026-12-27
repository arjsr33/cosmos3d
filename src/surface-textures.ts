import * as THREE from 'three'

interface Pixels { width: number, height: number, pixels: Uint8Array }
type Job = { map: THREE.DataTexture, row: number, available: number, ready: (map: THREE.Texture) => void }

// A 4096 × 2048 map is 32 MiB after decoding. Submit at most one strip
// across all pending maps each frame, even if several downloads finish at once.
export class SurfaceUploads {
  maxTextureSize = 0
  private stripMiB = 2
  private readonly queue: Job[] = []
  private readonly region = new THREE.Box2()
  private readonly offset = new THREE.Vector2()
  private readonly source = new THREE.DataTexture()

  get busy () { return this.queue.length > 0 }

  add (map: THREE.DataTexture, { width, height, pixels }: Pixels, ready: Job['ready']) {
    // Keep a complete CPU copy for context restoration. A single block
    // transfers ownership directly. Larger maps arrive in bottom-up order.
    const size = width * height * 4
    const data = pixels.byteLength === size ? pixels : new Uint8Array(size)
    if (data !== pixels) data.set(pixels)
    map.image = { width, height, data }
    map.source.dataReady = false
    map.needsUpdate = true
    const job = { map, row: 0, available: pixels.byteLength / (width * 4), ready: (texture: THREE.Texture) => {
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
      append (block: Uint8Array) {
        data.set(block, job.available * width * 4)
        job.available += block.byteLength / (width * 4)
      },
      get complete () { return job.available === height }
    }
  }

  restore () {
    // A restored context has none of the previously submitted rows.
    for (const job of this.queue) job.row = 0
  }

  step (renderer: Pick<THREE.WebGLRenderer, 'copyTextureToTexture'>) {
    const job = this.queue[0]
    if (!job || job.row === job.available) return
    const { map, row } = job
    const { width, height } = map.image
    const end = Math.min(job.available, row + Math.max(1, Math.floor(this.stripMiB * 1024 * 1024 / (4 * width))))
    this.source.image = map.image
    this.region.min.set(0, row)
    this.region.max.set(width, end)
    this.offset.set(0, row)
    // Allocate the complete mip chain once. Only generate it after the final strip.
    map.mipmapsAutoUpdate = end === height
    const start = performance.now()
    renderer.copyTextureToTexture(this.source, map, this.region, this.offset)
    // Bound the next submission using the time spent on this driver.
    const cost = performance.now() - start
    if (cost > 4) this.stripMiB = 2
    else if (cost < 2) this.stripMiB = 4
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
  const thread = decoder()
  if (!thread) return loader.load(url, ready, undefined, failed)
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
      else transfer = uploads.add(map, data, ready)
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
        uploads.add(map, { width, height, pixels }, ready)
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
