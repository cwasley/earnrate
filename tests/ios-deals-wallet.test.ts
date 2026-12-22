import { execFile } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { beforeAll, describe, expect, test } from 'vitest'
import { dealsScreen, useCatalog } from '../ios/engine/entry.ts'
import { loadCatalog } from '../src/data/load.ts'
import { NO_DEALS } from '../src/engine/deals.ts'
import {
  CHASE,
  deal,
  merged,
  share,
  TODAY,
  USBANK,
  WALLET,
} from './golden/deals-fixtures.ts'
import { ROOT } from './helpers.ts'
import { swiftc } from './ios-watch-swift.ts'

const run = promisify(execFile)
const APP = path.join(ROOT, 'ios/earnrate/earnrate')
const SHARED = path.join(ROOT, 'ios/earnrate/DealsShared')
const swift = (name: string) => readFileSync(path.join(APP, name), 'utf8')
const between = (source: string, start: string, end: string) => {
  const from = source.indexOf(start)
  expect(from, start).toBeGreaterThan(-1)
  const to = source.indexOf(end, from)
  expect(to, end).toBeGreaterThan(from)
  return source.slice(from, to)
}

const catalog = await loadCatalog()
beforeAll(() => {
  useCatalog(catalog)
})

const SAPPHIRE = 'chase-sapphire-preferred'
const chase = share('chase', [
  deal('Harbor Drug', '10% back'),
  deal('Oak & Ember', '7% back', { added: true }),
])
const usbank = share('usbank', [deal('Northside Pets', '10% back')])
const one = (day: string) => merged(NO_DEALS, chase, CHASE, day)
const both = (day: string, second = day) =>
  merged(one(day), usbank, USBANK, second)

describe.skipIf(!swiftc)("the update sheet's banks", () => {
  test('which are done, which is next and what each says', async () => {
    const screen = (deals: unknown, cards = WALLET.cards) => {
      const shown = dealsScreen({
        deals,
        wallet: { ...WALLET, cards },
        today: TODAY,
      })
      return {
        ...shown,
        banks: shown?.banks.filter((b) => b.bank !== 'amex'),
      }
    }
    const pair = [{ id: CHASE }, { id: SAPPHIRE }]
    const screens = {
      none: screen(NO_DEALS),
      chase: screen(one(TODAY)),
      both: screen(both(TODAY)),
      bothHidden: screen({
        ...both(TODAY),
        deals: both(TODAY).deals.map((d) => ({ ...d, hidden: true })),
      }),
      yesterday: screen(one('2026-12-20')),
      yesterdayBoth: screen(both('2026-12-20')),
      month: screen(both('2026-11-21')),
      twoCards: screen(NO_DEALS, pair),
      onlyChase: screen(NO_DEALS, [{ id: CHASE }]),
      onlyUSBank: screen(NO_DEALS, [{ id: USBANK }]),
      noBank: screen(NO_DEALS, [{ id: 'citi-double-cash' }]),
      monthChase: screen(one('2026-11-21')),
      oneOfTwo: screen(one(TODAY), pair),
      oneOfTwoBefore: screen(one('2026-11-21'), pair),
      bothOfTwo: screen(merged(one(TODAY), chase, SAPPHIRE), pair),
      bothOfTwoYesterday: screen(
        merged(one('2026-12-20'), chase, SAPPHIRE, '2026-12-20'),
        pair,
      ),
      // Chase in this round, U.S. Bank a month ago.
      chaseNow: screen(
        merged(
          merged(NO_DEALS, usbank, USBANK, '2026-11-21'),
          chase,
          CHASE,
          TODAY,
        ),
      ),
    }
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-deals-round-'))
    try {
      await writeFile(path.join(dir, 'screens.json'), JSON.stringify(screens))
      await writeFile(
        path.join(dir, 'main.swift'),
        readFileSync(
          path.join(ROOT, 'tests/fixtures/deals/round-checks.swift'),
          'utf8',
        ),
      )
      await run(
        'xcrun',
        [
          'swiftc',
          '-swift-version',
          '5',
          '-o',
          path.join(dir, 'checks'),
          ...readdirSync(SHARED)
            .filter((f) => f.endsWith('.swift'))
            .map((f) => path.join(SHARED, f)),
          ...[
            'DealsRound.swift',
            'DealsStore.swift',
            'PreviewFeatures.swift',
            'Models.swift',
            'WhoPaysModels.swift',
          ].map((f) => path.join(APP, f)),
          path.join(ROOT, 'ios/earnrate/Shared/CardDrawing.swift'),
          path.join(dir, 'main.swift'),
        ],
        { timeout: 180_000 },
      )
      const { stdout } = await run(
        path.join(dir, 'checks'),
        [path.join(dir, 'screens.json')],
        { timeout: 60_000 },
      )
      expect(stdout).toMatchInlineSnapshot(`
        "nothing: Add your deals
          next | Chase | Freedom Unlimited | - | chase-freedom-unlimited
          waiting | U.S. Bank | Cash+ | - | usbank-cash-plus
        chase: Add your deals
          done | Chase | Freedom Unlimited | 2 | chase-freedom-unlimited
          next | U.S. Bank | Cash+ | - | usbank-cash-plus
        chase, skipped to it again: Add your deals
          next | Chase | Freedom Unlimited | 2 | chase-freedom-unlimited
          waiting | U.S. Bank | Cash+ | - | usbank-cash-plus
        both, first time: Your deals
          done | Chase | Freedom Unlimited | 2 | chase-freedom-unlimited
          done | U.S. Bank | Cash+ | 1 | usbank-cash-plus
        both, opened again: Your deals
          done | Chase | Freedom Unlimited | Today | chase-freedom-unlimited
          done | U.S. Bank | Cash+ | Today | usbank-cash-plus
        yesterday, usbank to do: Add your deals
          done | Chase | Freedom Unlimited | 2 | chase-freedom-unlimited
          next | U.S. Bank | Cash+ | - | usbank-cash-plus
        yesterday, both: Update your deals
          next | Chase | Freedom Unlimited | Dec 20 | chase-freedom-unlimited
          waiting | U.S. Bank | Cash+ | Dec 20 | usbank-cash-plus
        month: Update your deals
          next | Chase | Freedom Unlimited | Nov 21 | chase-freedom-unlimited
          waiting | U.S. Bank | Cash+ | Nov 21 | usbank-cash-plus
        chase a month ago, a U.S. Bank card added since: Update your deals
          next | Chase | Freedom Unlimited | Nov 21 | chase-freedom-unlimited
          waiting | U.S. Bank | Cash+ | - | usbank-cash-plus
        month, chase missed: Update your deals
          next | Chase | Couldn't read it today | Nov 21 | chase-freedom-unlimited | failed
          waiting | U.S. Bank | Cash+ | Nov 21 | usbank-cash-plus
        month, chase missed before: Update your deals
          next | Chase | Couldn't read it last time | Nov 21 | chase-freedom-unlimited | failed
          waiting | U.S. Bank | Cash+ | Nov 21 | usbank-cash-plus
        missed after it was read: Your deals
          done | Chase | Freedom Unlimited | Today | chase-freedom-unlimited
          done | U.S. Bank | Cash+ | Today | usbank-cash-plus
        two cards: Add your deals
          next | Chase | 2 cards | - | chase-freedom-unlimited
        one of two: Add your deals
          next | Chase | Sapphire Preferred is left | 2 | chase-sapphire-preferred
        one of two, opened again: Update your deals
          next | Chase | Sapphire Preferred is left | Today | chase-sapphire-preferred
        one of two, a month ago: Update your deals
          next | Chase | 2 cards | Nov 21 | chase-freedom-unlimited
        both of two: Your deals
          done | Chase | 2 cards | Today | chase-freedom-unlimited
        first time, chase missed a day after it was read: Add your deals
          next | Chase | Couldn't read it today | 2 | chase-freedom-unlimited | failed
          waiting | U.S. Bank | Cash+ | - | usbank-cash-plus
        first time, chase missed the day it was read: Add your deals
          done | Chase | Freedom Unlimited | 2 | chase-freedom-unlimited
          next | U.S. Bank | Cash+ | - | usbank-cash-plus
        past midnight, chase read before it: Update your deals
          done | Chase | Freedom Unlimited | Dec 21 | chase-freedom-unlimited
          next | U.S. Bank | Cash+ | Nov 21 | usbank-cash-plus
        past midnight, chase missed after it: Update your deals
          next | Chase | Couldn't read it today | Dec 21 | chase-freedom-unlimited | failed
          done | U.S. Bank | Cash+ | Dec 21 | usbank-cash-plus
        one of two, the finished one missed: Update your deals
          next | Chase | Couldn't read it today | Today | chase-freedom-unlimited | failed
        one of two, the other missed: Update your deals
          next | Chase | Couldn't read it today | Today | chase-sapphire-preferred | failed
        both of two yesterday, one missed: Add your deals
          next | Chase | Couldn't read it today | 4 | chase-sapphire-preferred | failed
        unopened: -
        missing: -
        kept: -
        locked: -
        damaged: Your saved deals can't be opened.
        newer: Your deals were saved by a newer earnrate. Update the app to see them.
        failed: Your saved deals can't be opened right now. Try again later. | delete in Settings only
        both told: ["chase", "usbank"] ["chase-freedom-unlimited 2026-12-21 true", "usbank-cash-plus 2026-12-21 true"]
        bothHidden told: ["chase", "usbank"] ["chase-freedom-unlimited 2026-12-21 false", "usbank-cash-plus 2026-12-21 false"]
        none told: ["chase", "usbank"] ["chase-freedom-unlimited - false", "usbank-cash-plus - false"]
        offer at first: shown []
        offer with no card of a bank's: hidden []
        offer after Not now: hidden ["chase"]
        offer with a second Chase card: hidden ["chase"]
        offer with a U.S. Bank card: shown ["chase"]
        offer with it instead: shown ["chase"]
        offer after Not now again: hidden ["chase", "usbank"]
        offer with the first one gone: hidden ["chase", "usbank"]
        offer read back: hidden ["chase", "usbank"]
        offer for a bank supported since: shown ["chase"]
        mailto:support@earnrate.dev?subject=Couldn't read my Chase deals&body=Bank: Chase
        earnrate: 1.9 (90)
        Deals read: 3
        Page says: 112


        every row
        3 1
        3 1
        1 0
        "
      `)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 240_000)
})

describe('My wallet', () => {
  const wallet = swift('WalletTab.swift')

  test('has the deals right under the stack, and nothing there without a block', () => {
    const list = wallet.slice(wallet.indexOf('private var list: some View'))
    const stack = list.indexOf('WalletStack(')
    const block = list.indexOf('if let block = model.dealsBlock {')
    expect(stack).toBeGreaterThan(-1)
    expect(block).toBeGreaterThan(stack)
    expect(list.indexOf('PlanSection(plans:')).toBeGreaterThan(block)
    expect(wallet).not.toMatch(/\.add\b|DealsAsk|DealsNotNow/)
  })

  test('a file that cannot be used shows only with a card Deals is for', () => {
    expect(wallet).toContain(
      '} else if model.holdsDealsCard, let trouble = model.dealsTrouble {',
    )
    expect(swift('WalletSettingsSheet.swift')).toContain(
      'if let trouble = model.dealsTrouble {',
    )
  })

  test('Not now hides the first ask for the banks it was said for', () => {
    const block = between(
      swift('DealsView.swift'),
      'struct DealsBlockView: View',
      '\n}\n',
    )
    expect(block).toContain(
      'DealsNotNow { withAnimation { model.dismissDeals() } }',
    )
    const model = swift('AppModel.swift')
    expect(model).toContain(
      'if dealsHome.updated != nil { return .saved(dealsHome) }\n        return dealsOffer.shows(for: dealsHome.banks) ? .add : nil',
    )
    expect(model).toMatch(
      /dealsOffer\.refuse\(dealsHome\?\.banks \?\? \[\]\)\s*Self\.dealsDefaults\?\.set\(dealsOffer\.refused, forKey: Self\.dealsNotNowKey\)/,
    )
    expect(model).toContain(
      'DealsOffer(refused: AppModel.dealsDefaults?.stringArray(forKey: AppModel.dealsNotNowKey) ?? [])',
    )
  })
})

test('a deals file that cannot be used is never called empty, and can be deleted', () => {
  const trouble = between(
    swift('DealsRound.swift'),
    'var trouble: String?',
    '\n    }\n',
  )
  expect(trouble).not.toMatch(/"[^"]*\b(no|none|empty)\b[^"]*"/i)
  const row = between(
    swift('DealsView.swift'),
    'struct DealsTroubleRow',
    '\n}\n',
  )
  expect(row).toContain(
    'if model.deals.state.offersDelete(inSettings: inSettings) { DeleteDealsButton() }',
  )
  for (const file of [
    'WalletTab.swift',
    'DealsView.swift',
    'DealsUpdateSheet.swift',
  ])
    expect(swift(file), file).toContain('DealsTroubleRow(line: trouble)')
  expect(swift('WalletSettingsSheet.swift')).toContain(
    'DealsTroubleRow(line: trouble, inSettings: true)',
  )
})

test("a deal's store is kept nowhere but the deals file", () => {
  const view = swift('DealsView.swift')
  const opened = view.match(/Route\.answer\(.*?\)|\.append\(\.answer\(.*?\)\)/g)
  expect(opened).toEqual([
    'Route.answer(line.row.store, personal: true)',
    '.append(.answer(deal.store, personal: true))',
  ])
  expect(view).not.toMatch(/remember\(|UserDefaults|AppStorage/)

  // The answer it opens saves no search.
  expect(swift('AnswerScreen.swift')).not.toMatch(
    /model\.remember\(|UserDefaults\.|@AppStorage/,
  )
})

test('rows asked for before the chip or search changed are dropped', () => {
  const load = between(
    swift('DealsView.swift'),
    'private func load() async',
    '\n    }\n',
  )
  expect(load).toContain('let asked = key')
  expect(
    load.match(/guard !Task\.isCancelled, asked == key else \{ return \}/g),
  ).toHaveLength(2)
})

test('the whole Delete all deals row answers', () => {
  const row = between(
    swift('DealsView.swift'),
    'struct DealsTroubleRow',
    '\n}\n',
  )
  expect(row).toMatch(/DealsAsk\(.*\) \{ EmptyView\(\) \}/)
  expect(row).not.toMatch(/DeleteDealsButton\(\)\s*\./)
})

test('Delete all deals asks first', () => {
  const button = between(
    swift('DealsView.swift'),
    'struct DeleteDealsButton: View',
    '\n}\n',
  )
  expect(button).toMatch(
    /Button\(role: \.destructive\) \{\s*asking = true\s*\}/,
  )
  expect(button.match(/model\.deleteDeals\(\)/g)).toHaveLength(1)
  expect(button.indexOf('model.deleteDeals()')).toBeGreaterThan(
    button.indexOf('.confirmationDialog('),
  )
})

describe('the update sheet', () => {
  const sheet = swift('DealsUpdateSheet.swift')

  test('its button opens the bank and does nothing else', () => {
    expect(sheet).toMatch(/\{ BankPages\.open\(next\.bank\) \}/)
    expect(sheet.match(/BankPages\./g)).toHaveLength(1)
  })

  test("keeps the round's first day while it's open", () => {
    const page = between(sheet, 'private struct DealsRoundPage', '\n}\n')
    expect(page).toContain('@State private var since: String')
    expect(page).toContain('_since = State(initialValue: today)')
    expect(page).toMatch(/since: since, today: model\.dealsToday\)/)
  })

  test('has at most four steps, and the same two last for each bank', () => {
    const steps = between(sheet, 'private struct DealsSteps', '\n}\n')
    const [banks = '', last = ''] = steps.split('private func share(from')
    expect(last.match(/DealsStep\(number/g)).toHaveLength(2)
    const [chase = '', usbank = ''] = banks.split('case .usbank:')
    expect(chase).toContain('share(from: 2)')
    expect(usbank).toContain('share(from: 3)')
    expect(usbank.match(/DealsStep\(number/g)).toHaveLength(2)
  })

  test('says it is safe before the bank opens: all of it at first, then one line', () => {
    const page = between(sheet, 'private struct DealsRoundPage', '\n}\n')
    expect(page.match(/DealsPrivacy\(isFirst: (?:adding|false)\)/g)).toEqual([
      'DealsPrivacy(isFirst: adding)',
      'DealsPrivacy(isFirst: false)',
    ])
    const says = between(sheet, 'private struct DealsPrivacy', '\n}\n')
    const [first = '', always = ''] = says
      .slice(says.indexOf('if isFirst {'))
      .split(/\n {12}\}\n/)
    const lines = (part: string) =>
      [...part.matchAll(/line\("[\w.]+", "([^"]+)"\)/g)].map((m) => m[1])
    expect(lines(first)).toEqual([
      'You sign in with your bank. earnrate never sees your login.',
      "It only reads the page you share. It can't add deals or change anything.",
    ])
    expect(lines(always)).toEqual(['Your deals stay on this iPhone.'])
  })

  test('sends nothing itself: a report is an email the person sends', () => {
    expect(sheet).not.toMatch(/URLSession|URLRequest/)
    expect(between(sheet, 'private func report', '\n    }\n')).toContain(
      'DealsReport.email(row.name, unread, version: version)',
    )
  })
})

test('no Deals screen names a bank that is switched off', () => {
  for (const file of [
    'DealsView.swift',
    'DealsUpdateSheet.swift',
    'DealsRound.swift',
  ])
    expect(swift(file), file).not.toMatch(/amex|american express/i)
})
