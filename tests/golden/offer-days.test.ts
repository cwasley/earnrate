import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { bonusStatus } from '../../src/engine/bonus.ts'
import { offerLine } from '../../src/engine/held-text.ts'
import { compareOffers } from '../../src/engine/offers.ts'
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

function tracked(id: string): Wallet {
  const added = addToWallet(
    catalog,
    null,
    { id, bonus: { opened: OPENED } },
    TODAY,
  )
  if (!added.ok) throw new Error(added.error)
  return added.wallet
}

const deadline = (id: string) => {
  const wallet = tracked(id)
  const held = wallet.cards[0]
  if (!held) throw new Error('No card')
  return {
    saved: held.bonus?.by,
    status: bonusStatus(catalog, wallet, held, OPENED)?.deadline,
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
})
