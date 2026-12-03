/**
 * Client-side OCR via tesseract.js. Worker, WASM core and English language data
 * are self-hosted under /ocr (copied from node_modules at build time), so no
 * image or request ever leaves the device. The service worker runtime-caches
 * /ocr/* after first use, which makes OCR work offline.
 */
export type OcrProgress = (fraction: number, status: string) => void

async function createOcrWorker(onProgress?: OcrProgress) {
  const { createWorker } = await import('tesseract.js')
  const base = `${location.origin}/ocr`
  return createWorker('eng', 1, {
    workerPath: `${base}/worker.min.js`,
    corePath: `${base}/core`,
    langPath: `${base}/lang`,
    gzip: true,
    logger: (m: { progress: number; status: string }) => onProgress?.(m.progress, m.status),
  })
}

/** Downscale/upscale to a good OCR size and invert dark-mode screenshots (light text on dark bg). */
export async function prepareImage(file: Blob): Promise<Blob> {
  const bmp = await createImageBitmap(file)
  const target = Math.min(2400, Math.max(1400, bmp.width))
  const scale = target / bmp.width
  const w = Math.round(bmp.width * scale)
  const h = Math.round(bmp.height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(bmp, 0, 0, w, h)
  bmp.close()

  const img = ctx.getImageData(0, 0, w, h)
  const d = img.data
  let sum = 0
  const step = 16 * 4
  let n = 0
  for (let i = 0; i < d.length; i += step) {
    sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
    n++
  }
  const dark = sum / n < 110
  for (let i = 0; i < d.length; i += 4) {
    let g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
    if (dark) g = 255 - g
    d[i] = d[i + 1] = d[i + 2] = g
  }
  ctx.putImageData(img, 0, 0)
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Could not prepare image'))), 'image/png'))
}

export async function ocrImage(file: Blob, onProgress?: OcrProgress): Promise<string> {
  const prepared = await prepareImage(file)
  const worker = await createOcrWorker(onProgress)
  try {
    const { data } = await worker.recognize(prepared)
    return data.text
  } finally {
    await worker.terminate()
  }
}

/** Download + cache the OCR engine now (while online) so screenshots can be parsed offline later. */
export async function warmOcr(onProgress?: OcrProgress): Promise<void> {
  const worker = await createOcrWorker(onProgress)
  await worker.terminate()
}
