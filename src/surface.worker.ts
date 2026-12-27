// Decode away from camera input. Transfer unscaled, bottom-up RGBA rows so
// WebGL can copy them without decoding or flipping a large image mid-frame.
let queue = Promise.resolve()
self.onmessage = ({ data: { id, blob } }: MessageEvent<{ id: number, blob: Blob }>) => {
  queue = queue.then(async () => {
    const image = await createImageBitmap(blob, { colorSpaceConversion: 'none' })
    try {
      const { width, height } = image
      const canvas = new OffscreenCanvas(width, height)
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      if (!ctx) throw new Error('No decoding canvas')
      ctx.setTransform(1, 0, 0, -1, 0, height)
      ctx.drawImage(image, 0, 0)
      const { buffer } = ctx.getImageData(0, 0, width, height).data
      self.postMessage({ id, width, height, pixels: new Uint8Array(buffer) }, { transfer: [buffer] })
    } finally {
      image.close()
    }
  }).catch(() => self.postMessage({ id }))
}

export {}
