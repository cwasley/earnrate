import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import {
  answer,
  reminders,
  savedTrip,
  travel,
  useCatalog,
  walletHome,
} from '../ios/engine/entry.ts'

const today = '2026-12-18'
const SAMPLE = {
  cards: [
    { id: 'sofi-unlimited-2' },
    { id: 'amex-gold' },
    { id: 'chase-sapphire-preferred' },
    { id: 'chase-freedom-flex' },
  ],
}
const CRUISE = {
  country: 'BS',
  from: '2027-02-01',
  to: '2027-02-08',
  remind: true,
  cruise: { line: 'royal-caribbean', from: 'US', ports: ['BS', 'MX'] },
}

beforeAll(async () => {
  useCatalog(await loadCatalog())
})

describe('the saved cruise', () => {
  test('keeps the line, where it sails from and the ports', () => {
    const t = savedTrip(CRUISE, today)
    expect(t?.cruise?.line).toBe('royal-caribbean')
    expect(t?.cruise?.from.code).toBe('US')
    expect(t?.cruise?.ports.map((p) => p.code)).toEqual(['BS', 'MX'])
  })

  test('a line no longer listed reads as another line, a port it doesnt know as no cruise', () => {
    expect(
      savedTrip(
        { ...CRUISE, cruise: { ...CRUISE.cruise, line: 'not-a-line' } },
        today,
      )?.cruise?.line,
    ).toBeNull()
    const t = savedTrip(
      { ...CRUISE, cruise: { ...CRUISE.cruise, ports: ['XX'] } },
      today,
    )
    expect(t?.country.code).toBe('BS')
    expect(t?.cruise).toBeNull()
    expect(
      savedTrip({ ...CRUISE, cruise: { ...CRUISE.cruise, ports: [] } }, today)
        ?.cruise,
    ).toBeNull()
  })

  test('a trip saved before cruises reads as before', () => {
    const { cruise: _, ...plain } = CRUISE
    expect(savedTrip(plain, today)?.cruise).toBeNull()
    expect(
      travel({ wallet: SAMPLE, today, trip: plain }).trip.cruise,
    ).toBeNull()
  })

  test('a port in Puerto Rico is a place a cruise can stop', () => {
    const t = savedTrip(
      {
        ...CRUISE,
        country: 'PR',
        cruise: { ...CRUISE.cruise, ports: ['PR', 'VI'] },
      },
      today,
    )
    expect(t?.cruise?.ports.map((p) => p.name)).toEqual([
      'Puerto Rico',
      'U.S. Virgin Islands',
    ])
  })

  test('a territory is a cruise place only: off a cruise it is no trip, and the sheet lists it nowhere else', () => {
    const { cruise: _, ...plain } = CRUISE
    expect(savedTrip({ ...plain, country: 'PR' }, today)).toBeNull()
    const sheet = travel({ wallet: SAMPLE, today }).trip.sheet
    const tripCodes = [...sheet.common, ...sheet.all].map((c) => c.code)
    expect(tripCodes).not.toContain('PR')
    expect(sheet.cruise.portAll.map((c) => c.code)).toContain('PR')
  })

  test('a cruise can sail from San Juan', () => {
    const trip = {
      ...CRUISE,
      country: 'BB',
      cruise: { line: null, from: 'PR', ports: ['BB', 'AG'] },
    }
    expect(savedTrip(trip, today)?.cruise?.from.code).toBe('PR')
    expect(travel({ wallet: SAMPLE, today, trip }).trip.cruise?.flags).toBe(
      '🇵🇷🇧🇧🇦🇬',
    )
  })

  test('the Plans tile names the line, or says Cruise', () => {
    const tile = (cruise: {
      line: string | null
      from: string
      ports: string[]
    }) =>
      walletHome({
        wallet: SAMPLE,
        today,
        trip: { ...CRUISE, cruise },
      }).plans.tiles.find((t) => t.id === 'trip')?.value
    expect(tile(CRUISE.cruise)).toBe(
      'Royal Caribbean ·\u00a0in\u00a045\u00a0days',
    )
    expect(tile({ ...CRUISE.cruise, line: null })).toMatch(/^Cruise ·/)
    expect(tile({ ...CRUISE.cruise, line: 'regent-seven-seas' })).toMatch(
      /^Cruise ·/,
    )
  })
})

describe('the trip page in cruise mode', () => {
  test('header, then book the cruise, onboard, in port, excursions and getting to the ship', () => {
    const c = travel({ wallet: SAMPLE, today, trip: CRUISE }).trip.cruise
    expect(c).not.toBeNull()
    if (c === null) return
    expect([c.line, c.flags, c.places, c.when]).toEqual([
      'Royal Caribbean',
      '🇧🇸🇲🇽',
      'Bahamas and Mexico',
      'Feb 1 to 8, 2027',
    ])
    expect(c.modeAuto).toBe(
      'Comes on by itself for the cruise, Feb 1 to 8, 2027.',
    )
    expect(c.order).toEqual([
      'cruise',
      'onboard',
      'port',
      'excursions',
      'book',
      'coverage',
      'credits',
    ])
    expect(
      c.book.tiles.map((t) => [t.label, t.card?.id, t.rate, t.via]),
    ).toEqual([
      ['Cruise', 'chase-freedom-flex', '5%', 'via Chase Travel'],
      ['With Royal Caribbean', 'chase-sapphire-preferred', '2%', null],
    ])
    expect(c.onboard.pick?.card.id).toBe('sofi-unlimited-2')
    expect(c.onboard.pick?.chips.map((x) => x.text)).toEqual([
      'No foreign fee',
      'Mastercard',
    ])
    expect(c.port.groups).toHaveLength(1)
    expect(c.port.groups[0]?.rows.map((r) => r.card.id)).toEqual([
      'sofi-unlimited-2',
      'amex-gold',
      'chase-sapphire-preferred',
    ])
    expect(c.port.groups[0]?.local?.local).toBe('Local currency')
    expect(c.excursions.rows.map((r) => [r.title, r.card?.id])).toEqual([
      ['Booked with Royal Caribbean', 'sofi-unlimited-2'],
      ['Booked in port', 'sofi-unlimited-2'],
    ])
    expect([c.state.bookTitle, c.state.bookNote]).toEqual([
      'Book with',
      'Getting to the ship',
    ])
    expect(c.state.tiles.map((t) => t.label)).toEqual(['Flights', 'Hotels'])
    expect(c.state.rental).toBeNull()
  })

  test('during the cruise, onboard and in port come first and the switch says until when', () => {
    const c = travel({
      wallet: SAMPLE,
      today: '2027-02-03',
      trip: CRUISE,
    }).trip.cruise
    expect(c?.order.slice(0, 2)).toEqual(['onboard', 'port'])
    expect(c?.modeAuto).toBeNull()
    expect(c?.modeOn).toBe('On for the cruise, through Feb 8.')
  })

  test('Alaska: U.S. ports and Canada apart, and the switch goes by the phone', () => {
    const c = travel({
      wallet: SAMPLE,
      today,
      trip: {
        ...CRUISE,
        country: 'CA',
        cruise: { line: null, from: 'US', ports: ['US', 'CA'] },
      },
    }).trip.cruise
    expect(c?.line).toBe('Cruise')
    expect(c?.places).toBe('U.S. and Canada')
    expect(c?.modeAuto).toBe('Comes on by itself when your phone is in Canada.')
    expect(c?.port.groups.map((g) => [g.title, g.note])).toEqual([
      ['U.S. ports', 'Your usual cards'],
      ['Canada', 'No foreign fee'],
    ])
    expect(c?.port.groups[1]?.local?.local).toBe('Canadian dollars')
  })

  test('U.S. ports: a card that earns different rates gets a row for each rate', () => {
    const one = { cards: [{ id: 'chase-sapphire-preferred' }] }
    const usRows = (ports: string[], country: string) => {
      const c = travel({
        wallet: one,
        today,
        trip: { ...CRUISE, country, cruise: { line: null, from: 'US', ports } },
      }).trip.cruise
      const group = c?.port.groups.find((g) => g.title !== 'Canada')
      return (group?.rows ?? []).map((r) => [
        r.rate,
        r.chips.map((x) => x.text),
      ])
    }
    const mixed = usRows(['US', 'CA'], 'CA')
    expect(mixed).toContainEqual(['1%', ['Everything else']])
    expect(mixed.find(([rate]) => rate === '3%')?.[1]).not.toContain(
      'Everything else',
    )
    expect(usRows(['US'], 'US')).toEqual(mixed)
  })

  test('with no cards: every card, and a way to add them', () => {
    const c = travel({ today, trip: CRUISE }).trip.cruise
    expect(c?.order.at(-1)).toBe('addCards')
    expect(c?.port.groups[0]?.rows).toHaveLength(2)
  })

  test('the sheet lists the lines, the common places to sail from and port countries', () => {
    const s = travel({ wallet: SAMPLE, today }).trip.sheet.cruise
    expect(s.lines.map((l) => l.id)).toContain('royal-caribbean')
    expect(s.fromCommon.map((c) => c.code)).toEqual(['US', 'CA', 'GB', 'IT'])
    expect(s.portCommon[0]?.code).toBe('BS')
    expect(s.portCommon.at(-1)?.code).toBe('US')
    expect(s.portAll.map((c) => c.code)).toEqual(
      expect.arrayContaining(['US', 'PR', 'VI', 'MX']),
    )
  })
})

describe('the onboard account', () => {
  const onboard = (line: string | null, from: string, ports: string[]) =>
    travel({
      wallet: SAMPLE,
      today,
      trip: {
        ...CRUISE,
        country: [from, ...ports].find((c) => c !== 'US') ?? 'US',
        cruise: { line, from, ports },
      },
    }).trip.cruise?.onboard

  test('the trip and answer agree on a Norwegian onboard charge', () => {
    const wallet = {
      cards: [
        { id: 'bank-of-america-norwegian-cruise-line' },
        { id: 'chase-sapphire-preferred' },
      ],
    }
    const trip = {
      ...CRUISE,
      cruise: { ...CRUISE.cruise, line: 'norwegian-cruise-line' },
    }
    const plan = travel({ wallet, today, trip }).trip.cruise
    const asked = answer({ wallet, today, query: 'NCL BLISS ONBOARD' })
    expect(asked.pick?.cardId).toBe('bank-of-america-norwegian-cruise-line')
    expect(plan?.onboard.pick?.card.id).toBe(asked.pick?.cardId)
  })

  test('a tile for each fact the line states, and where each comes from', () => {
    const o = onboard('norwegian-cruise-line', 'US', ['BS'])
    expect(o?.facts.map((f) => [f.label, f.value])).toEqual([
      ['Billed in', 'U.S. dollars'],
      ['Charged', 'At the end'],
      ['First hold', 'Up to $300'],
    ])
    expect(o?.sources.map((x) => x.title)).toEqual([
      "Where the bill's currency comes from",
      'Where the charge and hold come from',
    ])
    expect(o?.sources[0]?.lines).toEqual([
      '“The currency used on board our ships is the U.S. dollar.” ncl.com',
    ])
  })

  test('Royal Caribbean shows only a warning for its initial hold', () => {
    const account = onboard('royal-caribbean', 'US', ['BS'])
    expect(account?.facts.find((f) => f.id === 'hold')?.value).toBe(
      'An initial hold may reduce your available credit.',
    )
    expect(JSON.stringify(account)).not.toMatch(/\$(100|99\.75)/)
  })

  test('a hold per person a day, charged as you go, a hold in pounds', () => {
    expect(onboard('holland-america', 'US', ['CA'])?.facts.at(-1)?.value).toBe(
      '$30 a person a day',
    )
    expect(
      onboard('disney-cruise-line', 'US', ['BS'])?.facts.map((f) => f.value),
    ).toEqual(['U.S. dollars', 'As you go'])
    expect(
      onboard('po-cruises', 'GB', ['ES'])?.facts.map((f) => f.value),
    ).toEqual(['Pounds', '£50'])
  })

  test('a hold is the first one only where the line says it is initial', () => {
    const label = (line: string, from: string, ports: string[]) =>
      onboard(line, from, ports)?.facts.find((f) => f.id === 'hold')?.label
    expect(label('celebrity-cruises', 'US', ['BS'])).toBe('First hold')
    expect(label('holland-america', 'US', ['CA'])).toBe('First hold')
    expect(label('virgin-voyages', 'US', ['BS'])).toBe('First hold')
    expect(label('po-cruises', 'GB', ['ES'])).toBe('Hold')
  })

  test('billed by itinerary: euros in the Mediterranean, nothing when the ports leave it open', () => {
    const med = onboard('msc-cruises', 'IT', ['ES', 'FR'])
    expect(med?.facts.map((f) => [f.value, f.currency])).toEqual([
      ['Euros', 'EUR'],
    ])
    expect(med).not.toHaveProperty('factNote')
    expect(onboard('msc-cruises', 'GB', ['NO'])?.facts).toEqual([])
    expect(onboard('msc-cruises', 'GB', ['NO'])?.sources).toEqual([])
  })

  test("no tile for a bill in the ship's own currency, but its words are kept", () => {
    const o = onboard('carnival', 'US', ['BS'])
    expect(o?.facts).toEqual([])
    expect(o?.sources.map((x) => x.title)).toEqual([
      "Where the bill's currency comes from",
    ])
    expect(o?.sources[0]?.lines[0]).toContain(
      'functional currency of the Vessel',
    )
  })

  test('no tiles for a line with nothing on file, or another line', () => {
    expect(onboard('cunard', 'GB', ['FR'])?.facts).toEqual([])
    expect(onboard(null, 'US', ['BS'])?.facts).toEqual([])
  })
})

describe('nights on land before and after the cruise', () => {
  const ROME = {
    country: 'IT',
    from: '2027-03-01',
    to: '2027-03-11',
    remind: true,
    cruise: {
      line: 'msc-cruises',
      from: 'IT',
      ports: ['ES', 'FR'],
      nightsBefore: 3,
    },
  }

  test('are kept with the cruise, and an older cruise has none', () => {
    expect(savedTrip(ROME, today)?.cruise).toMatchObject({
      before: 3,
      after: 0,
    })
    expect(savedTrip(CRUISE, today)?.cruise).toMatchObject({
      before: 0,
      after: 0,
    })
  })

  test('none from the U.S., and none that leave no night aboard', () => {
    const from = (cruise: object) =>
      savedTrip({ ...ROME, cruise: { ...ROME.cruise, ...cruise } }, today)
        ?.cruise
    expect(from({ from: 'US' })?.before).toBe(0)
    expect(from({ nightsBefore: 5, nightsAfter: 5 })).toMatchObject({
      before: 0,
      after: 0,
    })
    expect(from({ nightsBefore: 5, nightsAfter: 4 })).toMatchObject({
      before: 5,
      after: 4,
    })
    expect(from({ nightsBefore: -1, nightsAfter: 1.5 })).toMatchObject({
      before: 0,
      after: 0,
    })
  })

  test('the page: the stay under the header, booking first, the hotel nights and In port', () => {
    const c = travel({ wallet: SAMPLE, today, trip: ROME }).trip.cruise
    expect(c?.when).toBe(
      'Mar 1 to 11, 2027\u00a0· 3\u00a0nights in Italy first',
    )
    expect(c?.modeAuto).toBe(
      'Comes on by itself for the trip, Mar 1 to 11, 2027.',
    )
    expect(c?.order.slice(0, 3)).toEqual(['book', 'cruise', 'onboard'])
    expect(c?.state.tiles.map((t) => t.label)).toEqual([
      'Flights',
      'Hotels · 3 nights',
    ])
    expect(c?.port.stay).toBe('And in Italy before you sail.')
    const both = travel({
      wallet: SAMPLE,
      today,
      trip: { ...ROME, cruise: { ...ROME.cruise, nightsAfter: 2 } },
    }).trip.cruise
    expect(both?.when).toBe(
      'Mar 1 to 11, 2027\u00a0· 3\u00a0nights in Italy first, 2 after',
    )
    expect(both?.port.stay).toBe('And in Italy before and after the cruise.')
    expect(both?.state.tiles.map((t) => t.label)).toContain('Hotels · 5 nights')
  })

  test('in Rome before it sails, In port leads; aboard, the onboard account does', () => {
    const at = (day: string) =>
      travel({ wallet: SAMPLE, today: day, trip: ROME }).trip.cruise
    expect(at('2027-03-02')?.order.slice(0, 2)).toEqual(['port', 'onboard'])
    expect(at('2027-03-02')?.modeOn).toBe('On for the trip, through Mar 11.')
    expect(at('2027-03-04')?.order.slice(0, 2)).toEqual(['onboard', 'port'])
    expect(
      travel({
        wallet: SAMPLE,
        today: '2027-03-10',
        trip: { ...ROME, cruise: { ...ROME.cruise, nightsAfter: 2 } },
      }).trip.cruise?.order.slice(0, 2),
    ).toEqual(['port', 'onboard'])
  })

  test('the morning before names the place it flies to', () => {
    const [m] = reminders({
      wallet: SAMPLE,
      today: '2027-02-27',
      trip: ROME,
      deadlines: false,
    }).mornings
    expect(m).toMatchObject({
      id: 'trip-IT-2027-03-01',
      on: '2027-02-28',
      title: 'Italy tomorrow',
    })
    expect(m?.body).toContain(
      'on the onboard account and use it in Italy and in port.',
    )
  })
})

describe('the morning before a cruise', () => {
  test('the onboard card, port, backup and the currency line', () => {
    const [m] = reminders({
      wallet: SAMPLE,
      today: '2027-01-30',
      trip: CRUISE,
      deadlines: false,
    }).mornings
    expect(m).toMatchObject({
      id: 'trip-BS-2027-02-01',
      on: '2027-01-31',
      title: 'Royal Caribbean tomorrow',
      body: 'Put SoFi Unlimited 2% on the onboard account and use it in port. Sapphire Preferred is your backup. If a card machine offers dollars, choose the local currency.',
    })
  })

  test('a long line name says the cruise instead', () => {
    const [m] = reminders({
      wallet: SAMPLE,
      today: '2027-01-30',
      trip: {
        ...CRUISE,
        cruise: { ...CRUISE.cruise, line: 'regent-seven-seas' },
      },
      deadlines: false,
    }).mornings
    expect(m?.title).toBe('Your cruise tomorrow')
  })
})
