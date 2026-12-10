import { FONT, pngNow } from './picture.ts'
import {
  FOIL,
  litDots,
  RANK_COLORS,
  rankNumber,
  type Rank,
} from './score-badge.ts'

const BOX_W = 140
const BOX_H = 89

// The badge without its shine, `width` wide (89/140 as tall), its top left
// at (x, y), for the canvas pictures.
export function drawScoreBadge(
  ctx: CanvasRenderingContext2D,
  rank: Rank,
  x: number,
  y: number,
  width: number,
) {
  const s = width / BOX_W
  const w = BOX_W * s
  const h = BOX_H * s
  const { bg, bg2, ink } = RANK_COLORS[rank]
  const foil = rank === '10x'
  ctx.save()
  ctx.translate(x, y)

  const angle = (140 * Math.PI) / 180
  const dx = Math.sin(angle)
  const dy = -Math.cos(angle)
  const half = (Math.abs(w * dx) + Math.abs(h * dy)) / 2
  const fill = ctx.createLinearGradient(
    w / 2 - dx * half,
    h / 2 - dy * half,
    w / 2 + dx * half,
    h / 2 + dy * half,
  )
  fill.addColorStop(0, bg)
  fill.addColorStop(1, bg2)
  ctx.save()
  ctx.shadowColor = 'rgba(0,0,0,0.28)'
  ctx.shadowBlur = 12 * s
  ctx.shadowOffsetY = 5 * s
  ctx.beginPath()
  ctx.roundRect(0, 0, w, h, 13 * s)
  ctx.fillStyle = fill
  ctx.fill()
  ctx.restore()

  ctx.save()
  ctx.beginPath()
  ctx.roundRect(0, 0, w, h, 13 * s)
  ctx.clip()
  if (foil) {
    ctx.globalAlpha = 0.09
    ctx.globalCompositeOperation = 'screen'
    ctx.fillStyle = foilGradient(ctx, 0, w)
    ctx.fillRect(0, 0, w, h)
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
  }
  ctx.fillStyle = 'rgba(255,255,255,0.25)'
  ctx.fillRect(0, 0, w, 1 * s)
  ctx.restore()

  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'
  ctx.font = `650 ${String(12 * s)}px ${FONT}`
  const brandWidth = ctx.measureText('earnrate').width
  ctx.fillStyle = foil ? foilGradient(ctx, 13 * s, brandWidth) : ink
  ctx.fillText('earnrate', 13 * s, 23 * s)

  const dot = 5 * s
  const gap = 3 * s
  const first = w - 12 * s - (dot * 6 + gap * 5)
  const lit = litDots(rank)
  ctx.fillStyle = ink
  for (let i = 0; i < 6; i++) {
    ctx.globalAlpha = i < lit ? 1 : 0.22
    ctx.beginPath()
    ctx.arc(
      first + i * (dot + gap) + dot / 2,
      14 * s + dot / 2,
      dot / 2,
      0,
      Math.PI * 2,
    )
    ctx.fill()
  }
  ctx.globalAlpha = 1

  const number = rankNumber(rank)
  const big = 40 * s
  const small = big * 0.62
  const spaced = 'letterSpacing' in ctx
  if (spaced) ctx.letterSpacing = `${String(-0.04 * big)}px`
  ctx.font = `800 ${String(big)}px ${FONT}`
  const numberWidth = ctx.measureText(number).width
  if (spaced) ctx.letterSpacing = '0px'
  ctx.font = `800 ${String(small)}px ${FONT}`
  const xWidth = ctx.measureText('x').width
  const left = 13 * s
  const gapX = 0.04 * small
  const baseline = 74 * s
  ctx.fillStyle = foil
    ? foilGradient(ctx, left, numberWidth + gapX + xWidth)
    : ink
  if (spaced) ctx.letterSpacing = `${String(-0.04 * big)}px`
  ctx.font = `800 ${String(big)}px ${FONT}`
  ctx.fillText(number, left, baseline)
  if (spaced) ctx.letterSpacing = '0px'
  ctx.font = `800 ${String(small)}px ${FONT}`
  ctx.fillText('x', left + numberWidth + gapX, baseline)
  ctx.restore()
}

function foilGradient(
  ctx: CanvasRenderingContext2D,
  left: number,
  width: number,
) {
  const g = ctx.createLinearGradient(left, 0, left + width, 0)
  FOIL.forEach((color, i) => {
    g.addColorStop(i / (FOIL.length - 1), color)
  })
  return g
}

export const BADGE_FILE_NAME = 'earnrate-score.png'

// The badge alone, three times its size on a clear background with room for
// its shadow: what the share sheet shows beside a report link. Drawn and
// encoded at once, so it can be made inside the tap that shares it.
export function scoreBadgeFile(rank: Rank): File | null {
  const width = BOX_W * 3
  const pad = 20 * 3
  const canvas = document.createElement('canvas')
  canvas.width = width + pad * 2
  canvas.height = Math.round((width * BOX_H) / BOX_W) + pad * 2
  const ctx = canvas.getContext('2d')
  if (ctx === null) return null
  drawScoreBadge(ctx, rank, pad, pad, width)
  return new File([pngNow(canvas)], BADGE_FILE_NAME, { type: 'image/png' })
}
