import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { catalogCheatSheet, cheatSheet } from '../src/engine/cheat-sheet.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../src/engine/explore.ts'
import { compareOffers } from '../src/engine/offers.ts'
import { recommend } from '../src/engine/recommend.ts'
import { currencyName } from '../src/engine/text.ts'
import { EMPTY_WALLET } from '../src/engine/transient.ts'
import type { Purchase } from '../src/engine/types.ts'
import {
  rankedOffers,
  worthAfterFee,
  worthText,
} from '../src/engine/welcome-offers.ts'
import { formatCheatSheet } from '../src/format/cheat-sheet.ts'
import { formatExploration } from '../src/format/explore.ts'
import { formatOffers } from '../src/format/offers.ts'
import { formatRecommendation } from '../src/format/recommendation.ts'
import { resolvePlace, withCallerCategory } from '../src/merchants/resolve.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { WalletSchema, type Wallet } from '../src/schema/wallet.ts'
import {
  scan,
  sweptCards,
  SWEEP_TIMEOUT,
  unexplained,
  unused,
  type Allowed,
  type Finding,
} from './no-minus-helpers.ts'

const TODAY = '2026-12-06'
const ALLOWED: Allowed[] = []

let catalog: Catalog
const found: Finding[] = []
const alone = (id: string): Wallet => WalletSchema.parse({ cards: [{ id }] })

beforeAll(async () => {
  catalog = await loadCatalog()
})

const check = (from: number) => {
  expect(unexplained(found.slice(from), ALLOWED)).toEqual([])
}

// The CLI's answers, and the MCP tools' text and structured output, which
// come from the same engine and formatters.
describe('no CLI or MCP answer shows a negative figure', () => {
  test(
    'every category, at home and abroad, from every card alone and from every card',
    () => {
      const from = found.length
      let answers = 0
      for (const cat of catalog.categories) {
        const merchant = withCallerCategory(
          resolvePlace(catalog, cat.name, null),
          cat.id,
          catalog,
        )
        for (const [country, amount] of [
          ['US', 100],
          ['US', null],
          ['FR', 100],
        ] as const) {
          const purchase: Purchase = {
            merchant: cat.name,
            amount,
            channel: null,
            date: TODAY,
            country,
          }
          const where = `${cat.id} ${country} ${String(amount)}`
          const every = exploreCards(
            catalog,
            { ...purchase, category: null, payment: null },
            {
              filters: ALL_PERSONAL_CARDS,
              memberships: [],
              valuations: {},
              travelSites: true,
            },
            merchant,
          )
          scan(`best ${where}`, formatExploration(every, catalog, true), found)
          scan(`best_cards_for ${where}`, every, found)
          answers++
          for (const card of sweptCards(catalog.cards)) {
            const rec = recommend(catalog, alone(card.id), purchase, merchant, {
              today: TODAY,
              travelSites: true,
            })
            scan(
              `${card.id} at ${where}`,
              formatRecommendation(rec, purchase, catalog, { all: true }),
              found,
            )
            scan(`best_card_for_purchase ${card.id} ${where}`, rec, found)
            answers++
          }
        }
      }
      expect(answers).toBe(
        catalog.categories.length * 3 * (1 + sweptCards(catalog.cards).length),
      )
      check(from)
    },
    SWEEP_TIMEOUT,
  )

  test(
    'every named store in France, from two-card wallets that tie, hesitate, trade and differ in acceptance',
    () => {
      const from = found.length
      const wallets = [
        ['citi-double-cash', 'chase-freedom-unlimited'],
        ['citi-double-cash', 'amex-gold'],
        ['chase-freedom-flex', 'amex-blue-cash-preferred'],
      ].map((ids) => WalletSchema.parse({ cards: ids.map((id) => ({ id })) }))
      const stores = [
        ...catalog.merchants.seed,
        ...catalog.merchants.overrides,
      ].map((m) => m.name)
      for (const wallet of wallets)
        for (const store of stores)
          for (const amount of [100, null]) {
            const purchase: Purchase = {
              merchant: store,
              amount,
              channel: null,
              date: TODAY,
              country: 'FR',
            }
            const rec = recommend(
              catalog,
              wallet,
              purchase,
              resolvePlace(catalog, store, null),
              { today: TODAY },
            )
            const where = `${store} FR ${String(amount)} [${wallet.cards.map((c) => c.id).join(', ')}]`
            scan(where, formatRecommendation(rec, purchase, catalog), found)
            scan(`best_card_for_purchase ${where}`, rec, found)
          }
      check(from)
    },
    SWEEP_TIMEOUT,
  )

  test(
    'every category in France, from wallets whose other card has a category to pick or a bonus to activate',
    () => {
      const from = found.length
      const wallets = [
        ['citi-custom-cash', 'citi-double-cash'],
        ['usbank-cash-plus', 'amex-blue-cash-preferred'],
        ['chase-freedom-flex', 'amex-gold'],
        ['amex-business-gold', 'citi-double-cash'],
      ].map((ids) => WalletSchema.parse({ cards: ids.map((id) => ({ id })) }))
      for (const wallet of wallets)
        for (const cat of catalog.categories)
          for (const amount of [60, null]) {
            const purchase: Purchase = {
              merchant: cat.name,
              amount,
              channel: null,
              date: TODAY,
              country: 'FR',
            }
            const rec = recommend(
              catalog,
              wallet,
              purchase,
              withCallerCategory(
                resolvePlace(catalog, cat.name, null),
                cat.id,
                catalog,
              ),
              { today: TODAY },
            )
            const where = `${cat.id} FR ${String(amount)} [${wallet.cards.map((c) => c.id).join(', ')}]`
            scan(where, formatRecommendation(rec, purchase, catalog), found)
            scan(
              `best_card_for_purchase ${where}`,
              [rec.notes, rec.activateFirst, rec.pickFirst],
              found,
            )
          }
      check(from)
    },
    SWEEP_TIMEOUT,
  )

  test('the store answers abroad that once showed a minus say what the card costs', () => {
    const say = (
      cards: string[],
      store: string,
      amount: number | null,
      country = 'FR',
    ) => {
      const purchase: Purchase = {
        merchant: store,
        amount,
        channel: null,
        date: TODAY,
        country,
      }
      const rec = recommend(
        catalog,
        WalletSchema.parse({ cards: cards.map((id) => ({ id })) }),
        purchase,
        resolvePlace(catalog, store, null),
        { today: TODAY },
      )
      return [
        ...rec.notes,
        ...rec.warnings,
        ...rec.protections.map((p) => p.text),
      ].join('\n')
    }
    const double = ['citi-double-cash', 'chase-freedom-unlimited']
    expect(say(double, 'Lyft', 100)).toContain(
      'Citi Double Cash also costs 1% here.',
    )
    expect(say(double, "Dave & Buster's", 100)).toContain(
      'If it counts as an everyday purchase, Citi Double Cash wins (costs 1%).',
    )
    expect(
      say(['citi-double-cash', 'amex-gold'], 'Costco', 100, 'PR'),
    ).toContain(
      'Ordering online instead? Citi Double Cash works there (costs 1%).',
    )
    expect(
      say(['chase-freedom-flex', 'amex-blue-cash-preferred'], 'Hertz', null),
    ).toContain(
      'Paying with Amex Blue Cash Preferred instead costs 1.7% here, not the 1% Chase Freedom Flex earns, and comes with secondary rental car coverage.',
    )
  })

  test(
    'the cheat sheet, from every card alone and from every card',
    () => {
      const from = found.length
      const every = catalogCheatSheet(catalog, TODAY, {
        filters: ALL_PERSONAL_CARDS,
        memberships: [],
        valuations: {},
        travelSites: true,
      })
      scan('cheatsheet', formatCheatSheet(every, catalog), found)
      scan('cheat_sheet', every, found)
      for (const card of sweptCards(catalog.cards)) {
        const sheet = cheatSheet(catalog, alone(card.id), TODAY)
        scan(`cheatsheet ${card.id}`, formatCheatSheet(sheet, catalog), found)
        scan(`cheat_sheet ${card.id}`, sheet, found)
      }
      check(from)
    },
    SWEEP_TIMEOUT,
  )

  test(
    'welcome offers, with every card held alone and with none',
    () => {
      const from = found.length
      const name = (id: string) => currencyName(catalog, id)
      for (const business of [false, true]) {
        const none = compareOffers(
          catalog,
          EMPTY_WALLET,
          { kind: 'any', business, noAnnualFee: false, includeHeld: true },
          TODAY,
        )
        scan('offers', formatOffers(none, name, true, catalog), found)
        scan('compare_welcome_offers', none, found)
      }
      for (const card of sweptCards(catalog.cards)) {
        const held = compareOffers(
          catalog,
          alone(card.id),
          {
            kind: 'any',
            business: card.business,
            noAnnualFee: false,
            includeHeld: true,
          },
          TODAY,
        )
        scan(
          `offers ${card.id}`,
          formatOffers(held, name, true, catalog),
          found,
        )
        scan(`compare_welcome_offers ${card.id}`, held, found)
      }
      const { personal, business } = rankedOffers(catalog, TODAY)
      for (const o of [...personal, ...business]) {
        scan(`/welcome-offers ${o.cardId}`, worthText(o), found)
        scan(`/welcome-offers ${o.cardId}`, worthAfterFee(o), found)
      }
      check(from)
    },
    SWEEP_TIMEOUT,
  )

  test('every allowance still matches something', () => {
    expect(unused(found, ALLOWED)).toEqual([])
  })
})
