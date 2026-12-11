// The earnrate score picture, as the iPhone app draws it (`ScorePicture` in
// ios/earnrate/earnrate/ScoreShare.swift, its colors `PicturePalette` in
// SheetPicture.swift): what earnrate saves or shares of a score, from any
// surface. Sizes are in the iPhone's points; the file is SCALE times that.
// tests/score-picture-parity.test.ts fails when the iPhone's code and these
// numbers part. Pure: no DOM, Node or engine imports, so the site, a build
// script and tests can all read it.

export const SCORE_PICTURE = {
  width: 360,
  height: 450,
  scale: 3,
  pad: 24,
  badgeWidth: 196,
  // The rank badge's own box (ScoreBadge's regular size).
  badgeBox: { width: 140, height: 89 },
  topSpace: 28,
  bottomSpace: 16,
  title: { size: 24, weight: 700, top: 20, minScale: 0.6 },
  outOf: { size: 13, weight: 500, top: 4 },
  cardsTop: 24,
  hairline: 0.67,
  footer: { size: 12, weight: 700, top: 12, bottom: 20 },
  // Up to three cards side by side: each its card over its name.
  row: {
    most: 3,
    spacing: 14,
    width: 96,
    art: 84,
    gap: 6,
    name: { size: 9.3, weight: 600, lines: 2, minScale: 0.8 },
  },
  // Four or more in two columns: each row its card beside its name, rows
  // shorter as the list grows so the footer keeps its place.
  columns: {
    spacing: 14,
    gap: 8,
    room: { numbered: 150, unnumbered: 170 },
    rowHeight: 30,
    artShare: 0.74,
    name: { weight: 600, most: 9.3, least: 6.5, share: 0.34, minScale: 0.7 },
  },
} as const

export type ScorePalette = {
  paper: string
  // The top of the background, fading to paper by the middle.
  wash: string
  ink: string
  muted: string
  line: string
  accent: string
}

export const SCORE_PICTURE_PALETTES: {
  light: ScorePalette
  dark: ScorePalette
} = {
  light: {
    paper: '#ffffff',
    wash: '#fbf3ed',
    ink: '#1d1b19',
    muted: '#625d58',
    line: '#e8e1d9',
    accent: '#9a5020',
  },
  dark: {
    paper: '#1c1a18',
    wash: '#201a16',
    ink: '#eeebe6',
    muted: '#a8a29c',
    line: '#2e2a27',
    accent: '#e8a877',
  },
}

export const SCORE_PICTURE_WORDS = {
  untitled: 'My earnrate rank',
  outOf: 'out of 100',
  footer: 'earnrate.dev/rate',
} as const

export const SCORE_PICTURE_FILE = 'earnrate-score.png'

export const scorePictureTitle = (score: number | null) =>
  score === null
    ? SCORE_PICTURE_WORDS.untitled
    : `My earnrate score: ${String(score)}`

// A card's name in the picture, whose columns are narrow: the data's short
// name where it has one ("BofA Customized Cash").
export const scorePictureName = (
  card: { short_name?: string | undefined } | undefined,
  shortName: string,
) => card?.short_name ?? shortName

// San Francisco's line height and ascent, as shares of the type size: a
// Text's frame on the iPhone is a line tall, its baseline an ascent down.
export const LINE_HEIGHT = 1.1934
export const ASCENT = 0.9521

export const lineHeight = (size: number) => size * LINE_HEIGHT

// A card drawing `width` wide is this tall (CardArtView).
export const artHeight = (width: number) => Math.round((width * 54) / 86)

export type CardListLayout =
  | {
      kind: 'row'
      art: number
      artHeight: number
      font: number
      width: number
      spacing: number
      gap: number
    }
  | {
      kind: 'columns'
      rows: number
      rowHeight: number
      art: number
      artHeight: number
      font: number
      column: number
      spacing: number
      gap: number
    }

// How `count` cards are laid out: side by side up to three, else two
// columns whose rows, type and cards shrink as the list grows.
export function cardListLayout(
  count: number,
  numbered: boolean,
): CardListLayout {
  const { row, columns, width, pad } = SCORE_PICTURE
  if (count <= row.most)
    return {
      kind: 'row',
      art: row.art,
      artHeight: artHeight(row.art),
      font: row.name.size,
      width: row.width,
      spacing: row.spacing,
      gap: row.gap,
    }
  const rows = Math.ceil(count / 2)
  const room = numbered ? columns.room.numbered : columns.room.unnumbered
  const rowHeight = Math.min(columns.rowHeight, room / rows)
  const art = Math.round((rowHeight * columns.artShare * 86) / 54)
  const font = Math.min(
    columns.name.most,
    Math.max(columns.name.least, rowHeight * columns.name.share),
  )
  return {
    kind: 'columns',
    rows,
    rowHeight,
    art,
    artHeight: artHeight(art),
    font,
    column: (width - pad * 2 - columns.spacing) / 2,
    spacing: columns.spacing,
    gap: columns.gap,
  }
}

// Text measured at a type size, for fitting names and the title.
export type Measure = (text: string, size: number) => number

export type Fitted = { size: number; lines: string[] }

// Text in at most `lines` lines `width` wide, broken between words: at
// `size` if it fits, else as small as `minScale` of it, else at that size
// with the last line cut short with an ellipsis.
export function fitText(
  measure: Measure,
  text: string,
  width: number,
  size: number,
  minScale: number,
  lines = 1,
): Fitted {
  const fits = (s: number) => {
    const wrapped = wrapWords(measure, text, width, s)
    return wrapped.length <= lines &&
      wrapped.every((l) => measure(l, s) <= width)
      ? wrapped
      : null
  }
  const least = size * minScale
  for (let s = size; s > least; s -= size * 0.01) {
    const wrapped = fits(s)
    if (wrapped) return { size: s, lines: wrapped }
  }
  const wrapped = fits(least)
  if (wrapped) return { size: least, lines: wrapped }
  const all = wrapWords(measure, text, width, least)
  const kept = all.slice(0, lines - 1)
  const rest = all.slice(lines - 1).join(' ')
  return {
    size: least,
    lines: [...kept, cutShort(measure, rest, width, least)],
  }
}

function wrapWords(
  measure: Measure,
  text: string,
  width: number,
  size: number,
): string[] {
  const out: string[] = []
  let line = ''
  for (const word of text.split(' ')) {
    const next = line === '' ? word : `${line} ${word}`
    if (line !== '' && measure(next, size) > width) {
      out.push(line)
      line = word
    } else line = next
  }
  return [...out, line]
}

function cutShort(
  measure: Measure,
  text: string,
  width: number,
  size: number,
): string {
  if (measure(text, size) <= width) return text
  let out = text
  while (out.length > 1 && measure(`${out}…`, size) > width)
    out = out.slice(0, -1)
  return `${out.trimEnd()}…`
}

export type PictureLayout = {
  badge: { x: number; y: number; width: number; height: number } | null
  title: number // the top of each line
  outOf: number | null
  cards: number | null
  hairline: number
  footer: number
}

// Where each part goes, top to bottom, in points. The badge takes what the
// rest leaves it, up to its full size, as the iPhone's scaled-to-fit image
// does, and the space above and below the middle shares what's left over.
export function pictureLayout({
  badge,
  numbered,
  cardsHeight,
}: {
  badge: boolean
  numbered: boolean
  cardsHeight: number | null
}): PictureLayout {
  const s = SCORE_PICTURE
  const fixed =
    s.title.top +
    lineHeight(s.title.size) +
    (numbered ? s.outOf.top + lineHeight(s.outOf.size) : 0) +
    (cardsHeight === null ? 0 : s.cardsTop + cardsHeight) +
    s.hairline +
    s.footer.top +
    lineHeight(s.footer.size) +
    s.footer.bottom
  const full = (s.badgeWidth * s.badgeBox.height) / s.badgeBox.width
  const badgeHeight = badge
    ? Math.max(0, Math.min(full, s.height - fixed - s.topSpace - s.bottomSpace))
    : 0
  const free = s.height - fixed - badgeHeight
  const top = Math.max(s.topSpace, free / 2)
  let y = top
  const badgeWidth = (badgeHeight * s.badgeBox.width) / s.badgeBox.height
  const placed = badge
    ? {
        x: (s.width - badgeWidth) / 2,
        y,
        width: badgeWidth,
        height: badgeHeight,
      }
    : null
  y += badgeHeight + s.title.top
  const title = y
  y += lineHeight(s.title.size)
  let outOf: number | null = null
  if (numbered) {
    outOf = y + s.outOf.top
    y = outOf + lineHeight(s.outOf.size)
  }
  const cards = cardsHeight === null ? null : y + s.cardsTop
  const footer = s.height - s.footer.bottom - lineHeight(s.footer.size)
  const hairline = footer - s.footer.top - s.hairline
  return { badge: placed, title, outOf, cards, hairline, footer }
}
