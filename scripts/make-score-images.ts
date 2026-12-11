// Draws the pictures a short report link with a stored score previews as
// (site/reports.ts `scoreImage`): the earnrate score picture without cards,
// for every score from 0 to 100 in light and in dark, with the site's own
// drawing (site/app/score-picture.ts) in Chromium, into site-dist/og/score/.
// `yarn site:build` runs it, so every deploy has them; it fails when it
// can't make them all. They're kept in node_modules/.cache/ under a hash of
// the drawing's files and redrawn only when one changes. Built on the Mac,
// their type is the iPhone's. CHROMIUM_PATH picks another Chromium.
// The six rank pictures in site/public/og/ (`rankImage`) are no longer
// drawn: previews other apps made before still point at them.
import {
  copyFile,
  mkdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import path from 'node:path'
import { SCORE_IMAGE_SIZE } from '../site/reports.ts'
import {
  decodePng,
  encodePng,
  SCORE_IMAGES,
  scoreImagesKey,
  type ScoreImage,
} from './score-images.ts'

const ROOT = path.join(import.meta.dirname, '..')
const OUT = process.env.EARNRATE_PAGES_OUT ?? path.join(ROOT, 'site-dist')
const ORIGIN = 'http://earnrate.local'

const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  )

async function draw(images: readonly ScoreImage[], dir: string) {
  const { chromium } = await import('playwright')
  const executablePath = process.env.CHROMIUM_PATH
  const browser = await chromium.launch(
    executablePath ? { executablePath } : {},
  )
  try {
    const page = await browser.newPage()
    // The page loads the drawing as the site does, its types stripped.
    await page.route(`${ORIGIN}/**`, async (route) => {
      const { pathname } = new URL(route.request().url())
      if (pathname === '/')
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><body style="margin:0"></body>',
        })
      const file = path.join(ROOT, pathname)
      if (!file.startsWith(ROOT) || !file.endsWith('.ts'))
        return route.fulfill({ status: 404 })
      const source = await readFile(file, 'utf8')
      return route.fulfill({
        contentType: 'text/javascript',
        body: stripTypeScriptTypes(source),
      })
    })
    await page.goto(`${ORIGIN}/`)
    for (const image of images) {
      // Run in the page, which has the DOM this script's types leave out.
      // The canvas's own PNG, so the file is the drawing's exact pixels.
      const url = await page.evaluate<string>(`(async () => {
        const { drawScorePicture } = await import('/site/app/score-picture.ts')
        const { rankOfScore } = await import('/site/app/score-badge.ts')
        const canvas = drawScorePicture({
          rank: rankOfScore(${String(image.score)}),
          score: ${String(image.score)},
          cards: [],
          dark: ${String(image.dark)},
        })
        return canvas.toDataURL('image/png')
      })()`)
      const { width, height, rgb } = decodePng(
        Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'),
      )
      const target = path.join(dir, image.file)
      await mkdir(path.dirname(target), { recursive: true })
      await writeFile(target, encodePng(width, height, rgb))
    }
  } finally {
    await browser.close()
  }
}

const cache = path.join(
  ROOT,
  'node_modules/.cache/earnrate-score-images',
  await scoreImagesKey(),
)
const cached = (
  await Promise.all(SCORE_IMAGES.map((i) => exists(path.join(cache, i.file))))
).every(Boolean)
if (!cached) {
  const fresh = `${cache}.${String(process.pid)}`
  await rm(fresh, { recursive: true, force: true })
  await draw(SCORE_IMAGES, fresh)
  await rm(cache, { recursive: true, force: true })
  await rename(fresh, cache)
}

let bytes = 0
for (const image of SCORE_IMAGES) {
  const target = path.join(OUT, image.file)
  await mkdir(path.dirname(target), { recursive: true })
  await copyFile(path.join(cache, image.file), target)
  const png = await readFile(target)
  const { width, height } = SCORE_IMAGE_SIZE
  if (png.readUInt32BE(16) !== width || png.readUInt32BE(20) !== height)
    throw new Error(`${image.file} isn't ${String(width)}x${String(height)}`)
  bytes += png.length
}
console.log(
  `${String(SCORE_IMAGES.length)} score pictures (${(bytes / 1e6).toFixed(1)} MB, ${cached ? 'cached' : 'drawn'})`,
)
