import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { recommend, ABROAD } from '../../src/engine/recommend.ts'
import { tripPlan, type TripPlan } from '../../src/engine/trip.ts'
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
) => tripPlan(catalog, { wallet: w, country, dates, today: TODAY })

const booking = (p: TripPlan, category: string) =>
  p.book.find((b) => b.category === category)

const coverage = (p: TripPlan, kind: 'car_rental' | 'cell_phone') =>
  p.coverage.find((c) => c.kind === kind)

describe('#59 the trip page', () => {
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

      const hotels = booking(p, 'travel.hotels')
      expect(hotels?.pick?.cardId).toBe('chase-sapphire-preferred')
      expect(hotels?.pick?.via).toBe('Chase Travel')
      expect(hotels?.credit?.figure).toBe('$100')
      expect(hotels?.tie).toBe('credit')
      expect(hotels?.also).toBe(
        'Chase Freedom Flex and Amex Gold also earn 5% on hotels.',
      )
      expect(hotels?.why).toBe(
        "Chase Sapphire Preferred is named for its $100 hotel credit, which isn't marked used. Once it is, the usual order comes back.",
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
      expect(p.credits.map((c) => c.cardId)).toEqual([
        'chase-sapphire-preferred',
      ])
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
      expect(p.feeBook?.text).toBe('Flights 8% · Hotels 12% · Car rentals 12%')
      expect(p.feeBook?.picks.map((b) => b.pick?.cardId)).toEqual([
        'chase-sapphire-reserve',
        'citi-strata-elite',
        'citi-strata-elite',
      ])
      expect(coverage(p, 'car_rental')?.count).toBe(9)
      expect(coverage(p, 'car_rental')?.text).toBe(
        '9 cards with primary coverage',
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
      expect(used.credits).toEqual([])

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
      expect(coverage(plan(w, 'GB'), 'car_rental')?.where).toBe(
        'in the United Kingdom',
      )
    },
  )
})
