// What scripts/make-score-images.ts makes, and how: the score pictures a
// short report link previews as (site/reports.ts `scoreImage`), their cache
// key, and the PNG they're saved as. Chromium's canvas PNG is about three
// times the size of the same pixels compressed hard, so each is decoded and
// saved again, losslessly.
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { crc32, deflateSync, inflateSync } from 'node:zlib'
import { MAX_SCORE, scoreImage } from '../site/reports.ts'

const ROOT = path.join(import.meta.dirname, '..')

export type ScoreImage = { score: number; dark: boolean; file: string }

// Every score from 0 to 100, light and dark: `file` is under site-dist.
export const SCORE_IMAGES: readonly ScoreImage[] = Array.from(
  { length: MAX_SCORE + 1 },
  (_, score) =>
    [false, true].map((dark) => ({
      score,
      dark,
      file: scoreImage(score, dark).slice(1),
    })),
).flat()

// The drawing's own files: site/app/score-picture.ts and everything it
// imports, followed through relative `.ts` imports.
async function drawingSources(): Promise<string[]> {
  const seen = new Set<string>()
  const queue = ['site/app/score-picture.ts', 'site/app/score-badge.ts']
  while (queue.length > 0) {
    const file = queue.shift() ?? ''
    if (seen.has(file)) continue
    seen.add(file)
    const text = await readFile(path.join(ROOT, file), 'utf8')
    for (const m of text.matchAll(/\bfrom\s+'(\.{1,2}\/[^']+\.ts)'/g))
      queue.push(
        path.relative(
          ROOT,
          path.resolve(path.dirname(path.join(ROOT, file)), m[1] ?? ''),
        ),
      )
  }
  return [...seen].sort()
}

// Changes when anything that draws or saves the pictures changes, so a
// build redraws them only then.
export async function scoreImagesKey(): Promise<string> {
  const hash = createHash('sha256')
  const files = [
    ...(await drawingSources()),
    'scripts/score-images.ts',
    'scripts/make-score-images.ts',
  ]
  for (const file of files) {
    hash.update(file)
    hash.update(await readFile(path.join(ROOT, file)))
  }
  return hash.digest('hex').slice(0, 20)
}

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

// An 8-bit, non-interlaced RGB or RGBA PNG's pixels as RGB, refusing one
// that isn't opaque.
export function decodePng(png: Buffer): {
  width: number
  height: number
  rgb: Buffer
} {
  if (!png.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG')
  let at = 8
  let header: Buffer | null = null
  const data: Buffer[] = []
  while (at < png.length) {
    const length = png.readUInt32BE(at)
    const type = png.toString('latin1', at + 4, at + 8)
    const body = png.subarray(at + 8, at + 8 + length)
    if (type === 'IHDR') header = body
    if (type === 'IDAT') data.push(body)
    at += 12 + length
  }
  if (header === null) throw new Error('no IHDR')
  const width = header.readUInt32BE(0)
  const height = header.readUInt32BE(4)
  const [depth, type, , , interlace] = header.subarray(8, 13)
  if (depth !== 8 || (type !== 2 && type !== 6) || interlace !== 0)
    throw new Error('only 8-bit RGB or RGBA PNGs without interlacing')
  const bpp = type === 6 ? 4 : 3
  const stride = width * bpp
  const raw = inflateSync(Buffer.concat(data))
  const pixels = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)] ?? 0
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    const row = y * stride
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? (pixels[row + i - bpp] ?? 0) : 0
      const b = y > 0 ? (pixels[row - stride + i] ?? 0) : 0
      const c = y > 0 && i >= bpp ? (pixels[row - stride + i - bpp] ?? 0) : 0
      pixels[row + i] = ((line[i] ?? 0) + predict(filter, a, b, c)) & 255
    }
  }
  if (bpp === 3) return { width, height, rgb: pixels }
  const rgb = Buffer.alloc(width * height * 3)
  for (let p = 0; p < width * height; p++) {
    if (pixels[p * 4 + 3] !== 255) throw new Error('not opaque')
    pixels.copy(rgb, p * 3, p * 4, p * 4 + 3)
  }
  return { width, height, rgb }
}

function predict(filter: number, a: number, b: number, c: number): number {
  if (filter === 0) return 0
  if (filter === 1) return a
  if (filter === 2) return b
  if (filter === 3) return (a + b) >> 1
  if (filter !== 4) throw new Error(`unknown PNG filter ${String(filter)}`)
  const pa = Math.abs(b - c)
  const pb = Math.abs(a - c)
  const pc = Math.abs(a + b - 2 * c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

function chunk(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(body.length, 0)
  head.write(type, 4, 'latin1')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0)
  return Buffer.concat([head, body, crc])
}

// RGB pixels as a PNG: each row with the filter that leaves the smallest
// differences, compressed at zlib's highest level. The same pixels always
// give the same bytes.
export function encodePng(width: number, height: number, rgb: Buffer): Buffer {
  const stride = width * 3
  const raw = Buffer.alloc((stride + 1) * height)
  const trial = Buffer.alloc(stride)
  for (let y = 0; y < height; y++) {
    const row = y * stride
    let bestCost = Infinity
    for (let filter = 0; filter <= 4; filter++) {
      let cost = 0
      for (let i = 0; i < stride; i++) {
        const a = i >= 3 ? (rgb[row + i - 3] ?? 0) : 0
        const b = y > 0 ? (rgb[row - stride + i] ?? 0) : 0
        const c = y > 0 && i >= 3 ? (rgb[row - stride + i - 3] ?? 0) : 0
        const v = ((rgb[row + i] ?? 0) - predict(filter, a, b, c)) & 255
        trial[i] = v
        cost += v < 128 ? v : 256 - v
      }
      if (cost < bestCost) {
        bestCost = cost
        raw[y * (stride + 1)] = filter
        trial.copy(raw, y * (stride + 1) + 1)
      }
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9, memLevel: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
