import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import { scorePictureName, useCatalog } from '../ios/engine/entry.ts'
import { loadCatalog } from '../src/data/load.ts'
import { ROOT } from './helpers.ts'

const SWIFT = path.join(ROOT, 'ios/earnrate/earnrate')

const swift = (file: string) => readFile(path.join(SWIFT, file), 'utf8')

test('the score picture reads no spending, point values, credit answers or amounts', async () => {
  const share = await swift('ScoreShare.swift')
  expect(share).not.toMatch(/spending|valuations?|credits?\b|amounts?\b/i)
  const read = new Set(
    [...share.matchAll(/(?<![\w-])score\.(\w+)/g)].map((m) => m[1] ?? ''),
  )
  expect([...read].sort()).toEqual(['outOf', 'rank', 'score', 'share'])
})

test('both switches exist and start on', async () => {
  const share = await swift('ScoreShare.swift')
  expect(share).toContain('@State private var showCards = true')
  expect(share).toContain('@State private var showScore = true')
  expect(share).toContain('Toggle(score.share.cardsSwitch, isOn: $showCards)')
  expect(share).toContain('Toggle(score.share.scoreSwitch, isOn: $showScore)')
})

test('the shared link never carries the score; the picture does', async () => {
  const share = await swift('ScoreShare.swift')
  expect(share).toContain('let link = score.share.url')
  expect(share).not.toContain('"#"')
})

test('past what fits, the share sheet scrolls and keeps Share above the home indicator', async () => {
  const share = await swift('ScoreShare.swift')
  expect(share).toMatch(
    /ViewThatFits\(in: \.vertical\) \{\s*column\(withButton: true\)[\s\S]*?ScrollView \{\s*column\(withButton: false\)\s*\}\s*\.safeAreaBar\(edge: \.bottom\) \{\s*shareButton/,
  )
  expect(share).toMatch(
    /private func column\(withButton: Bool\) -> some View \{\s*VStack\(spacing: 20\) \{\s*preview\s*switches\s*if withButton \{ shareButton \}/,
  )
})

test('the share button and picture keep the signatures other screens call', async () => {
  const share = await swift('ScoreShare.swift')
  expect(share).toContain('struct ScoreShareButton: View')
  expect(share).toContain('init(score: WalletScore) {')
  expect(share).toContain('struct ScorePicture: View')
  expect(share).toContain(
    'init(score: WalletScore, showCards: Bool, showScore: Bool) {',
  )
})

test('the score and the cheat sheet share through the same system sheet', async () => {
  const share = await swift('ScoreShare.swift')
  const sheet = await swift('SheetPicture.swift')
  expect(share).toContain('PictureShare.present(')
  expect(sheet).toContain(
    'PictureShare.present(picture, title: sheet.share.title) { sharing = false }',
  )
  expect(sheet.match(/UIActivityViewController\(/g)).toHaveLength(1)
})

test('Messages gets the link alone, under a preview built on the phone; the picture goes where pictures are kept', async () => {
  const share = await swift('ScoreShare.swift')
  expect(share).toContain('static let chosen = ScoreShareForm.link')
  const form = share.slice(
    share.indexOf('case .link:'),
    share.indexOf('case .pictureAndLink:'),
  )
  expect(form).toContain(
    'let takers = PictureShare.keepers.union([.copyToPasteboard, .airDrop])',
  )
  expect(form).toContain('item.only = takers')
  expect(form).toContain('item.describes = false')
  expect(form).toContain(
    'return [ScoreLinkItem(link: link, preview: preview, skips: takers), item]',
  )
  expect(share).toContain('if let type, skips.contains(type) { return nil }')
  expect(share).toContain(
    'let title = shown ? score.share.title : score.share.untitled',
  )
  expect(share).toContain('metadata.title = title')
  expect(share).not.toMatch(
    /LPMetadataProvider|URLSession|startFetchingMetadata/,
  )
  const sheet = await swift('SheetPicture.swift')
  for (const kept of [
    '.saveToCameraRoll',
    '.assignToContact',
    '.print',
    'SaveToFiles',
  ])
    expect(sheet).toContain(kept)
  expect(sheet).toContain('return type.map(only.contains) == true ? url : nil')
})

test('Save Image shows in the share sheet, with add-only Photos access', async () => {
  const project = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate.xcodeproj/project.xcproj'),
    'utf8',
  )
  const add = [
    ...project.matchAll(
      /"INFOPLIST_KEY_NSPhotoLibraryAddUsageDescription": "([^"]*)"/g,
    ),
  ].map((m) => m[1])
  expect(add).toEqual([
    'earnrate saves a picture to Photos only when you choose Save Image.',
  ])
  const plists = await Promise.all(
    ['earnrate-Info.plist', 'earnrateWidgets-Info.plist'].map((file) =>
      readFile(path.join(ROOT, 'ios/earnrate', file), 'utf8'),
    ),
  )
  for (const text of [project, ...plists])
    expect(text).not.toMatch(/NSPhotoLibraryUsageDescription/)
  const app = await readdir(SWIFT, { recursive: true })
  for (const file of app.filter((name) => name.endsWith('.swift')))
    expect(await swift(file)).not.toMatch(/import Photos|PHPhotoLibrary/)
})

// SF Pro Semibold's advances at 6.51 pt (the list's 9.3 pt at its 0.7
// minimum scale), in thousandths of the size, for characters 32 to 126,
// measured with CoreText. Small sizes are tracked wider, so this errs wide.
const ADVANCE = [
  303, 376, 572, 693, 693, 1032, 769, 366, 448, 448, 516, 693, 366, 516, 366,
  360, 701, 531, 665, 690, 708, 683, 703, 628, 710, 703, 366, 366, 693, 693,
  693, 577, 960, 748, 717, 769, 776, 649, 625, 792, 805, 336, 615, 727, 622,
  931, 795, 818, 696, 818, 716, 698, 687, 788, 740, 1031, 748, 725, 707, 448,
  360, 448, 693, 648, 537, 612, 674, 614, 674, 627, 428, 669, 653, 309, 309,
  617, 316, 946, 648, 646, 670, 670, 452, 587, 431, 648, 604, 857, 597, 614,
  593, 448, 321, 448, 693,
]
const WIDEST = Math.max(...ADVANCE)
const ems = (text: string) => {
  let sum = 0
  for (let i = 0; i < text.length; i++)
    sum += ADVANCE[text.charCodeAt(i) - 32] ?? WIDEST
  return sum / 1000
}

test("every card's picture name fits the two-column list on one line", async () => {
  const share = await swift('ScoreShare.swift')
  for (const line of [
    'static let size = CGSize(width: 360, height: 450)',
    'private let pad: CGFloat = 24',
    'let room: CGFloat = numbered ? 150 : 170',
    'let height = min(30, room / CGFloat(rows))',
    'let art = (height * 0.74 * 86 / 54).rounded()',
    'let font = min(9.3, max(6.5, height * 0.34))',
    'let column = (Self.size.width - pad * 2 - 14) / 2',
    'HStack(spacing: 8) {',
  ])
    expect(share).toContain(line)
  expect(share).toMatch(/\.lineLimit\(1\)\s+\.minimumScaleFactor\(0\.7\)/)
  const catalog = await loadCatalog()
  useCatalog(catalog)
  const column = (360 - 24 * 2 - 14) / 2
  // Points of text room per point of type, in the tightest list.
  let tightest = Infinity
  for (let count = 4; count <= catalog.cards.length; count++)
    for (const room of [150, 170]) {
      const height = Math.min(30, room / Math.ceil(count / 2))
      const art = Math.round((height * 0.74 * 86) / 54)
      const font = Math.min(9.3, Math.max(6.5, height * 0.34)) * 0.7
      tightest = Math.min(tightest, (column - art - 8) / font)
    }
  const tooWide = catalog.cards
    .map((card) => scorePictureName(card.id))
    .filter((name) => ems(name) > tightest)
  expect(tooWide).toEqual([])
  expect(scorePictureName('bank-of-america-customized-cash-rewards')).toBe(
    'BofA Customized Cash',
  )
})

test("the shared pictures follow the app's light or dark mode in the site's colors", async () => {
  const sheet = await swift('SheetPicture.swift')
  const share = await swift('ScoreShare.swift')
  const site = await readFile(path.join(ROOT, 'site/app/picture.ts'), 'utf8')
  const palette = (source: string, name: string): Record<string, string> =>
    Object.fromEntries(
      [
        ...(
          source.slice(source.indexOf(name)).split(/\n\s*\}|\n\s*\)/)[0] ?? ''
        ).matchAll(/(\w+): (?:Color\(hex: )?'?"?(#[0-9a-f]{6})/g),
      ].map((m) => [m[1] ?? '', m[2] ?? '']),
    )
  for (const [swiftName, siteName] of [
    ['static let light', 'export const LIGHT'],
    ['static let dark', 'export const DARK'],
  ] as const) {
    const app = palette(sheet, swiftName)
    const web = palette(site, siteName)
    for (const key of ['paper', 'ink', 'muted', 'line', 'accent'])
      expect(app[key], `${swiftName} ${key}`).toBe(web[key] ?? 'missing')
  }
  expect(palette(sheet, 'static let dark')['wash']).toBe('#201a16')
  for (const source of [sheet, share])
    expect(source).toContain(
      '.environment(\\.colorScheme, dark ? .dark : .light)',
    )
  expect(sheet).toContain('SheetPicture.png(sheet, dark: scheme == .dark)')
  expect(share).toContain(
    'private var choice: Choice { Choice(cards: showCards, score: showScore && score.score != nil, dark: scheme == .dark) }',
  )
  expect(share).toContain('ScoreBadge.image(rank: rank.id, dark: dark)')
})
