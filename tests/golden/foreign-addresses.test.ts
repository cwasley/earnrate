import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { countryOf } from '../../src/engine/countries.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../../src/engine/explore.ts'
import { recommend } from '../../src/engine/recommend.ts'
import { whoPaysBill } from '../../src/engine/who-pays-bill.ts'
import { whoPays } from '../../src/engine/who-pays.ts'
import { foreignAddress } from '../../src/merchants/foreign-address.ts'
import {
  atCountryGiven,
  resolvePlace,
  withCallerCategory,
} from '../../src/merchants/resolve.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'
import { purchase } from './fixtures.ts'

const catalog = await loadCatalog()
const DATE = '2026-12-27'
const HELD = ['citi-double-cash', 'capital-one-quicksilver']
const wallet = (...ids: string[]) =>
  WalletSchema.parse({ cards: ids.map((id) => ({ id })) })
const find = (typed: string) => resolvePlace(catalog, typed, null)

const answer = (typed: string, given?: string, ids = HELD) =>
  recommend(
    catalog,
    wallet(...ids),
    { ...purchase(typed, { date: DATE }), country: given ?? 'US' },
    atCountryGiven(find(typed), given),
    { today: DATE },
  )

const figures = (r: ReturnType<typeof answer>) => ({
  pick: r.decision?.cardId,
  confidence: r.decision?.confidence,
  ranked: r.ranked.map((c) => [c.cardId, c.effectiveReturnPct, c.foreignFee]),
  notes: r.notes,
})

describe('#81 a web address ending in another country’s code', () => {
  test.each([
    ['amazon.co.uk', 'GB', 'Assumes amazon.co.uk charges in the U.K.'],
    ['ebay.de', 'DE', 'Assumes ebay.de charges in Germany.'],
    ['amazon.ca', 'CA', 'Assumes amazon.ca charges in Canada.'],
    ['www.amazon.com.au', 'AU', 'Assumes amazon.com.au charges in Australia.'],
  ])('#81a %s is ranked as with --country %s', (typed, country, line) => {
    const assumed = answer(typed)
    expect(figures(assumed)).toEqual(figures(answer(typed, country)))
    expect(assumed.decision?.cardId).toBe('capital-one-quicksilver')
    expect(assumed.assumptions).toContain(line)
    expect(answer(typed, country).assumptions).not.toContain(line)
  })

  test('#81b a country given wins, the U.S. too', () => {
    const home = answer('amazon.co.uk', 'US')
    expect(home.decision?.cardId).toBe('citi-double-cash')
    expect(home.ranked.every((c) => c.foreignFee === null)).toBe(true)
    expect(home.assumptions.join(' ')).not.toMatch(/U\.K|outside the U\.S/)
    expect(answer('amazon.co.uk', 'FR').assumptions.join(' ')).not.toMatch(
      /U\.K/,
    )
  })

  test('#81c no U.S. store’s bonus is claimed there', () => {
    const r = answer('amazon.co.uk', undefined, ['chase-prime-visa'])
    expect(r.merchant.merchantId).toBeNull()
    expect(r.ranked[0]?.effectiveReturnPct).toBe(1)
  })

  test('#81d every card is ranked there as well', () => {
    const ask = (country: string, given?: string) =>
      exploreCards(
        catalog,
        {
          merchant: 'amazon.co.uk',
          category: null,
          amount: null,
          channel: null,
          date: DATE,
          country,
        },
        { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
        atCountryGiven(find('amazon.co.uk'), given),
      )
    expect(ask('US').ranked).toEqual(ask('GB', 'GB').ranked)
    expect(ask('US').assumptions).toContain(
      'Assumes amazon.co.uk charges in the U.K.',
    )
  })

  test('#81e a kind of store given for it keeps the country', () => {
    const m = withCallerCategory(find('amazon.de'), 'online_retail', catalog)
    expect(m).toMatchObject({
      category: 'online_retail',
      place: { words: 'amazon.de', abroad: true, country: 'DE' },
    })
  })

  test.each(['ana.co.jp', 'www.ana.co.jp', 'flight on ana.co.jp'])(
    '#81f a store on file under such an address has no country: %s',
    (text) => {
      const r = answer(text)
      expect(r.merchant.place?.country).toBeUndefined()
      expect(r.assumptions.join(' ')).not.toContain('Japan')
    },
  )

  test('#81f its own answer stays sure', () => {
    const r = answer('ana.co.jp')
    expect(r.merchant.merchantId).toBe('all-nippon-airways')
    expect(r.decision?.confidence).toBe('high')
  })

  test.each([
    ['who pays, no country given', undefined, 'GB'],
    ['who pays, in the U.S.', 'US', null],
  ])('#81g %s', (_, country, assumed) => {
    const bill = whoPaysBill(
      catalog,
      { query: 'amazon.co.uk $20', ...(country && { country }) },
      DATE,
    )
    expect(bill?.merchant.place?.country ?? null).toBe(assumed)
    if (!bill) throw new Error('no bill')
    const { rows } = whoPays(
      catalog,
      bill,
      ['citi-double-cash'],
      ['capital-one-quicksilver'],
      DATE,
    )
    expect(rows.map((r) => r.status)).toEqual(['ranked', 'ranked'])
    expect(rows[0].pick?.foreignFee ?? null).toBe(assumed === null ? null : 3)
  })
})

describe('which addresses count', () => {
  test.each([
    ['https://www.amazon.co.uk/dp/B0?x=1', 'amazon.co.uk', 'GB'],
    ['WWW2.Amazon.CO.UK', 'amazon.co.uk', 'GB'],
    ['amazon.co.uk gift card', 'amazon.co.uk', 'GB'],
    ['shoes from amazon.co.uk.', 'amazon.co.uk', 'GB'],
    ['amazon.co.uk in london', 'amazon.co.uk', 'GB'],
    ['m.ebay.de', 'm.ebay.de', 'DE'],
    ['media-markt.de', 'media-markt.de', 'DE'],
    ['müller.de', 'müller.de', 'DE'],
    ['amazon.com.mx', 'amazon.com.mx', 'MX'],
    ['amazon.co.jp', 'amazon.co.jp', 'JP'],
    ['mercadolivre.com.br', 'mercadolivre.com.br', 'BR'],
    ['falabella.com.co', 'falabella.com.co', 'CO'],
    ['takealot.co.za', 'takealot.co.za', 'ZA'],
    ['https://me@amazon.fr/x', 'amazon.fr', 'FR'],
  ])('%s', (typed, words, country) => {
    expect(find(typed).place).toEqual({ words, abroad: true, country })
  })

  test.each([
    'amazon.com',
    'tesco.com',
    'claude.ai',
    'gametime.co',
    'parkmobile.io',
    'mlb.tv',
    'zoom.us',
    'about.me',
    'bit.ly',
    'last.fm',
    'youtu.be',
    'linktr.ee',
    'notion.so',
    'example.app',
    'mta.info',
    'store.com.pr',
    'walmart.pr',
    'example.vi',
    'co.uk',
    'uk',
    'dr. no',
    'j.crew',
    'amazon.co.uk@example.com',
    'someone@amazon.co.uk',
    'https://amazon.co.uk@example.com/login',
    'https://example.com/amazon.co.uk',
    'amazon.co.uk.example.com',
    'amazon.com or amazon.de',
    'amazon.co.uk in the us',
    'amazon.ca in Austin, TX',
  ])('%s doesn’t', (typed) => {
    expect(find(typed).place?.country).toBeUndefined()
  })

  test('a name from a map isn’t read', () => {
    expect(
      resolvePlace(catalog, 'amazon.co.uk', null, 'store').place,
    ).toBeUndefined()
  })

  test('of the addresses on file, only ANA’s', () => {
    const { seed, overrides } = catalog.merchants
    expect(
      [...seed, ...overrides]
        .flatMap((m) => [m.name, ...m.aliases, ...m.domains])
        .filter((name) => foreignAddress(name) !== null),
    ).toEqual(['ana.co.jp'])
  })

  test('every ending is a country earnrate can name', () => {
    const codes = Array.from('abcdefghijklmnopqrstuvwxyz').flatMap(
      (a, _, all) => all.map((b) => a + b),
    )
    const found = codes.flatMap(
      (cc) => foreignAddress(`example.co.${cc}`)?.country ?? [],
    )
    expect(found.length).toBeGreaterThan(80)
    expect(found.filter((code) => countryOf(code) === null)).toEqual([])
    expect(found).not.toContain('US')
  })
})
