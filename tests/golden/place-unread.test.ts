import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../../src/engine/explore.ts'
import { recommend } from '../../src/engine/recommend.ts'
import { LIKELY_ANSWER } from '../../src/engine/text.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'
import { purchase } from './fixtures.ts'

const goldenTest = test
const catalog = await loadCatalog()
const DATE = '2026-12-27'
const DOUBLE = 'citi-double-cash'
const place = (typed: string) => resolvePlace(catalog, typed, null)
const walletOf = (...ids: string[]) =>
  WalletSchema.parse({ cards: ids.map((id) => ({ id })) })
const answer = (typed: string, ids: string[], country = 'US') =>
  recommend(
    catalog,
    walletOf(...ids),
    { ...purchase(typed, { date: DATE }), country },
    place(typed),
    { today: DATE },
  )
const everyCard = (typed: string, country = 'US') =>
  exploreCards(
    catalog,
    {
      merchant: typed,
      category: null,
      amount: null,
      channel: null,
      date: DATE,
      country,
    },
    { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
  )

describe('#74 a place the answer did not use is never a sure answer', () => {
  const held = ['amex-gold', DOUBLE]

  goldenTest.each([
    'restaurant in Paris',
    'restaurants in france',
    'starbucks in tokyo',
    'restaurants in georgia',
    'restaurants in tbilisi, georgia',
    'restaurants in baja california',
    'restaurants in chicago',
  ])('#74a "%s" is likely', (typed) => {
    expect(answer(typed, held).decision?.confidence).toBe('medium')
    expect(everyCard(typed).assumptions).toContain(LIKELY_ANSWER)
  })

  goldenTest.each([
    'restaurant',
    'restaurants in new york',
    'gas in texas',
    'restaurants in the us',
    'restaurants near me',
    'starbucks in store',
    'restaurants in NY',
    'restaurants in Austin, TX',
    'restaurants in austin tx',
    'restaurants in Austin, TX 78701',
    'restaurants in austin, texas',
    'starbucks in ca',
    'starbucks in december',
    'restaurants in July 2027',
    'starbucks in the store',
  ])('#74b "%s" stays sure', (typed) => {
    expect(answer(typed, held).decision?.confidence).toBe('high')
    expect(everyCard(typed).assumptions).not.toContain(LIKELY_ANSWER)
  })

  goldenTest('#74c the country given settles it', () => {
    expect(everyCard('restaurant in Paris', 'FR').assumptions).not.toContain(
      LIKELY_ANSWER,
    )
    const abroad = answer('restaurant in Paris', [DOUBLE], 'FR')
    expect(abroad.decision?.confidence).toBe(
      answer('restaurant', [DOUBLE], 'FR').decision?.confidence,
    )
  })

  goldenTest('#74d the pick and its rate stay', () => {
    const at = (typed: string) => {
      const r = answer(typed, held)
      return [r.decision?.cardId, r.decision?.effectiveReturnPct]
    }
    expect(at('restaurant in Paris')).toEqual(at('restaurant'))
  })

  goldenTest('#74e a territory stays likely, since cards differ there', () => {
    const leads = (country: string) =>
      everyCard('restaurants', country).ranked.slice(0, 5)
    const ids = (country: string) => leads(country).map((r) => r.cardId)
    for (const [name, code] of [
      ['puerto rico', 'PR'],
      ['guam', 'GU'],
    ] as const) {
      expect(ids(code)).not.toEqual(ids('US'))
      expect(everyCard(`restaurants in ${name}`).assumptions).toContain(
        LIKELY_ANSWER,
      )
    }
  })
})
