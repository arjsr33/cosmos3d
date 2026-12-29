import test from 'node:test'
import assert from 'node:assert/strict'
import { Box2, DataTexture, Vector2, type Texture, type WebGLRenderer } from 'three'
import { SurfaceCache, SurfaceUploads } from '../src/surface-textures.ts'

test('a large surface swaps only after all RGBA rows were copied and the last strip built mipmaps', () => {
  const uploads = new SurfaceUploads()
  const map = new DataTexture()
  const width = 4096, height = 267
  const pixels = new Uint8Array(width * height * 4)
  const received: number[] = []
  let ready = false
  const renderer: Pick<WebGLRenderer, 'copyTextureToTexture'> = {
    copyTextureToTexture (src, dst, region, offset) {
      assert.ok(region instanceof Box2 && offset instanceof Vector2)
      assert.equal(dst, map)
      assert.equal(map.source.dataReady, false)
      const image = (src as DataTexture).image
      assert.equal(image.data!.buffer, pixels.buffer)
      assert.equal(image.data!.byteOffset, offset.y * width * 4)
      assert.equal(image.data!.byteLength, image.height * width * 4)
      assert.equal(region.min.x, 0)
      assert.equal(region.max.x, width)
      assert.equal(region.min.y, 0)
      assert.deepEqual(offset.toArray(), [0, received.at(-1) ?? 0])
      assert.ok((region.max.y - region.min.y) * width * 4 <= 4 * 1024 * 1024)
      assert.equal(dst.mipmapsAutoUpdate, offset.y + region.max.y === height)
      received.push(offset.y + region.max.y)
    }
  }
  uploads.add(map, { width, height, pixels }, t => {
    assert.equal(t, map)
    assert.equal(t.source.dataReady, true)
    assert.equal(received.at(-1), height)
    ready = true
  })
  uploads.step(renderer)
  assert.equal(ready, false)
  assert.deepEqual(received, [128])
  received.length = 0
  uploads.restore()
  for (let i = 0; i < 3; i++) uploads.step(renderer)
  assert.equal(received.at(-1), height)
  assert.ok(received.length === 2 || received.length === 3)
  assert.ok(ready)
  assert.equal(uploads.busy, false)
})

test('leaving a surface cancels its remaining strips and lets the next texture finish', () => {
  const uploads = new SurfaceUploads()
  const first = new DataTexture()
  const next = new DataTexture()
  const submitted: Texture[] = []
  const renderer: Pick<WebGLRenderer, 'copyTextureToTexture'> = {
    copyTextureToTexture (_, to) { submitted.push(to) }
  }
  uploads.add(first, { width: 2048, height: 512, pixels: new Uint8Array(4194304) }, () => assert.fail('stale map'))
  let ready = false
  uploads.add(next, { width: 1, height: 1, pixels: new Uint8Array(4) }, () => { ready = true })
  uploads.step(renderer)
  assert.equal(submitted.length, 1)
  first.dispose()
  uploads.step(renderer)
  assert.equal(ready, true)
  assert.deepEqual(submitted, [first, next])
})

test('streamed rows wait for data and recover before exposing the completed map', () => {
  const uploads = new SurfaceUploads()
  const map = new DataTexture()
  const calls: number[] = []
  let ready = 0
  const renderer: Pick<WebGLRenderer, 'copyTextureToTexture'> = {
    copyTextureToTexture (_, dst, r, offset) {
      assert.ok(r instanceof Box2 && offset instanceof Vector2)
      calls.push(offset.y + r.max.y)
      assert.equal(dst.mipmapsAutoUpdate, offset.y + r.max.y === 3)
    }
  }
  const stream = uploads.add(map, { width: 1, height: 3, pixels: new Uint8Array(4).fill(1) }, () => ready++)
  uploads.step(renderer)
  uploads.step(renderer)
  assert.deepEqual(calls, [1])
  assert.equal(stream.complete, false)
  uploads.restore()
  uploads.step(renderer)
  stream.append(new Uint8Array(8).fill(2))
  assert.ok(stream.complete)
  assert.equal(ready, 0)
  uploads.step(renderer)
  assert.deepEqual(calls, [1, 1, 3])
  assert.deepEqual(map.image.data, new Uint8Array([1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2]))
  assert.equal(ready, 1)
})

test('GPU strips use the original worker buffers, including the short final block', () => {
  const uploads = new SurfaceUploads()
  const map = new DataTexture()
  const width = 4096
  const bytes = 4 * width
  const first = new Uint8Array(bytes * 256).fill(7)
  const last = new Uint8Array(bytes * 9).fill(9)
  let complete = false
  let row = 0
  const renderer: Pick<WebGLRenderer, 'copyTextureToTexture'> = {
    copyTextureToTexture (src, dst, region, offset) {
      assert.ok(offset instanceof Vector2 && region instanceof Box2)
      const data = (src as DataTexture).image.data!
      assert.equal(data.buffer, row < 256 ? first.buffer : last.buffer)
      assert.equal(data.byteOffset, (row % 256) * bytes)
      assert.equal(offset.y, row)
      assert.equal(region.min.y, 0)
      row += region.max.y
      assert.equal(dst.mipmapsAutoUpdate, row === 265)
    }
  }
  const stream = uploads.add(map, { width, height: 265, pixels: first }, () => { complete = true })
  assert.equal(map.image.data, null)
  stream.append(last)
  uploads.step(renderer)
  uploads.step(renderer)
  assert.equal(row, 256)
  assert.equal(complete, false)
  uploads.step(renderer)
  assert.equal(complete, true)
  // Three.js can still request the complete image after WebGL recovery.
  const pixels = map.image.data!
  assert.equal(pixels.length, 265 * bytes)
  assert.equal(pixels[256 * bytes - 1], 7)
  assert.equal(pixels[256 * bytes], 9)
  assert.equal(map.image.data, pixels)
})

test('a large texture starts with a small allocation pass, then resumes on the next exact row', () => {
  const uploads = new SurfaceUploads()
  const width = 4096
  const map = new DataTexture()
  const sizes: number[] = []
  const offsets: number[] = []
  const renderer: Pick<WebGLRenderer, 'copyTextureToTexture'> = {
    copyTextureToTexture (src, _, region, offset) {
      assert.ok(offset instanceof Vector2 && region instanceof Box2)
      sizes.push((src as DataTexture).image.data!.byteLength)
      offsets.push(offset.y)
    }
  }
  uploads.add(map, { width, height: 2048, pixels: new Uint8Array(4194304) }, () => assert.fail())
  uploads.step(renderer)
  uploads.step(renderer)
  assert.deepEqual(sizes, [65536, 2097152])
  assert.deepEqual(offsets, [0, 4])
  map.dispose()
  assert.equal(uploads.busy, false)
})

test('idle surfaces keep full pixels, transfer ownership once and evict the oldest within budget', () => {
  const cache = new SurfaceCache(8)
  const disposed: string[] = []
  function map (url: string) {
    const texture = new DataTexture(new Uint8Array([4, 3, 2, 1]), 1, 1)
    texture.addEventListener('dispose', () => disposed.push(url))
    cache.remember(url, texture)
    cache.release(texture)
    return texture
  }
  const a = map('a')
  map('b')
  assert.equal(cache.take('a'), a)
  assert.equal(cache.take('a'), undefined)
  cache.release(a)
  map('c')
  assert.deepEqual(disposed, ['b'])
  cache.trim(4)
  assert.deepEqual(disposed, ['b', 'a'])
  cache.trim(Infinity)
  assert.deepEqual(disposed, ['b', 'a', 'c'])
})

test('a partial texture cannot return as a cache hit on a quick revisit', () => {
  const cache = new SurfaceCache(16)
  const uploads = new SurfaceUploads()
  const map = new DataTexture()
  uploads.add(map, { width: 1, height: 2, pixels: new Uint8Array(4) }, () => assert.fail())
  cache.release(map)
  assert.equal(uploads.busy, false)
})
