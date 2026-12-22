import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const SWIFT = path.join(ROOT, 'ios/earnrate/earnrate')

async function sources(): Promise<[string, string[]][]> {
  const files = (await readdir(SWIFT)).filter((f) => f.endsWith('.swift'))
  return Promise.all(
    files.map(async (f): Promise<[string, string[]]> => [
      f,
      (await readFile(path.join(SWIFT, f), 'utf8')).split('\n'),
    ]),
  )
}

const ICON = /systemImage:|titleAndIcon|symbol: "|\} icon: \{/

test('a small row with the row arrow has no icon at its left', async () => {
  const found: string[] = []
  for (const [file, lines] of await sources())
    lines.forEach((line, i) => {
      if (!line.includes('RowChevron()') || file === 'Components.swift') return
      const before = lines.slice(Math.max(0, i - 7), i)
      // Next card's "Compare two cards" is one of that screen's main choices.
      if (before.some((l) => l.includes('next.compare.title'))) return
      if (before.some((l) => ICON.test(l)))
        found.push(`${file}:${String(i + 1)}`)
    })
  expect(found).toEqual([])
})

test('named features share the approved badge and symbols', async () => {
  const components = await readFile(
    path.join(SWIFT, 'Components.swift'),
    'utf8',
  )
  const symbols = {
    tripPlanner: 'airplane',
    easyMode: 'rectangle.on.rectangle',
    whoPays: 'person.2',
    dayOne: 'sun.horizon',
    nextCard: 'sparkles',
    bestSetups: 'square.grid.2x2',
    cardForHere: 'location',
    storeAlerts: 'bell.badge',
    bills: 'calendar',
    phoneProtection: 'iphone',
    rentalCarCoverage: 'car',
    cruise: 'ferry',
    bigPurchase: 'cart.badge.plus',
    compare: 'arrow.left.arrow.right',
    mySpending: 'chart.bar',
    whatChanged: 'clock',
  }
  for (const [feature, symbol] of Object.entries(symbols))
    expect(components).toContain(`case ${feature} = "${symbol}"`)

  const badge = components.slice(
    components.indexOf('struct FeatureBadge: View'),
    components.indexOf('struct BrandDots: View'),
  )
  expect(badge).toContain('.font(.system(size: 16, weight: .semibold))')
  expect(badge).toContain('.frame(width: 28, height: 28)')
  expect(badge).toContain('Color.accentColor.opacity(0.12)')
  expect(badge).toContain('.accessibilityHidden(true)')

  const entries = {
    EarnrateApp: ['FeatureIdentity.nextCard.rawValue'],
    WalletTab: [
      '.whoPays',
      '.tripPlanner',
      '.phoneProtection',
      '.rentalCarCoverage',
      '.bills',
      'FeatureBadge(feature: .whatChanged)',
    ],
    EasyModeView: ['FeatureBadge(feature: .mySpending)'],
    EasySheetView: ['FeatureBadge(feature: .easyMode)'],
    NextCardTab: [
      'feature: .bigPurchase',
      'feature: .bestSetups',
      'feature: .compare',
      '.tripPlanner',
      '.phoneProtection',
      '.rentalCarCoverage',
    ],
    StoreTab: ['FeatureBadge(feature: .cardForHere)'],
    WalletSettingsSheet: ['FeatureBadge(feature: .mySpending)'],
    NudgeViews: ['FeatureBadge(feature: .storeAlerts)'],
    CardPageView: [
      'FeatureBadge(feature: .dayOne)',
      'FeatureBadge(feature: .compare)',
    ],
    TripDates: ['FeatureBadge(feature: .cruise)'],
    TripViews: ['.phoneProtection', '.rentalCarCoverage'],
    AnswerScreen: ['FeatureBadge(feature: .bills)'],
  }
  for (const [file, badges] of Object.entries(entries)) {
    const source = await readFile(path.join(SWIFT, `${file}.swift`), 'utf8')
    for (const badge of badges) expect(source, file).toContain(badge)
  }
})

test('no filled button has a badge beside it', async () => {
  const invite = await readFile(
    path.join(SWIFT, 'DayOneInvitation.swift'),
    'utf8',
  )
  expect(invite).not.toMatch(/Feature(Badge|Identity|ActionStyle)/)
  expect(invite).toContain('.buttonStyle(AccentButtonStyle())')
  for (const [file, lines] of await sources())
    expect(lines.join('\n'), file).not.toContain('FeatureActionStyle')
})

test('ordinary rows keep their arrow and no leading symbol', async () => {
  const found: string[] = []
  for (const [file, lines] of await sources())
    lines.forEach((line, i) => {
      if (!/RowLink(To)?\(/.test(line) || line.includes('struct ')) return
      if (lines.slice(i, i + 6).some((l) => ICON.test(l))) found.push(file)
    })
  expect(found).toEqual([])
})

test('the fold-out rows in answers and card pages have no icon at their left', async () => {
  const answer = await readFile(path.join(SWIFT, 'AnswerScreen.swift'), 'utf8')
  const components = await readFile(
    path.join(SWIFT, 'Components.swift'),
    'utf8',
  )
  const body = (source: string, name: string) => {
    const start = source.indexOf(`struct ${name}: View`)
    return source.slice(start, source.indexOf('\n}\n', start))
  }
  for (const part of [
    body(answer, 'ProtectionDisclosure'),
    body(answer, 'SiteCreditDisclosure'),
    body(components, 'AssumesDisclosure'),
  ])
    expect(part).not.toMatch(ICON)
})

test("a card page's credit tiles fill a row they don't share and are sized at their column's width", async () => {
  const page = await readFile(path.join(SWIFT, 'CardPageView.swift'), 'utf8')
  const grid = page.slice(
    page.indexOf('struct CreditGrid<'),
    page.indexOf('private struct CreditTile: View'),
  )
  expect(grid).toMatch(/min\(3, items\.count, /)
  expect(page).not.toMatch(/CreditGrid\(items: credits,[^{]*columns:/)
  expect(grid).toContain('tile($0).frame(width: cell)')
  expect(grid).toContain('Color.clear.frame(width: cell)')
  expect(page).toMatch(/CreditGrid\(items: credits,/)
})

test("the score's credits step keeps two columns where they fit, so a card's lone credit takes half the row", async () => {
  const page = await readFile(path.join(SWIFT, 'CardPageView.swift'), 'utf8')
  const grid = page.slice(
    page.indexOf('struct CreditGrid<'),
    page.indexOf('private struct CreditTile: View'),
  )
  expect(grid).toContain('var columns = 1')
  expect(grid).toContain(
    'var n = max(1, min(3, items.count, fit), min(columns, fit))',
  )
  const step = await readFile(
    path.join(SWIFT, 'ScoreCreditsView.swift'),
    'utf8',
  )
  expect(step).toMatch(
    /CreditGrid\(items: tiles, [^{]*, columns: 2\) \{ tile in/,
  )
})

test('"Credits you use" in the fee section reuses card settings\' tiles and taps on the card page\'s grid, with no icon in its row', async () => {
  const settings = await readFile(
    path.join(SWIFT, 'CardSettingsView.swift'),
    'utf8',
  )
  const start = settings.indexOf('struct CreditUseDisclosure: View')
  const fold = settings.slice(start, settings.indexOf('\n}\n', start))
  expect(fold).toContain('let tiles = taps.shown(marks.tiles)')
  expect(fold).toContain('CreditGrid(items: tiles')
  expect(fold).toContain('CreditMarkTile(tile: tile')
  expect(fold).toContain('taps.tap(tile)')
  expect(fold).toContain('model.edit(id, edit)')
  expect(fold.slice(fold.indexOf('} label: {'))).not.toMatch(ICON)
  const section = settings.slice(
    settings.indexOf('private struct CreditsSection'),
    settings.indexOf('struct CreditMarkTaps'),
  )
  expect(section).toContain('taps.tap(tile)')
  expect(section).toContain('CreditMarkTile(tile: tile')
})

test('a card page has no Keep or replace: the fee reminder opens its fee section', async () => {
  const page = await readFile(path.join(SWIFT, 'CardPageView.swift'), 'utf8')
  expect(page).not.toMatch(/[Kk]eepOrReplace|keepAnswer/)
  const app = await readFile(path.join(SWIFT, 'EarnrateApp.swift'), 'utf8')
  expect(app).toContain(
    'case .keep(let id): CardPageView(id: id, feeFirst: true)',
  )
})

test('plans, situations and the cruise toggle hide badges at accessibility sizes', async () => {
  for (const [file, row] of [
    ['WalletTab', 'PlanRow'],
    ['NextCardTab', 'SituationRow'],
    ['TripDates', 'TripDatesSheet'],
  ] as const) {
    const source = await readFile(path.join(SWIFT, `${file}.swift`), 'utf8')
    const body = source.split(`struct ${row}: View {`)[1]?.split('\n}')[0]
    expect(body, row).toMatch(
      /if !size\.isAccessibilitySize \{\s*FeatureBadge\(feature: (?:feature|\.cruise)\)/,
    )
  }
})
