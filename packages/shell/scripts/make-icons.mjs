// Renders the placeholder brand mark (packages/ui/public/favicon.svg) to PNG without extra dependencies.
// Run once with `node scripts/make-icons.mjs`; the outputs in assets/ are committed.
import { writeFileSync } from 'node:fs'
import { deflateSync, crc32 } from 'node:zlib'

const VIEW = 32
const RADIUS = 9
const TILE = [0x7f, 0x7c, 0xf5]
const HALF_STROKE = 1.3
const SEGMENTS = [
  [9.5, 22, 16, 9],
  [16, 9, 22.5, 22],
  [12, 17.5, 20, 17.5],
]
const SAMPLES = 4

function insideTile(x, y) {
  const cx = Math.min(Math.max(x, RADIUS), VIEW - RADIUS)
  const cy = Math.min(Math.max(y, RADIUS), VIEW - RADIUS)
  return (x - cx) ** 2 + (y - cy) ** 2 <= RADIUS ** 2
}

function onGlyph(x, y) {
  return SEGMENTS.some(([x1, y1, x2, y2]) => {
    const dx = x2 - x1
    const dy = y2 - y1
    const t = Math.min(Math.max(((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy), 0), 1)
    return (x - x1 - t * dx) ** 2 + (y - y1 - t * dy) ** 2 <= HALF_STROKE ** 2
  })
}

function render(size) {
  const rgba = Buffer.alloc(size * size * 4)
  const scale = VIEW / size
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let tile = 0
      let glyph = 0
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          const x = (px + (sx + 0.5) / SAMPLES) * scale
          const y = (py + (sy + 0.5) / SAMPLES) * scale
          if (!insideTile(x, y)) continue
          tile++
          if (onGlyph(x, y)) glyph++
        }
      }
      const n = SAMPLES * SAMPLES
      const g = tile ? glyph / tile : 0
      const i = (py * size + px) * 4
      for (let c = 0; c < 3; c++) rgba[i + c] = Math.round(TILE[c] * (1 - g) + 255 * g)
      rgba[i + 3] = Math.round((tile / n) * 255)
    }
  }
  return rgba
}

function chunk(type, data) {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write(type, 4, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0)
  return Buffer.concat([head, data, crc])
}

function png(size) {
  const rgba = render(size)
  const rows = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y++) rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr.set([8, 6, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const out = new URL('../assets/', import.meta.url)
writeFileSync(new URL('icon.png', out), png(512))
writeFileSync(new URL('tray.png', out), png(16))
writeFileSync(new URL('tray@2x.png', out), png(32))
