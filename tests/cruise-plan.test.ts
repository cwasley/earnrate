import { beforeAll, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import {
  CRUISE_TEXT,
  cruiseLines,
  cruiseMixed,
  cruisePlaces,
  cruisePlan,
  cruiseReminder,
  portGroupKey,
} from '../src/engine/cruise.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { WalletSchema } from '../src/schema/wallet.ts'

const today = '2026-12-18'
const dates = { from: '2027-02-01', to: '2027-02-08' }
const wallet = WalletSchema.parse({
  cards: [
    { id: 'sofi-unlimited-2' },
    { id: 'amex-gold' },
    { id: 'chase-sapphire-preferred' },
    { id: 'chase-freedom-flex' },
  ],
})

let catalog: Catalog

beforeAll(async () => {
  catalog = await loadCatalog()
})

test('places: where it sails from when abroad, then each port once', () => {
  expect(cruisePlaces('US', ['BS', 'MX', 'BS'])).toEqual(['BS', 'MX'])
  expect(cruisePlaces('IT', ['ES', 'IT', 'FR'])).toEqual(['IT', 'ES', 'FR'])
  expect(cruiseMixed(['US', 'CA'])).toBe(true)
  expect(cruiseMixed(['BS', 'MX'])).toBe(false)
  expect(cruiseMixed(['US'])).toBe(false)
})

test('the lines are the cruise merchants, by name, never a travel site', () => {
  const lines = cruiseLines(catalog)
  expect(lines.map((l) => l.id)).toContain('royal-caribbean')
  expect(lines.map((l) => l.name)).toEqual(
    [...lines.map((l) => l.name)].sort((a, b) => a.localeCompare(b, 'en')),
  )
  for (const line of lines) {
    const m = catalog.merchants.seed.find((x) => x.id === line.id)
    expect(m?.kind).toBeUndefined()
  }
})

test('Royal Caribbean to the Bahamas and Mexico, with cards', () => {
  const p = cruisePlan(catalog, {
    wallet,
    line: 'royal-caribbean',
    from: 'US',
    ports: ['BS', 'MX'],
    dates,
    today,
  })
  expect(p.line).toEqual({ id: 'royal-caribbean', name: 'Royal Caribbean' })
  expect(p.mixed).toBe(false)
  expect(p.abroad).toBe(true)
  expect([p.site?.pick?.cardId, p.site?.pick?.via]).toEqual([
    'chase-freedom-flex',
    'Chase Travel',
  ])
  expect(p.direct?.cardId).toBe('chase-sapphire-preferred')
  expect([p.onboard?.cardId, p.onboard?.rate]).toEqual([
    'sofi-unlimited-2',
    '2%',
  ])
  expect(p.inPort).toHaveLength(1)
  const [port] = p.inPort
  expect(port?.countries).toEqual(['BS', 'MX'])
  expect(port?.picks.best?.cardId).toBe('sofi-unlimited-2')
  expect(port?.picks.backup?.cardId).toBe('chase-sapphire-preferred')
  expect(port?.localCurrency).toBe(CRUISE_TEXT.chooseLocal)
  expect(p.excursions.line?.cardId).toBe(p.onboard?.cardId)
  expect(p.excursions.port?.cardId).toBe('sofi-unlimited-2')
  expect(p.assumptions[0]).toBe(CRUISE_TEXT.onboardAbroad)
})

test.each([
  [
    'norwegian-cruise-line',
    'bank-of-america-norwegian-cruise-line',
    'chase-sapphire-preferred',
    '3%',
  ],
  [
    'princess-cruises',
    'barclays-princess-rewards-visa',
    'bank-of-america-norwegian-cruise-line',
    '2%',
  ],
])(
  '%s uses the line’s card onboard and for its excursions',
  (line, cardId, other, rate) => {
    const p = cruisePlan(catalog, {
      wallet: WalletSchema.parse({ cards: [{ id: cardId }, { id: other }] }),
      line,
      from: 'US',
      ports: ['BS', 'MX'],
      dates,
      today,
    })
    expect(p.onboard).toMatchObject({ cardId, rate })
    expect(p.excursions.line).toMatchObject({ cardId, rate })
  },
)

test('Norwegian’s card is also considered with no wallet', () => {
  const p = cruisePlan(catalog, {
    wallet: null,
    line: 'norwegian-cruise-line',
    from: 'US',
    ports: ['BS', 'MX'],
    dates,
    today,
  })
  expect(p.onboard).toMatchObject({
    cardId: 'bank-of-america-norwegian-cruise-line',
    rate: '3%',
  })
})

test('Alaska: U.S. ports get the usual cards, Canada its own list', () => {
  const p = cruisePlan(catalog, {
    wallet,
    line: 'royal-caribbean',
    from: 'US',
    ports: ['US', 'CA'],
    dates,
    today,
  })
  expect(p.mixed).toBe(true)
  expect(p.inPort.map((g) => [g.countries, g.home])).toEqual([
    [['US'], true],
    [['CA'], false],
  ])
  expect(p.inPort[0]?.usual.map((u) => u.label)).toContain('Dining')
  expect(p.inPort[1]?.localCurrency).toBe(
    'If a card machine offers U.S. dollars, choose Canadian dollars.',
  )
})

test('ports packing a card for a different kind or rate stay apart', () => {
  const p = cruisePlan(catalog, {
    wallet,
    line: null,
    from: 'US',
    ports: ['BS'],
    dates,
    today,
  })
  const picks = p.inPort[0]?.picks
  const row = picks?.alsoPack.find((r) => r.kinds.length > 0)
  const [kind] = row?.kinds ?? []
  expect(kind).toBeDefined()
  if (picks === undefined || row === undefined || kind === undefined) return
  const other = (k: Partial<typeof kind>) => ({
    ...picks,
    alsoPack: picks.alsoPack.map((r) =>
      r === row ? { ...r, kinds: [{ ...kind, ...k }, ...r.kinds.slice(1)] } : r,
    ),
  })
  expect(portGroupKey(other({}))).toBe(portGroupKey(picks))
  expect(
    portGroupKey(other({ category: 'travel.flights', text: 'Flights 4%' })),
  ).not.toBe(portGroupKey(picks))
  expect(
    portGroupKey(other({ effectiveReturnPct: 9, text: `${kind.label} 9%` })),
  ).not.toBe(portGroupKey(picks))
  const second = picks.second ?? picks.best
  expect(second).not.toBeNull()
  if (second === null) return
  expect(
    portGroupKey({ ...picks, second: { ...second, rate: '9%' } }),
  ).not.toBe(portGroupKey({ ...picks, second }))
})

test('excursions booked in port: a mixed cruise keeps the no-fee filter, a U.S. one skips the no-fee filter', () => {
  const excursion = (w: typeof wallet | null, ports: string[]) =>
    cruisePlan(catalog, {
      wallet: w,
      line: null,
      from: 'US',
      ports,
      dates,
      today,
    }).excursions.port
  const feeWallet = WalletSchema.parse({
    cards: [
      { id: 'chase-freedom-flex' },
      { id: 'citi-double-cash' },
      { id: 'chase-sapphire-preferred' },
    ],
  })
  expect(excursion(feeWallet, ['US', 'CA'])?.cardId).toBe(
    excursion(feeWallet, ['CA'])?.cardId,
  )
  expect(excursion(feeWallet, ['US', 'CA'])?.foreignFee).toBe(0)
  expect(excursion(feeWallet, ['CA'])?.foreignFee).toBe(0)
  expect(excursion(null, ['US'])?.foreignFee).toBeGreaterThan(0)
  expect(excursion(null, ['US', 'CA'])?.foreignFee).toBe(0)
})

test('every card: no-fee picks, and booking with the line when it beats the sites', () => {
  const p = cruisePlan(catalog, {
    wallet: null,
    line: null,
    from: 'US',
    ports: ['MX'],
    dates,
    today,
  })
  expect(p.scope).toBe('every card')
  expect(p.line).toBeNull()
  expect(p.direct).not.toBeNull()
  expect(p.onboard?.foreignFee).toBe(0)
  expect(p.inPort[0]?.picks.best?.foreignFee).toBe(0)
  expect(p.inPort[0]?.localCurrency).toBe(
    'If a card machine offers U.S. dollars, choose pesos.',
  )
})

test('a port in a U.S. territory says foreign fees are counted in case', () => {
  const p = cruisePlan(catalog, {
    wallet,
    line: 'royal-caribbean',
    from: 'US',
    ports: ['PR', 'VG'],
    dates,
    today,
  })
  expect(p.assumptions.join(' ')).toContain('U.S. territories')
  expect(p.inPort.flatMap((g) => g.countries)).toEqual(['PR', 'VG'])
})

test('the morning before: the onboard card, port, backup and currency', () => {
  const p = cruisePlan(catalog, {
    wallet,
    line: 'royal-caribbean',
    from: 'US',
    ports: ['BS', 'MX'],
    dates,
    today,
  })
  expect(cruiseReminder(p)).toEqual({
    title: 'Royal Caribbean tomorrow',
    body: 'Put SoFi Unlimited 2% on the onboard account and use it in port. Chase Sapphire Preferred is your backup. If a card machine offers dollars, choose the local currency.',
    line: 'Royal Caribbean tomorrow: put SoFi Unlimited 2% on the onboard account and use it in port. Chase Sapphire Preferred is your backup. If a card machine offers dollars, choose the local currency.',
  })
  expect(cruiseReminder(p, CRUISE_TEXT.cruiseTomorrow)?.title).toBe(
    'Your cruise tomorrow',
  )
})

test('nights on land where it sails from: the stay, and the morning before says the place', () => {
  const rome = (stay: { before: number; after: number }, from = 'IT') =>
    cruisePlan(catalog, {
      wallet,
      line: 'msc-cruises',
      from,
      ports: ['ES', 'FR'],
      dates: { from: '2027-03-01', to: '2027-03-11' },
      stay,
      today,
    })
  const first = rome({ before: 3, after: 0 })
  expect(first.stay).toEqual({
    country: 'IT',
    place: 'Italy',
    before: 3,
    after: 0,
  })
  expect(cruiseReminder(first)).toMatchObject({
    title: 'Italy tomorrow',
    body: expect.stringContaining('use it in Italy and in port.') as string,
  })
  const after = cruiseReminder(rome({ before: 0, after: 2 }))
  expect(after?.title).toBe('MSC Cruises tomorrow')
  expect(after?.body).toContain('in Italy and in port.')
  expect(rome({ before: -1, after: 1.5 }).stay).toMatchObject({
    before: 0,
    after: 1,
  })
  expect(rome({ before: 0.5, after: -2 }).stay).toBeNull()
  expect(rome({ before: 0, after: 0 }).stay).toBeNull()
  expect(rome({ before: 3, after: 0 }, 'US').stay).toBeNull()
})

test('a cruise needs a port', () => {
  expect(() =>
    cruisePlan(catalog, { wallet, line: null, from: 'US', ports: [], today }),
  ).toThrow()
})
