import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import { scorePictureName as appName, useCatalog } from '../ios/engine/entry.ts'
import { loadCatalog } from '../src/data/load.ts'
import { OUT_OF_100, scoreShareTitle } from '../src/engine/wallet-score.ts'
import { cardText } from '../src/format/card-text.ts'
import {
  SCORE_PICTURE as S,
  SCORE_PICTURE_PALETTES,
  SCORE_PICTURE_WORDS,
  scorePictureName,
  scorePictureTitle,
} from '../src/format/score-picture.ts'
import { ROOT } from './helpers.ts'

const SWIFT = path.join(ROOT, 'ios/earnrate/earnrate')
const swift = (file: string) => readFile(path.join(SWIFT, file), 'utf8')

const WEIGHT: Record<number, string> = {
  500: '.medium',
  600: '.semibold',
  700: '.bold',
}
const font = (size: number, weight: number) =>
  `.font(.system(size: ${String(size)}, weight: ${WEIGHT[weight] ?? '?'}))`

// The ScorePicture struct alone, so a number elsewhere in the file can't
// stand in for its own.
async function scorePicture() {
  const share = await swift('ScoreShare.swift')
  const from = share.indexOf('struct ScorePicture: View {')
  expect(from).toBeGreaterThan(-1)
  return share.slice(from)
}

const between = (source: string, start: string, end: string) => {
  const from = source.indexOf(start)
  expect(from, start).toBeGreaterThan(-1)
  const to = source.indexOf(end, from + start.length)
  expect(to, end).toBeGreaterThan(-1)
  return source.slice(from, to)
}

test("the picture's size, scale and margins are the iPhone's", async () => {
  const picture = await scorePicture()
  for (const line of [
    `static let size = CGSize(width: ${String(S.width)}, height: ${String(S.height)})`,
    `private let pad: CGFloat = ${String(S.pad)}`,
    `private let badgeWidth: CGFloat = ${String(S.badgeWidth)}`,
    `renderer.scale = ${String(S.scale)}`,
    'LinearGradient(colors: [wash, paper], startPoint: .top, endPoint: .center)',
  ])
    expect(picture).toContain(line)
  const badge = await swift('ScoreBadge.swift')
  expect(badge).toContain(
    `var width: CGFloat { ${String(S.badgeBox.width)} * scale }`,
  )
  expect(badge).toContain(
    `var height: CGFloat { ${String(S.badgeBox.height)} * scale }`,
  )
  expect(picture).toContain('ScoreBadge.image(rank: rank.id, dark: dark)')
})

test('the parts come in the same order, at the same sizes and spacing', async () => {
  const body = between(
    await scorePicture(),
    'var body: some View {',
    'private var cardList',
  )
  const parts = [
    `Spacer(minLength: ${String(S.topSpace)})`,
    `.frame(width: badgeWidth)`,
    'Text(numbered ? score.share.title : score.share.untitled)',
    font(S.title.size, S.title.weight),
    `.minimumScaleFactor(${String(S.title.minScale)})`,
    `.padding(.top, ${String(S.title.top)})`,
    'Text(score.outOf)',
    font(S.outOf.size, S.outOf.weight),
    '.foregroundStyle(muted)',
    `.padding(.top, ${String(S.outOf.top)})`,
    'cardList',
    `.padding(.top, ${String(S.cardsTop)})`,
    `Spacer(minLength: ${String(S.bottomSpace)})`,
    `Rectangle().fill(line).frame(height: ${String(S.hairline)})`,
    'Text(score.share.footer)',
    font(S.footer.size, S.footer.weight),
    '.foregroundStyle(accent)',
    `.padding(.top, ${String(S.footer.top)})`,
    `.padding(.bottom, ${String(S.footer.bottom)})`,
  ]
  let at = 0
  for (const part of parts) {
    const found = body.indexOf(part, at)
    expect(found, part).toBeGreaterThan(-1)
    at = found + part.length
  }
})

test('cards: up to three side by side, more in two columns that shrink as the list grows', async () => {
  const list = between(
    await scorePicture(),
    'private var cardList',
    'static func words',
  )
  const { row, columns } = S
  const sideBySide = between(
    list,
    `if cards.count <= ${String(row.most)} {`,
    '} else {',
  )
  for (const line of [
    `HStack(alignment: .top, spacing: ${String(row.spacing)})`,
    `VStack(spacing: ${String(row.gap)})`,
    `CardArtView(art: card.art, width: ${String(row.art)}, scales: false)`,
    font(row.name.size, row.name.weight),
    '.multilineTextAlignment(.center)',
    `.lineLimit(${String(row.name.lines)})`,
    `.minimumScaleFactor(${String(row.name.minScale)})`,
    `.frame(width: ${String(row.width)})`,
  ])
    expect(sideBySide).toContain(line)
  const twoColumns = list.slice(list.indexOf('} else {'))
  for (const line of [
    'let rows = (cards.count + 1) / 2',
    `let room: CGFloat = numbered ? ${String(columns.room.numbered)} : ${String(columns.room.unnumbered)}`,
    `let height = min(${String(columns.rowHeight)}, room / CGFloat(rows))`,
    `let art = (height * ${String(columns.artShare)} * 86 / 54).rounded()`,
    `let font = min(${String(columns.name.most)}, max(${String(columns.name.least)}, height * ${String(columns.name.share)}))`,
    `let column = (Self.size.width - pad * 2 - ${String(columns.spacing)}) / 2`,
    `HStack(spacing: ${String(columns.spacing)})`,
    `HStack(spacing: ${String(columns.gap)})`,
    'CardArtView(art: card.art, width: art, scales: false)',
    `.font(.system(size: font, weight: ${WEIGHT[columns.name.weight] ?? '?'}))`,
    '.frame(width: column, height: height, alignment: .leading)',
  ])
    expect(twoColumns).toContain(line)
  expect(twoColumns).toMatch(
    new RegExp(
      `\\.lineLimit\\(1\\)\\s+\\.minimumScaleFactor\\(${String(columns.name.minScale)}\\)`,
    ),
  )
  const art = await readFile(path.join(SWIFT, 'CardArtView.swift'), 'utf8')
  expect(art).toContain('.frame(width: w, height: (w * 54 / 86).rounded())')
})

test('both palettes, wash included, are the iPhone picture colors', async () => {
  const sheet = await swift('SheetPicture.swift')
  for (const mode of ['light', 'dark'] as const) {
    const block = between(sheet, `static let ${mode} = PicturePalette(`, ')\n')
    const app = Object.fromEntries(
      [...block.matchAll(/(\w+): Color\(hex: "(#[0-9a-f]{6})"/g)].map((m) => [
        m[1] ?? '',
        m[2] ?? '',
      ]),
    )
    expect(app, mode).toEqual(SCORE_PICTURE_PALETTES[mode])
  }
  const picture = await scorePicture()
  for (const key of Object.keys(SCORE_PICTURE_PALETTES.light))
    expect(picture).toContain(`private var ${key}: Color { colors.${key} }`)
  expect(picture).toContain(
    'private var colors: PicturePalette { dark ? .dark : .light }',
  )
})

test('the title, "out of 100" and the footer are the words the app draws', async () => {
  expect(scorePictureTitle(41)).toBe(scoreShareTitle(41))
  expect(scorePictureTitle(null)).toBe(SCORE_PICTURE_WORDS.untitled)
  expect(SCORE_PICTURE_WORDS.outOf).toBe(OUT_OF_100)
  const entry = await readFile(path.join(ROOT, 'ios/engine/entry.ts'), 'utf8')
  const words = between(entry, 'const SCORE_WORDS = {', '} as const')
  expect(words).toContain(`untitled: '${SCORE_PICTURE_WORDS.untitled}',`)
  expect(words).toContain(`footer: '${SCORE_PICTURE_WORDS.footer}',`)
  const share = between(entry, 'const share = (score: number) => ({', '})\n')
  for (const line of [
    'title: scoreShareTitle(score),',
    'untitled: SCORE_WORDS.untitled,',
    'footer: SCORE_WORDS.footer,',
    'name: scorePictureName(id),',
  ])
    expect(share).toContain(line)
  expect(entry).toContain('outOf: OUT_OF_100,')
})

test("every card's name in the picture is the one the app gives it", async () => {
  const catalog = await loadCatalog()
  useCatalog(catalog)
  const { cards, shortName } = cardText(catalog)
  for (const card of catalog.cards)
    expect(scorePictureName(cards.get(card.id), shortName(card.id))).toBe(
      appName(card.id),
    )
})
