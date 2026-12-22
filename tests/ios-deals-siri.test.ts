import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, test } from 'vitest'
import { dealsAtStore, suggest, useCatalog } from '../ios/engine/entry.ts'
import { loadCatalog } from '../src/data/load.ts'
import {
  CHASE,
  deal,
  saved,
  TODAY,
  USBANK,
  WALLET,
} from './golden/deals-fixtures.ts'
import { ROOT } from './helpers.ts'

const swift = (name: string) =>
  readFileSync(path.join(ROOT, 'ios/earnrate/earnrate', name), 'utf8')
const intents = swift('Intents.swift')
const between = (source: string, from: string, to: string) => {
  const start = source.indexOf(from)
  expect(start, from).toBeGreaterThan(-1)
  return source.slice(start, source.indexOf(to, start))
}
const intent = between(intents, 'struct DealsAtStoreIntent', '\n}\n')

beforeAll(async () => {
  useCatalog(await loadCatalog())
})

describe('Any deals at a store', () => {
  test('answers without opening the app, and only on an unlocked phone', () => {
    expect(intent).toContain(
      'static let supportedModes: IntentModes = .background',
    )
    expect(intent).toContain(
      'IntentAuthenticationPolicy = .requiresAuthentication',
    )
    expect(intent).toContain('requestValueDialog: "Which store?"')
  })

  test('has two phrases with a store and one that asks which', () => {
    const shortcut = between(
      intents,
      'intent: DealsAtStoreIntent()',
      'shortTitle',
    )
    expect([...shortcut.matchAll(/"(.*)"/g)].map((m) => m[1])).toEqual([
      'Any deals at \\(\\.$store) in \\(.applicationName)',
      'Deals at \\(\\.$store) in \\(.applicationName)',
      'Any deals in \\(.applicationName)',
    ])
  })

  test('leaves every Which Card phrase as it was', () => {
    const shortcut = between(intents, 'intent: WhichCardIntent()', 'shortTitle')
    expect([...shortcut.matchAll(/"(.*)"/g)].map((m) => m[1])).toEqual([
      'Which card at \\(\\.$store) in \\(.applicationName)',
      'Which card for \\(\\.$store) in \\(.applicationName)',
      'Best card at \\(\\.$store) in \\(.applicationName)',
      'Best credit card at \\(\\.$store) in \\(.applicationName)',
      'Which credit card at \\(\\.$store) in \\(.applicationName)',
      "What's the best card at \\(\\.$store) in \\(.applicationName)",
      "What's the best credit card at \\(\\.$store) in \\(.applicationName)",
      'What card should I use at \\(\\.$store) in \\(.applicationName)',
      "What's the best credit card at \\(\\.$store) using \\(.applicationName)",
      'Which card at \\(\\.$store) using \\(.applicationName)',
      'Ask \\(.applicationName) which card to use at \\(\\.$store)',
      'Which card should I use in \\(.applicationName)',
      'Ask \\(.applicationName) which card to use',
    ])
  })

  test("says and shows the engine's words", () => {
    expect(intent).toContain('AppModel.shared.dealsAtStore(store.id)')
    expect(intent).toContain(
      '.result(value: deals.say, dialog: IntentDialog(stringLiteral: deals.say), view: DealsSnippet(deals: deals)',
    )
  })

  test('its picker offers stores, never a kind of purchase', () => {
    expect(intent).toContain('query: DealStoreQuery())')
    const query = between(intents, 'struct DealStoreQuery', '\n}\n')
    expect(query).toContain('found.filter { $0.kind != .place }')
    expect(query).toContain('suggestedStores(only: true)')
    expect(
      between(swift('AppModel.swift'), 'func suggestedStores(', '\n    }\n'),
    ).toContain('let named = only ? [] : (loaded?.quick ?? []) + recents')
    expect(
      suggest({ query: 'Groceries' }).suggestions.map((s) => s.kind),
    ).toEqual(['place'])
    expect(
      suggest({ query: 'Fern Bakery' }).suggestions.map((s) => [
        s.text,
        s.kind,
      ]),
    ).toEqual([['Fern Bakery', 'search']])
    expect(between(intents, 'struct WhichCardIntent', '\n}\n')).not.toContain(
      'DealStoreQuery',
    )
  })

  test("never keeps the store asked about, nor offers a saved deal's", () => {
    expect(intent).not.toContain('remember(')
    expect(intents).not.toContain('deals: true')
  })

  test('a store said or typed that earnrate has never heard of still finds its deal', () => {
    const deals = saved({ [CHASE]: [deal('Harbor Drug', '10% back')] })
    const known = suggest({ query: 'Harbor Drug' }).suggestions
    expect(known.map((s) => s.text)).toEqual(['Harbor Drug'])
    expect(intents).toContain(
      'return named ? found : found + [StoreEntity(id: asked)]',
    )
    expect(intents).toContain(
      'return known ? stores : stores + [StoreEntity(id: asked)]',
    )
    expect(
      dealsAtStore({
        query: 'Harbor Drug',
        deals,
        wallet: WALLET,
        today: TODAY,
      })?.say,
    ).toBe(
      'Yes, one. 10% back with Chase Freedom Unlimited. Add it in Chase first.',
    )
  })
})

describe('each spoken state', () => {
  const FILE = saved({
    [CHASE]: [
      deal('Harbor Drug', '10% back'),
      deal('Oak & Ember', '7% back', { added: true }),
    ],
    [USBANK]: [deal('Harbor Drug', 'Spend $25, earn $5 back')],
  })
  const ask = (query: string, deals: unknown = FILE, today = TODAY) =>
    dealsAtStore({ query, deals, wallet: WALLET, today })

  test('two, one added, none, none any more, and nothing saved yet', () => {
    expect(ask('Harbor Drug')?.say).toBe(
      'Yes, two. 10% back with Chase Freedom Unlimited, and $5 back on $25 with U.S. Bank Cash+. Add either one first.',
    )
    expect(ask('Oak & Ember')?.say).toMatch(/^Yes, one\. .* It's added\.$/)
    expect(ask('Fern Bakery')).toMatchObject({
      say: 'None saved for Fern Bakery. You last updated on Dec 21.',
      empty: { title: 'No deals saved', detail: 'Updated Dec 21' },
    })
    expect(ask('Oak & Ember', FILE, '2027-01-25')?.say).toMatch(
      /^None right now for Oak & Ember\. You had 7% back/,
    )
    expect(ask('Harbor Drug', null)?.say).toBe(
      'No deals saved yet. Add them from My wallet in earnrate.',
    )
  })

  test('an end only the bank can word is shown as it wrote it', () => {
    const deals = saved({
      [CHASE]: [
        deal('Fern Bakery', '5% back', { ends: 'While supplies last.' }),
      ],
    })
    expect(ask('Fern Bakery', deals)?.rows.map((r) => r.detail)).toEqual([
      'Not added · “While supplies last”',
    ])
  })

  test.each([
    'Royal Caribbean',
    'Royal Caribbean cruise',
    'Royal Caribbean onboard',
    'Shore excursions',
  ])('a cruise asked as %s has none, as on its answer', (query) => {
    const deals = saved({
      [CHASE]: [deal('Royal Caribbean', '10% back')],
      [USBANK]: [deal(query, '$50 back', { added: true })],
    })
    const said = ask(query, deals)
    expect(said?.say).toMatch(/^None saved for .*You last updated on Dec 21\.$/)
    expect(said).toMatchObject({ rows: [], empty: { title: 'No deals saved' } })
  })

  test('off, locked, damaged and failed are short, and never sound like none', () => {
    const words = between(
      intents,
      'extension DealsFailure: CustomLocalizedStringResourceConvertible',
      '\n}\n',
    )
    const said = Object.fromEntries<string>(
      [...words.matchAll(/case \.(\w+): "(.*)"/g)].map(
        (m): [string, string] => [m[1] ?? '', m[2] ?? ''],
      ),
    )
    expect(said).toEqual({
      off: "Deals isn't on.",
      locked: 'Unlock your iPhone to check your deals.',
      unreadable: "earnrate can't read your saved deals.",
      failed: "earnrate couldn't check your deals. Try again.",
    })
    for (const line of Object.values(said))
      expect(line).not.toMatch(/\bnone\b|\bno\b|apple/i)
    expect(intent).toContain('throw error as? DealsFailure ?? .failed')
    expect(ask('Harbor Drug', { format: 99 })).toBeNull()
  })

  test('comes from the app in that order: off, locked, then what the file says', () => {
    const model = between(
      swift('AppModel.swift'),
      'func dealsAtStore(',
      '\n    }\n',
    )
    const at = [
      'throw DealsFailure.off',
      'throw DealsFailure.locked',
      'if let failure = deals.state.failure { throw failure }',
      'raw("dealsAtStore"',
    ].map((part) => model.indexOf(part))
    expect(at).toEqual([...at].sort((a, b) => a - b))
    expect(at[0]).toBeGreaterThan(-1)
  })
})
