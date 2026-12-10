// Draws the six 1200x630 previews a short report link with a stored score
// shows (site/reports.ts `rankImage`), one per rank, with the site's own
// badge drawing (site/app/score-badge-picture.ts) in Chromium:
// node scripts/make-score-images.ts
import { readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import path from 'node:path'
import { chromium } from 'playwright'
import { RANKS } from '../site/app/score-badge.ts'
import { rankImage } from '../site/reports.ts'

const ROOT = path.join(import.meta.dirname, '..')
const PAPER = '#fbf9f6'
const ORIGIN = 'http://earnrate.local'
const BADGE_WIDTH = 600

const browser = await chromium.launch()
const page = await browser.newPage({
  viewport: { width: 1200, height: 630 },
  deviceScaleFactor: 1,
})
// The page loads the badge drawing as the site does, its types stripped.
await page.route(`${ORIGIN}/**`, async (route) => {
  const { pathname } = new URL(route.request().url())
  if (pathname === '/')
    return route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><body style="margin:0;background:${PAPER}"><canvas width="1200" height="630"></canvas></body>`,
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
// Run in the page, which has the DOM this script's types leave out.
const draw = (rank: string) => `(async () => {
  const { drawScoreBadge } = await import('/site/app/score-badge-picture.ts')
  const canvas = document.querySelector('canvas')
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = ${JSON.stringify(PAPER)}
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  const width = ${String(BADGE_WIDTH)}
  const height = (width * 89) / 140
  drawScoreBadge(ctx, ${JSON.stringify(rank)}, (canvas.width - width) / 2, (canvas.height - height) / 2, width)
})()`

for (const rank of RANKS) {
  await page.evaluate(draw(rank))
  const file = path.join(ROOT, 'site/public', rankImage(rank))
  await page.locator('canvas').screenshot({ path: file })
  console.log(path.relative(ROOT, file))
}
await browser.close()
