import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { easyWidget as rowsFor } from '../ios/engine/easy-widget.ts'
import {
  easyModeScreen as bridge,
  easyWallet,
  easyWidget,
  useCatalog,
  widgets,
} from '../ios/engine/entry.ts'
import { loadCatalog } from '../src/data/load.ts'
import { EVERYDAY_PURCHASES } from '../src/engine/cheat-sheet.ts'
import { easyChoice } from '../src/engine/easy-groups.ts'
import { easyProjection } from '../src/engine/easy-projection.ts'
import {
  categoryResolution,
  resolveMerchantById,
} from '../src/merchants/resolve.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { SCREENS } from '../scripts/ios-sim.ts'

const catalog = await loadCatalog()
const today = '2026-12-17'
const gold = 'amex-gold'
const doubleCash = 'citi-double-cash'
const wallet = { version: 1, cards: [{ id: gold }, { id: doubleCash }] }
const labels = [...EVERYDAY_PURCHASES.map((p) => p.label), 'Abroad']
const dining = {
  defaultId: doubleCash,
  exception: { cardId: gold, keys: ['category:dining'] },
}
const withFlights = {
  defaultId: doubleCash,
  exception: {
    cardId: gold,
    keys: ['category:dining', 'category:travel.flights'],
  },
}
const ids = (id: string) => ({ name: id, short: id, art: null })

describe('Easy mode beside a widget sheet', () => {
  useCatalog(catalog)

  test('puts each purchase on its rule’s card and nothing else', () => {
    const shown = rowsFor(catalog, dining, labels, '2026-12-31', ids)
    const card = new Map(shown.rows.map((r) => [r.label, r.name]))
    expect(card.get('Dining')).toBe(gold)
    expect(card.get('Groceries')).toBe(doubleCash)
    expect(card.get('Everything else')).toBe(doubleCash)
    expect(card.get('Flights & travel')).toBe(doubleCash)
    expect(card.has('Abroad')).toBe(false)
    expect(card.has('Costco')).toBe(false)
    expect(shown).toMatchObject({ version: 1, until: '2026-12-31' })
  })

  test('prompts on flights and travel when the rules split them', () => {
    const shown = rowsFor(catalog, withFlights, labels, '2026-12-31', ids)
    const card = new Map(shown.rows.map((r) => [r.label, r.name]))
    expect(card.has('Flights & travel')).toBe(false)
    expect(card.get('Hotels')).toBe(doubleCash)
  })

  test('prompts everywhere for rules the cards can’t follow', () => {
    for (const mapping of [
      { defaultId: 'not-a-card' },
      {
        defaultId: doubleCash,
        exception: { cardId: doubleCash, keys: ['category:dining'] },
      },
      {
        defaultId: doubleCash,
        exception: { cardId: gold, keys: ['merchant:costco'] },
      },
    ])
      expect(rowsFor(catalog, mapping, labels, today, ids).rows).toEqual([])
  })

  test('prompts everywhere for a default Easy mode refuses', () => {
    const gap = 'barclays-gap-encore-credit-card'
    const storeOnly = [
      { defaultId: gap },
      { defaultId: gap, exception: dining.exception },
    ]
    const held = { version: 1, cards: [{ id: gap }, { id: gold }] }
    for (const accepted of storeOnly) {
      expect(rowsFor(catalog, accepted, labels, today, ids).rows).toEqual([])
      expect(easyWidget({ accepted, labels, until: today })?.rows).toEqual([])
      expect(easyWallet({ wallet: held, accepted }).sheet).toBeNull()
      expect(bridge({ wallet: held, today, accepted })).toMatchObject({
        kind: 'unavailable',
        code: 'invalid-default',
      })
    }
  })

  test('refuses requests it can’t read', () => {
    for (const request of [
      {},
      { accepted: dining, labels, until: 'soon' },
      { accepted: { defaultId: '' }, labels, until: today },
      { accepted: dining, labels: 'Dining', until: today },
    ])
      expect(easyWidget(request)).toBeNull()
  })

  test('carries names and labels only, never ids, rates or spending', () => {
    const field = easyWidget({ accepted: dining, labels, until: today })
    const text = JSON.stringify(field)
    expect(text).not.toContain(gold)
    expect(text).not.toContain(doubleCash)
    expect(text).not.toMatch(/\d%|\dx\b|\$/)
    expect(Object.keys(field?.rows[0] ?? {}).sort()).toEqual([
      'art',
      'label',
      'name',
      'short',
    ])
  })

  test('leaves the widgets’ own sheets as they were', () => {
    const { sheets } = widgets({ wallet, today })
    expect(sheets).toHaveLength(2)
    for (const sheet of sheets) expect(sheet).not.toHaveProperty('easy')
  })

  test('agrees with the card Easy mode picks for each purchase', () => {
    const owner = WalletSchema.parse(wallet)
    const projection = easyProjection(catalog, owner, {
      start: today,
      lines: [],
    })
    for (const mapping of [dining, withFlights]) {
      const shown = rowsFor(catalog, mapping, labels, today, ids)
      for (const item of EVERYDAY_PURCHASES) {
        const row = shown.rows.find((r) => r.label === item.label)
        if (!row) continue
        const merchant =
          'merchant' in item
            ? resolveMerchantById(catalog, item.merchant, null)
            : categoryResolution(catalog, item.category, null)
        expect([item.label, row.name]).toEqual([
          item.label,
          easyChoice(mapping, projection, merchant),
        ])
      }
    }
  })
})

test('every Easy screen the smoke run opens is one the app routes', () => {
  const app = readFileSync(
    new URL('../ios/earnrate/earnrate/AppModel.swift', import.meta.url),
    'utf8',
  )
  const routed =
    /case ("[a-z]+"(?:, "[a-z]+")*):\n\s*Task \{\n\s*guard let result = try\? await easyModeScreen\(\)/.exec(
      app,
    )?.[1]
  if (!routed) throw new Error('No Easy screens in AppModel.swift')
  const details = [...routed.matchAll(/"([a-z]+)"/g)].map((m) => m[1])
  const opened = SCREENS.flatMap((s) =>
    s.open?.startsWith('easy:') ? [s.open.slice(5)] : [],
  )
  expect(
    opened.filter((d) => d !== 'spending' && !details.includes(d)),
  ).toEqual([])
  expect(opened).toEqual(expect.arrayContaining(['wallet', 'full']))
  expect(SCREENS.some((s) => s.open === 'widgets:easy')).toBe(true)
  expect(app).toContain('case "widgets" where screenshotDetail == "easy"')
})

test('the Easy widget fits fixed lines and the smoke fixture draws the inline prompt', () => {
  const swift = (file: string) =>
    readFileSync(new URL(`../ios/earnrate/${file}`, import.meta.url), 'utf8')
  const view = /struct EasyPurchaseView[\s\S]*?\n\}\n/.exec(
    swift('Shared/SheetViews.swift'),
  )?.[0]
  if (!view) throw new Error('No EasyPurchaseView in SheetViews.swift')
  const fits = [
    ...view.matchAll(
      /ViewThatFits\(in: \.horizontal\) \{\n([\s\S]*?)\n\s*\}\n/g,
    ),
  ]
  expect(fits.length).toBeGreaterThan(0)
  for (const [, children] of fits)
    expect(children).not.toMatch(/^\s*(if|ForEach|switch)\b/m)
  const inline =
    /case \.prompt\(let prompt\):[\s\S]*?ViewThatFits[^{]*\{\n([\s\S]*?)\n\s*\}\n/.exec(
      view,
    )?.[1]
  expect(inline?.trim().split('\n').at(-1)?.trim()).toBe('Text(prompt.short)')
  const mock = /struct EasyWidgetsMock[\s\S]*?\n\}\n/.exec(
    swift('earnrate/EarnrateApp.swift'),
  )?.[0]
  expect(mock).toMatch(
    /PurchaseView\(row: sheet\?\.row\(for: labels\[2\]\), easy: sheet\?\.easyPick\(for: labels\[2\], on: day\), family: \.accessoryInline\)/,
  )
})

test('with Easy mode on, the cheat sheet widget opens the full sheet', () => {
  const app = readFileSync(
    new URL('../ios/earnrate/earnrate/AppModel.swift', import.meta.url),
    'utf8',
  )
  const sheet = app.indexOf(
    'case .link(.sheet) where hasCards && easy.choice != nil',
  )
  expect(sheet).toBeGreaterThan(-1)
  expect(sheet).toBeLessThan(app.indexOf('case .link(.sheet), .link(.easy):'))
  expect(
    app.slice(sheet, app.indexOf('case .link(.sheet), .link(.easy):')),
  ).toContain('setWalletPath([.fullSheet])')
  expect(app).toContain(
    'case .link(.easy) where hasCards && easy.choice != nil',
  )
})
