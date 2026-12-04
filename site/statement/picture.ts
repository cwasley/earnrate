import {
  drawBarRow,
  drawFooter,
  drawHeader,
  fit,
  FONT,
  newPicture,
  PAD,
  sizeToFit,
  wrap,
} from '../app/picture.ts'
import type { PictureText } from './picture-text.ts'
import type { YearPictureText } from './year-picture-text.ts'

export const SIZE = 1080
export const FILE_NAME = 'earnrate-statement-check.png'

export const YEAR_WIDTH = 1080
export const YEAR_HEIGHT = 1350
export const YEAR_FILE_NAME = 'earnrate-year-in-rewards.png'

export type DrawOptions = { scale?: number; canvas?: HTMLCanvasElement }

// The picture, drawn at `scale` (1 for the saved file, smaller for the
// preview) into `canvas` when given.
export function drawPicture(
  text: PictureText,
  dark: boolean,
  options: DrawOptions = {},
): HTMLCanvasElement | null {
  const picture = newPicture(SIZE, SIZE, dark, options)
  if (!picture) return null
  const { ctx, width, colors } = picture
  drawHeader(picture, text.title, text.subtitle)

  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = colors.accent
  sizeToFit(ctx, text.figure, width - PAD * 2, 700, 132)
  ctx.fillText(text.figure, PAD, 440)
  ctx.fillStyle = colors.muted
  ctx.font = `400 34px ${FONT}`
  ctx.fillText(fit(ctx, text.caption, width - PAD * 2), PAD, 500)
  let y = 590
  if (text.pace !== null) {
    ctx.fillStyle = colors.ink
    ctx.font = `600 36px ${FONT}`
    ctx.fillText(fit(ctx, text.pace, width - PAD * 2), PAD, 560)
    y = 660
  }
  const max = Math.max(...text.rows.map((r) => r.value))
  for (const row of text.rows) {
    drawBarRow(picture, row, max, y)
    y += 116
  }

  drawFooter(picture, text.notes, text.link)
  return picture.canvas
}

// The year card, 4:5 for phones: what was earned, the totals as bars, and a
// column a month with its letter under it.
export function drawYearPicture(
  text: YearPictureText,
  dark: boolean,
  options: DrawOptions = {},
): HTMLCanvasElement | null {
  const picture = newPicture(YEAR_WIDTH, YEAR_HEIGHT, dark, options)
  if (!picture) return null
  const { ctx, width, height, colors } = picture
  const inner = width - PAD * 2
  drawHeader(picture, text.title, text.subtitle)

  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = colors.accent
  sizeToFit(ctx, text.figure, inner, 700, 132)
  ctx.fillText(text.figure, PAD, 410)
  ctx.fillStyle = colors.muted
  ctx.font = `400 34px ${FONT}`
  ctx.fillText(fit(ctx, text.caption, inner), PAD, 466)
  ctx.fillStyle = colors.ink
  ctx.font = `600 36px ${FONT}`
  ctx.fillText(fit(ctx, text.gap, inner), PAD, 522)

  let y = 604
  const max = Math.max(...text.rows.map((r) => r.value))
  for (const row of text.rows) {
    drawBarRow(picture, row, max, y)
    y += 100
  }

  // The chart fills what the rows and the footer's notes leave.
  ctx.font = `400 26px ${FONT}`
  const noteLines = text.notes.flatMap((n) => wrap(ctx, n, inner)).length
  const notesTop = height - 112 - 36 * (noteLines - 1) - 30
  const titleY = y + 12
  const labelY = notesTop - 44
  const barBottom = labelY - 40
  const barTop = titleY + 28
  ctx.fillStyle = colors.muted
  ctx.font = `500 30px ${FONT}`
  ctx.fillText('Earned by month', PAD, titleY)
  const tallest = Math.max(0, ...text.months.map((m) => m.value))
  const column = inner / Math.max(1, text.months.length)
  const barWidth = column * 0.62
  ctx.fillStyle = colors.line
  ctx.fillRect(PAD, barBottom, inner, 2)
  ctx.textAlign = 'center'
  text.months.forEach((m, i) => {
    const x = PAD + column * i + (column - barWidth) / 2
    const h =
      tallest > 0 && m.value > 0
        ? Math.max(6, ((barBottom - barTop) * m.value) / tallest)
        : 0
    if (h > 0) {
      ctx.fillStyle = colors.accent
      ctx.beginPath()
      ctx.roundRect(x, barBottom - h, barWidth, h, [6, 6, 0, 0])
      ctx.fill()
    }
    ctx.fillStyle = colors.muted
    ctx.font = `500 26px ${FONT}`
    ctx.fillText(m.label, PAD + column * i + column / 2, labelY)
  })
  ctx.textAlign = 'left'

  drawFooter(picture, text.notes, text.link)
  return picture.canvas
}
