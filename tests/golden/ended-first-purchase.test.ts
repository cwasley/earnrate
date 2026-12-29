import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { bonusStatus } from '../../src/engine/bonus.ts'
import { bonusLine, offerLine } from '../../src/engine/held-text.ts'
import { offerRecords } from '../../src/engine/offer-history.ts'
import { compareOffers } from '../../src/engine/offers.ts'
import { purchaseUndo, undoPurchase } from '../../src/engine/purchase-undo.ts'
import { bookPurchase } from '../../src/engine/record.ts'
import { addToWallet } from '../../src/engine/wallet-change.ts'
import { analyzeStatement } from '../../src/import/analyze.ts'
import type { Card } from '../../src/schema/card.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import { ChangesFileSchema } from '../../src/schema/changes.ts'
import type { OfferDays } from '../../src/schema/perks.ts'
import { WalletSchema, type Wallet } from '../../src/schema/wallet.ts'

const goldenTest = test
const catalog = await loadCatalog()

const VERIZON = 'verizon-visa-card'
const REI = 'capital-one-rei-co-op-mastercard'
const PRIME = 'chase-prime-visa'
const OPENED = '2027-01-05'
const CHANGED = '2027-01-14'
const LATER = '2027-01-20'

type Offer = NonNullable<Card['welcome_offer']>

const cardIn = (from: Catalog, id: string) => {
  const card = from.cards.find((c) => c.id === id)
  if (!card) throw new Error(id)
  return card
}

// Offers pinned here, so a later data release can't change the cases.
const PINNED: Record<string, { offer: Offer; entry?: OfferDays }> = {
  [VERIZON]: {
    offer: { dollars: 150, spend: 0, months: 3 },
    entry: {
      card: VERIZON,
      days: 90,
      offer: { dollars: 150, spend: 0, months: 3 },
      evidence: [
        {
          url: 'https://example.com/verizon',
          quote: 'make one purchase within 90 days to receive the $150 credit.',
        },
      ],
    },
  },
  [REI]: {
    offer: { dollars: 100, spend: 0, months: 2 },
    entry: {
      card: REI,
      days: 60,
      outside: ['rei'],
      offer: { dollars: 100, spend: 0, months: 2 },
      evidence: [
        {
          url: 'https://example.com/rei',
          quote: 'after your first purchase outside of REI within 60 days',
        },
      ],
    },
  },
  [PRIME]: { offer: { dollars: 200, spend: 0, months: 1 } },
}

const pinned = (id: string) => {
  const p = PINNED[id]
  if (!p) throw new Error(id)
  return p
}

type Next = { offer?: Offer; entry?: OfferDays }

// The card with its pinned offer, and once `next` is given, with that offer
// ended: replaced by `next.offer`, or gone. `marked` is whether offer_days
// says so (an installed app's bundled copy doesn't), `recorded` whether the
// change record does.
function withOffer(
  id: string,
  next?: Next,
  { marked = true, recorded = true } = {},
): Catalog {
  const { offer: was, entry } = pinned(id)
  const now = next ? next.offer : was
  const live = next ? next.entry : entry
  const changes = ChangesFileSchema.parse([
    {
      version: CHANGED.replaceAll('-', '.'),
      date: CHANGED,
      changes: [
        {
          card: id,
          cause: 'issuer',
          field: 'welcome_offer',
          was,
          now: now ?? null,
          source: 'https://example.com/card',
        },
      ],
    },
    {
      version: '2026.10.01',
      date: '2026-10-01',
      changes: [{ card: id, cause: 'addition', summary: 'A new card.' }],
    },
  ])
  if (!catalog.perks) throw new Error('No perks')
  return {
    ...catalog,
    cards: catalog.cards.map((c) =>
      c.id === id
        ? {
            ...c,
            welcome_offer: now,
            evidence: [
              ...c.evidence.filter((e) => e.rule !== 'welcome_offer'),
              ...(live?.evidence ?? []).map((e) => ({
                ...e,
                rule: 'welcome_offer',
              })),
            ],
          }
        : c,
    ),
    offerRecords: next && recorded ? offerRecords(changes) : [],
    perks: {
      ...catalog.perks,
      offer_days: [
        ...(next && entry
          ? [{ ...entry, ...(marked ? { ended: true as const } : {}) }]
          : []),
        ...(live ? [live] : []),
      ],
    },
  }
}

const tracked = (from: Catalog, id: string, opened = OPENED): Wallet => {
  const added = addToWallet(
    from,
    null,
    { id, bonus: { opened } },
    opened > LATER ? opened : LATER,
  )
  if (!added.ok) throw new Error(added.error)
  return added.wallet
}

const holding = (id: string, bonus: object) =>
  WalletSchema.parse({ cards: [{ id, bonus }] })

const statusOf = (from: Catalog, wallet: Wallet, today = LATER) => {
  const held = wallet.cards[0]
  if (!held) throw new Error('No card')
  return bonusStatus(from, wallet, held, today)
}

const MINIMUM: Next = { offer: { dollars: 200, spend: 1000, months: 3 } }
const APPROVAL: Next = { offer: { dollars: 75, spend: 0, months: 1 } }
const ANOTHER = (id: string): Next => ({
  offer: { dollars: 175, spend: 0, months: 1 },
  entry: {
    card: id,
    days: 30,
    offer: { dollars: 175, spend: 0, months: 1 },
    evidence: [
      {
        url: 'https://example.com/next',
        quote: 'after your first purchase within 30 days of opening',
      },
    ],
  },
})

const AFTER: [string, (id: string) => Next][] = [
  ['removed', () => ({})],
  ['replaced by one with a minimum', () => MINIMUM],
  ['replaced by one paid on approval', () => APPROVAL],
  ['replaced by another first-purchase offer', ANOTHER],
]
const HOW: [string, { marked?: boolean; recorded?: boolean }][] = [
  ['marked ended and recorded', {}],
  ['with an entry not marked ended', { marked: false }],
  ['with no change record', { recorded: false }],
  [
    'with an entry not marked ended and no record',
    { marked: false, recorded: false },
  ],
]
const CARDS = [
  [VERIZON, '2027-04-05'],
  [REI, '2027-03-06'],
] as const

describe('a tracked first-purchase bonus keeps waiting after its offer ends', () => {
  for (const [id, deadline] of CARDS)
    for (const [what, next] of AFTER)
      goldenTest.each(HOW)(`${id}, ${what}, %s`, (_, how) => {
        const wallet = tracked(withOffer(id), id)
        const from = withOffer(id, next(id), how)
        expect(statusOf(from, wallet)).toMatchObject({
          state: 'open',
          spend: 0,
          remaining: null,
          deadline,
        })
        expect(statusOf(from, wallet, '2027-04-06')?.state).toBe('expired')
        const held = wallet.cards[0]
        expect(held && bonusLine(from, wallet, held, LATER)).toBe(
          'Welcome bonus: qualifying purchase pending',
        )

        const booked = bookPurchase(from, wallet, {
          cardId: id,
          merchant: 'Shell',
          amount: 0.5,
          date: LATER,
          channel: null,
        })
        expect(booked.bonus).toMatchObject({ after: 0.5, met: '2027-01' })
        expect(statusOf(from, booked.wallet)?.state).toBe('met')
        const undone = undoPurchase(
          from,
          booked.wallet,
          purchaseUndo(id, booked, null),
        )
        expect(statusOf(from, undone)?.state).toBe('open')
      })

  goldenTest.each(AFTER)(
    'a purchase at REI still leaves its bonus waiting: %s',
    (_, next) => {
      const wallet = tracked(withOffer(REI), REI)
      const from = withOffer(REI, next(REI))
      const booked = bookPurchase(from, wallet, {
        cardId: REI,
        merchant: 'REI',
        amount: 50,
        date: LATER,
        channel: null,
      })
      expect(booked.bonus).toBeNull()
      const line = (description: string, date: string) => ({
        cardId: REI,
        line: {
          date,
          description,
          amount: 50,
          category: null,
          issuerCategory: null,
        },
      })
      expect(
        analyzeStatement(
          from,
          wallet,
          [line('REI #123', '2027-01-15'), line('SHELL', '2027-01-16')],
          LATER,
        ).bonuses,
      ).toEqual([
        expect.objectContaining({
          after: 50,
          met: '2027-01',
          entries: [line('SHELL', '2027-01-16')],
        }),
      ])
    },
  )

  goldenTest('a deadline saved in months, before days were on file', () => {
    const wallet = holding(REI, {
      opened: OPENED,
      spend: 0,
      by: '2027-03-05',
      dollars: 100,
    })
    for (const [, next] of AFTER)
      for (const [, how] of HOW)
        expect(statusOf(withOffer(REI, next(REI), how), wallet)).toMatchObject({
          state: 'open',
          deadline: '2027-03-05',
        })
  })

  goldenTest('tracked only after the offer ended, at the offer then', () => {
    for (const [id, by] of CARDS) {
      const from = withOffer(id, MINIMUM)
      const wallet = tracked(from, id)
      expect(wallet.cards[0]?.bonus).toMatchObject({ spend: 0, by })
      expect(statusOf(from, wallet)?.state).toBe('open')
    }
  })

  goldenTest('the offer it was tracked at is still named beside it', () => {
    const wallet = tracked(withOffer(REI), REI)
    for (const [, next] of AFTER) {
      const from = withOffer(REI, next(REI))
      expect(
        offerLine(from, cardIn(from, REI), LATER, '', wallet.cards[0]?.bonus),
      ).toBe(
        'Published offer: $100 with no minimum spend, a purchase outside REI within 60 days.',
      )
    }
  })
})

describe('which bonuses wait for a purchase', () => {
  goldenTest('a bonus on the replacement goes by its own terms', () => {
    const opened = '2027-02-01'
    for (const id of [VERIZON, REI]) {
      const status = (next: Next) => {
        const from = withOffer(id, next)
        return statusOf(from, tracked(from, id, opened), opened)
      }
      expect(status(MINIMUM)).toMatchObject({ state: 'open', remaining: 1000 })
      expect(status(APPROVAL)).toMatchObject({ state: 'met', remaining: 0 })
      expect(status(ANOTHER(id))).toMatchObject({
        state: 'open',
        remaining: null,
        deadline: '2027-03-03',
      })
    }
  })

  goldenTest('the same dollars, once paid on approval instead', () => {
    const wallet = tracked(withOffer(VERIZON), VERIZON)
    const from = withOffer(VERIZON, {
      offer: { ...pinned(VERIZON).offer, months: 1 },
    })
    expect(statusOf(from, wallet)?.state).toBe('open')
    const opened = '2027-02-01'
    expect(statusOf(from, tracked(from, VERIZON, opened), opened)?.state).toBe(
      'met',
    )
  })

  goldenTest('an offer paid on approval stays met after it ends', () => {
    const wallet = tracked(withOffer(PRIME), PRIME)
    for (const [, next] of AFTER)
      expect(statusOf(withOffer(PRIME, next(PRIME)), wallet)).toMatchObject({
        state: 'met',
        remaining: 0,
      })
  })

  goldenTest('an offer paid on approval, then one for a first purchase', () => {
    const wallet = tracked(withOffer(PRIME), PRIME)
    const from = withOffer(PRIME, ANOTHER(PRIME))
    expect(statusOf(from, wallet)?.state).toBe('met')
    const opened = '2027-02-01'
    expect(statusOf(from, tracked(from, PRIME, opened), opened)?.state).toBe(
      'open',
    )
  })

  goldenTest(
    "a live offer whose downloaded quote was reworded isn't met",
    () => {
      for (const [id] of CARDS) {
        const from = withOffer(id)
        const card = cardIn(from, id)
        card.evidence = card.evidence.map((e) =>
          e.rule === 'welcome_offer'
            ? { ...e, quote: 'when you use your new card once in time' }
            : e,
        )
        expect(statusOf(from, tracked(from, id))?.state).toBe('open')
      }
    },
  )

  goldenTest('one saved with no terms is never met by an offer ending', () => {
    for (const id of [VERIZON, REI]) {
      const wallet = holding(id, { opened: OPENED })
      const state = (next: Next) => statusOf(withOffer(id, next), wallet)?.state
      expect(state({})).toBe('incomplete')
      expect(state(MINIMUM)).toBe('open')
      expect(state(APPROVAL)).toBe('open')
      expect(state(ANOTHER(id))).toBe('open')
    }
  })

  goldenTest(
    "a person's own offer with no minimum reads the same after",
    () => {
      const wallet = holding(VERIZON, {
        opened: OPENED,
        spend: 0,
        by: '2027-05-01',
        dollars: 250,
      })
      expect(statusOf(withOffer(VERIZON), wallet)?.state).toBe('open')
      for (const [, next] of AFTER)
        expect(
          statusOf(withOffer(VERIZON, next(VERIZON)), wallet),
        ).toMatchObject({ state: 'open', deadline: '2027-05-01' })
    },
  )

  goldenTest('an ended offer is never compared as a current one', () => {
    const offers = (next: Next) =>
      compareOffers(
        withOffer(REI, next),
        { version: 1, valuations: {}, memberships: ['rei-co-op'], cards: [] },
        {
          kind: 'any',
          business: false,
          noAnnualFee: false,
          includeHeld: false,
          only: [REI],
        },
        LATER,
      ).offers.map(({ dollars, spend, days, outside }) => ({
        dollars,
        spend,
        days,
        outside,
      }))
    expect(offers({})).toEqual([])
    expect(offers(MINIMUM)).toEqual([
      { dollars: 200, spend: 1000, days: null, outside: null },
    ])
    expect(offers({ offer: pinned(REI).offer })).toEqual([
      { dollars: 100, spend: 0, days: null, outside: null },
    ])
  })
})
