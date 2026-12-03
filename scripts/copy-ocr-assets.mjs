// Copies the Tesseract.js worker, WASM cores and English language data from
// node_modules into /public/ocr so OCR is fully self-hosted (no CDN requests,
// screenshots never leave the device, and it can be cached for offline use).
import { copyFile, mkdir, access } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const nm = join(root, 'node_modules')
const out = join(root, 'public', 'ocr')
await mkdir(join(out, 'core'), { recursive: true })
await mkdir(join(out, 'lang'), { recursive: true })

const files = [
  [join(nm, 'tesseract.js', 'dist', 'worker.min.js'), join(out, 'worker.min.js')],
  [join(nm, '@tesseract.js-data', 'eng', '4.0.0_best_int', 'eng.traineddata.gz'), join(out, 'lang', 'eng.traineddata.gz')],
  // LSTM-only cores (the default engine mode). Tesseract.js picks the variant by CPU feature detection.
  ...['tesseract-core-lstm', 'tesseract-core-simd-lstm', 'tesseract-core-relaxedsimd-lstm'].map((n) => [
    join(nm, 'tesseract.js-core', `${n}.wasm.js`),
    join(out, 'core', `${n}.wasm.js`),
  ]),
]

for (const [from, to] of files) {
  await access(from)
  await copyFile(from, to)
}
console.log(`OCR assets copied to ${out}`)
