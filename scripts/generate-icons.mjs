// Generates all PWA icons into /public from a single SVG definition.
// Run with: npm run icons
import sharp from 'sharp'
import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'public')
await mkdir(out, { recursive: true })

const BG = '#09090b'
const ACCENT = '#34d399'

/**
 * Glyph: a ledger "L" with ruled lines. Drawn on a 512 grid.
 * `scale` shrinks the glyph toward the center so maskable icons keep
 * all artwork inside the 80% safe zone.
 */
function svg({ rounded, scale }) {
  const r = rounded ? 112 : 0
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="${r}" fill="${BG}"/>
  <g transform="translate(256 256) scale(${scale}) translate(-256 -256)">
    <rect x="132" y="104" width="62" height="304" rx="14" fill="${ACCENT}"/>
    <rect x="132" y="346" width="248" height="62" rx="14" fill="${ACCENT}"/>
    <rect x="236" y="150" width="144" height="20" rx="10" fill="#52525b"/>
    <rect x="236" y="208" width="144" height="20" rx="10" fill="#52525b"/>
    <rect x="236" y="266" width="96" height="20" rx="10" fill="#52525b"/>
  </g>
</svg>`
}

const targets = [
  // "any" purpose icons (rounded, full artwork)
  { file: 'pwa-192x192.png', size: 192, rounded: true, scale: 1 },
  { file: 'pwa-512x512.png', size: 512, rounded: true, scale: 1 },
  // maskable icons (full-bleed square, artwork inside the safe zone)
  { file: 'pwa-maskable-192x192.png', size: 192, rounded: false, scale: 0.78 },
  { file: 'pwa-maskable-512x512.png', size: 512, rounded: false, scale: 0.78 },
  // iOS home screen icon (iOS rounds corners itself, so full-bleed)
  { file: 'apple-touch-icon.png', size: 180, rounded: false, scale: 0.86 },
  { file: 'favicon-32x32.png', size: 32, rounded: true, scale: 1 },
]

for (const t of targets) {
  await sharp(Buffer.from(svg(t))).resize(t.size, t.size).png({ compressionLevel: 9 }).toFile(join(out, t.file))
  console.log('icon', t.file)
}
await writeFile(join(out, 'favicon.svg'), svg({ rounded: true, scale: 1 }))
console.log('icon favicon.svg')
