import { describe, expect, test } from 'vitest'
import { LOCAL_CURRENCY } from '../../src/engine/text.ts'
import { loadCatalog } from '../../src/data/load.ts'
import { recommend, ABROAD } from '../../src/engine/recommend.ts'
import { tripPlan, tripReminder, type TripPlan } from '../../src/engine/trip.ts'
import { categoryResolution } from '../../src/merchants/resolve.ts'
import { WalletSchema, type Wallet } from '../../src/schema/wallet.ts'

const goldenTest = test
const catalog = await loadCatalog()
const TODAY = '2026-12-13'
const JAPAN_DATES = { from: '2027-03-12', to: '2027-03-22' }

const wallet = (cards: (string | Record<string, unknown>)[]): Wallet =>
  WalletSchema.parse({
    cards: cards.map((c) => (typeof c === 'string' ? { id: c } : c)),
  })

// The mockup's sample wallet.
const SAMPLE = [
  'sofi-unlimited-2',
  'amex-gold',
  'chase-sapphire-preferred',
  'chase-freedom-flex',
]

const plan = (
  w: Wallet | null,
  country: string,
  dates: { from: string; to: string } | null = null,
  place: { name: string; the: boolean } | null = null,
) => tripPlan(catalog, { wallet: w, country, dates, place, today: TODAY })

const booking = (p: TripPlan, category: string) =>
  p.book.find((b) => b.category === category)

const coverage = (p: TripPlan, kind: 'car_rental' | 'cell_phone') =>
  p.coverage.find((c) => c.kind === kind)

// The Abroad tab's best card: everything else abroad, net of foreign fees.
const abroadPick = (w: Wallet) => {
  const merchant = categoryResolution(catalog, 'other', null)
  return recommend(
    catalog,
    w,
    {
      merchant: merchant.input,
      amount: null,
      channel: null,
      date: TODAY,
      country: ABROAD,
    },
    merchant,
    { credits: false },
  ).ranked[0]?.cardId
}

describe('#59 the trip page', () => {
  test.each([
    ['EC', null],
    ['SV', null],
    ['PA', null],
    ['PR', null],
    ['JP', LOCAL_CURRENCY],
    ['HT', LOCAL_CURRENCY],
    [ABROAD, LOCAL_CURRENCY],
    ['MX', LOCAL_CURRENCY],
  ])(
    'uses the destination currency for the trip tip and reminder in %s',
    (country, tip) => {
      const p = plan(wallet(['sofi-unlimited-2']), country)
      expect(p.abroad).toBe(true)
      expect(p.localCurrency).toBe(tip)
      expect(tripReminder(p)?.body).toBe(
        ['Pack SoFi Unlimited 2%.', tip].filter(Boolean).join(' '),
      )
    },
  )

  test.each([
    ['chase-sapphire-reserve', 'Chase Travel'],
    ['amex-platinum', 'Amex Travel'],
    ['usbank-altitude-connect', null],
  ] as const)('books cruises with %s', (cardId, via) => {
    const trip = plan(wallet([cardId]), 'JP')
    expect(trip.localCurrency).toBe(LOCAL_CURRENCY)
    expect(booking(trip, 'travel.cruise')).toMatchObject({
      label: 'Cruises',
      pick: { cardId, via },
    })
  })

  goldenTest(
    '#59a the sample wallet in Japan with dates: SoFi abroad, Amex Gold for dining, Sapphire Preferred as the Visa backup, the hotel credit named',
    () => {
      const p = plan(wallet(SAMPLE), 'JP', JAPAN_DATES)
      expect(p.scope).toBe('wallet')
      expect(p.abroad).toBe(true)
      expect(p.place).toBe('Japan')
      expect(p.dates?.now).toBe(false)
      expect(p.best?.cardId).toBe('sofi-unlimited-2')
      expect(p.best?.rate).toBe('2%')
      expect(p.best?.matchedRule).toBeNull()
      expect(p.best?.confidence).toBe('high')
      expect(p.allCharge).toBeNull()

      const gold = p.alsoPack.find((r) => r.card.cardId === 'amex-gold')
      expect(gold?.kinds.find((k) => k.category === 'dining')?.text).toBe(
        'Dining 4%',
      )
      expect(gold?.kinds.map((k) => k.text)).toEqual([
        'Dining 4%',
        'Flights & travel 3%',
      ])
      expect(gold?.backup).toBe(false)
      expect(p.backup?.cardId).toBe('chase-sapphire-preferred')
      const backup = p.alsoPack.find((r) => r.backup)
      expect(backup?.card.cardId).toBe('chase-sapphire-preferred')
      expect(backup?.card.rate).toBe('1%')
      expect(backup?.text).toBe('Backup Visa')
      expect(backup?.kinds.map((k) => k.text)).toEqual(['Gas 3%'])
      expect(p.noBackup).toBeNull()

      const flights = booking(p, 'travel.flights')
      expect(flights?.pick?.cardId).toBe('chase-freedom-flex')
      expect(flights?.pick?.rate).toBe('5%')
      expect(flights?.pick?.via).toBe('Chase Travel')
      expect(flights?.credit).toBeNull()
      expect(flights?.also).toBe(
        'Chase Sapphire Preferred also earns 5% on flights.',
      )

      const hotels = booking(p, 'travel.hotels')
      expect(hotels?.pick?.cardId).toBe('chase-sapphire-preferred')
      expect(hotels?.pick?.via).toBe('Chase Travel')
      expect(hotels?.credit?.figure).toBe('$100')
      expect(hotels?.tie).toBe('credit')
      expect(hotels?.also).toBe(
        'Chase Freedom Flex and Amex Gold also earn 5% on hotels.',
      )
      expect(hotels?.why).toBe(
        "Chase Sapphire Preferred is named for its $100 hotel credit, which isn't used up. Once it is, the usual order comes back.",
      )
      expect(booking(p, 'travel.cruise')?.also).toBe(
        'Chase Sapphire Preferred also earns 5% on cruises.',
      )
      expect(booking(p, 'travel.car_rental')?.pick?.cardId).toBe(
        'chase-sapphire-preferred',
      )

      const rental = coverage(p, 'car_rental')
      expect(rental?.where).toBe('in Japan')
      expect(rental?.cardId).toBe('chase-sapphire-preferred')
      expect(rental?.coverage).toBe('primary')
      expect(rental?.terms).toBe('up to $60,000')
      expect(coverage(p, 'cell_phone')?.cardId).toBeNull()

      expect(p.credits.map((c) => [c.cardId, c.name, c.figure])).toEqual([
        ['chase-sapphire-preferred', 'Hotel credit', '$100'],
      ])
      expect(p.credits[0]?.detail).toBe(
        'Chase Sapphire Preferred, through Chase Travel',
      )
      expect(p.whileThere).toEqual([])
      expect(p.title).toBe('Japan · Mar 12 – Mar 22, 2027')
      expect(p.assumptions).toContain(
        'Purchases on the trip are ranked as on Mar 12, 2027, its first day.',
      )
    },
  )

  goldenTest(
    '#59b a U.S. trip without dates: no abroad section, the bookings and what to use there',
    () => {
      const p = plan(wallet(SAMPLE), 'US')
      expect(p.abroad).toBe(false)
      expect(p.localCurrency).toBeNull()
      expect(booking(p, 'travel.cruise')?.pick).toBeTruthy()
      expect(p.dates).toBeNull()
      expect(p.best).toBeNull()
      expect(p.alsoPack).toEqual([])
      expect(p.backup).toBeNull()
      expect(booking(p, 'travel.car_rental')?.pick?.cardId).toBe(
        'chase-sapphire-preferred',
      )
      const rental = coverage(p, 'car_rental')
      expect(rental?.where).toBe('in the U.S.')
      expect(rental?.cardId).toBe('chase-sapphire-preferred')
      expect(rental?.coverage).toBe('primary')
      // Uber Cash pays only in the U.S., so a U.S. trip lists it, by the
      // issuer's name for it and with what's left this month.
      expect(
        p.credits.map((c) => [c.cardId, c.name, c.figure, c.detail]),
      ).toEqual([
        [
          'chase-sapphire-preferred',
          'Hotel credit',
          '$100',
          'Chase Sapphire Preferred, through Chase Travel',
        ],
        ['amex-gold', 'Uber Cash', '$10', 'Amex Gold, this month'],
      ])
      expect(plan(wallet(SAMPLE), 'JP').credits.map((c) => c.creditId)).toEqual(
        ['chase-travel-hotels'],
      )
      const there = Object.fromEntries(
        p.whileThere.map((r) => [r.label, [r.card.cardId, r.card.rate]]),
      )
      expect(there['Dining']).toEqual(['amex-gold', '4%'])
      expect(there['Everything else']).toEqual(['sofi-unlimited-2', '2%'])
      expect(p.whileThere.at(-1)?.label).toBe('Everything else')
    },
  )

  goldenTest(
    '#59c no cards abroad: two no-fee cards on two networks, no-annual-fee bookings first, coverage as counts',
    () => {
      const p = plan(null, ABROAD)
      expect(p.scope).toBe('every card')
      expect(p.place).toBe('abroad')
      expect(p.best?.cardId).toBe('fidelity-rewards-visa-signature')
      expect(p.second?.cardId).toBe('sofi-unlimited-2')
      expect([p.best?.network, p.second?.network]).toEqual([
        'visa',
        'mastercard',
      ])
      expect(p.bestLine).toBe('No annual fee, no foreign fee, two networks.')
      expect(p.alsoPack).toEqual([])
      expect(p.credits).toEqual([])
      expect(booking(p, 'travel.flights')?.pick?.cardId).toBe(
        'chase-freedom-flex',
      )
      expect(booking(p, 'travel.hotels')?.pick?.cardId).toBe('usbank-smartly')
      expect(booking(p, 'travel.hotels')?.pick?.rate).toBe('6%')
      expect(booking(p, 'travel.flights')?.pick?.annualFee).toBe(0)
      expect(p.feeBook?.text).toBe(
        'Flights 8% · Hotels 12% · Car rentals 12% · Cruises 8%',
      )
      expect(p.feeBook?.picks.map((b) => b.pick?.cardId)).toEqual([
        'chase-sapphire-reserve',
        'citi-strata-elite',
        'citi-strata-elite',
        'chase-sapphire-reserve',
      ])
      expect(coverage(p, 'car_rental')?.count).toBe(8)
      expect(coverage(p, 'car_rental')?.text).toBe(
        '8 cards with primary coverage',
      )
      expect(coverage(p, 'cell_phone')?.count).toBe(12)
      expect(coverage(p, 'cell_phone')?.text).toBe('12 cards cover it')
    },
  )

  goldenTest(
    '#59d hotels tie at 5%: Sapphire Preferred is named while its $100 credit is unused, and the engine order comes back once it is used',
    () => {
      const open = plan(wallet(SAMPLE), 'US')
      expect(booking(open, 'travel.hotels')?.pick?.cardId).toBe(
        'chase-sapphire-preferred',
      )
      expect(booking(open, 'travel.hotels')?.credit?.creditId).toBe(
        'chase-travel-hotels',
      )

      const used = plan(
        wallet([
          'sofi-unlimited-2',
          'amex-gold',
          {
            id: 'chase-sapphire-preferred',
            anniversary: '03-01',
            credit_usage: {
              'chase-travel-hotels': { period: '2026', used: 100 },
            },
          },
          'chase-freedom-flex',
        ]),
        'US',
      )
      const hotels = booking(used, 'travel.hotels')
      expect(hotels?.pick?.cardId).toBe('chase-freedom-flex')
      expect(hotels?.credit).toBeNull()
      expect(hotels?.tie).toBe('engine')
      expect(used.credits.map((c) => c.creditId)).toEqual(['uber-cash'])

      const merchant = categoryResolution(catalog, 'travel.hotels', null)
      const answer = recommend(
        catalog,
        wallet(SAMPLE),
        {
          merchant: merchant.input,
          amount: null,
          channel: null,
          date: TODAY,
          country: 'US',
        },
        merchant,
        { travelSites: true, today: TODAY },
      )
      expect(answer.decision?.cardId).toBe('chase-freedom-flex')
    },
  )

  goldenTest(
    '#59e no card free of foreign fees: said once, with the no-fee cards from every card',
    () => {
      const p = plan(
        wallet(['chase-freedom-unlimited', 'citi-double-cash']),
        'GB',
      )
      expect(p.allCharge).toBe(
        'Every card here charges a foreign transaction fee abroad. With its 3% fee, this one costs the least: 1% of what you spend.',
      )
      expect(p.best?.cardId).toBe('citi-double-cash')
      expect(p.best?.rate).toBe('Costs 1%')
      expect(JSON.stringify(p)).not.toContain('−')
      expect(p.noFeeCards.map((c) => c.cardId)).toEqual([
        'fidelity-rewards-visa-signature',
        'sofi-unlimited-2',
      ])
    },
  )

  goldenTest('#59f one card: no backup on another network', () => {
    const p = plan(wallet(['sofi-unlimited-2']), 'JP')
    expect(p.best?.cardId).toBe('sofi-unlimited-2')
    expect(p.backup).toBeNull()
    expect(p.alsoPack).toEqual([])
    expect(p.noBackup).toBe('Your only card: no backup on another network.')
  })

  goldenTest(
    '#59g rental coverage by country: Freedom Flex at home, Amex Gold in Japan, none on file in Italy',
    () => {
      const w = wallet(['sofi-unlimited-2', 'amex-gold', 'chase-freedom-flex'])
      expect(coverage(plan(w, 'US'), 'car_rental')?.cardId).toBe(
        'chase-freedom-flex',
      )
      const japan = coverage(plan(w, 'JP'), 'car_rental')
      expect(japan?.cardId).toBe('amex-gold')
      expect(japan?.coverage).toBe('secondary')
      const italy = coverage(plan(w, 'IT'), 'car_rental')
      expect(italy?.where).toBe('in Italy')
      expect(italy?.cardId).toBeNull()
      expect(italy?.text).toBe("Amex Gold doesn't cover rental cars there.")
      expect(japan?.terms).toBeNull()
      expect(coverage(plan(w, ABROAD), 'car_rental')).toMatchObject({
        cardId: 'amex-gold',
        terms: 'Not for rentals in Australia, Italy or New Zealand.',
      })
      expect(coverage(plan(w, 'GB'), 'car_rental')?.where).toBe(
        'in the United Kingdom',
      )
    },
  )

  goldenTest(
    "#59v Active Cash's rental coverage doesn't book the car for a trip to Ireland, where its bank says it doesn't hold, and nothing says another card has none",
    () => {
      const w = wallet(['sofi-unlimited-2', 'wells-fargo-active-cash'])
      const home = plan(w, 'US')
      expect(booking(home, 'travel.car_rental')?.pick?.cardId).toBe(
        'wells-fargo-active-cash',
      )
      expect(coverage(home, 'car_rental')?.cardId).toBe(
        'wells-fargo-active-cash',
      )
      const ireland = plan(w, 'IE')
      expect(booking(ireland, 'travel.car_rental')?.pick?.cardId).toBe(
        'sofi-unlimited-2',
      )
      expect(coverage(ireland, 'car_rental')).toMatchObject({
        cardId: null,
        coverage: null,
        text: "Wells Fargo Active Cash doesn't cover rental cars there.",
      })
      const uk = plan(w, 'GB')
      expect(coverage(uk, 'car_rental')).toMatchObject({
        cardId: null,
        coverage: null,
        terms: null,
        text: "Check the bank's guide before relying on Wells Fargo Active Cash for rental car coverage there.",
      })
      const none = plan(wallet(['citi-double-cash']), 'US')
      for (const row of none.coverage) {
        expect(row.text).toBe('earnrate has none on file')
        expect(row.text.length).toBeLessThanOrEqual(
          'None of your cards has it'.length,
        )
      }
    },
  )

  goldenTest(
    '#59h Strata Premier and Venture X: the $300 travel credit names Venture X for hotels and car rentals; once used, Premier is the engine pick with its $500-stay hotel credit and no credit tie',
    () => {
      const open = plan(
        wallet(['citi-strata-premier', 'capital-one-venture-x']),
        'US',
      )
      for (const category of ['travel.hotels', 'travel.car_rental']) {
        const b = booking(open, category)
        expect(b?.pick?.cardId).toBe('capital-one-venture-x')
        expect(b?.pick?.rate).toBe('10%')
        expect(b?.tie).toBe('credit')
        expect(b?.credit?.creditId).toBe('capital-one-travel')
        expect(b?.why).toBe(
          "Capital One Venture X Rewards is named for its $300 travel credit, which isn't used up. Once it is, the usual order comes back.",
        )
      }

      const used = plan(
        wallet([
          'citi-strata-premier',
          {
            id: 'capital-one-venture-x',
            anniversary: '03-01',
            credit_usage: {
              'capital-one-travel': { period: '2026', used: 300 },
            },
          },
        ]),
        'US',
      )
      const hotels = booking(used, 'travel.hotels')
      expect(hotels?.pick?.cardId).toBe('citi-strata-premier')
      expect(hotels?.tie).toBe('engine')
      expect(hotels?.why).toBeNull()
      expect(hotels?.also).toBe(
        'Capital One Venture X Rewards also earns 10% on hotels.',
      )
      expect(hotels?.credit?.creditId).toBe('annual-hotel-benefit')
      expect(hotels?.credit?.terms).toBe('with a purchase of $500 or more')
      expect(hotels?.credit?.detail).toBe(
        'Citi Strata Premier, through Citi Travel, with a purchase of $500 or more',
      )
      const cars = booking(used, 'travel.car_rental')
      expect(cars?.pick?.cardId).toBe('citi-strata-premier')
      expect(cars?.tie).toBe('engine')
      expect(cars?.credit).toBeNull()
      expect(cars?.why).toBeNull()
      expect(used.credits.map((c) => [c.creditId, c.terms])).toEqual([
        ['annual-hotel-benefit', 'with a purchase of $500 or more'],
      ])
    },
  )

  goldenTest(
    "#59i the engine's own pick holding the credit is no credit tie: Venture X beside Venture X Business",
    () => {
      const p = plan(
        wallet(['capital-one-venture-x', 'capital-one-venture-x-business']),
        'US',
      )
      const hotels = booking(p, 'travel.hotels')
      expect(hotels?.pick?.cardId).toBe('capital-one-venture-x')
      expect(hotels?.tie).toBe('engine')
      expect(hotels?.why).toBeNull()
      expect(hotels?.credit?.creditId).toBe('capital-one-travel')
    },
  )

  goldenTest(
    "#59j Autograph Journey's airline credit shows its $50 minimum on the chip and under credits to use",
    () => {
      const p = plan(wallet(['wells-fargo-autograph-journey']), 'US')
      const flights = booking(p, 'travel.flights')
      expect(flights?.tie).toBeNull()
      expect(flights?.credit?.creditId).toBe('airline-credit')
      expect(flights?.credit?.detail).toBe(
        'Wells Fargo Autograph Journey, with a purchase of $50 or more',
      )
      expect(p.credits.map((c) => c.terms)).toEqual([
        'with a purchase of $50 or more',
      ])
    },
  )

  goldenTest(
    '#59k every card charges a foreign fee in France: a kind that earns nothing after the fee is no reason to pack a card',
    () => {
      const p = plan(
        wallet([
          'citi-double-cash',
          'amex-blue-cash-everyday',
          'chase-freedom-unlimited',
        ]),
        'FR',
      )
      expect(JSON.stringify(p.alsoPack)).not.toContain('0%')
      expect(
        p.alsoPack.map((r) => [r.card.cardId, r.kinds.length, r.text]),
      ).toEqual([['chase-freedom-unlimited', 0, 'Backup Visa']])
    },
  )

  goldenTest(
    "#59l place names: the caller's name, the code's name, and abroad for a code with none",
    () => {
      const w = wallet(['sofi-unlimited-2'])
      const given = plan(w, 'NL', null, { name: 'Holland', the: false })
      expect(given.place).toBe('Holland')
      expect(coverage(given, 'car_rental')?.where).toBe('in Holland')
      for (const [code, where] of [
        ['NL', 'in the Netherlands'],
        ['PH', 'in the Philippines'],
        ['BS', 'in the Bahamas'],
        ['MV', 'in the Maldives'],
        ['JP', 'in Japan'],
      ] as const)
        expect(coverage(plan(w, code), 'car_rental')?.where).toBe(where)
      const unknown = plan(w, 'XX', JAPAN_DATES)
      expect(unknown.place).toBe('abroad')
      expect(unknown.title).toBe('Abroad · Mar 12 – Mar 22, 2027')
      expect(coverage(unknown, 'car_rental')?.where).toBe('abroad')
      expect(unknown.best?.cardId).toBe('sofi-unlimited-2')
    },
  )

  goldenTest('#59m a trip that ends before it starts is refused', () => {
    expect(() =>
      plan(wallet(SAMPLE), 'JP', { from: '2027-03-22', to: '2027-03-12' }),
    ).toThrow('the trip ends 2027-03-12, before it starts 2027-03-22')
    expect(
      plan(wallet(SAMPLE), 'JP', { from: '2027-03-12', to: '2027-03-12' }).dates
        ?.text,
    ).toBeTruthy()
  })

  goldenTest(
    '#59n Venture X, Venture X Business and Strata Premier: Venture X is named for its credit, with no promise of the usual order, since Venture X Business would be named for its own next',
    () => {
      const p = plan(
        wallet([
          'capital-one-venture-x',
          'capital-one-venture-x-business',
          'citi-strata-premier',
        ]),
        'US',
      )
      for (const category of ['travel.hotels', 'travel.car_rental']) {
        const b = booking(p, category)
        expect(b?.pick?.cardId).toBe('capital-one-venture-x')
        expect(b?.tie).toBe('credit')
        expect(b?.why).toBe(
          "Capital One Venture X Rewards is named for its $300 travel credit, which isn't used up.",
        )
      }
      expect(booking(p, 'travel.hotels')?.also).toBe(
        'Citi Strata Premier and Capital One Venture X Business also earn 10% on hotels.',
      )

      const next = plan(
        wallet([
          {
            id: 'capital-one-venture-x',
            anniversary: '03-01',
            credit_usage: {
              'capital-one-travel': { period: '2026', used: 300 },
            },
          },
          'capital-one-venture-x-business',
          'citi-strata-premier',
        ]),
        'US',
      )
      const hotels = booking(next, 'travel.hotels')
      expect(hotels?.pick?.cardId).toBe('capital-one-venture-x-business')
      expect(hotels?.tie).toBe('credit')
    },
  )

  goldenTest(
    "#59o part of the hotel credit used: Sapphire Preferred is named for it while it isn't used up, with what's left",
    () => {
      const p = plan(
        wallet([
          'sofi-unlimited-2',
          'amex-gold',
          {
            id: 'chase-sapphire-preferred',
            anniversary: '03-01',
            credit_usage: {
              'chase-travel-hotels': { period: '2026', used: 40 },
            },
          },
          'chase-freedom-flex',
        ]),
        'US',
      )
      const hotels = booking(p, 'travel.hotels')
      expect(hotels?.pick?.cardId).toBe('chase-sapphire-preferred')
      expect(hotels?.credit?.figure).toBe('$60')
      expect(hotels?.why).toBe(
        "Chase Sapphire Preferred is named for its hotel credit, which isn't used up. Once it is, the usual order comes back.",
      )
    },
  )

  goldenTest(
    '#59p a blank place name falls back to the code\'s, and a name with its own "the" keeps one',
    () => {
      const w = wallet(['sofi-unlimited-2'])
      for (const name of ['', '   '])
        expect(
          coverage(plan(w, 'NL', null, { name, the: false }), 'car_rental')
            ?.where,
        ).toBe('in the Netherlands')
      const own = plan(w, 'NL', null, { name: 'the Netherlands', the: true })
      expect(own.place).toBe('Netherlands')
      expect(coverage(own, 'car_rental')?.where).toBe('in the Netherlands')
      const capital = plan(w, 'BS', JAPAN_DATES, {
        name: 'The Bahamas',
        the: false,
      })
      expect(coverage(capital, 'car_rental')?.where).toBe('in the Bahamas')
      expect(capital.title).toBe('Bahamas · Mar 12 – Mar 22, 2027')
    },
  )

  goldenTest(
    "#59q the morning before: abroad, the cards to pack and the backup; in the U.S., the card to rent with and the one for dining; only the person's cards",
    () => {
      expect(tripReminder(plan(wallet(SAMPLE), 'JP', JAPAN_DATES))).toEqual({
        title: 'Japan tomorrow',
        body: `Pack SoFi Unlimited 2% and Amex Gold. Chase Sapphire Preferred is your backup. ${LOCAL_CURRENCY}`,
        line: `Japan tomorrow: pack SoFi Unlimited 2% and Amex Gold. Chase Sapphire Preferred is your backup. ${LOCAL_CURRENCY}`,
      })
      expect(
        tripReminder(
          plan(wallet(SAMPLE), 'GB', JAPAN_DATES, { name: 'U.K.', the: true }),
        )?.title,
      ).toBe('The U.K. tomorrow')
      expect(tripReminder(plan(wallet(SAMPLE), 'US', JAPAN_DATES))).toEqual({
        title: 'Your trip tomorrow',
        body: 'Rent the car with Chase Sapphire Preferred for its primary coverage. Amex Gold for dining.',
        line: 'Your trip tomorrow: rent the car with Chase Sapphire Preferred for its primary coverage. Amex Gold for dining.',
      })
      expect(
        tripReminder(plan(wallet(['sofi-unlimited-2']), 'JP', JAPAN_DATES))
          ?.body,
      ).toBe(`Pack SoFi Unlimited 2%. ${LOCAL_CURRENCY}`)
      const freedom = tripReminder(
        plan(wallet(['chase-freedom-flex']), 'US', JAPAN_DATES),
      )
      expect(freedom?.body).toMatch(/^Rent the car with Chase Freedom Flex/)
    },
  )

  goldenTest(
    '#59r three or more other cards tie: the first is named and the rest counted, never "and 1 more"',
    () => {
      const short: Record<string, string> = {
        'chase-freedom-flex': 'Flex',
        'chase-freedom-unlimited': 'Unlimited',
        'amex-gold': 'Gold',
        'chase-sapphire-preferred': 'Sapphire',
      }
      const p = tripPlan(catalog, {
        wallet: wallet([
          'chase-sapphire-preferred',
          'chase-freedom-flex',
          'chase-freedom-unlimited',
          'amex-gold',
        ]),
        country: 'US',
        dates: null,
        place: null,
        today: TODAY,
        nameOf: (id) => short[id] ?? id,
      })
      expect(booking(p, 'travel.hotels')?.also).toBe(
        'Flex and 2 more also earn 5% on hotels.',
      )
      expect(booking(p, 'travel.flights')?.also).toBe(
        'Unlimited and Sapphire also earn 5% on flights.',
      )
    },
  )

  goldenTest(
    "#59s a wallet of cards whose rewards spend only at their brand gets no pick to book or use at home, and abroad packs the Abroad tab's card",
    () => {
      const gapTjx = wallet([
        'barclays-gap-encore-mastercard',
        'tjx-rewards-platinum-mastercard',
      ])
      for (const country of ['US', 'JP']) {
        const p = plan(gapTjx, country, JAPAN_DATES)
        for (const b of p.book) {
          expect(b.pick).toBeNull()
          expect(b.noneSpendable).toBe(
            'None of your cards earns rewards you can spend here.',
          )
        }
        expect(p.alsoPack).toEqual([])
        expect(p.backup).toBeNull()
        expect(p.whileThere).toEqual([])
      }
      const home = plan(gapTjx, 'US', JAPAN_DATES)
      expect(home.best).toBeNull()
      expect(tripReminder(home)).toBeNull()

      const japan = plan(gapTjx, 'JP', JAPAN_DATES)
      expect(japan.best?.cardId).toBe(abroadPick(gapTjx))
      expect(japan.best?.cardId).toBe('tjx-rewards-platinum-mastercard')
      expect(japan.best?.rate).toBe('1% · TJX only')
      expect(japan.noBackup).toBe('All of your cards are on Mastercard.')
      expect(tripReminder(japan)?.body).toBe(
        `Pack TJX Rewards Platinum Mastercard. ${LOCAL_CURRENCY}`,
      )

      const withFlex = plan(
        wallet(['barclays-gap-encore-mastercard', 'chase-freedom-flex']),
        'JP',
      )
      expect(withFlex.best?.cardId).toBe('chase-freedom-flex')
      const hotels = booking(withFlex, 'travel.hotels')
      expect(hotels?.pick?.rate).toBe('5%')
      expect(hotels?.noneSpendable).toBeNull()
    },
  )

  goldenTest(
    '#59t abroad a brand-only card with no foreign fee is packed over a card whose fee costs money there',
    () => {
      const w = wallet(['citi-double-cash', 'capital-one-rei-co-op-mastercard'])
      const p = plan(w, 'JP', JAPAN_DATES)
      expect(p.best?.cardId).toBe(abroadPick(w))
      expect(p.best?.cardId).toBe('capital-one-rei-co-op-mastercard')
      expect(p.best?.rate).toBe('1.5% · REI only')
      expect(booking(p, 'travel.hotels')?.pick?.cardId).toBe('citi-double-cash')
      expect(tripReminder(p)?.body).toBe(
        `Pack REI Co-op Mastercard. ${LOCAL_CURRENCY}`,
      )
    },
  )

  goldenTest(
    "#59u Amex Gold and Platinum in Japan: no U.S.-only credit (Uber Cash, Resy, dining, Dunkin') is listed, booked with or packed for; a U.S. trip lists Uber Cash",
    () => {
      const w = wallet(['sofi-unlimited-2', 'amex-gold', 'amex-platinum'])
      const said = (p: TripPlan) => JSON.stringify(p)
      const usOnly = /Uber Cash|Resy|Dunkin|[Dd]ining credit/

      const japan = plan(w, 'JP', JAPAN_DATES)
      expect(japan.credits).toEqual([])
      expect(japan.book.every((b) => b.credit === null)).toBe(true)
      expect(said(japan)).not.toMatch(usOnly)
      expect(said(plan(w, ABROAD))).not.toMatch(usOnly)

      const home = plan(w, 'US')
      expect(home.credits.map((c) => [c.cardId, c.creditId])).toEqual(
        expect.arrayContaining([
          ['amex-gold', 'uber-cash'],
          ['amex-platinum', 'uber-cash'],
        ]),
      )

      // Without the trip tag's own us_only, the issuer's limit on file
      // (us_only_credits) still keeps Uber Cash off a trip abroad.
      const perks = catalog.perks
      if (perks === undefined) throw new Error('no perks file')
      const untagged = {
        ...catalog,
        perks: {
          ...perks,
          trip_credits: (perks.trip_credits ?? []).map(
            ({ us_only: _, ...t }) => t,
          ),
        },
      }
      const run = (country: string) =>
        tripPlan(untagged, {
          wallet: w,
          country,
          dates: null,
          place: null,
          today: TODAY,
        }).credits.map((c) => c.creditId)
      expect(run('JP')).toEqual([])
      expect(run('US')).toEqual(['uber-cash', 'uber-cash'])
    },
  )

  goldenTest(
    "#59p a trip after the quarter turns is ranked on its first day: Freedom Flex's Q4 dining bonus doesn't hide Amex Gold's dining",
    () => {
      const w = wallet([
        'amex-gold',
        'chase-sapphire-preferred',
        {
          id: 'chase-freedom-flex',
          activated: ['q4-2026-grocery', 'q4-2026-dining'],
        },
        'citi-double-cash',
      ])
      const at = (dates: { from: string; to: string } | null) => {
        const p = tripPlan(catalog, {
          wallet: w,
          country: 'JP',
          dates,
          place: null,
          today: '2026-12-14',
        })
        return {
          best: p.best?.cardId,
          gold: p.alsoPack
            .find((r) => r.card.cardId === 'amex-gold')
            ?.kinds.map((k) => k.text),
        }
      }
      expect(at({ from: '2027-01-22', to: '2027-01-31' })).toEqual({
        best: 'chase-freedom-flex',
        gold: ['Dining 4%', 'Flights & travel 3%'],
      })
      const december = {
        best: 'chase-freedom-flex',
        gold: ['Flights & travel 3%'],
      }
      expect(at({ from: '2026-12-20', to: '2026-12-28' })).toEqual(december)
      expect(at(null)).toEqual(december)
    },
  )
})
