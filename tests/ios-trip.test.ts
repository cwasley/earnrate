import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import {
  nextCard,
  travel,
  tripNote,
  useCatalog,
  walletHome,
  type TravelRow,
} from '../ios/engine/entry.ts'
import { tripPlan, type TripBooking } from '../src/engine/trip.ts'
import { LOCAL_CURRENCY } from '../src/engine/text.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { WalletSchema } from '../src/schema/wallet.ts'

const today = '2026-12-13'
const SAMPLE = {
  cards: [
    { id: 'sofi-unlimited-2' },
    { id: 'amex-gold' },
    { id: 'chase-sapphire-preferred' },
    { id: 'chase-freedom-flex' },
  ],
}

let catalog: Catalog

beforeAll(async () => {
  catalog = await loadCatalog()
  useCatalog(catalog)
})

const names = (rows: { card: { id: string } | null }[]) =>
  rows.map((r) => r.card?.id)

describe('the trip page', () => {
  test('abroad with cards: also pack, book with, coverage and credits, in that order', () => {
    const t = travel({ wallet: SAMPLE, today })
    expect(t.title).toBe('Trip planner')
    expect([t.trip.abroadLabel, t.trip.usLabel]).toEqual([
      'Abroad',
      'In the U.S.',
    ])
    const a = t.trip.abroad
    expect(a.order).toEqual(['pack', 'book', 'coverage', 'credits'])
    expect(a.pair).toBeNull()
    expect(
      a.pack.map((r) => [r.card.id, r.rate, r.kind, r.backup, r.network]),
    ).toEqual([
      ['amex-gold', '4%', 'Dining', null, null],
      ['chase-sapphire-preferred', '3%', 'Gas', 'Backup', 'Visa'],
    ])
    expect(a.tiles.map((b) => [b.label, b.card?.id, b.rate, b.via])).toEqual([
      ['Flights', 'chase-freedom-flex', '5%', 'via Chase Travel'],
      ['Hotels', 'chase-sapphire-preferred', '5%', 'via Chase Travel'],
      ['Cruises', 'chase-freedom-flex', '5%', 'via Chase Travel'],
    ])
    expect(a.tiles[1]?.credit).toBe('+ $100 credit')
    expect(a.rental).toBeNull()
    const hotels = a.notes.find((n) => n.key === 'travel.hotels')
    expect(a.notes).toHaveLength(1)
    expect(hotels?.text).toBe(
      'Freedom Flex and Amex Gold also earn 5% on hotels.',
    )
    expect(hotels?.why).toBe(
      "Sapphire Preferred is named for its $100 hotel credit, which isn't used up. Once it is, the usual order comes back. Sapphire Preferred also earns 5% on flights. Sapphire Preferred also earns 5% on cruises.",
    )
    expect(a.coverage.map((c) => [c.id, c.title, c.tag, c.line])).toEqual([
      [
        'rental',
        'Rental car abroad',
        'Primary',
        'Chase Sapphire Preferred · up to $60,000',
      ],
      ['phone', 'Phone', null, 'None of your cards has it'],
    ])
    expect(
      a.credits.map((c) => [c.cardId, c.figure, c.name, c.detail]),
    ).toEqual([
      [
        'chase-sapphire-preferred',
        '$100',
        'Hotel credit',
        'Sapphire Preferred, through Chase Travel',
      ],
    ])
    expect(a.whileThere).toEqual([])
    expect(a.addCards).toBeNull()
  })

  test("build 68's Abroad page is all still there, with the same figures", () => {
    const t = travel({ wallet: SAMPLE, today })
    expect(t.best?.card.id).toBe('sofi-unlimited-2')
    expect(t.best?.rate).toBe('2%')
    expect(t.best?.fee).toBe('No foreign fee')
    expect(t.yours.map((r) => r.card.id)).toEqual([
      'chase-freedom-flex',
      'chase-sapphire-preferred',
      'amex-gold',
    ])
    expect(t.picks).toHaveLength(5)
    expect([t.yoursTitle, t.picksTitle]).toEqual([
      'Your other cards abroad',
      'Every card with no foreign fee',
    ])
    expect([t.modeLabel, t.modeLine, t.bestTitle]).toEqual([
      "I'm abroad now",
      'Then every answer in the app counts foreign fees.',
      'Your best card abroad',
    ])
  })

  test("you're there: the same sections, booking last, and the page's words for being there", () => {
    const t = travel({ wallet: SAMPLE, today })
    expect(t.trip.abroad.thereOrder).toEqual([
      'pack',
      'coverage',
      'credits',
      'book',
    ])
    expect(t.trip.there).toEqual({
      named: "You're in {country}",
      plain: "You're abroad",
      bestTitle: 'Your best card here',
      packTitle: 'Also in your pocket',
      line: null,
      through: null,
    })
    expect(t.modeLineOn).toBe('Every answer in the app counts foreign fees.')
  })

  test('a U.S. trip: book with (car rentals too), coverage, credits and what to use there', () => {
    const u = travel({ wallet: SAMPLE, today }).trip.us
    expect(u.order).toEqual(['book', 'coverage', 'credits', 'whileThere'])
    expect(u.thereOrder).toEqual(u.order)
    expect(u.pack).toEqual([])
    expect(names(u.tiles)).toEqual([
      'chase-freedom-flex',
      'chase-sapphire-preferred',
      'chase-freedom-flex',
    ])
    expect([u.rental?.label, u.rental?.card?.id, u.rental?.rate]).toEqual([
      'Car rentals',
      'chase-sapphire-preferred',
      '5%',
    ])
    expect(u.coverage[0]?.title).toBe('Rental car')
    expect(u.coverage[0]?.tag).toBe('Primary')
    expect(
      u.credits.map((c) => [c.creditId, c.figure, c.name, c.detail]),
    ).toEqual([
      [
        'chase-travel-hotels',
        '$100',
        'Hotel credit',
        'Sapphire Preferred, through Chase Travel',
      ],
      ['uber-cash', '$10', 'Uber Cash', 'Amex Gold, this month'],
    ])
    expect(
      u.whileThere.map((w) => [w.label, w.card.id, w.rate, w.query]),
    ).toContainEqual(['Dining', 'amex-gold', '4%', 'Dining'])
    expect(u.whileThere.at(-1)).toMatchObject({
      label: 'Everything else',
      rate: '2%',
    })
    expect(u.whileThere.at(-1)?.card.id).toBe('sofi-unlimited-2')
  })

  test('no cards: the best pair abroad, no-annual-fee bookings first, coverage as counts, a way to add cards', () => {
    const t = travel({ today })
    expect(t.best).toBeNull()
    const a = t.trip.abroad
    expect(a.pair?.title).toBe('Best cards abroad')
    expect(a.pair?.note).toBe('Every card')
    expect(a.pair?.cards.map((c) => [c.card.id, c.rate, c.network])).toEqual([
      ['fidelity-rewards-visa-signature', '2%', 'Visa'],
      ['sofi-unlimited-2', '2%', 'Mastercard'],
    ])
    expect(a.pair?.line).toBe('No annual fee, no foreign fee, two networks.')
    expect(a.localCurrency).toBe(LOCAL_CURRENCY)
    expect(a.bookNote).toBe('No annual fee')
    expect(a.notes).toEqual([])
    expect(names(a.tiles)).toEqual([
      'chase-freedom-flex',
      'usbank-smartly',
      'chase-freedom-flex',
    ])
    expect(a.fee?.title).toBe('Highest rates, with an annual fee')
    expect(a.fee?.text).toBe('Flights 8% · Hotels 12% · Cruises 8%')
    expect(a.coverage.map((c) => [c.tag, c.line])).toEqual([
      [null, '9 cards with primary coverage'],
      [null, '12 cards cover it'],
    ])
    expect(a.credits).toEqual([])
    expect(a.addCards).toBe('Add cards for your own plan')
    expect(a.order.at(-1)).toBe('addCards')
    expect(a.thereOrder).toEqual([
      'pack',
      'coverage',
      'credits',
      'book',
      'addCards',
    ])

    const u = t.trip.us
    expect(u.pair).toBeNull()
    expect(u.rental?.card?.id).toBe('usbank-smartly')
    expect(u.fee?.text).toBe(
      'Flights 8% · Hotels 12% · Car rentals 12% · Cruises 8%',
    )
    for (const state of [a, u]) {
      expect(
        state.fee?.picks.find((pick) => pick.key === 'travel.cruise'),
      ).toMatchObject({
        label: 'Cruises',
        card: { id: 'chase-sapphire-reserve' },
        rate: '8%',
        via: 'via Chase Travel',
      })
    }
    expect(u.whileThere.length).toBeGreaterThan(0)
  })

  test('a tie no credit settled gets no line under the tiles, and two other cards are both named', () => {
    const plain = travel({
      wallet: { cards: [{ id: 'chase-freedom-flex' }, { id: 'amex-gold' }] },
      today,
    }).trip.abroad
    expect(plain.notes).toEqual([])
    const two = travel({
      wallet: {
        cards: [
          { id: 'capital-one-venture-x' },
          { id: 'capital-one-venture-x-business' },
          { id: 'citi-strata-premier' },
        ],
      },
      today,
    }).trip.us
    expect(two.notes.map((n) => [n.key, n.text, n.why])).toEqual([
      [
        'travel.hotels',
        'Strata Premier and Venture X Business also earn 10% on hotels.',
        "Venture X is named for its $300 travel credit, which isn't used up. Venture X Business also earns 5% on flights. Venture X Business also earns 2% on cruises.",
      ],
      [
        'travel.car_rental',
        'Strata Premier and Venture X Business also earn 10% on car rentals.',
        "Venture X is named for its $300 travel credit, which isn't used up.",
      ],
    ])
  })

  test("the trip tile names the best card abroad, and Next card's row the best of every card", () => {
    const tile = walletHome({ wallet: SAMPLE, today }).plans.tiles.find(
      (t) => t.id === 'trip',
    )
    expect(tile).toMatchObject({
      title: 'Trip planner',
      value: 'SoFi Unlimited 2%',
      flag: null,
    })
    expect(
      nextCard({ today }).plans.rows.find((s) => s.id === 'abroad'),
    ).toMatchObject({
      title: 'Trip planner',
      lead: 'Abroad:',
      value: 'Fidelity Rewards Visa',
      rate: '2%',
    })
  })

  test("the best card abroad shows its rates on a dated trip's first day, today's without one or from another country", () => {
    const wallet = {
      cards: [
        { id: 'amex-gold' },
        { id: 'chase-sapphire-preferred' },
        {
          id: 'chase-freedom-flex',
          activated: ['q4-2026-grocery', 'q4-2026-dining'],
        },
        { id: 'citi-double-cash' },
      ],
    }
    const japan = (from: string, to: string) => ({
      country: 'JP',
      from,
      to,
      remind: false,
    })
    const best = (trip: unknown, here?: string) => {
      const t = travel({ wallet, today: '2026-12-14', trip, here })
      return [t.best?.card.id, t.best?.kinds]
    }
    const q4 = ['chase-freedom-flex', ['Groceries 5%', 'Dining 7%']]
    expect(best(japan('2027-01-22', '2027-01-31'))).toEqual([
      'chase-freedom-flex',
      ['Dining 3%'],
    ])
    expect(best(japan('2026-12-20', '2026-12-28'))).toEqual(q4)
    expect(best(null)).toEqual(q4)
    expect(best(japan('2027-01-22', '2027-01-31'), 'FR')).toEqual(q4)
  })

  test('cards whose rewards spend only at their brand: empty tiles with the no-pick line, no rental row, nothing while there', () => {
    const t = travel({
      wallet: {
        cards: [
          { id: 'barclays-gap-encore-mastercard' },
          { id: 'tjx-rewards-platinum-mastercard' },
        ],
      },
      today,
    })
    for (const state of [t.trip.us, t.trip.abroad]) {
      expect(state.tiles.map((b) => b.card)).toEqual([null, null, null])
      expect(state.notes).toEqual([
        {
          key: 'none',
          text: 'None of your cards earns rewards you can spend here.',
          why: null,
        },
      ])
      expect(state.pack).toEqual([])
      expect(state.whileThere).toEqual([])
    }
    expect(t.trip.us.rental?.card).toBeNull()
    expect(t.trip.us.noBackup).toBeNull()
  })

  test.each([
    {
      cards: [
        'barclays-gap-encore-mastercard',
        'tjx-rewards-platinum-mastercard',
      ],
      best: 'tjx-rewards-platinum-mastercard',
      rate: '1% · TJX only',
    },
    {
      cards: ['citi-double-cash', 'capital-one-rei-co-op-mastercard'],
      best: 'capital-one-rei-co-op-mastercard',
      rate: '1.5% · REI only',
    },
  ])(
    "abroad, the trip packs the Abroad tab's brand-only card: $best",
    ({ cards, best, rate }) => {
      const trip = {
        country: 'JP',
        from: '2026-12-20',
        to: '2026-12-28',
        remind: true,
      }
      const t = travel({
        wallet: { cards: cards.map((id) => ({ id })) },
        today,
        trip,
      })
      expect([t.best?.card.id, t.best?.rate]).toEqual([best, rate])
      expect(t.trip.abroad.noBackup).toBe(
        'All of your cards are on Mastercard.',
      )
      const p = tripPlan(catalog, {
        wallet: WalletSchema.parse({ cards: cards.map((id) => ({ id })) }),
        country: 'JP',
        today,
        dates: { from: trip.from, to: trip.to },
        place: null,
      })
      expect([p.best?.cardId, p.best?.rate]).toEqual([best, rate])
    },
  )

  test('the line under the tiles is the first credit-moved booking that has one', () => {
    const moved = (category: string, also: string | null): TripBooking => ({
      category,
      label: category,
      pick: null,
      credit: null,
      tie: 'credit',
      also,
      why: `Named for ${category}.`,
      noneSpendable: null,
    })
    expect(
      tripNote([
        moved('travel.flights', null),
        moved('travel.hotels', 'Venture X also earns 10% on hotels.'),
      ]),
    ).toEqual([
      {
        key: 'travel.hotels',
        text: 'Venture X also earns 10% on hotels.',
        why: 'Named for travel.flights. Named for travel.hotels.',
      },
    ])
    expect(tripNote([moved('travel.flights', null)])).toEqual([])
  })
})

describe('abroad with only store cards', () => {
  const STORE = {
    cards: [
      { id: 'barclays-gap-encore-credit-card' },
      { id: 'capital-one-kohls-card' },
      { id: 'td-bank-nordstrom-credit-card' },
      { id: 'tjx-rewards-credit-card' },
    ],
  }

  test('the page says none of them works abroad, in place of a best card', () => {
    const t = travel({ wallet: STORE, today })
    expect(t.best).toBeNull()
    expect(t.yours).toEqual([])
    expect(t.noneAbroad).toBe('None of your cards work abroad.')
  })

  test('a wallet with any card that works abroad gets no such line', () => {
    expect(travel({ wallet: SAMPLE, today }).noneAbroad).toBeNull()
    expect(
      travel({
        wallet: { cards: [...STORE.cards, { id: 'sofi-unlimited-2' }] },
        today,
      }).noneAbroad,
    ).toBeNull()
    expect(travel({ today }).noneAbroad).toBeNull()
  })
})

describe("the Abroad rows' foreign fee", () => {
  const wallet = (...ids: string[]) => ({ cards: ids.map((id) => ({ id })) })
  const REI = 'capital-one-rei-co-op-mastercard'
  const KOHLS = 'capital-one-kohls-rewards-visa'
  const FEE_WORDS = /foreign (transaction )?fee|fee not on file|% fee/i
  const feeMentions = (r: TravelRow) =>
    [r.rate, r.fee, r.why, ...r.kinds, ...r.conditions].filter((s) =>
      FEE_WORDS.test(s),
    )
  const row = (r: TravelRow | null | undefined) =>
    r && [r.card.id, r.rate, r.fee, r.charges, r.why]

  test.each([
    {
      fee: 'no fee',
      cards: SAMPLE.cards.map((c) => c.id),
      best: [
        'sofi-unlimited-2',
        '2%',
        'No foreign fee',
        false,
        '2x SoFi Member Rewards on everything.',
      ],
    },
    {
      fee: 'a charged fee',
      cards: ['citi-double-cash'],
      best: [
        'citi-double-cash',
        'Costs 1%',
        '3% fee',
        true,
        '2% cash back on everything else.',
      ],
    },
    {
      fee: 'a fee not on file',
      cards: [KOHLS],
      best: [
        KOHLS,
        'Costs 3%',
        'Fee not on file',
        true,
        "1x Kohl's Rewards on everything else.",
      ],
    },
  ])(
    'the best card with $fee shows it beside its figure, and its rule says only what it earns',
    ({ cards, best }) => {
      const t = travel({ wallet: wallet(...cards), today })
      expect(row(t.best)).toEqual(best)
      expect(t.best && feeMentions(t.best)).toEqual([t.best?.fee])
    },
  )

  test.each([
    {
      fee: 'no fee',
      cards: SAMPLE.cards.map((c) => c.id),
      other: [
        'amex-gold',
        '1%',
        'No foreign fee',
        false,
        '1x Amex Membership Rewards on everything else.',
      ],
    },
    {
      fee: 'a charged fee',
      cards: [REI, 'citi-double-cash', 'amex-blue-cash-everyday'],
      other: [
        'amex-blue-cash-everyday',
        'Costs 1.7%',
        '2.7% fee',
        true,
        '1% cash back on everything else.',
      ],
    },
    {
      fee: 'a fee not on file',
      cards: ['chase-freedom-flex', KOHLS],
      other: [
        KOHLS,
        'Costs 3%',
        'Fee not on file',
        true,
        "1x Kohl's Rewards on everything else.",
      ],
    },
  ])(
    'another saved card with $fee shows it beside its figure, and its rule says only what it earns',
    ({ cards, other }) => {
      const t = travel({ wallet: wallet(...cards), today })
      const r = t.yours.find((y) => y.card.id === other[0])
      expect(row(r)).toEqual(other)
      expect(r && feeMentions(r)).toEqual([r?.fee])
    },
  )

  test('every saved card, whatever its fee, names its fee once, beside its figure', () => {
    const t = travel({
      wallet: wallet(...catalog.cards.map((c) => c.id)),
      today,
    })
    const rows = [t.best, ...t.yours].filter((r) => r !== null)
    expect(rows.map((r) => r.fee)).toEqual(
      expect.arrayContaining(['No foreign fee', '3% fee', 'Fee not on file']),
    )
    for (const r of rows) {
      expect(r.why, r.card.id).toMatch(/\.$/)
      expect(feeMentions(r), r.card.id).toEqual([r.fee])
      expect(r.charges, r.card.id).toBe(r.fee !== 'No foreign fee')
    }
  })

  test.each([
    { wallet: 'no cards', w: undefined },
    { wallet: 'cards that charge a fee', w: wallet('citi-double-cash', KOHLS) },
  ])(
    'the every-card list, with $wallet, lists only cards with no fee and says so beside each figure',
    ({ w }) => {
      const t = travel({ wallet: w, today })
      const rows = [...t.picks, ...t.more]
      expect(rows.length).toBeGreaterThan(0)
      expect(names(rows)).not.toContain('citi-double-cash')
      expect(names(rows)).not.toContain(KOHLS)
      for (const r of rows) {
        expect([r.fee, r.charges], r.card.id).toEqual(['No foreign fee', false])
        expect(feeMentions(r), r.card.id).toEqual([r.fee])
      }
    },
  )

  test("the REI card's rule still says whose fee it avoids, and that card's row still shows the fee", () => {
    const t = travel({
      wallet: wallet(REI, 'citi-double-cash', 'amex-blue-cash-everyday'),
      today,
    })
    expect(row(t.best)).toEqual([
      REI,
      '1.5% · REI only',
      'No foreign fee',
      false,
      "1.5x REI Co-op Mastercard rewards on everything else. Avoids Citi Double Cash's 3% fee abroad.",
    ])
    expect(row(t.yours[0])).toEqual([
      'citi-double-cash',
      'Costs 1%',
      '3% fee',
      true,
      '2% cash back on everything else.',
    ])
  })

  test("beside a card whose fee isn't on file, the REI card claims no fee avoided", () => {
    const t = travel({ wallet: wallet(REI, KOHLS), today })
    expect(row(t.best)).toEqual([
      REI,
      '1.5% · REI only',
      'No foreign fee',
      false,
      '1.5x REI Co-op Mastercard rewards on everything else.',
    ])
    expect(row(t.yours[0])?.slice(2)).toEqual([
      'Fee not on file',
      true,
      "1x Kohl's Rewards on everything else.",
    ])
  })
})
