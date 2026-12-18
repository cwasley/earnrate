import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { bonusStatus } from '../../src/engine/bonus.ts'
import { offerLine } from '../../src/engine/held-text.ts'
import {
  compareOffers,
  offerShortTerms,
  offerTerms,
  withOfferDays,
} from '../../src/engine/offers.ts'
import { addToWallet } from '../../src/engine/wallet-change.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import type { Wallet } from '../../src/schema/wallet.ts'

const goldenTest = test
const TODAY = '2026-12-17'
const OPENED = '2026-07-01'

let catalog: Catalog
beforeAll(async () => {
  catalog = await loadCatalog()
})

function tracked(id: string, from = catalog): Wallet {
  const added = addToWallet(
    from,
    null,
    { id, bonus: { opened: OPENED } },
    TODAY,
  )
  if (!added.ok) throw new Error(added.error)
  return added.wallet
}

const deadline = (id: string, from = catalog) => {
  const wallet = tracked(id, from)
  const held = wallet.cards[0]
  if (!held) throw new Error('No card')
  return {
    saved: held.bonus?.by,
    status: bonusStatus(from, wallet, held, OPENED)?.deadline,
  }
}

describe('welcome offers with a window in days', () => {
  goldenTest(
    'JetBlue Plus opened July 1 must reach its spend by Sep 29',
    () => {
      expect(deadline('barclays-jetblue-plus')).toEqual({
        saved: '2026-09-29',
        status: '2026-09-29',
      })
    },
  )

  goldenTest('a 60-day offer ends 60 days after opening', () => {
    expect(deadline('capital-one-rei-co-op-mastercard')).toEqual({
      saved: '2026-08-30',
      status: '2026-08-30',
    })
  })

  goldenTest('an offer stated in months keeps its month deadline', () => {
    expect(deadline('chase-sapphire-preferred')).toEqual({
      saved: '2026-10-01',
      status: '2026-10-01',
    })
  })

  goldenTest('offer terms say the days the issuer gives', () => {
    const card = (id: string) => {
      const c = catalog.cards.find((x) => x.id === id)
      if (!c) throw new Error(id)
      return c
    }
    expect(offerLine(catalog, card('barclays-jetblue-plus'), TODAY)).toContain(
      'after $1,000 in purchases within 90 days',
    )
    expect(
      offerLine(catalog, card('chase-sapphire-preferred'), TODAY),
    ).toContain('within 3 months')
    const offers = compareOffers(
      catalog,
      { version: 1, valuations: {}, memberships: [], cards: [] },
      {
        kind: 'any',
        business: false,
        noAnnualFee: false,
        includeHeld: false,
        only: ['barclays-jetblue-plus', 'chase-sapphire-preferred'],
      },
      TODAY,
    ).offers
    expect(
      offers.find((o) => o.cardId === 'barclays-jetblue-plus'),
    ).toMatchObject({ months: 3, days: 90 })
    expect(
      offers.find((o) => o.cardId === 'chase-sapphire-preferred'),
    ).toMatchObject({ months: 3, days: null })
  })

  goldenTest(
    "a replacement offer the app downloads doesn't take the bundled day window",
    async () => {
      const downloaded = await loadCatalog()
      const card = downloaded.cards.find(
        (c) => c.id === 'barclays-jetblue-plus',
      )
      if (!card?.welcome_offer) throw new Error('Missing JetBlue Plus')
      card.welcome_offer = { ...card.welcome_offer, months: 6 }
      expect(deadline('barclays-jetblue-plus', downloaded)).toEqual({
        saved: '2027-01-01',
        status: '2027-01-01',
      })
      expect(offerLine(downloaded, card, TODAY)).toContain(
        'after $1,000 in purchases within 6 months',
      )
      card.welcome_offer = {
        ...card.welcome_offer,
        months: 3,
        points: 80000,
      }
      expect(deadline('barclays-jetblue-plus', downloaded)).toEqual({
        saved: '2026-10-01',
        status: '2026-10-01',
      })
    },
  )

  goldenTest(
    'an offer with no minimum spend keeps its purchase deadline',
    () => {
      const terms = (id: string) => {
        const o = catalog.cards.find((c) => c.id === id)?.welcome_offer
        if (!o) throw new Error(id)
        const days = withOfferDays(catalog, id, o)
        return [offerShortTerms(days, 'cash'), offerTerms(days, 'cash')]
      }
      expect(terms('capital-one-rei-co-op-mastercard')).toEqual([
        '$100 with no minimum spend, a purchase outside REI within 60 days',
        '$100 with no minimum spend, a purchase outside REI within 60 days',
      ])
      expect(terms('verizon-visa-card')).toEqual([
        '$150 with no minimum spend, a purchase within 90 days',
        '$150 with no minimum spend, a purchase within 90 days',
      ])
      expect(
        offerShortTerms({ dollars: 40, spend: 0, months: 1 }, 'cash'),
      ).toBe('$40 with no minimum spend')
    },
  )

  goldenTest('an offer whose purchase must be outside a store says so', () => {
    const offers = compareOffers(
      catalog,
      { version: 1, valuations: {}, memberships: ['rei-co-op'], cards: [] },
      {
        kind: 'any',
        business: false,
        noAnnualFee: false,
        includeHeld: false,
        only: ['capital-one-rei-co-op-mastercard', 'barclays-jetblue-plus'],
      },
      TODAY,
    ).offers
    expect(
      offers.find((o) => o.cardId === 'capital-one-rei-co-op-mastercard'),
    ).toMatchObject({ days: 60, outside: 'REI' })
    expect(
      offers.find((o) => o.cardId === 'barclays-jetblue-plus'),
    ).toMatchObject({
      days: 90,
      outside: null,
    })
    const o = { dollars: 100, spend: 500, months: 3, days: 90, outside: 'REI' }
    expect([offerShortTerms(o, 'cash'), offerTerms(o, 'cash')]).toEqual([
      '$100 after $500 outside REI in 90 days',
      '$100 after $500 in purchases outside REI within 90 days',
    ])
  })
})
