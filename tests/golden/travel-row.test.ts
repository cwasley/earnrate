import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import {
  catalogCheatSheet,
  cheatSheet,
  EVERYDAY_PURCHASES,
  quickPickText,
} from '../../src/engine/cheat-sheet.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../../src/engine/explore.ts'
import { recommend } from '../../src/engine/recommend.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'

const goldenTest = test
const catalog = await loadCatalog()
const DATE = '2026-12-06'
const LABEL = 'Flights & travel'
const item = EVERYDAY_PURCHASES.find((i) => i.label === LABEL)
if (!item) throw new Error(`no ${LABEL} row`)
const search = quickPickText(item)

describe('#55 "Flights & travel" picks the same card on the cheat sheet and as a search', () => {
  const WALLET = [
    'amex-platinum',
    'chase-sapphire-reserve',
    'citi-costco-anywhere-visa',
    'citi-double-cash',
  ]
  const VALUES = [{}, { MR: 1.7 }]

  goldenTest(
    '#55a from your own cards, with point values set and unset',
    () => {
      for (const valuations of VALUES)
        for (const ids of [
          WALLET,
          ['amex-gold', 'citi-double-cash'],
          ['capital-one-venture-x'],
          ['citi-strata-elite'],
          ['chase-sapphire-preferred', 'chase-freedom-unlimited'],
        ]) {
          const wallet = WalletSchema.parse({
            cards: ids.map((id) => ({ id })),
            valuations,
          })
          const row = cheatSheet(catalog, wallet, DATE).rows.find(
            (r) => r.label === LABEL,
          )
          const answer = recommend(
            catalog,
            wallet,
            {
              merchant: search,
              amount: null,
              channel: null,
              date: DATE,
              country: 'US',
            },
            resolvePlace(catalog, search, null),
            { travelSites: true },
          )
          const top = answer.ranked[0]
          expect(
            [row?.cardId, row?.effectiveReturnPct],
            `${ids.join(',')} ${JSON.stringify(valuations)}`,
          ).toEqual([top?.cardId, top?.effectiveReturnPct])
        }
    },
  )

  goldenTest(
    '#55b Amex points at 1.7¢: Amex Platinum on flights booked direct, in both places; unset, Sapphire Reserve through Chase Travel',
    () => {
      const pick = (valuations: object) => {
        const wallet = WalletSchema.parse({
          cards: WALLET.map((id) => ({ id })),
          valuations,
        })
        const row = cheatSheet(catalog, wallet, DATE).rows.find(
          (r) => r.label === LABEL,
        )
        return [row?.cardId, row?.effectiveReturnPct, row?.via ?? null]
      }
      expect(pick({ MR: 1.7 })).toEqual(['amex-platinum', 8.5, null])
      expect(pick({})).toEqual(['chase-sapphire-reserve', 8, 'Chase Travel'])
    },
  )

  goldenTest('#55c every card ranked, with point values set and unset', () => {
    for (const valuations of VALUES) {
      const options = {
        filters: ALL_PERSONAL_CARDS,
        memberships: [],
        valuations,
      }
      const row = catalogCheatSheet(catalog, DATE, options).rows.find(
        (r) => r.label === LABEL,
      )
      const answer = exploreCards(
        catalog,
        {
          merchant: search,
          category: null,
          amount: null,
          channel: null,
          date: DATE,
        },
        { ...options, travelSites: true },
      )
      const top = answer.ranked[0]
      expect(
        [row?.cardId, row?.effectiveReturnPct],
        JSON.stringify(valuations),
      ).toEqual([top?.cardId, top?.effectiveReturnPct])
    }
  })
})

describe('"Hotels" settles an exact travel-site tie as the answer does', () => {
  goldenTest(
    'Freedom Unlimited and Savor, both 5% only through their own sites: Savor through Capital One Travel, in both places',
    () => {
      const wallet = WalletSchema.parse({
        cards: [{ id: 'chase-freedom-unlimited' }, { id: 'capital-one-savor' }],
      })
      const row = cheatSheet(catalog, wallet, DATE).rows.find(
        (r) => r.label === 'Hotels',
      )
      const answer = recommend(
        catalog,
        wallet,
        {
          merchant: 'Hotels',
          amount: null,
          channel: null,
          date: DATE,
          country: 'US',
        },
        resolvePlace(catalog, 'Hotels', null),
        { travelSites: true },
      )
      const top = answer.ranked[0]
      expect([row?.cardId, row?.effectiveReturnPct, row?.via]).toEqual([
        'capital-one-savor',
        5,
        'Capital One Travel',
      ])
      expect([top?.cardId, top?.effectiveReturnPct]).toEqual([
        row?.cardId,
        row?.effectiveReturnPct,
      ])
    },
  )
})
