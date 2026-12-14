import type { CheatSheet } from '../../src/engine/cheat-sheet.ts'
import {
  drawFooter,
  drawHeader,
  fit,
  FONT,
  newPicture,
  PAD,
  pngNow,
} from './picture.ts'
import {
  NO_CARD_OF_YOURS,
  SHEET_PICTURE_SITE,
  SHEET_PICTURE_TITLE,
  sheetPictureFooter,
  sheetPictureSubtitle,
  sheetPictureVia,
} from './sheet-picture-text.ts'

const W = 1080
const H = 1350

// A branded, shareable picture of a cheat sheet, in the page's light or dark
// colors, encoded at once so it can be shared inside the tap.
export function cheatSheetImage(
  sheet: CheatSheet,
  cardName: (cardId: string) => string,
  rate: (n: number, brandOnly?: { short: string }) => string,
  dark: boolean,
): Blob | null {
  const picture = newPicture(W, H, dark)
  if (!picture) return null
  const { ctx } = picture
  const { ink, muted, line, accent } = picture.colors

  drawHeader(picture, SHEET_PICTURE_TITLE, sheetPictureSubtitle(sheet.quarter))

  const top = 330
  const bottom = H - 190
  const rowH = Math.min(104, (bottom - top) / Math.max(sheet.rows.length, 1))
  sheet.rows.forEach((row, i) => {
    const y = top + i * rowH
    const mid = y + rowH / 2
    ctx.textBaseline = 'middle'
    ctx.fillStyle = muted
    ctx.font = `500 28px ${FONT}`
    ctx.fillText(fit(ctx, row.label, 280), PAD, mid)
    // A cost ("Costs 1.5%") is wider than a rate: the name gives way.
    const rateText =
      row.effectiveReturnPct === null
        ? null
        : rate(row.effectiveReturnPct, row.brandOnly)
    ctx.font = `700 40px ${FONT}`
    const nameRoom = Math.min(
      470,
      W -
        PAD -
        (PAD + 300) -
        24 -
        (rateText ? ctx.measureText(rateText).width : 0),
    )
    ctx.fillStyle = ink
    ctx.font = `650 34px ${FONT}`
    const name = row.cardId === null ? NO_CARD_OF_YOURS : cardName(row.cardId)
    // A rate that needs its travel site says which, under the card.
    const via = row.via === undefined ? null : sheetPictureVia(row.via)
    ctx.fillText(fit(ctx, name, nameRoom), PAD + 300, via ? mid - 16 : mid)
    if (via) {
      ctx.fillStyle = muted
      ctx.font = `500 24px ${FONT}`
      ctx.fillText(fit(ctx, via, nameRoom), PAD + 300, mid + 22)
    }
    if (rateText !== null) {
      ctx.fillStyle = accent
      ctx.font = `700 40px ${FONT}`
      ctx.textAlign = 'right'
      ctx.fillText(rateText, W - PAD, mid)
      ctx.textAlign = 'left'
    }
    if (i < sheet.rows.length - 1) {
      ctx.fillStyle = line
      ctx.fillRect(PAD, y + rowH - 1, W - PAD * 2, 2)
    }
  })

  drawFooter(picture, sheetPictureFooter(sheet.date), SHEET_PICTURE_SITE)
  return pngNow(picture.canvas)
}
