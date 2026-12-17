import { describe, expect, test } from 'vitest'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../src/engine/explore.ts'
import { FOREIGN_ASSUMPTION, recommend } from '../src/engine/recommend.ts'
import { shortCardName, verdictDetail } from '../src/engine/text.ts'
import {
  assumedBooking,
  type OtherBooking,
} from '../src/engine/travel-sites.ts'
import type { MerchantResolution } from '../src/engine/types.ts'
import { formatRecommendation } from '../src/format/recommendation.ts'
import {
  normalizeMerchantName,
  resolveMerchantById,
  resolvePlace,
} from '../src/merchants/resolve.ts'
import type { Merchant } from '../src/schema/merchant.ts'
import type { Wallet, WalletCard } from '../src/schema/wallet.ts'
import { EXAMPLE_WALLET } from './helpers.ts'

const catalog = await loadCatalog()
const example = await loadWallet(EXAMPLE_WALLET)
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

  test.each([['pizza through Chase Travel', null]])(
    '%s is not taken for a booking there',
    (text, id) => {
      expect(resolved(text)).toBe(id)
    },
  )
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
    ['Bilt Travel car', 'bilt-travel', 'credit-one-wander-amex', 5],
    [
      'car rental through Bilt Travel',
      'bilt-travel',
      'credit-one-wander-amex',
      5,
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
    ['Chase Travel airbnb', 'chase-travel', 'high'],
    ['Chase Travel airbnb stay', 'chase-travel', 'high'],
    ['Capital One Travel airbnb', null, 'low'],
    ['Citi Travel airbnb stays', null, 'low'],
  ])('%s is %s, as with "through"', (text, id, confidence) => {
    const r = resolvePlace(catalog, text, null)
    expect([r.merchantId, r.confidence]).toEqual([id, confidence])
  })

  test('American Express Travel airbnb is its Airbnb booking', () => {
    expect(
      resolvePlace(catalog, 'American Express Travel airbnb', null).merchantId,
    ).toBe('airbnb-amex-travel')
  })
})

const withoutWander = {
  ...catalog,
  cards: catalog.cards.filter((c) => c.id !== 'credit-one-wander-amex'),
}

const everyCard = (merchant: string, from = catalog) =>
  exploreCards(
    from,
    { merchant, category: null, amount: null, channel: null, date },
    {
      filters: ALL_PERSONAL_CARDS,
      memberships: [],
      valuations: {},
      travelSites: true,
    },
  )

describe('a brand or a kind of booking named with a travel site or agency', () => {
  const resolution = (text: string) => {
    const r = resolvePlace(catalog, text, null)
    return [r.merchantId, r.resolvedName, r.bookedThrough ?? null]
  }

  test.each([
    'Hilton through Chase Travel',
    'Hilton on Chase Travel',
    'Hilton via Chase Travel',
    'Hilton booked through Chase Travel',
    'Chase Travel Hilton',
  ])('%s is a hotel booking through Chase Travel', (text) => {
    expect(resolution(text)).toEqual([
      'chase-travel-hotels',
      'Hilton through Chase Travel',
      { brand: 'Hilton', site: 'Chase Travel' },
    ])
  })

  test.each([
    [
      'Hilton through Capital One Travel',
      'capital-one-travel-hotels',
      'Hilton',
    ],
    ['Capital One Travel Hilton', 'capital-one-travel-hotels', 'Hilton'],
    ['Hertz via Capital One Travel', 'capital-one-travel-car-rentals', 'Hertz'],
  ])('%s is %s', (text, id, brand) => {
    const r = resolvePlace(catalog, text, null)
    expect([r.merchantId, r.bookedThrough]).toEqual([
      id,
      { brand, site: 'Capital One Travel' },
    ])
  })

  test('Delta through Chase Travel is a flight booking there', () => {
    expect(resolution('Delta through Chase Travel')).toEqual([
      'chase-travel-flights',
      'Delta Air Lines through Chase Travel',
      { brand: 'Delta Air Lines', site: 'Chase Travel' },
    ])
  })

  test.each(['Marriott through Expedia', 'Expedia Marriott'])(
    '%s is Expedia, keeping Marriott',
    (text) => {
      expect(resolution(text)).toEqual([
        'expedia',
        'Marriott through Expedia',
        { brand: 'Marriott', site: 'Expedia' },
      ])
    },
  )

  test.each([
    ['hotel through Expedia', 'expedia', 'Hotel through Expedia'],
    ['hotel on Expedia', 'expedia', 'Hotel through Expedia'],
    ['flight through Expedia', 'expedia', 'Flight through Expedia'],
    ['Expedia hotel', 'expedia', 'Hotel through Expedia'],
    ['hotel through Hotels.com', 'hotels-com', 'Hotel through Hotels.com'],
    ['hotel through Booking.com', 'booking-com', 'Hotel through Booking.com'],
  ])(
    '%s is the agency, as sure as the agency named alone',
    (text, id, name) => {
      const r = resolvePlace(catalog, text, null)
      expect([r.merchantId, r.resolvedName, r.confidence]).toEqual([
        id,
        name,
        resolveMerchantById(catalog, id, null)?.confidence,
      ])
      expect(r.bookedThrough?.brand).toBeNull()
    },
  )

  test.each([
    ['Starbucks through Expedia', 'starbucks'],
    ['pizza through Chase Travel', null],
    ['Hilton', 'hilton'],
    ['Hilton with Chase Travel credit', 'hilton'],
  ])('%s is answered as before', (text, id) => {
    const r = resolvePlace(catalog, text, null)
    expect([r.merchantId, r.bookedThrough]).toEqual([id, undefined])
  })

  test('a kind of booking the site does not book is an unknown place', () => {
    const r = resolvePlace(
      catalog,
      'cruise through U.S. Bank Travel Center',
      null,
    )
    expect([r.merchantId, r.confidence]).toEqual([null, 'low'])
  })

  test('a brand of a kind a site with no entry of its own has no booking for is the site, booked through it', () => {
    const e = everyCard('Carnival through Capital One Business Travel')
    expect([
      e.merchant.merchantId,
      e.merchant.resolvedName,
      e.merchant.bookedThrough,
    ]).toEqual([
      'capital-one-business-travel',
      'Carnival Cruise Line through Capital One Business Travel',
      { brand: 'Carnival Cruise Line', site: 'Capital One Business Travel' },
    ])
    expect(e.assumptions).toContain(
      'Booked through Capital One Business Travel, not with Carnival Cruise Line.',
    )
    expect(e.assumptions).not.toContain('Assumes a hotel booking.')
  })

  test.each([
    [
      'cruise through Capital One Travel in app',
      'Capital One Travel',
      'online',
      undefined,
    ],
    ['cruise through Citi Travel in Paris abroad', 'Citi Travel', null, true],
    ['cruise at Citi Travel in Paris', 'Citi Travel', null, false],
    ['cruise at Citi Travel in Paris in France', 'Citi Travel', null, false],
    [
      'cruise through Citi Travel in app in Paris in France',
      'Citi Travel',
      'online',
      false,
    ],
    ['cruise at Citi Travel in Paris in app', 'Citi Travel', 'online', false],
    [
      'cruise at Citi Travel in app in Paris abroad',
      'Citi Travel',
      'online',
      true,
    ],
    ['Royal Caribbean through Bilt Travel abroad', 'Bilt Travel', null, true],
    [
      'Carnival through Citi Travel in app in Paris',
      'Citi Travel',
      'online',
      false,
    ],
    [
      'Royal Caribbean through Bilt Travel abroad in app',
      'Bilt Travel',
      'online',
      true,
    ],
  ])(
    '%s keeps the unlisted site and qualifiers',
    (text, site, channel, abroad) => {
      const r = resolvePlace(catalog, text, null)
      expect(r).toMatchObject({
        source: 'none',
        category: 'other',
        unlistedCruiseSite: site,
        merchantId: null,
        bookedVia: [],
        channel,
      })
      expect(r.place?.abroad).toBe(abroad)
      expect(r.bookedThrough).toBeUndefined()
      const result = everyCard(text)
      expect(result.assumptions.includes(FOREIGN_ASSUMPTION)).toBe(
        abroad === true,
      )
      expect(result.warnings.join(' ')).toContain(
        `${site}'s pages don't list cruises`,
      )
      expect(result.ranked.some((card) => card.through)).toBe(false)
    },
  )

  test.each([
    'Hilton through Chase Travel',
    'Hilton at Chase Travel',
    'Hilton at Chase Travel in app',
    'restaurants',
    'Target',
    'Jack in the Box in app',
  ])('%s keeps its identity before a multi-part place', (purchase) => {
    const base = resolvePlace(catalog, purchase, null)
    const qualified = resolvePlace(
      catalog,
      purchase + ' in Paris in France',
      null,
    )
    expect(qualified).toMatchObject({
      merchantId: base.merchantId,
      category: base.category,
      source: base.source,
      channel: base.channel,
      place: { words: 'in Paris in France', abroad: false },
    })
  })

  test.each([
    ['Hilton at Chase Travel in Paris in app', 'chase-travel-hotels'],
    ['Hilton at Chase Travel in app in Paris', 'chase-travel-hotels'],
    ['Jack in the Box in app in Paris', 'jack-in-the-box'],
  ])('%s keeps the merchant, channel and place', (text, merchantId) => {
    expect(resolvePlace(catalog, text, null)).toMatchObject({
      merchantId,
      channel: 'online',
      channelWords: 'in app',
      place: { words: 'in Paris', abroad: false },
    })
  })

  test.each([
    'cruise through Citi Travel',
    'Carnival through Capital One Travel',
    'Royal Caribbean through Capital One Travel',
    'Carnival through Citi Travel',
    'Royal Caribbean through Citi Travel',
    'Carnival through Bilt Travel',
    'Royal Caribbean through Bilt Travel',
  ])(
    '%s, a cruise on a site no issuer page says sells them, is an unknown place and a guess',
    (text) => {
      const r = resolvePlace(catalog, text, null)
      expect([r.merchantId, r.bookedThrough, r.confidence]).toEqual([
        null,
        undefined,
        'low',
      ])
      const { text: said } = answer(['capital-one-venture-x'], text)
      expect(said).toContain('This is a guess.')
      expect(said).not.toContain('sure answer')
      const site = text.split(' through ')[1] ?? ''
      const warning = `${site}'s pages don't list cruises, so earnrate can't count its rate. Book with the cruise line, or through Chase Travel or Amex Travel.`
      expect(said).toContain(warning)
      expect(everyCard(text).warnings).toContain(warning)
    },
  )

  test.each([
    [
      'Capital One Travel',
      'capital-one-travel-hotels',
      'Hotel through Capital One Travel',
      { brand: null, site: 'Capital One Travel', assumed: true },
      'capital-one-venture-x',
      10,
    ],
    [
      'Hilton through Capital One Travel',
      'capital-one-travel-hotels',
      'Hilton through Capital One Travel',
      { brand: 'Hilton', site: 'Capital One Travel' },
      'capital-one-venture-x',
      10,
    ],
    [
      'Hertz through Bilt Travel',
      'bilt-travel',
      'Hertz through Bilt Travel',
      { brand: 'Hertz', site: 'Bilt Travel' },
      'credit-one-wander-amex',
      5,
    ],
    [
      'flight through Citi Travel',
      'citi-travel-flights',
      'Flight through Citi Travel',
      null,
      'citi-strata-elite',
      6,
    ],
  ])(
    '%s, a kind the site sells, is %s as a sure answer',
    (text, id, name, booked, card, pct) => {
      const e = everyCard(text)
      const top = e.ranked[0]
      expect([
        e.merchant.merchantId,
        e.merchant.resolvedName,
        e.merchant.bookedThrough ?? null,
        e.merchant.confidence,
        top?.cardId,
        top?.effectiveReturnPct,
      ]).toEqual([id, name, booked, 'high', card, pct])
    },
  )

  test.each([
    'Hyatt on AAdvantage Cars',
    'Hertz through AAdvantage Hotels',
    'Hilton through AAdvantage Cars',
    'Delta through AAdvantage Cars',
    'American Airlines through AAdvantage Hotels',
    'AAdvantage Cars Hyatt',
    'Carnival through U.S. Bank Travel Center',
  ])(
    '%s, a brand of a kind the site is not listed as selling, is an unknown place',
    (text) => {
      const r = resolvePlace(catalog, text, null)
      expect([r.merchantId, r.bookedThrough, r.confidence]).toEqual([
        null,
        undefined,
        'low',
      ])
    },
  )

  test.each([
    ['Hilton through AAdvantage Hotels', 'aadvantage-hotels'],
    ['Hertz through AAdvantage Cars', 'aadvantage-cars'],
  ])('%s, a brand of the kind the site books, is %s', (text, id) => {
    expect(resolvePlace(catalog, text, null).merchantId).toBe(id)
  })

  test('every hotel, airline, rental or cruise brand through every site gets no rate for another kind of booking', () => {
    const brands = [
      ...catalog.merchants.overrides,
      ...catalog.merchants.seed,
    ].filter(
      (m) =>
        m.kind === undefined &&
        /^travel\.(hotels|flights|car_rental|cruise)/.test(m.category),
    )
    const entryOf = (id: string | null) =>
      (catalog.travelSites ?? []).find((s) => s.merchant === id)
    const sites = [...new Set((catalog.travelSites ?? []).map((s) => s.site))]
    const unknown: string[] = []
    const otherKind: string[] = []
    let listedUnknown = 0
    for (const site of sites) {
      const own = entryOf(resolvePlace(catalog, site, null).merchantId)
      const listed = own !== undefined
      for (const brand of brands) {
        const text = `${brand.name} through ${site}`
        const r = resolvePlace(catalog, text, null)
        if (r.merchantId === null && r.bookedThrough === undefined) {
          const covered = own?.books.some(
            (c) =>
              c === 'travel' ||
              brand.category === c ||
              brand.category.startsWith(`${c}.`),
          )
          if (listed && covered !== true) listedUnknown++
          else unknown.push(text)
          continue
        }
        const books = entryOf(r.merchantId)?.books ?? ['travel']
        const fits = books.some(
          (c) =>
            c === 'travel' ||
            brand.category === c ||
            brand.category.startsWith(`${c}.`),
        )
        if (!fits) otherKind.push(text)
      }
    }
    expect(brands.length * sites.length).toBeGreaterThan(100)
    expect(listedUnknown).toBeGreaterThan(0)
    expect(unknown).toEqual([])
    expect(otherKind).toEqual([])
  })

  test('a vacation rental site or travel agency through any site is never answered as booked with it', () => {
    const brands = [
      ...catalog.merchants.overrides,
      ...catalog.merchants.seed,
    ].filter(
      (m) =>
        m.kind === undefined &&
        m.category === 'travel' &&
        !(catalog.travelSites ?? []).some((s) => s.merchant === m.id),
    )
    const sites = [...new Set((catalog.travelSites ?? []).map((s) => s.site))]
    const direct: string[] = []
    let checked = 0
    for (const site of sites) {
      const own = resolvePlace(catalog, site, null).merchantId
      for (const brand of brands) {
        if (brand.id === own) continue
        const text = `${brand.name} through ${site}`
        if (resolvePlace(catalog, text, null).merchantId === brand.id)
          direct.push(text)
        checked++
      }
    }
    expect(checked).toBeGreaterThan(100)
    expect(direct).toEqual([])
  })

  test.each([
    ['AAdvantage hotel booking', 'aadvantage-hotels'],
    ['AAdvantage car rental', 'aadvantage-cars'],
    ['Bank of America travel portal', 'bofa-travel-center'],
  ])('%s is %s', (text, id) => {
    expect(resolvePlace(catalog, text, null).merchantId).toBe(id)
  })

  test.each([
    'Bank of America Travel Rewards',
    'Bank of America travel insurance',
  ])('%s is not the Bank of America Travel Center', (text) => {
    expect(resolvePlace(catalog, text, null).merchantId).toBeNull()
  })
})

describe('every card, for a brand or kind booked through a site', () => {
  const top = (merchant: string) => {
    const e = everyCard(merchant)
    const t = e.ranked[0]
    return [e.merchant.merchantId, t?.cardId, t?.effectiveReturnPct]
  }

  test('Hilton through Chase Travel ranks the Chase Travel hotel booking, not Hilton', () => {
    const e = everyCard('Hilton through Chase Travel')
    expect(top('Hilton through Chase Travel')).toEqual([
      'chase-travel-hotels',
      'chase-sapphire-reserve',
      8,
    ])
    const aspire = e.ranked.find(
      (r) => r.cardId === 'amex-hilton-honors-aspire',
    )
    expect(aspire?.effectiveReturnPct).toBeLessThanOrEqual(2)
    expect(e.assumptions).toContain(
      'Booked through Chase Travel, not with Hilton, so a card that earns more at Hilton may earn only its everyday rate here.',
    )
    expect((e.notes ?? []).join(' ')).not.toMatch(/instead/)
  })

  test.each([
    ['Hilton through Capital One Travel', 'capital-one-travel-hotels'],
    ['Capital One Travel Hilton', 'capital-one-travel-hotels'],
    ['Hertz via Capital One Travel', 'capital-one-travel-car-rentals'],
  ])('%s: Venture X 10%%', (merchant, id) => {
    expect(top(merchant)).toEqual([id, 'capital-one-venture-x', 10])
  })

  test('Delta through Chase Travel: Sapphire Reserve 8%, and Delta may bill the ticket', () => {
    const e = everyCard('Delta through Chase Travel')
    expect(top('Delta through Chase Travel')).toEqual([
      'chase-travel-flights',
      'chase-sapphire-reserve',
      8,
    ])
    expect(e.assumptions).toContain(
      'If Delta Air Lines bills the ticket itself, its own cards may still earn their airline rate.',
    )
  })

  test.each(['Marriott through Expedia', 'Expedia Marriott'])(
    '%s: Credit One Wander 5%%, with no other site named',
    (merchant) => {
      const e = everyCard(merchant)
      expect(top(merchant)).toEqual(['expedia', 'credit-one-wander-amex', 5])
      expect(e.assumptions).toContain(
        'Booked through Expedia, not with Marriott, so a card that earns more at Marriott may earn only its everyday rate here.',
      )
      expect((e.notes ?? []).join(' ')).not.toMatch(/instead/)
    },
  )

  test.each([
    ['hotel through Expedia', 'expedia'],
    ['hotel on Expedia', 'expedia'],
    ['flight through Expedia', 'expedia'],
    ['Expedia hotel', 'expedia'],
    ['hotel through Hotels.com', 'hotels-com'],
    ['hotel on Hotels.com', 'hotels-com'],
    ['hotel through Booking.com', 'booking-com'],
  ])('%s: the agency, Credit One Wander 5%%', (merchant, id) => {
    const e = everyCard(merchant)
    expect(top(merchant)).toEqual([id, 'credit-one-wander-amex', 5])
    expect(e.merchant.confidence).not.toBe('low')
  })

  test('a bare brand still says what its best site booking earns', () => {
    const e = everyCard('Hilton')
    expect(top('Hilton')[1]).toBe('amex-hilton-honors-aspire')
    expect((e.notes ?? []).join(' ')).toMatch(/instead/)
  })

  test.each([
    ['AAdvantage hotel booking', 'aadvantage-hotels', 12],
    ['AAdvantage car rental', 'aadvantage-cars', 12],
  ])('%s is %s, 12%%', (merchant, id, pct) => {
    const [place, , rate] = top(merchant)
    expect([place, rate]).toEqual([id, pct])
  })
})

describe('a bare travel site whose bookings earn differently assumes a hotel booking', () => {
  test.each([
    [
      'Capital One Travel',
      'capital-one-travel-hotels',
      'capital-one-venture-x',
      10,
    ],
    ['Amex Travel', 'amex-travel-hotels', 'credit-one-wander-amex', 5],
    ['Citi Travel', 'citi-travel-hotels', 'citi-strata-elite', 12],
  ])('%s, every card: %s, %s', (merchant, id, card, pct) => {
    const e = everyCard(merchant)
    const t = e.ranked[0]
    expect([e.merchant.merchantId, t?.cardId, t?.effectiveReturnPct]).toEqual([
      id,
      card,
      pct,
    ])
    expect(e.assumptions).toContain('Assumes a hotel booking.')
  })

  test('Amex Travel names the cards that earn more on its other bookings', () => {
    // Without Credit One Wander, which earns 5% on every Amex Travel booking
    // and so leaves no other booking a line of its own.
    const notes = (everyCard('Amex Travel', withoutWander).notes ?? []).join(
      ' ',
    )
    expect(notes).toMatch(
      /For prepaid car rentals, prepaid cruises or anything else through Amex Travel, U\.S\. Bank Altitude Connect's general travel rate is worth 4% here if the site accepts the card and bills the purchase as travel\./,
    )
    expect(notes).not.toMatch(/flights through Amex Travel/)
  })

  test('a base rate for other bookings is not a general travel rate', () => {
    const notes = everyCard('Capital One Travel', {
      ...catalog,
      cards: catalog.cards.filter((c) => c.id === 'capital-one-venture-x'),
    }).notes
    expect(notes).toContain(
      'If you book activities or anything else through Capital One Travel, Capital One Venture X Rewards earns 2%.',
    )
  })

  test.each([
    ['Chase Travel', 'chase-travel', 'chase-sapphire-reserve', 8],
    ['Expedia', 'expedia', 'credit-one-wander-amex', 5],
  ])(
    '%s, which earns the same on every booking, is unchanged',
    (merchant, id, card, pct) => {
      const e = everyCard(merchant)
      const t = e.ranked[0]
      expect([e.merchant.merchantId, t?.cardId, t?.effectiveReturnPct]).toEqual(
        [id, card, pct],
      )
      expect(e.assumptions).not.toContain('Assumes a hotel booking.')
    },
  )
})

describe('a bare travel site with other words after its name', () => {
  test.each([
    ['Amex Travel insurance', 'amex-travel'],
    ['Capital One Travel insurance', 'capital-one-travel'],
    ['Capital One Travel credit', 'capital-one-travel'],
  ])('%s is the site, with no kind of booking assumed', (merchant, id) => {
    const e = everyCard(merchant)
    expect([e.merchant.merchantId, e.merchant.bookedThrough]).toEqual([
      id,
      undefined,
    ])
    expect(e.assumptions).not.toContain('Assumes a hotel booking.')
  })

  test.each([
    'Capital One Travel portal',
    'Capital One Travel app',
    'the Capital One Travel website',
    'Capital One Travel booking',
  ])('%s is the site named alone, a hotel booking', (merchant) => {
    const e = everyCard(merchant)
    expect(e.merchant.merchantId).toBe('capital-one-travel-hotels')
    expect(e.assumptions).toContain('Assumes a hotel booking.')
  })
})

describe('a brand booked through a travel site says what that means for cards that name it', () => {
  test.each([
    [
      'Hilton through Chase Travel',
      'Booked through Chase Travel, not with Hilton, so a card that earns more at Hilton may earn only its everyday rate here.',
    ],
    [
      'Hertz through Chase Travel',
      'Booked through Chase Travel, not with Hertz, so a card that earns more at Hertz may earn only its everyday rate here.',
    ],
    [
      'Avis through Capital One Travel',
      'Booked through Capital One Travel, not with Avis, so a card that earns more at Avis may earn only its everyday rate here.',
    ],
    [
      'Enterprise through Amex Travel',
      'Booked through Amex Travel, not with Enterprise Rent-A-Car, so a card that earns more at Enterprise Rent-A-Car may earn only its everyday rate here.',
    ],
    [
      'Delta Stays through Chase Travel',
      'Booked through Chase Travel, not with Delta Stays, so a card that earns more at Delta Stays may earn only its everyday rate here.',
    ],
    [
      'Marriott through Expedia',
      'Booked through Expedia, not with Marriott, so a card that earns more at Marriott may earn only its everyday rate here.',
    ],
  ])('%s', (merchant, line) => {
    const said = everyCard(merchant).assumptions.filter((a) =>
      a.startsWith('Booked through '),
    )
    expect(said).toEqual([line])
    expect(said.join(' ')).not.toMatch(/\w'/)
  })

  test('an airline keeps its line about the ticket it bills', () => {
    expect(everyCard('Delta through Chase Travel').assumptions).toEqual(
      expect.arrayContaining([
        'Booked through Chase Travel, not with Delta Air Lines, so a card that earns more at Delta Air Lines may earn only its everyday rate here.',
        'If Delta Air Lines bills the ticket itself, its own cards may still earn their airline rate.',
      ]),
    )
  })
})

describe("a bare travel site's lines give every kind of booking there its card and rate", () => {
  const kindWords = [
    'hotel',
    'flight',
    'car rental',
    'cruise',
    'vacation rental',
    'activity',
  ]
  const wallets: [string, Wallet | null][] = [
    ['no cards', null],
    [
      'Venture X and Altitude Connect',
      wallet(['capital-one-venture-x', 'usbank-altitude-connect']),
    ],
    ['the example wallet', example],
  ]
  type Pick = { name: string; pct: number }[]
  const answerAt = (
    held: Wallet | null,
    merchant: MerchantResolution,
  ): { picks: Pick; notes: string[] } => {
    const purchase = {
      merchant: merchant.input,
      amount: null,
      channel: null,
      date,
      country: 'US',
    }
    if (held === null) {
      const e = exploreCards(
        catalog,
        { ...purchase, category: null },
        {
          filters: ALL_PERSONAL_CARDS,
          memberships: [],
          valuations: {},
          travelSites: true,
        },
        merchant,
      )
      return {
        picks: e.ranked.map((r) => ({
          name: shortCardName(r.cardName),
          pct: r.effectiveReturnPct,
        })),
        notes: e.notes ?? [],
      }
    }
    const rec = recommend(catalog, held, purchase, merchant, {
      today: date,
      travelSites: true,
    })
    return {
      picks: rec.ranked.map((r) => ({
        name: r.checkoutLabel ?? shortCardName(r.cardName),
        pct: r.effectiveReturnPct,
      })),
      notes: rec.notes,
    }
  }
  const LINE = /^If you book (.+) through (.+), (.+) earns ([\d.]+)%\.$/
  const REGULAR =
    /^For (.+) through (.+), (.+?)'s? general travel rate is worth ([\d.]+)% here if the site accepts the card and bills the purchase as travel\.$/
  const sites = catalog.merchants.overrides.filter((m) => m.kind === 'portal')

  test.each(wallets)('with %s', (_, held) => {
    const wrong: string[] = []
    let checked = 0
    for (const site of sites) {
      const bare = resolvePlace(catalog, site.name, null)
      const assumed = assumedBooking(catalog, bare)
      if (!assumed) continue
      const headline = answerAt(held, bare)
      const [top] = headline.picks
      if (!top) continue
      const lines = headline.notes.flatMap((n) => {
        const m = LINE.exec(n) ?? REGULAR.exec(n)
        return m
          ? [
              {
                whats: (m[1] ?? '').split(/, | or /),
                name: m[3] ?? '',
                pct: Number(m[4]),
              },
            ]
          : []
      })
      const inferred = (other: OtherBooking) => {
        const what = `${other.site.prepaid === true ? 'prepaid ' : ''}${other.site.what ?? ''}`
        return lines.find((l) => l.whats.includes(what)) ?? top
      }
      const typed = new Map<string, MerchantResolution[]>()
      for (const word of kindWords) {
        const r = resolvePlace(catalog, `${word} through ${site.name}`, null)
        typed.set(r.merchantId ?? '', [
          ...(typed.get(r.merchantId ?? '') ?? []),
          r,
        ])
      }
      for (const other of assumed.others) {
        const asked = typed.get(other.merchant.merchantId ?? '') ?? [
          other.merchant,
        ]
        const said = inferred(other)
        for (const r of asked) {
          const { picks } = answerAt(held, r)
          const [best] = picks
          const named = picks.find((p) => p.name === said.name)
          checked++
          if (
            !best ||
            Math.abs(best.pct - said.pct) > 1e-9 ||
            Math.abs((named?.pct ?? -1) - best.pct) > 1e-9
          )
            wrong.push(
              `${r.input}: lines say ${said.name} ${String(said.pct)}%, answer ${best?.name ?? '-'} ${String(best?.pct ?? '-')}%`,
            )
        }
      }
    }
    expect(checked).toBeGreaterThan(10)
    expect(wrong).toEqual([])
  })

  test.each([
    [
      'Capital One Travel',
      [
        'If you book flights or vacation rentals through Capital One Travel, Capital One Venture X Rewards earns 5%.',
        'If you book activities through Capital One Travel, Capital One VentureOne Rewards earns 5%.',
        "For anything else through Capital One Travel, Credit One Bank Wander American Express' general travel rate is worth 5% here if the site accepts the card and bills the purchase as travel.",
      ],
    ],
    [
      'Citi Travel',
      [
        'If you book flights through Citi Travel, Citi Strata Elite earns 6%.',
        "For anything else through Citi Travel, Credit One Bank Wander American Express' general travel rate is worth 5% here if the site accepts the card and bills the purchase as travel.",
      ],
    ],
  ])('%s, every card, names flights at their own rate', (site, expected) => {
    const notes = everyCard(site).notes ?? []
    expect(
      notes.filter((n) => n.startsWith('If you book ') || REGULAR.test(n)),
    ).toEqual(expected)
  })
})
