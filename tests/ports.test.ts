import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { catalogProblems } from '../src/data/integrity.ts'
import {
  findPort,
  PORT_TEXT,
  portByPort,
  searchPorts,
} from '../src/engine/ports.ts'
import {
  introRateText,
  NONE_SPENDABLE,
  NONE_USABLE,
} from '../src/engine/text.ts'
import { tripPlan } from '../src/engine/trip.ts'
import { WalletSchema, type Wallet } from '../src/schema/wallet.ts'
import { withOnePayIntro } from './helpers.ts'

const catalog = await loadCatalog()
const TODAY = '2026-12-17'
const COCOCAY_NOTE =
  'The island market also takes U.S. dollars in cash, and SeaPass only until 2:30 p.m.'

const wallet = (ids: string[]): Wallet =>
  WalletSchema.parse({ cards: ids.map((id) => ({ id })) })

const HER_CARDS = ['citi-costco-anywhere-visa', 'amex-blue-cash-preferred']

const run = (w: Wallet | null, ports: string[], source = catalog) =>
  portByPort(source, {
    wallet: w,
    stops: ports.map((port) => ({ port })),
    today: TODAY,
  })

describe('port by port', () => {
  test('a western Caribbean cruise: one card for every port, the fee card kept for home', () => {
    const plan = run(wallet(HER_CARDS), [
      'nassau',
      'cococay',
      'cozumel',
      'roatan',
    ])
    expect(plan.stops.map((s) => s.card?.cardId)).toEqual([
      'citi-costco-anywhere-visa',
      undefined,
      'citi-costco-anywhere-visa',
      'citi-costco-anywhere-visa',
    ])
    expect(plan.everyPort?.cardId).toBe('citi-costco-anywhere-visa')
    expect(plan.keepForHome).toEqual([
      expect.objectContaining({ cardId: 'amex-blue-cash-preferred' }),
    ])
    expect(plan.allCharge).toEqual([])
  })

  test("each stop's currency, line and tip", () => {
    const [nassau, cozumel, roatan, juneau] = run(null, [
      'nassau',
      'cozumel',
      'roatan',
      'juneau',
    ]).stops
    expect(nassau).toMatchObject({
      currency: { code: 'BSD', name: 'Bahamian dollar' },
      dollarIsLocal: false,
      dollarsTaken: true,
      perDollar: 1,
      line: 'Bahamian dollar · same as US$1',
      place: 'the Bahamas',
      flag: '🇧🇸',
    })
    expect(cozumel).toMatchObject({
      line: 'Mexican peso · pay in pesos',
      tip: 'If a card machine offers U.S. dollars, choose pesos.',
      dollarsTaken: false,
      perDollar: null,
    })
    expect(roatan?.line).toBe('Honduran lempira · pay in lempiras')
    expect(juneau).toMatchObject({
      country: 'US',
      dollarIsLocal: true,
      line: 'U.S. dollar',
      tip: null,
    })
  })

  test('where purchases go on the cruise account, no card or currency tip', () => {
    for (const w of [wallet(HER_CARDS), null]) {
      const [nassau, cococay] = run(w, ['nassau', 'cococay']).stops
      expect(nassau?.card).not.toBeNull()
      expect(nassau?.cruiseAccount).toBe(false)
      expect(cococay).toMatchObject({
        card: null,
        tip: null,
        cruiseAccount: true,
        noCard: PORT_TEXT.cruiseAccount,
      })
    }
    expect(run(null, ['cococay']).everyPort).toBeNull()
  })

  test("a cruise-account stop gives its line's exception", () => {
    const [cococay] = run(null, ['cococay']).stops
    expect(cococay?.note).toBe(COCOCAY_NOTE)
  })

  test("a card's intro rate says what it earns and when that ends", async () => {
    const pinned = await withOnePayIntro()
    const opened = WalletSchema.parse({
      cards: [{ id: 'onepay-cashrewards-mastercard', opened: '2026-12-01' }],
    })
    for (const stop of run(opened, ['cozumel', 'juneau'], pinned).stops) {
      expect(stop.card?.rate).toBe('3%')
      expect(stop.card?.intro).toBe(
        introRateText(
          '3% cash back',
          stop.card?.reason ?? '',
          90,
          '2027-02-28',
        ),
      )
    }
    const later = run(
      WalletSchema.parse({
        cards: [{ id: 'onepay-cashrewards-mastercard', opened: '2026-06-01' }],
      }),
      ['juneau'],
      pinned,
    ).stops[0]?.card
    expect(later?.rate).toBe('1.5%')
    expect(later?.intro).toBeUndefined()
  })

  test('a cruise line island with no page on file keeps its card, less sure', () => {
    const islands = (catalog.ports ?? [])
      .filter((p) => p.paid_on === 'maybe-cruise-account')
      .map((p) => p.id)
    expect(islands).toEqual([
      'half-moon-cay',
      'castaway-cay',
      'great-stirrup-cay',
      'ocean-cay',
      'celebration-key',
      'princess-cays',
      'harvest-caye',
    ])
    for (const w of [wallet(HER_CARDS), null]) {
      const [nassau, ...stops] = run(w, ['nassau', ...islands]).stops
      expect(nassau?.note).toBeNull()
      for (const stop of stops) {
        expect(stop.card?.cardId).toBe(nassau?.card?.cardId)
        expect(stop.card?.confidence).not.toBe('high')
        expect(stop.cruiseAccount).toBe(false)
        expect(stop.note).toBe(PORT_TEXT.maybeCruiseAccount)
      }
    }
  })

  test('a cruise-account stop counts no foreign fee', () => {
    const plan = run(wallet(['citi-double-cash', 'chase-sapphire-preferred']), [
      'cococay',
    ])
    expect(plan.stops[0]?.card).toBeNull()
    expect(plan.allCharge).toEqual([])
    expect(plan.keepForHome).toEqual([])
  })

  test('at most one tip a stop, and none where the dollar is local', () => {
    const plan = run(
      null,
      (catalog.ports ?? []).map((p) => p.id),
    )
    for (const stop of plan.stops) {
      expect(stop.tip === null).toBe(stop.dollarIsLocal || stop.cruiseAccount)
      expect(stop.line).not.toBe('')
      expect(stop.card === null).toBe(stop.cruiseAccount)
    }
  })

  test('abroad, the card is the trip page’s best card there', () => {
    for (const w of [wallet(HER_CARDS), wallet(['amex-blue-cash-preferred'])]) {
      const stop = run(w, ['cozumel']).stops[0]
      const trip = tripPlan(catalog, {
        wallet: w,
        country: 'MX',
        today: TODAY,
      })
      expect(stop?.card?.cardId).toBe(trip.best?.cardId)
    }
  })

  test('every card: a no-fee pick with no annual fee abroad', () => {
    const card = run(null, ['cozumel']).stops[0]?.card
    expect(card?.foreignFee).toBe(0)
    expect(card?.annualFee ?? 0).toBe(0)
  })

  test('only fee cards: says so once', () => {
    const plan = run(wallet(['amex-blue-cash-preferred']), ['cozumel'])
    expect(plan.allCharge.map((a) => a.stops)).toEqual([['cozumel']])
    expect(plan.allCharge[0]?.text).toMatch(/foreign transaction fee/)
    expect(plan.keepForHome).toEqual([])
  })

  test('a fee not on file, or in a U.S. territory, is only "may"', () => {
    const unknown = run(wallet(['capital-one-kohls-rewards-visa']), ['cozumel'])
    expect(unknown.allCharge[0]?.text).toBe(
      'Every card here may charge a foreign transaction fee. Counting a 3% fee, this one costs the least: 3% of what you spend.',
    )
    const territory = run(wallet(['citi-double-cash']), ['san-juan'])
    expect(territory.allCharge[0]?.text).toMatch(/^Every card here may charge/)
    const known = run(wallet(['amex-blue-cash-preferred']), ['cozumel'])
    expect(known.allCharge[0]?.text).toMatch(
      /^Every card here charges a foreign transaction fee abroad\. With its 2\.7% fee/,
    )
  })

  test('each fee summary names its own stops, whatever the order', () => {
    const citi = wallet(['citi-double-cash'])
    const ports = ['san-juan', 'cozumel', 'roatan']
    const summaries = (stops: string[]) =>
      run(citi, stops).allCharge.map((a) => [a.text.slice(0, 25), a.stops])
    const may = ['Every card here may charg', ['san-juan']]
    expect(summaries(ports)).toEqual([
      may,
      ['Every card here charges a', ['cozumel', 'roatan']],
    ])
    expect(summaries([...ports].reverse())).toEqual([
      ['Every card here charges a', ['roatan', 'cozumel']],
      may,
    ])
  })

  test('at a U.S. port, no pick when no card earns rewards you can spend there', () => {
    const [juneau, cozumel] = run(wallet(['barclays-gap-encore-mastercard']), [
      'juneau',
      'cozumel',
    ]).stops
    expect(juneau?.card).toBeNull()
    expect(juneau?.noCard).toBe(NONE_SPENDABLE)
    expect(cozumel?.card?.cardId).toBe('barclays-gap-encore-mastercard')
    expect(cozumel?.noCard).toBeNull()
  })

  test('where none of the cards can be used for everyday purchases, says so', () => {
    const plan = run(wallet(['amazon-store-card']), ['juneau', 'cozumel'])
    for (const stop of plan.stops) {
      expect(stop.card).toBeNull()
      expect(stop.noCard).toBe(NONE_USABLE)
    }
  })

  test('a U.S. territory counts foreign fees and says why', () => {
    const plan = run(wallet(HER_CARDS), ['san-juan', 'st-thomas'])
    expect(plan.stops.map((s) => s.place)).toEqual([
      'Puerto Rico',
      'U.S. Virgin Islands',
    ])
    expect(plan.stops.every((s) => s.dollarIsLocal && s.tip === null)).toBe(
      true,
    )
    expect(plan.assumptions).toContain(PORT_TEXT.territoryFees)
  })

  test('an unknown port throws', () => {
    expect(() => run(null, ['atlantis'])).toThrow("unknown port 'atlantis'")
  })
})

describe('port search', () => {
  const names = (q: string) => searchPorts(catalog, q).map((p) => p.id)

  test.each([
    ['Port Canaveral', 'port-canaveral', 'US', 'USD'],
    ['Miami', 'miami', 'US', 'USD'],
    ['Galveston', 'galveston', 'US', 'USD'],
    ['Seattle', 'seattle', 'US', 'USD'],
    ['Sydney', 'sydney', 'AU', 'AUD'],
    ['Tórshavn', 'torshavn', 'FO', 'DKK'],
    ['Torshavn', 'torshavn', 'FO', 'DKK'],
  ])('finds %s and uses its local currency', (query, id, country, code) => {
    expect(findPort(catalog, query)).toMatchObject({ id, country })
    expect(names(query)[0]).toBe(id)
    expect(run(wallet(HER_CARDS), [id]).stops[0]?.currency?.code).toBe(code)
  })

  test('by name, start of a name, a word, or the country', () => {
    expect(names('Cozumel')[0]).toBe('cozumel')
    expect(names('coz')[0]).toBe('cozumel')
    expect(names('cococay')[0]).toBe('cococay')
    expect(names('roatan')[0]).toBe('roatan')
    expect(names('rome')).toEqual(['civitavecchia'])
    expect(names('saint thomas')[0]).toBe('st-thomas')
    expect(names('bahamas')).toContain('nassau')
    expect(names('')).toEqual([])
    expect(names('zzz')).toEqual([])
  })

  test('findPort takes an id or a name only one port has', () => {
    expect(findPort(catalog, 'cozumel')?.id).toBe('cozumel')
    expect(findPort(catalog, 'Perfect Day at CocoCay')?.id).toBe('cococay')
    expect(findPort(catalog, 'st.  maarten')?.id).toBe('st-maarten')
    expect(findPort(catalog, 'atlantis')).toBeNull()
  })
})

describe('ports and currency data', () => {
  const broken = () => structuredClone(catalog)

  test('every port is in a country with a named currency', () => {
    expect(catalog.ports?.length).toBeGreaterThanOrEqual(40)
    for (const port of catalog.ports ?? []) {
      const code = catalog.countryCurrencies?.currencies[port.country]
      expect(code, port.id).toBeDefined()
      expect(catalog.countryCurrencies?.names[code ?? '']).toBeDefined()
    }
  })

  test('a dollars-taken country needs its quote', () => {
    const c = broken()
    c.countryCurrencies?.dollars_taken.push('MX')
    expect(catalogProblems(c)).toContain(
      'country-currencies.yaml dollars_taken MX: no quote says U.S. dollars are taken there',
    )
  })

  test('a peg needs a quote stating it', () => {
    const c = broken()
    if (c.countryCurrencies) c.countryCurrencies.pegs.BSD = 2
    expect(catalogProblems(c)).toContain(
      'country-currencies.yaml peg BSD: no quote states 2 to the dollar',
    )
  })

  test('a search word names one port', () => {
    const c = broken()
    c.ports?.push({
      id: 'nassau-two',
      name: 'Nassau Two',
      country: 'BS',
      aliases: ['nassau'],
    })
    expect(catalogProblems(c)).toContain(
      "ports.yaml: 'nassau' names both nassau and nassau-two",
    )
  })

  test('a port needs a currency on file', () => {
    const c = broken()
    c.ports?.push({
      id: 'labadee',
      name: 'Labadee',
      country: 'HT',
      aliases: [],
    })
    expect(catalogProblems(c)).toContain(
      'ports.yaml labadee: no currency on file for HT',
    )
  })

  test('a port paid on the cruise account needs a quote', () => {
    const c = broken()
    const nassau = c.ports?.find((p) => p.id === 'nassau')
    if (nassau) nassau.paid_on = 'cruise-account'
    expect(catalogProblems(c)).toContain(
      'ports.yaml nassau: no quote says how purchases there are paid',
    )
  })

  test('an island only maybe paid on the cruise account has no quote', () => {
    const c = broken()
    const island = c.ports?.find((p) => p.id === 'half-moon-cay')
    if (island)
      island.evidence = [{ url: 'https://www.hollandamerica.com/', quote: 'x' }]
    expect(catalogProblems(c)).toContain(
      'ports.yaml half-moon-cay: evidence for no fact on file',
    )
  })

  test("a port note's figures need its quote", () => {
    const c = broken()
    const cococay = c.ports?.find((p) => p.id === 'cococay')
    if (cococay?.note)
      cococay.note.text = cococay.note.text.replace('2:30', '3:30')
    expect(catalogProblems(c)).toContain(
      "ports.yaml cococay: the note's quote doesn't state 3:30",
    )
  })

  test("Costco Travel's figures need quotes", () => {
    const c = broken()
    if (c.costcoTravel) {
      c.costcoTravel.executive_reward.cap = 2000
      c.costcoTravel.executive_reward.not_on.push('cabins')
    }
    expect(catalogProblems(c)).toEqual(
      expect.arrayContaining([
        'costco-travel.yaml: no executive.cap quote states the cap',
        'costco-travel.yaml: no executive.not_on quote names cabins',
      ]),
    )
  })
})
