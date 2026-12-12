import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../src/engine/explore.ts'
import { recommend } from '../src/engine/recommend.ts'
import { verdictDetail } from '../src/engine/text.ts'
import { formatRecommendation } from '../src/format/recommendation.ts'
import {
  normalizeMerchantName,
  resolvePlace,
} from '../src/merchants/resolve.ts'
import type { Merchant } from '../src/schema/merchant.ts'
import type { Wallet, WalletCard } from '../src/schema/wallet.ts'

const catalog = await loadCatalog()
const date = '2026-12-11'

const wallet = (cards: (string | Partial<WalletCard>)[]): Wallet => ({
  cards: cards.map((c) =>
    typeof c === 'string'
      ? { id: c, cap_usage: {}, activated: [] }
      : { id: '', cap_usage: {}, activated: [], ...c },
  ),
  memberships: [],
  valuations: {},
})

const answer = (
  cards: (string | Partial<WalletCard>)[],
  merchant: string,
  amount: number | null = 100,
) => {
  const purchase = { merchant, amount, channel: null, date, country: 'US' }
  const rec = recommend(
    catalog,
    wallet(cards),
    purchase,
    resolvePlace(catalog, merchant, null),
    { today: date },
  )
  return { rec, text: formatRecommendation(rec, purchase, catalog) }
}

describe("a travel site's own credit in an answer about a booking there", () => {
  test('the headline assumes an untracked Chase Travel hotel credit is already used', () => {
    const { rec, text } = answer(
      ['chase-sapphire-preferred'],
      'hotels booked through Chase Travel',
    )
    expect(text).toContain(
      'Use Chase Sapphire Preferred Card: 5% back, about $5.00, assuming its Chase Travel hotel credit is already used this cardmember year.',
    )
    expect(text).toContain(
      "Has a Chase Travel hotel credit ($100 back each cardmember year) here; give the card's anniversary to track it.",
    )
    expect(text).not.toMatch(/hotels through Chase Travel credit/)
    const top = rec.ranked[0]
    expect(top?.credit?.assumedUsed).toBe(true)
    expect(
      verdictDetail(
        top?.effectiveReturnPct ?? 0,
        top?.earned ?? null,
        top?.credit ?? null,
      ),
    ).toBe(
      '5% back, about $5.00, assuming its Chase Travel hotel credit is already used this cardmember year',
    )
  })

  test('a tracked credit is counted as before, with no assumption', () => {
    const { rec, text } = answer(
      [{ id: 'chase-sapphire-preferred', anniversary: '03-15' }],
      'hotels booked through Chase Travel',
    )
    expect(rec.ranked[0]?.credit?.assumedUsed).toBeUndefined()
    expect(text).toContain(
      'Use Chase Sapphire Preferred Card: 5% back, about $5.00, plus $100 back from its Chase Travel hotel credit.',
    )
  })

  test('a credit that pays at a store, not a travel site, adds no assumption', () => {
    const { rec } = answer(['amex-platinum'], 'lululemon')
    expect(rec.ranked[0]?.credit?.assumedUsed).toBeUndefined()
  })
})

describe('a kind of booking named with a travel site', () => {
  const resolved = (text: string) =>
    resolvePlace(catalog, text, null).merchantId

  test.each([
    ['hotel through AAdvantage Hotels', 'aadvantage-hotels'],
    ['rental car through AAdvantage Cars', 'aadvantage-cars'],
    ['activity through Citi Travel', 'citi-travel-attractions'],
    ['Citi Travel activities', 'citi-travel-attractions'],
    ['hotels booked through Chase Travel', 'chase-travel-hotels'],
    ['Chase Travel cars', 'chase-travel-car-rentals'],
    ['Capital One Travel rental cars', 'capital-one-travel-car-rentals'],
  ])('%s is the booking the site data lists', (text, id) => {
    expect(resolved(text)).toBe(id)
  })

  test.each([
    ['hotel through Bank of America Travel Center', 'bofa-travel-center'],
    ['hotel through SoFi Travel', 'sofi-travel'],
    ['hotel through TrueBlue Travel', 'trueblue-travel'],
    ['cruise through Costco Travel', 'costco-travel'],
    ['cruise booked on Chase Travel', 'chase-travel'],
    ['cruises through Chase Travel', 'chase-travel'],
    ['vacation rentals through Chase Travel', 'chase-travel'],
    ['Chase Travel cruise', 'chase-travel'],
  ])('%s, a kind with no booking of its own there, is the site', (text, id) => {
    expect(resolved(text)).toBe(id)
  })

  test.each([
    ['pizza through Chase Travel', null],
    ['airbnb through Chase Travel', 'airbnb'],
  ])('%s is not taken for a booking there', (text, id) => {
    expect(resolved(text)).toBe(id)
  })
})

describe('a kind of booking a site books, in another word than its own', () => {
  const everyCard = (merchant: string) => {
    const e = exploreCards(
      catalog,
      { merchant, category: null, amount: 100, channel: null, date },
      {
        filters: ALL_PERSONAL_CARDS,
        memberships: [],
        valuations: {},
        travelSites: true,
      },
    )
    const top = e.ranked[0]
    return [e.merchant.merchantId, top?.cardId, top?.effectiveReturnPct]
  }

  test.each([
    [
      'car through Capital One Travel',
      'capital-one-travel-car-rentals',
      'capital-one-venture-x',
      10,
    ],
    [
      'car rental through Capital One Travel',
      'capital-one-travel-car-rentals',
      'capital-one-venture-x',
      10,
    ],
    [
      'car through Citi Travel',
      'citi-travel-car-rentals',
      'citi-strata-elite',
      12,
    ],
    [
      'car rental through Citi Travel',
      'citi-travel-car-rentals',
      'citi-strata-elite',
      12,
    ],
    [
      'attraction through Capital One Travel',
      'capital-one-travel-activities',
      'capital-one-ventureone',
      5,
    ],
    [
      'attractions through Capital One Travel',
      'capital-one-travel-activities',
      'capital-one-ventureone',
      5,
    ],
  ])('%s is %s, best %s at %d percent', (merchant, place, card, pct) => {
    expect(everyCard(merchant)).toEqual([place, card, pct])
  })

  test.each([
    'flight through AAdvantage Hotels',
    'flights through AAdvantage Cars',
    'hotel through AAdvantage Cars',
  ])(
    '%s, a site that books one other kind, is an unknown place',
    (merchant) => {
      const resolution = resolvePlace(catalog, merchant, null)
      expect(resolution.merchantId).toBeNull()
      expect(resolution.confidence).toBe('low')
      expect(everyCard(merchant)).toEqual([null, 'citi-double-cash', 2])
    },
  )

  test.each([
    'cruise through U.S. Bank Travel Center',
    'activity through U.S. Bank Travel Center',
    'U.S. Bank Travel Center cruise',
    'Bilt Travel car',
  ])(
    '%s, a kind the site data does not book, is an unknown place',
    (merchant) => {
      const resolution = resolvePlace(catalog, merchant, null)
      expect(resolution.merchantId).toBeNull()
      expect(resolution.confidence).toBe('low')
      expect(everyCard(merchant)).toEqual([null, 'citi-double-cash', 2])
    },
  )

  test('a flight through U.S. Bank Travel Center, which its own data books, is the site', () => {
    expect(everyCard('flight through U.S. Bank Travel Center')).toEqual([
      'usbank-travel-center',
      'usbank-cash-plus',
      5,
    ])
  })

  test('with only the Venture X, a car through Capital One Travel is its car rental booking', () => {
    const merchant = 'car through Capital One Travel'
    const purchase = {
      merchant,
      amount: 100,
      channel: null,
      date,
      country: 'US',
    }
    const rec = recommend(
      catalog,
      wallet(['capital-one-venture-x']),
      purchase,
      resolvePlace(catalog, merchant, null),
      { today: date, travelSites: true },
    )
    expect(rec.merchant.merchantId).toBe('capital-one-travel-car-rentals')
    expect(rec.ranked[0]?.effectiveReturnPct).toBe(10)
    expect(formatRecommendation(rec, purchase, catalog)).toContain(
      'Use Capital One Venture X Rewards Credit Card: 10% back, about $10.00',
    )
  })
})

describe('every travel site, named with every word for a kind of booking', () => {
  const merchants = [...catalog.merchants.overrides, ...catalog.merchants.seed]
  const entry = (id: string) =>
    catalog.travelSites?.find((s) => s.merchant === id)
  const byId = new Map(merchants.map((m) => [m.id, m]))
  const sites = merchants.filter(
    (m) =>
      m.kind !== 'booking' &&
      (entry(m.id) !== undefined ||
        (m.kind === 'portal' && m.booked_via.length > 0)),
  )
  type Kind = { to: string; words: Set<string>; books: Set<string> }
  const kindsAt = (site: Merchant): Kind[] => {
    const names = [site.name, ...site.aliases].map(normalizeMerchantName)
    const own = entry(site.id)
    const kinds: Kind[] = own?.what
      ? [
          {
            to: site.id,
            words: new Set([normalizeMerchantName(own.what)]),
            books: new Set(own.books),
          },
        ]
      : []
    for (const id of site.booked_via) {
      const booking = byId.get(id)
      if (booking?.kind !== 'booking') continue
      const named = /^(.+?) through /i.exec(booking.name)?.[1]
      const words = [
        ...(named ? [named] : []),
        ...booking.aliases.flatMap((a) => {
          const alias = normalizeMerchantName(a)
          const name = names.find((n) => alias.startsWith(`${n} `))
          return name ? [alias.slice(name.length + 1)] : []
        }),
      ].map(normalizeMerchantName)
      const what = entry(id)?.what
      kinds.push({
        to: id,
        words: new Set(what ? [...words, normalizeMerchantName(what)] : words),
        books: new Set(entry(id)?.books.filter((b) => b !== 'travel')),
      })
    }
    return kinds
  }
  const all = sites.flatMap(kindsAt)
  const kindWords = [...new Set(all.flatMap((k) => [...k.words]))]
  const same = (a: Kind, b: Kind) =>
    [...a.books].some((c) => b.books.has(c)) ||
    [...a.words].some((w) => b.words.has(w))

  test('a site that books a kind takes every word for it to that booking', () => {
    const wrong: string[] = []
    let checked = 0
    for (const site of sites) {
      const own = kindsAt(site)
      for (const word of kindWords) {
        const of = all.filter((k) => k.words.has(word))
        const there = own.filter((k) => of.some((o) => same(k, o)))
        if (there.length === 0) continue
        for (const text of [
          `${word} through ${site.name}`,
          `${site.name} ${word}`,
        ]) {
          checked++
          const got = resolvePlace(catalog, text, null).merchantId
          if (!there.some((k) => k.to === got))
            wrong.push(
              `${text}: ${got ?? 'no place'}, not ${there.map((k) => k.to).join(' or ')}`,
            )
        }
      }
    }
    expect(wrong).toEqual([])
    expect(checked).toBeGreaterThan(100)
  })

  test('a site that books one kind, named with another, is not that site', () => {
    const wrong: string[] = []
    for (const site of sites) {
      const own = kindsAt(site)
      if (own.length !== 1 || own[0]?.to !== site.id) continue
      for (const word of kindWords) {
        if (all.some((k) => k.words.has(word) && own[0] && same(k, own[0])))
          continue
        for (const text of [
          `${word} through ${site.name}`,
          `${site.name} ${word}`,
        ])
          if (resolvePlace(catalog, text, null).merchantId === site.id)
            wrong.push(text)
      }
    }
    expect(wrong).toEqual([])
  })

  test("a site is never itself for a kind its own books don't cover", () => {
    const wrong: string[] = []
    let checked = 0
    for (const site of sites) {
      const books = entry(site.id)?.books ?? []
      if (books.includes('travel')) continue
      for (const word of kindWords) {
        const of = new Set(
          all
            .filter((k) => k.words.has(word))
            .flatMap((k) => [...k.books].filter((b) => b !== 'travel')),
        )
        if (of.size > 0 && [...of].every((c) => books.includes(c))) continue
        for (const text of [
          `${word} through ${site.name}`,
          `${site.name} ${word}`,
        ]) {
          checked++
          if (resolvePlace(catalog, text, null).merchantId === site.id)
            wrong.push(text)
        }
      }
    }
    expect(wrong).toEqual([])
    expect(checked).toBeGreaterThan(100)
  })

  test('the bare form and the "through" form are the same place and category', () => {
    const wrong: string[] = []
    let checked = 0
    const place = (text: string) => {
      const r = resolvePlace(catalog, text, null)
      return `${r.merchantId ?? 'no place'} (${r.category})`
    }
    for (const site of sites) {
      for (const word of kindWords) {
        checked++
        const bare = place(`${site.name} ${word}`)
        const through = place(`${word} through ${site.name}`)
        if (bare !== through)
          wrong.push(`${site.name} ${word}: ${bare}, through: ${through}`)
      }
    }
    expect(wrong).toEqual([])
    expect(checked).toBeGreaterThan(100)
  })
})

describe('a store that is booked on one travel site, named with another', () => {
  test.each([
    'Chase Travel airbnb',
    'Chase Travel airbnb stay',
    'Capital One Travel airbnb',
    'Citi Travel airbnb stays',
  ])('%s is the store, as with "through"', (text) => {
    const r = resolvePlace(catalog, text, null)
    expect([r.merchantId, r.category, r.confidence]).toEqual([
      'airbnb',
      'travel',
      'high',
    ])
  })

  test('American Express Travel airbnb is its Airbnb booking', () => {
    expect(
      resolvePlace(catalog, 'American Express Travel airbnb', null).merchantId,
    ).toBe('airbnb-amex-travel')
  })
})
