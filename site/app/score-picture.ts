// The earnrate score picture on a canvas, as the iPhone app draws it: every
// size, color and word comes from src/format/score-picture.ts. Synchronous,
// so a tap can draw and share it while it's fresh.
import {
  ASCENT,
  cardListLayout,
  fitText,
  lineHeight,
  pictureLayout,
  SCORE_PICTURE as S,
  SCORE_PICTURE_PALETTES,
  SCORE_PICTURE_WORDS,
  scorePictureTitle,
  type Fitted,
  type Measure,
} from '../../src/format/score-picture.ts'
import { drawCardArt, FONT } from './picture.ts'
import { drawScoreBadge } from './score-badge-picture.ts'
import type { Rank } from './score-badge.ts'

export type ScorePictureCard = { name: string; color: string }

export type ScorePictureInput = {
  rank: Rank | null
  // Null draws "My earnrate rank" with no number.
  score: number | null
  cards: ScorePictureCard[]
  dark: boolean
}

// Dark enough to need an edge on a dark background, as on the iPhone.
const DARKEST: readonly Rank[] = ['5x', '10x']

export function drawScorePicture(
  { rank, score, cards, dark }: ScorePictureInput,
  canvas: HTMLCanvasElement = document.createElement('canvas'),
): HTMLCanvasElement | null {
  canvas.width = S.width * S.scale
  canvas.height = S.height * S.scale
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.scale(S.scale, S.scale)
  const colors = dark
    ? SCORE_PICTURE_PALETTES.dark
    : SCORE_PICTURE_PALETTES.light
  const measure =
    (weight: number): Measure =>
    (text, size) => {
      ctx.font = `${String(weight)} ${String(size)}px ${FONT}`
      return ctx.measureText(text).width
    }
  const text = (
    fitted: Fitted,
    weight: number,
    x: number,
    top: number,
    lineSize: number,
  ) => {
    ctx.font = `${String(weight)} ${String(fitted.size)}px ${FONT}`
    const line = lineHeight(fitted.size)
    const first = top + (lineHeight(lineSize) - line) / 2
    fitted.lines.forEach((l, i) => {
      ctx.fillText(l, x, first + i * line + ASCENT * fitted.size)
    })
  }

  ctx.fillStyle = colors.paper
  ctx.fillRect(0, 0, S.width, S.height)
  const wash = ctx.createLinearGradient(0, 0, 0, S.height / 2)
  wash.addColorStop(0, colors.wash)
  wash.addColorStop(1, colors.paper)
  ctx.fillStyle = wash
  ctx.fillRect(0, 0, S.width, S.height / 2)

  const inner = S.width - S.pad * 2
  const numbered = score !== null
  const list =
    cards.length === 0 ? null : cardListLayout(cards.length, numbered)
  const names =
    list === null
      ? []
      : cards.map((c) =>
          list.kind === 'row'
            ? fitText(
                measure(S.row.name.weight),
                c.name,
                list.width,
                list.font,
                S.row.name.minScale,
                S.row.name.lines,
              )
            : fitText(
                measure(S.columns.name.weight),
                c.name,
                list.column - list.art - list.gap,
                list.font,
                S.columns.name.minScale,
              ),
        )
  const cardsHeight =
    list === null
      ? null
      : list.kind === 'row'
        ? list.artHeight +
          list.gap +
          Math.max(...names.map((n) => n.lines.length * lineHeight(n.size)))
        : list.rows * list.rowHeight
  const at = pictureLayout({ badge: rank !== null, numbered, cardsHeight })

  if (rank !== null && at.badge)
    drawScoreBadge(ctx, rank, at.badge.x, at.badge.y, at.badge.width, {
      shadow: false,
      outline: dark && DARKEST.includes(rank),
    })

  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'center'
  ctx.fillStyle = colors.ink
  text(
    fitText(
      measure(S.title.weight),
      scorePictureTitle(score),
      inner,
      S.title.size,
      S.title.minScale,
    ),
    S.title.weight,
    S.width / 2,
    at.title,
    S.title.size,
  )
  if (at.outOf !== null) {
    ctx.fillStyle = colors.muted
    text(
      { size: S.outOf.size, lines: [SCORE_PICTURE_WORDS.outOf] },
      S.outOf.weight,
      S.width / 2,
      at.outOf,
      S.outOf.size,
    )
  }

  if (list !== null && at.cards !== null) {
    const top = at.cards
    ctx.fillStyle = colors.ink
    if (list.kind === 'row') {
      const span = cards.length * list.width + (cards.length - 1) * list.spacing
      const left = (S.width - span) / 2
      cards.forEach((card, i) => {
        const x = left + i * (list.width + list.spacing)
        drawCardArt(
          ctx,
          x + (list.width - list.art) / 2,
          top,
          list.art,
          card.color,
        )
        ctx.fillStyle = colors.ink
        ctx.textAlign = 'center'
        const name = names[i]
        if (name)
          text(
            name,
            S.row.name.weight,
            x + list.width / 2,
            top + list.artHeight + list.gap,
            name.size,
          )
      })
    } else {
      cards.forEach((card, i) => {
        const x = S.pad + (i % 2) * (list.column + list.spacing)
        const rowTop = top + Math.floor(i / 2) * list.rowHeight
        drawCardArt(
          ctx,
          x,
          rowTop + (list.rowHeight - list.artHeight) / 2,
          list.art,
          card.color,
        )
        ctx.fillStyle = colors.ink
        ctx.textAlign = 'left'
        const name = names[i]
        if (name)
          text(
            name,
            S.columns.name.weight,
            x + list.art + list.gap,
            rowTop + (list.rowHeight - lineHeight(name.size)) / 2,
            name.size,
          )
      })
    }
  }

  ctx.fillStyle = colors.line
  ctx.fillRect(S.pad, at.hairline, inner, S.hairline)
  ctx.fillStyle = colors.accent
  ctx.textAlign = 'center'
  text(
    { size: S.footer.size, lines: [SCORE_PICTURE_WORDS.footer] },
    S.footer.weight,
    S.width / 2,
    at.footer,
    S.footer.size,
  )
  ctx.textAlign = 'left'
  return canvas
}
