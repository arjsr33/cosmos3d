// Decode away from camera input. Transfer unscaled, bottom-up RGBA rows so
// WebGL can copy them without decoding or flipping a large image mid-frame.
let queue = Promise.resolve()
self.onmessage = ({ data: { id, blob } }: MessageEvent<{ id: number, blob: Blob }>) => {
  queue = queue.then(async () => {
    const image = await createImageBitmap(blob, { colorSpaceConversion: 'none' })
    try {
      const { width, height } = image
      // A strip-sized canvas lets the first GPU transfer overlap the rest
      // of the readback. Never downsample the source or rescale the rows.
      const rows = Math.min(height, Math.max(1, Math.floor(4 * 1024 * 1024 / (4 * width))))
      const canvas = new OffscreenCanvas(width, rows)
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      if (!ctx) throw new Error('No decoding canvas')
      for (let row = 0; row < height; row += rows) {
        const count = Math.min(rows, height - row)
        ctx.setTransform(1, 0, 0, -1, 0, count)
        ctx.clearRect(0, 0, width, count)
        ctx.drawImage(image, 0, height - row - count, width, count, 0, 0, width, count)
        const { buffer } = ctx.getImageData(0, 0, width, count).data
        self.postMessage({ id, width, height, pixels: new Uint8Array(buffer) }, { transfer: [buffer] })
      }
    } finally {
      image.close()
    }
  }).catch(() => self.postMessage({ id }))
}

export {}
