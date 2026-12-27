import { describe, expect, test } from 'vitest'
import { parse } from 'yaml'
import { catalogProblems, walletProblems } from '../src/data/integrity.ts'
import { loadCatalog } from '../src/data/load.ts'
import { plainRuleNote } from '../src/engine/plain-notes.ts'
import { categoryNote } from '../src/engine/text.ts'
import { CardSchema } from '../src/schema/card.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { noteHash } from '../src/schema/checks.ts'
import { CategoriesFileSchema } from '../src/schema/category.ts'
import { CurrenciesFileSchema } from '../src/schema/currency.ts'
import { MerchantsFileSchema } from '../src/schema/merchant.ts'
import type { Perks } from '../src/schema/perks.ts'
import { WalletSchema } from '../src/schema/wallet.ts'

const cashPlusYaml = `
id: usbank-cash-plus
name: U.S. Bank Cash+ Visa Signature
issuer: usbank
network: visa
currency: cash
last_verified: 2026-10-24
verified_by: claude
source_urls: [https://www.usbank.com/]
base_rate: 1
foreign_transaction_fee: 0
caps:
  - { id: five-percent-combined, amount: 2000, period: quarter, then_rate: 1 }
choices:
  - id: five-percent
    pick: 2
    period: quarter
    options:
      tv-internet-streaming: [tv_internet, streaming]
      movie-theaters: [movie_theaters]
      fast-food: [dining.fast_food]
rules:
  - id: five-percent
    match: { choice: five-percent }
    rate: 5
    cap: five-percent-combined
  - id: bonus-at-costco
    match: { merchants: [costco] }
    rate: 3
    requires: { activation: true }
evidence:
  - { rule: base_rate, url: https://www.usbank.com/, quote: 1% on everything else }
  - { rule: foreign_transaction_fee, url: https://www.usbank.com/, quote: Foreign transaction fee 3% }
  - { rule: five-percent, url: https://www.usbank.com/, quote: 5% on two categories }
  - { rule: bonus-at-costco, url: https://www.usbank.com/, quote: 3% at Costco }
`

function catalog(cardYaml = cashPlusYaml): Catalog {
  return {
    categories: CategoriesFileSchema.parse(
      [
        'tv_internet',
        'streaming',
        'movie_theaters',
        'dining',
        'dining.fast_food',
        'warehouse_club',
        'other',
      ].map((id) => ({ id, name: id })),
    ),
    currencies: CurrenciesFileSchema.parse([
      { id: 'cash', name: 'Cash', value_cents: 1 },
    ]),
    issuers: [{ id: 'usbank', name: 'U.S. Bank', search: [] }],
    memberships: [],
    cards: [CardSchema.parse(parse(cardYaml))],
    merchants: {
      seed: MerchantsFileSchema.parse([
        { id: 'costco', name: 'Costco', category: 'warehouse_club' },
      ]),
      overrides: [],
    },
  }
}

const wallet = (yaml: string) => WalletSchema.parse(parse(yaml))

test('foreign-only rules have issuer evidence for excluding U.S. territories', async () => {
  const { cards } = await loadCatalog()
  for (const card of cards) {
    const rules = card.rules.filter((rule) => rule.geography === 'foreign_only')
    if (rules.length === 0) continue
    const quotes = card.evidence
      .filter(({ rule }) => rules.some(({ id }) => id === rule))
      .map(({ quote }) => quote)
    expect(
      quotes,
      `${card.id}: verify its foreign-only terms for U.S. territories. If the issuer counts them or the terms are unclear, flag it in a TODO before using foreign_only.`,
    ).toContain(
      'made in U.S. dollars if the transaction is made or processed outside of the United States and US Territories',
    )
  }
})

test('category notes that name an issuer are scoped to its ranked cards', async () => {
  const loaded = await loadCatalog()
  for (const { id, note, unranked } of loaded.categories) {
    if (note === undefined || unranked) continue
    for (const { id: issuer, name } of loaded.issuers) {
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      if (!new RegExp(`\\b${escaped}\\b`).test(note)) continue
      expect(categoryNote(loaded, id, []), id).toBeNull()
      expect(categoryNote(loaded, id, [{ issuer }]), id).toBe(note)
    }
  }
})

describe('catalogProblems', () => {
  test('a consistent catalog has no problems', () => {
    expect(catalogProblems(catalog())).toEqual([])
  })

  test('catches an issuer missing from data/issuers.yaml', () => {
    const broken = cashPlusYaml.replace('issuer: usbank', 'issuer: us-bank')
    expect(catalogProblems(catalog(broken))).toEqual([
      "usbank-cash-plus: unknown issuer 'us-bank' (data/issuers.yaml)",
    ])
  })

  test('offer_checked must be after last_verified', () => {
    const withDate = (date: string) =>
      cashPlusYaml.replace(
        'verified_by: claude',
        `verified_by: claude\noffer_checked: ${date}`,
      )
    expect(catalogProblems(catalog(withDate('2026-11-17')))).toEqual([])
    expect(catalogProblems(catalog(withDate('2026-10-24')))).toEqual([
      "card usbank-cash-plus: offer_checked 2026-10-24 isn't after last_verified 2026-10-24, so it says nothing; remove it",
    ])
  })

  test('catches a dangling shared cap', () => {
    const broken = cashPlusYaml.replace(
      'cap: five-percent-combined',
      'cap: five-pct',
    )
    expect(catalogProblems(catalog(broken))).toEqual([
      "card usbank-cash-plus rule five-percent: unknown cap 'five-pct'",
    ])
  })

  test('rules on a rotating cap need dates', () => {
    const broken = cashPlusYaml.replace(
      'period: quarter, then_rate: 1 }',
      'period: quarter, then_rate: 1, rotating: true }',
    )
    expect(catalogProblems(catalog(broken))).toEqual([
      "card usbank-cash-plus rule five-percent: rules on rotating cap 'five-percent-combined' need valid_from and valid_to",
    ])
  })

  test('catches an unknown category inside a choice option', () => {
    const broken = cashPlusYaml.replace('[movie_theaters]', '[movies]')
    expect(catalogProblems(catalog(broken))).toEqual([
      "card usbank-cash-plus choice five-percent.movie-theaters: unknown category 'movies'",
    ])
  })

  test('catches an unknown merchant', () => {
    const broken = cashPlusYaml.replace(
      'merchants: [costco]',
      'merchants: [cosco]',
    )
    expect(catalogProblems(catalog(broken))).toEqual([
      "card usbank-cash-plus rule bonus-at-costco: unknown merchant 'cosco'",
    ])
  })

  test('every rule needs a short quote from one of its sources', () => {
    const yaml = cashPlusYaml
      .replace(
        '  - { rule: bonus-at-costco, url: https://www.usbank.com/, quote: 3% at Costco }\n',
        '',
      )
      .replace(
        'url: https://www.usbank.com/, quote: 5% on two categories',
        'url: https://example.com/, quote: 5% on two categories',
      )
      .replace('quote: 1% on everything else', 'quote: 1%')
      .replace(
        '  - { rule: foreign_transaction_fee, url: https://www.usbank.com/, quote: Foreign transaction fee 3% }\n',
        '',
      )
    const problems = catalogProblems(catalog(yaml))
    expect(problems).toContain(
      'card usbank-cash-plus: no evidence for bonus-at-costco',
    )
    expect(problems).toContain(
      'card usbank-cash-plus: no evidence for foreign_transaction_fee',
    )
    expect(problems.join(' ')).toMatch(
      /five-percent: https:\/\/example\.com\/ isn't in source_urls/,
    )
    expect(problems.join(' ')).toMatch(
      /base_rate: quote should be 3-20 words, not 1/,
    )
  })

  test('an unknown foreign transaction fee needs a todo saying so', () => {
    const yaml = cashPlusYaml
      .replace('foreign_transaction_fee: 0', 'foreign_transaction_fee: null')
      .replace(
        '  - { rule: foreign_transaction_fee, url: https://www.usbank.com/, quote: Foreign transaction fee 3% }\n',
        '',
      )
    expect(catalogProblems(catalog(yaml))).toContain(
      'card usbank-cash-plus: foreign_transaction_fee is null without a todo saying why',
    )
    expect(
      catalogProblems(
        catalog(
          `${yaml}todo: ['Foreign transaction fee not on file: the page is blocked.']\n`,
        ),
      ),
    ).toEqual([])
  })

  test('pooling needs a quote too', () => {
    const yaml = cashPlusYaml.replace(
      'base_rate: 1\n',
      'base_rate: 1\npools_into: { currency: cash, when_wallet_has: [usbank-cash-plus] }\n',
    )
    expect(catalogProblems(catalog(yaml))).toContain(
      'card usbank-cash-plus: no evidence for pools_into',
    )
  })

  test('a spend milestone needs a quote, and an id no rule has', () => {
    const yaml = cashPlusYaml.replace(
      'evidence:\n',
      'milestones:\n  - { id: spend-10k, spend: 10000, period: calendar_year, points: 5000 }\n  - { id: bonus-at-costco, spend: 20000, period: calendar_year, rewards: [Gold status] }\nevidence:\n',
    )
    const problems = catalogProblems(catalog(yaml))
    expect(problems).toContain(
      'card usbank-cash-plus: no evidence for spend-10k',
    )
    expect(problems).toContain(
      "card usbank-cash-plus: milestone 'bonus-at-costco' has a rule's id",
    )
  })

  test('a spend milestone pays points, rewards or both', () => {
    const card = parse(cashPlusYaml) as Record<string, unknown>
    const milestone = { id: 'spend-10k', spend: 10000, period: 'calendar_year' }
    expect(
      CardSchema.safeParse({ ...card, milestones: [milestone] }).success,
    ).toBe(false)
    expect(
      CardSchema.safeParse({
        ...card,
        milestones: [{ ...milestone, points: 1 }],
      }).success,
    ).toBe(true)
  })

  describe('stores an issuer names', () => {
    const named = (earning: string[], notEarning: string[], quotes: string[]) =>
      catalog(
        cashPlusYaml
          .replace(
            'evidence:\n',
            `  - id: dining
    match: { categories: [dining] }
    exclude: { categories: [dining.fast_food] }
    rate: 2
    named: { earning: [${earning.join(', ')}], not_earning: [${notEarning.join(', ')}] }
evidence:
`,
          )
          .concat(
            quotes
              .map((q) => `  - { rule: ${q}, url: https://www.usbank.com/ }\n`)
              .join(''),
          ),
      )
    const withStores = (c: Catalog) => ({
      ...c,
      merchants: {
        ...c.merchants,
        seed: MerchantsFileSchema.parse([
          ...c.merchants.seed,
          { id: 'chez-panisse', name: 'Chez Panisse', category: 'dining' },
          {
            id: 'burger-hut',
            name: "Burger Hut's",
            aliases: ['burger hut'],
            category: 'dining.fast_food',
          },
        ]),
      },
    })
    const quotes = [
      'dining, quote: 2% at restaurants',
      'dining.earning, quote: Restaurants such as Chez Panisse earn 2%',
      'dining.not_earning, quote: Not fast food (e.g. Burger-Hut) or Costco',
    ]

    test('agree with the rule and are named in their list’s quotes', () => {
      expect(
        catalogProblems(
          withStores(named(['chez-panisse'], ['burger-hut', 'costco'], quotes)),
        ),
      ).toEqual([])
    })

    test('each list needs quotes, and each store has to be in them', () => {
      const problems = catalogProblems(
        withStores(
          named(['chez-panisse'], ['burger-hut', 'tacos'], quotes.slice(0, 2)),
        ),
      )
      expect(problems).toContain(
        'card usbank-cash-plus: no evidence for dining.not_earning',
      )
      expect(problems).toContain(
        "card usbank-cash-plus rule dining named.not_earning: unknown merchant 'tacos'",
      )
      expect(
        catalogProblems(
          withStores(
            named(
              ['chez-panisse'],
              ['burger-hut'],
              [
                ...quotes.slice(0, 2),
                'dining.not_earning, quote: Not at fast food restaurants',
              ],
            ),
          ),
        ),
      ).toEqual([
        "card usbank-cash-plus rule dining: no dining.not_earning quote names Burger Hut's",
      ])
    })

    test("are refused when earnrate's data says otherwise", () => {
      expect(
        catalogProblems(
          withStores(
            named(
              ['burger-hut'],
              ['chez-panisse'],
              [
                quotes[0] ?? '',
                'dining.earning, quote: Restaurants such as Burger Hut earn 2%',
                'dining.not_earning, quote: Not at Chez Panisse either',
              ],
            ),
          ),
        ),
      ).toEqual([
        "card usbank-cash-plus rule dining: the issuer names Burger Hut's as earning it, but earnrate's data doesn't pay it there",
        "card usbank-cash-plus rule dining: the issuer names Chez Panisse as not earning it, but earnrate's data pays it there",
      ])
    })

    test('are refused as earning a rate only an online purchase gets, at a store not bought only online', () => {
      const online = named(['chez-panisse'], ['burger-hut'], quotes)
      online.cards = online.cards.map((card) => ({
        ...card,
        rules: card.rules.map((r) =>
          r.id === 'dining' ? { ...r, channel: 'online' as const } : r,
        ),
      }))
      expect(catalogProblems(withStores(online))).toEqual([
        "card usbank-cash-plus rule dining: the issuer names Chez Panisse as earning it, but an answer that isn't told how it's bought doesn't pay it there, so its page would quote a rate it never shows",
      ])
    })

    test('on a rule paid on a pick, say which pick leaves each store out', () => {
      const onPick = (picks: string) =>
        catalog(
          cashPlusYaml
            .replace(
              '    cap: five-percent-combined\n  - id: bonus-at-costco',
              `    cap: five-percent-combined\n    named: { not_earning: [costco]${picks} }\n  - id: bonus-at-costco`,
            )
            .concat(
              '  - { rule: five-percent.not_earning, url: https://www.usbank.com/, quote: Not at Costco }\n',
            ),
        )
      expect(catalogProblems(onPick(''))).toEqual([
        'card usbank-cash-plus rule five-percent: named.picks needs the pick costco is left out of',
      ])
      expect(catalogProblems(onPick(', picks: { costco: fast-food }'))).toEqual(
        [],
      )
      expect(catalogProblems(onPick(', picks: { costco: groceries }'))).toEqual(
        [
          "card usbank-cash-plus rule five-percent: named.picks.costco: 'groceries' is not an option of five-percent",
        ],
      )
    })
  })

  test('catches a child category without its parent', () => {
    const c = catalog()
    c.categories = c.categories.filter((x) => x.id !== 'dining')
    expect(catalogProblems(c)).toContain(
      "category dining.fast_food: parent 'dining' is missing",
    )
  })

  test("catches a category answered by a page that isn't there", () => {
    const c = catalog()
    c.categories = CategoriesFileSchema.parse([
      ...c.categories,
      { id: 'dining.bars', name: 'Bars', page: 'dining.pubs' },
      { id: 'dining.cafes', name: 'Cafes', page: 'dining.cafes' },
      { id: 'dining.diners', name: 'Diners', page: 'dining.bars' },
    ])
    expect(catalogProblems(c)).toEqual(
      expect.arrayContaining([
        "category dining.bars: page 'dining.pubs' is not another category",
        "category dining.cafes: page 'dining.cafes' is not another category",
        "category dining.diners: page 'dining.bars' has no page of its own either",
      ]),
    )
  })

  test("catches a category naming a card that isn't there", () => {
    const c = catalog()
    c.categories = CategoriesFileSchema.parse([
      ...c.categories,
      {
        id: 'housing',
        name: 'Rent',
        note: 'Pay rent through Bilt.',
        cards: ['bilt-teal'],
      },
    ])
    expect(catalogProblems(c)).toContain(
      "category housing: card 'bilt-teal' is not in the catalog",
    )
    expect(
      CategoriesFileSchema.safeParse([
        { id: 'dining', name: 'Dining', cards: ['bilt-blue'] },
      ]).success,
    ).toBe(false)
  })

  test('catches one alias naming two merchants', () => {
    const c = catalog()
    c.merchants.seed = MerchantsFileSchema.parse([
      { id: 'costco', name: 'Costco', category: 'warehouse_club' },
      {
        id: 'costco-gas',
        name: 'Costco Gas',
        aliases: ['costco'],
        category: 'other',
      },
    ])
    expect(catalogProblems(c)).toEqual([
      "seed: 'costco' names both costco and costco-gas",
      "merchant costco: 'Costco' resolves to costco-gas",
    ])
  })

  test('catches an override whose name starts a seed merchant’s name', () => {
    const c = catalog()
    c.merchants.overrides = MerchantsFileSchema.parse([
      { id: 'amazon', name: 'Amazon', category: 'other' },
    ])
    c.merchants.seed.push(
      ...MerchantsFileSchema.parse([
        { id: 'amazon-music', name: 'Amazon Music', category: 'streaming' },
      ]),
    )
    expect(catalogProblems(c)).toEqual([
      "merchant amazon-music: 'Amazon Music' resolves to amazon",
    ])
  })

  test('catches a brand of an unknown merchant, or of another brand', () => {
    const c = catalog()
    c.merchants.seed.push(
      ...MerchantsFileSchema.parse([
        { id: 'hilton', name: 'Hilton', category: 'other' },
        {
          id: 'hampton',
          name: 'Hampton',
          category: 'other',
          brand_of: 'hilton',
        },
        { id: 'tiny', name: 'Tiny', category: 'other', brand_of: 'hampton' },
        { id: 'lost', name: 'Lost', category: 'other', brand_of: 'nowhere' },
      ]),
    )
    expect(catalogProblems(c)).toEqual([
      "merchant tiny: brand_of 'hampton' is itself a brand of 'hilton'",
      "merchant lost: brand_of 'nowhere' is not a merchant",
    ])
  })

  test('catches a merchant named like a category', () => {
    const c = catalog()
    c.categories = CategoriesFileSchema.parse([
      ...c.categories,
      { id: 'gas', name: 'Gas stations', aliases: ['gas'] },
    ])
    c.merchants.seed.push(
      ...MerchantsFileSchema.parse([
        { id: 'gas-n-go', name: 'Gas', category: 'gas' },
      ]),
    )
    expect(catalogProblems(c)).toEqual([
      "category gas: 'Gas stations' resolves to gas-n-go",
      "category gas: 'gas' resolves to gas-n-go",
    ])
  })
})

describe('walletProblems', () => {
  test('a valid wallet has no problems', () => {
    const w = wallet(`
cards:
  - id: usbank-cash-plus
    cap_usage: { five-percent-combined: { period: 2026-Q4, spent: 300 } }
    chosen: { period: 2026-Q4, picks: { five-percent: [tv-internet-streaming, movie-theaters] } }
    activated: [bonus-at-costco]
`)
    expect(walletProblems(w, catalog())).toEqual([])
  })

  test('catches too many picks and an unknown option', () => {
    const w = wallet(`
cards:
  - id: usbank-cash-plus
    chosen: { period: 2026-Q4, picks: { five-percent: [tv-internet-streaming, movie-theaters, gyms] } }
`)
    expect(walletProblems(w, catalog())).toEqual([
      'wallet card usbank-cash-plus chosen five-percent: picked 3, card allows 2',
      "wallet card usbank-cash-plus chosen five-percent: 'gyms' is not an option",
    ])
  })

  test('catches usage recorded against something that is not a cap', () => {
    const w = wallet(`
cards:
  - id: usbank-cash-plus
    cap_usage: { bonus-at-costco: { period: 2026, spent: 10 } }
`)
    expect(walletProblems(w, catalog())).toEqual([
      "wallet card usbank-cash-plus cap_usage: 'bonus-at-costco' is not a cap on this card",
    ])
  })

  test('catches milestone spending recorded against something that is not a milestone', () => {
    const w = wallet(`
cards:
  - id: usbank-cash-plus
    milestone_usage: { five-percent: { period: 2026, spent: 10 } }
`)
    expect(walletProblems(w, catalog())).toEqual([
      "wallet card usbank-cash-plus milestone_usage: 'five-percent' is not a spend milestone on this card",
    ])
  })

  test('catches a card that is not in the catalog', () => {
    expect(
      walletProblems(wallet('cards: [{ id: amex-centurion }]'), catalog()),
    ).toEqual(["card 1 in your wallet isn't in this version of earnrate"])
  })
})

test("an opt-in credit's verb and yearly wait are backed by its card's quotes", async () => {
  const real = await loadCatalog()
  expect(catalogProblems(real)).toEqual([])
  const perks = real.perks ?? { checkout: [], perks: [], activate: [] }
  const broken: Catalog = {
    ...real,
    perks: {
      ...perks,
      activate: [
        ...perks.activate,
        {
          card: 'amex-platinum',
          credits: ['lululemon'],
          verb: 'opt in',
          each: 'year',
        },
      ],
    },
  }
  expect(catalogProblems(broken)).toEqual([
    "perks activate amex-platinum: no quote for 'lululemon' says to opt in",
    "perks activate amex-platinum: no quote for 'lululemon' says it's each year",
  ])
})

test.each([
  'Valid in the U.S. and U.S. Territories',
  'Valid in the United States, including U.S. territories',
  'Valid in the United States and its territories',
])('a U.S.-only credit rejects %s', async (quote) => {
  const catalog = await loadCatalog()
  const credit = catalog.perks?.us_only_credits?.find(
    (u) => u.card === 'amex-gold' && u.credit === 'uber-cash',
  )
  if (!credit?.evidence[0]) throw new Error('Missing Amex Gold Uber Cash')
  credit.evidence.push({
    ...credit.evidence[0],
    quote,
  })
  expect(catalogProblems(catalog)).toContain(
    'perks us_only_credits amex-gold uber-cash: a quote includes territories',
  )
})

test.each([
  'Valid in the U.S., excluding U.S. territories',
  'Valid in the United States except U.S. territories',
  'Not valid in U.S. territories',
])('a U.S.-only credit accepts %s', async (quote) => {
  const catalog = await loadCatalog()
  const credit = catalog.perks?.us_only_credits?.find(
    (u) => u.card === 'amex-gold' && u.credit === 'uber-cash',
  )
  if (!credit?.evidence[0]) throw new Error('Missing Amex Gold Uber Cash')
  credit.evidence.push({
    ...credit.evidence[0],
    quote,
  })
  expect(catalogProblems(catalog)).toEqual([])
})

test('an online-only credit needs a quote that says it is bought online', async () => {
  const catalog = await loadCatalog()
  const credit = catalog.perks?.online_only_credits?.find(
    (o) => o.card === 'citi-aadvantage-executive' && o.credit === 'avis-budget',
  )
  if (!credit?.evidence[0]) throw new Error('Missing the Avis credit')
  expect(catalogProblems(catalog)).toEqual([])
  credit.evidence = [
    { ...credit.evidence[0], quote: 'Earn up to $120 in statement credits' },
  ]
  expect(catalogProblems(catalog)).toContain(
    "perks online_only_credits citi-aadvantage-executive avis-budget: no quote says it's bought online",
  )
})

test.each([
  'Prepaid car rentals are eligible when booked online or by phone',
  'Eligible rentals booked online or at the counter',
  'Earn statement credits on rentals booked in person or online',
  'Rentals are also available online',
])(
  'an online-only credit refuses a quote that leaves another way to book: %s',
  async (quote) => {
    const catalog = await loadCatalog()
    const credit = catalog.perks?.online_only_credits?.find(
      (o) =>
        o.card === 'citi-aadvantage-executive' && o.credit === 'avis-budget',
    )
    if (!credit?.evidence[0]) throw new Error('Missing the Avis credit')
    credit.evidence = [{ ...credit.evidence[0], quote }]
    expect(catalogProblems(catalog)).toContain(
      "perks online_only_credits citi-aadvantage-executive avis-budget: no quote says it's bought online",
    )
  },
)

test('an unrewarded credit needs a quote that says the part it covers earns nothing', async () => {
  const catalog = await loadCatalog()
  const credit = catalog.perks?.unrewarded_credits?.find(
    (u) => u.card === 'chase-sapphire-reserve' && u.credit === 'travel',
  )
  if (!credit?.evidence[0]) throw new Error('Missing the travel credit')
  credit.evidence = [
    {
      ...credit.evidence[0],
      quote: 'any purchases that qualify for the $300 Annual Travel Credit',
    },
  ]
  expect(catalogProblems(catalog)).toContain(
    'perks unrewarded_credits chase-sapphire-reserve travel: no quote says the part it covers earns nothing',
  )
})

test('purchase_words takes only what an issuer states, about real ids', async () => {
  const catalog = await loadCatalog()
  const words = catalog.perks?.purchase_words
  const term = words?.gift_cards.terms.find(
    (t) => t.card === 'sams-club-mastercard',
  )
  if (!words || !term?.evidence[0]) throw new Error('Missing the term')
  term.evidence = [
    {
      ...term.evidence[0],
      quote: 'purchases of gift cards may not earn rewards',
    },
  ]
  term.stores = ['no-such-store']
  words.gift_cards.terms.push({
    card: 'chase-sapphire-reserve',
    credit: 'no-such-credit',
    evidence: term.evidence,
  })
  words.gift_cards.words.push('starbucks')
  words.sold_in[0]?.things.push('no-such-category')
  words.extra_words?.kinds.push({ words: ['dental'], stores: ['no-such-kind'] })
  words.extra_words?.sellers.push('no-such-seller')
  words.extra_words?.located.push('no-such-spot')
  const where =
    'perks purchase_words gift cards sams-club-mastercard no-such-store'
  expect(catalogProblems(catalog)).toEqual(
    expect.arrayContaining([
      `${where}: a "may not" quote doesn't settle it`,
      `${where}: unknown merchant 'no-such-store'`,
      "perks purchase_words gift cards chase-sapphire-reserve no-such-credit: chase-sapphire-reserve has no credit 'no-such-credit'",
      "perks purchase_words: 'starbucks' is a store's name",
      "perks purchase_words sold_in: unknown category 'no-such-category'",
      "perks purchase_words extra_words: unknown category 'no-such-kind'",
      "perks purchase_words: 'dental' listed twice after a store",
      "perks purchase_words extra_words: unknown merchant 'no-such-seller'",
      "perks purchase_words extra_words: unknown category 'no-such-spot'",
    ]),
  )
})

test('plain_rule_notes lists exactly the approved rules', async () => {
  const catalog = await loadCatalog()
  const listed = (catalog.perks?.plain_rule_notes ?? [])
    .map((n) => `${n.card} ${n.rule}`)
    .sort()
  expect(listed).toEqual([
    'amex-blue-business-plus everyday-purchases',
    'amex-blue-cash-everyday us-gas',
    'amex-blue-cash-everyday us-supermarkets',
    'amex-blue-cash-preferred transit',
    'amex-blue-cash-preferred us-gas',
    'amex-blue-cash-preferred us-supermarkets',
    'amex-delta-skymiles-gold us-supermarkets',
    'amex-delta-skymiles-platinum us-supermarkets',
    'amex-gold us-supermarkets',
    'amex-hilton-honors-aspire us-restaurants',
    'amex-hilton-honors-surpass us-restaurants',
    'bank-of-america-atmos-rewards-business dining',
    'bilt-obsidian dining',
    'capital-one-savor dining',
    'chase-freedom-unlimited dining',
    'chase-ihg-one-rewards-premier-select travel-and-dining',
    'chase-prime-visa local-transit',
    'chase-prime-visa restaurants',
    'chase-sapphire-preferred dining',
    'chase-sapphire-preferred streaming',
    'chase-sapphire-preferred transit-as-travel',
    'chase-sapphire-reserve dining',
    'chase-united-business dining',
    'chase-united-club dining',
    'chase-united-explorer dining',
    'chase-united-quest dining',
    'chase-united-quest streaming',
    'citi-aadvantage-globe restaurants',
    'citi-aadvantage-platinum-select restaurants',
    'citi-costco-anywhere-visa restaurants',
    'citi-costco-anywhere-visa-business restaurants',
    'citi-strata restaurants',
    'citi-strata-premier restaurants',
    'navy-federal-more-rewards-amex restaurants-food-delivery',
    'sams-club-mastercard dining',
    'usaa-eagle-adapt dining',
    'usbank-altitude-go dining',
    'venmo-credit-card dining-nightlife',
    'verizon-visa-card restaurants',
    'wells-fargo-autograph-journey restaurants',
  ])
})

test('a plain rule note names a card and a rule with a note, once each', async () => {
  const catalog = await loadCatalog()
  const notes = catalog.perks?.plain_rule_notes
  const first = notes?.[0]
  if (!notes || !first) throw new Error('Missing plain_rule_notes')
  expect(catalogProblems(catalog)).toEqual([])
  const plain = catalog.cards
    .flatMap((c) => c.rules.map((r) => ({ card: c.id, rule: r })))
    .find((x) => !x.rule.note)
  if (!plain) throw new Error('No rule without a note')
  const note_hash = first.note_hash
  notes.push(
    { ...first },
    { card: 'no-such-card', rule: 'dining', note_hash },
    { card: first.card, rule: 'no-such-rule', note_hash },
    { card: plain.card, rule: plain.rule.id, note_hash },
  )
  expect(catalogProblems(catalog)).toEqual(
    expect.arrayContaining([
      `perks plain_rule_notes ${first.card} ${first.rule}: listed twice`,
      "perks plain_rule_notes no-such-card dining: unknown card 'no-such-card'",
      `perks plain_rule_notes ${first.card} no-such-rule: ${first.card} has no rule 'no-such-rule'`,
      `perks plain_rule_notes ${plain.card} ${plain.rule.id}: the rule has no note`,
    ]),
  )
})

test('a listed rule whose note changed fails integrity and is no longer plain', async () => {
  const catalog = await loadCatalog()
  const first = catalog.perks?.plain_rule_notes?.[0]
  if (!first) throw new Error('Missing plain_rule_notes')
  const rule = catalog.cards
    .find((c) => c.id === first.card)
    ?.rules.find((r) => r.id === first.rule)
  if (!rule?.note) throw new Error(`Missing ${first.card} ${first.rule}`)
  expect(plainRuleNote(catalog, first.card, rule)).toBe(true)
  rule.note = `${rule.note} Only with Apple Pay.`
  expect(plainRuleNote(catalog, first.card, rule)).toBe(false)
  expect(catalogProblems(catalog)).toContain(
    `perks plain_rule_notes ${first.card} ${first.rule}: the note changed since it was approved; re-review it, and only if it's still plain set note_hash to ${noteHash(rule.note)}`,
  )
})

test('a rule note off plain_rule_notes is not plain', async () => {
  const catalog = await loadCatalog()
  const listed = new Set(
    (catalog.perks?.plain_rule_notes ?? []).map((n) => `${n.card} ${n.rule}`),
  )
  const off = catalog.cards
    .flatMap((c) => c.rules.map((rule) => ({ card: c.id, rule })))
    .find((x) => x.rule.note && !listed.has(`${x.card} ${x.rule.id}`))
  if (!off) throw new Error('No unlisted rule with a note')
  expect(plainRuleNote(catalog, off.card, off.rule)).toBe(false)
})

test('payment rule notes link to a unique current note with a matching quote', async () => {
  const catalog = await loadCatalog()
  const notes = catalog.perks?.payment_rule_notes
  const [first, second, third] = notes ?? []
  if (!notes || !first || !second || !third)
    throw new Error('Missing payment_rule_notes')
  const noNote = catalog.cards
    .flatMap((card) => card.rules.map((rule) => ({ card: card.id, rule })))
    .find(({ rule }) => !rule.note)
  if (!noNote) throw new Error('No rule without a note')

  notes.push(
    { ...first },
    { ...first, card: 'no-such-card' },
    { ...first, rule: 'no-such-rule' },
    { ...first, card: noNote.card, rule: noNote.rule.id },
  )
  second.note_hash = '0000000000000000'
  third.quote = 'Some other text'

  expect(catalogProblems(catalog)).toEqual(
    expect.arrayContaining([
      `perks payment_rule_notes ${first.card} ${first.rule}: listed twice`,
      `perks payment_rule_notes no-such-card ${first.rule}: unknown card 'no-such-card'`,
      `perks payment_rule_notes ${first.card} no-such-rule: ${first.card} has no rule 'no-such-rule'`,
      `perks payment_rule_notes ${noNote.card} ${noNote.rule.id}: the rule has no note`,
      expect.stringContaining(
        `perks payment_rule_notes ${second.card} ${second.rule}: the note changed`,
      ),
      `perks payment_rule_notes ${third.card} ${third.rule}: the quote is not in the rule note`,
    ]),
  )
})

test('a membership paid for after its trial is marked for every credit whose quotes say so, and only those', async () => {
  const real = await loadCatalog()
  const marked = (real.perks?.activate ?? [])
    .filter((a) => a.paid_after_trial === true)
    .flatMap((a) => a.credits.map((c) => `${a.card} ${c} ${a.with ?? ''}`))
    .sort()
  expect(marked).toEqual([
    'chase-ihg-one-rewards-business instacart Instacart+',
    'chase-ihg-one-rewards-premier instacart Instacart+',
    'chase-ihg-one-rewards-premier-select instacart Instacart+',
    'chase-ink-business-cash instacart Instacart+',
    'chase-ink-business-unlimited instacart Instacart+',
    'chase-southwest-performance-business instacart Instacart+',
    'chase-southwest-plus instacart Instacart+',
    'chase-southwest-premier instacart Instacart+',
    'chase-southwest-premier-business instacart Instacart+',
    'chase-southwest-priority instacart Instacart+',
    'chase-united-business instacart Instacart+',
    'chase-united-explorer instacart Instacart+',
    'chase-united-quest instacart Instacart+',
  ])
})

test("paid_after_trial needs the membership, a quote with its yearly price, and isn't left off a trial", async () => {
  const real = await loadCatalog()
  const perks = real.perks ?? { checkout: [], perks: [], activate: [] }
  const broken: Catalog = {
    ...real,
    perks: {
      ...perks,
      activate: perks.activate.map((a) => {
        const has = (card: string, credit: string) =>
          a.card === card && a.credits.includes(credit)
        if (has('chase-southwest-priority', 'instacart'))
          return { card: a.card, credits: a.credits, with: a.with }
        if (has('chase-sapphire-reserve', 'stubhub'))
          return { ...a, paid_after_trial: true as const }
        if (has('chase-sapphire-preferred', 'doordash-non-restaurant'))
          return { ...a, paid_after_trial: true as const }
        return a
      }),
    },
  }
  expect(
    catalogProblems(broken).filter((p) => p.startsWith('perks activate')),
  ).toEqual([
    "perks activate chase-sapphire-reserve: no quote for 'stubhub' gives the membership's yearly price",
    "perks activate chase-sapphire-reserve: no quote for 'peloton-credit' gives the membership's yearly price",
    'perks activate chase-sapphire-reserve: paid_after_trial needs the membership (with)',
    "perks activate chase-sapphire-preferred: no quote for 'doordash-non-restaurant' gives the membership's yearly price",
    "perks activate chase-southwest-priority: a quote for 'instacart' gives Instacart+ free only for some months: mark it paid_after_trial",
  ])
})

test('a cheaper version is open, from the same bank, for the same kind of customer and at a lower fee', async () => {
  const real = await loadCatalog()
  const perks = real.perks ?? { checkout: [], perks: [], activate: [] }
  const problems = (cheaper_versions: Perks['cheaper_versions']) =>
    catalogProblems({ ...real, perks: { ...perks, cheaper_versions } }).filter(
      (p) => p.startsWith('perks cheaper_versions'),
    )
  expect(problems(perks.cheaper_versions)).toEqual([])
  expect(
    problems([
      {
        card: 'amex-platinum',
        versions: [
          'amex-green',
          'amex-business-gold',
          'chase-sapphire-preferred',
          'amex-gold',
          'amex-gold',
          'no-such-card',
        ],
      },
      { card: 'citi-strata', versions: ['citi-double-cash'] },
      { card: 'capital-one-venture', versions: ['capital-one-venture-x'] },
    ]),
  ).toEqual([
    'perks cheaper_versions amex-platinum: amex-gold listed twice',
    'perks cheaper_versions amex-platinum: amex-green is closed to applications',
    'perks cheaper_versions amex-platinum: amex-business-gold is not for the same kind of customer',
    'perks cheaper_versions amex-platinum: chase-sapphire-preferred is from another bank',
    'perks cheaper_versions amex-platinum: no-such-card is not in the catalog',
    'perks cheaper_versions citi-strata: not a card on file with an annual fee',
    'perks cheaper_versions capital-one-venture: capital-one-venture-x has no lower annual fee',
  ])
})

test('brand-only rewards name a real currency and stores, and every card earning them quotes where they can be spent', async () => {
  const real = await loadCatalog()
  const perks = real.perks ?? { checkout: [], perks: [], activate: [] }
  const [rei, kohls, ...rest] = perks.brand_only ?? []
  if (!rei || !kohls) throw new Error('brand_only')
  const broken: Catalog = {
    ...real,
    perks: {
      ...perks,
      brand_only: [
        { ...rei, at: ['rei', 'rei-outlet'] },
        {
          ...kohls,
          evidence: kohls.evidence.filter(
            (e) => e.card !== 'capital-one-kohls-card',
          ),
        },
        { ...rei, currency: 'cash' },
        ...rest,
      ],
    },
  }
  expect(
    catalogProblems(broken).filter((p) => p.startsWith('perks brand_only')),
  ).toEqual([
    "perks brand_only rei-rewards: 'rei-outlet' is not a merchant",
    'perks brand_only kohls-rewards: no quote from capital-one-kohls-card, which earns it',
    'perks brand_only cash: cash back is spendable anywhere',
  ])
})

test("a rental coverage's U.S.-only terms and the countries it leaves out are backed by its quotes", async () => {
  const real = await loadCatalog()
  const protections = real.protections ?? { cell_phone: [], car_rental: [] }
  const broken: Catalog = {
    ...real,
    protections: {
      ...protections,
      car_rental: protections.car_rental.map((e) =>
        e.card === 'amex-gold'
          ? { ...e, geography: 'us_only' as const, not_in: ['AU', 'FR'] }
          : e,
      ),
    },
  }
  expect(
    catalogProblems(broken).filter((p) => p.includes('amex-gold')),
  ).toEqual([
    "protections car_rental amex-gold: no quote says it's for the U.S.",
    'protections car_rental amex-gold: no quote names France',
  ])
})

test('a rental coverage said to hold worldwide, or leaving out part of a country, is backed by its quotes', async () => {
  const real = await loadCatalog()
  const protections = real.protections ?? { cell_phone: [], car_rental: [] }
  const broken: Catalog = {
    ...real,
    protections: {
      ...protections,
      car_rental: protections.car_rental.map((e) =>
        e.card === 'amex-gold'
          ? {
              ...e,
              geography: 'worldwide' as const,
              not_in_part: ['GB', 'FR'],
            }
          : e,
      ),
    },
  }
  expect(
    catalogProblems(broken).filter((p) => p.includes('amex-gold')),
  ).toEqual([
    "protections car_rental amex-gold: no quote says it's worldwide",
    'protections car_rental amex-gold: worldwide, but it leaves places out',
    'protections car_rental amex-gold: no quote names Northern Ireland',
    'protections car_rental amex-gold: no part of FR is known',
  ])
})

test("a rental coverage's U.S.-only note needs a note and a quote naming the U.S.", async () => {
  const real = await loadCatalog()
  const protections = real.protections ?? { cell_phone: [], car_rental: [] }
  const broken: Catalog = {
    ...real,
    protections: {
      ...protections,
      car_rental: protections.car_rental.map((e) => {
        if (e.card !== 'amex-gold') return e
        const { note: _note, ...rest } = e
        return { ...rest, note_geography: 'us_only' as const }
      }),
    },
  }
  expect(
    catalogProblems(broken).filter((p) => p.includes('amex-gold')),
  ).toEqual([
    'protections car_rental amex-gold: note_geography without a note',
    'protections car_rental amex-gold: no quote says the note is for the U.S.',
  ])
})

describe("data/perks.yaml's card_names", () => {
  const withNames = async (
    change: (names: NonNullable<Perks['card_names']>) => void,
  ) => {
    const broken = await loadCatalog()
    const names = broken.perks?.card_names
    if (!names) throw new Error('no card_names')
    change(names)
    return catalogProblems(broken)
  }

  test('each card, store and program exists, once', async () => {
    expect(
      await withNames((names) => {
        names.cards.push({ id: 'uber-visa' }, { id: 'citi-strata' })
        names.cards.push({ id: 'apple-card', of: ['nowhere'] })
        names.programs.push({ currency: 'spg-points', former: [] })
      }),
    ).toEqual([
      'perks card_names citi-strata: listed twice',
      'perks card_names uber-visa: not a card in the catalog',
      "perks card_names apple-card: 'nowhere' is not a merchant",
      'perks card_names spg-points: not a currency',
    ])
  })

  test('a former name is in its quote', async () => {
    expect(
      await withNames((names) => {
        names.cards.push({
          id: 'apple-card',
          former: [
            {
              name: 'Orange Card',
              evidence: [
                { url: 'https://www.apple.com/', quote: 'This is Apple Card.' },
              ],
            },
          ],
        })
      }),
    ).toEqual(["perks card_names apple-card: no quote names 'Orange Card'"])
  })

  test('the name shown is short, found by a search and not in its own name', async () => {
    expect(
      await withNames((names) => {
        names.cards.push(
          { id: 'apple-card', shown: 'Apple' },
          { id: 'venmo-credit-card', shown: 'The Purple Pay Card' },
        )
      }),
    ).toEqual([
      "perks card_names apple-card: its own name already says 'Apple'",
      "perks card_names apple-card: a search for 'Apple' misses it",
      "perks card_names venmo-credit-card: 'The Purple Pay Card' is over three words",
      "perks card_names venmo-credit-card: a search for 'The Purple Pay Card' misses it",
    ])
  })
})

describe('data/travel-sites.yaml', () => {
  const sites = async () => {
    const real = await loadCatalog()
    return { real, sites: real.travelSites ?? [] }
  }

  test('a rule that says prepaid names a travel site booking marked prepaid', async () => {
    const { real, sites: all } = await sites()
    const broken: Catalog = {
      ...real,
      travelSites: all.map((s) => {
        if (s.merchant !== 'amex-travel-cruises') return s
        const { prepaid: _prepaid, ...rest } = s
        return rest
      }),
    }
    expect(catalogProblems(broken)).toEqual([
      'card amex-platinum rule cruises-amex-travel: says prepaid, but no travel site it names is marked prepaid',
    ])
  })

  test('a booking marked prepaid has a quote saying so', async () => {
    const { real, sites: all } = await sites()
    const broken: Catalog = {
      ...real,
      travelSites: all.map((s) =>
        s.merchant === 'capital-one-travel-hotels'
          ? { ...s, prepaid: true as const }
          : s,
      ),
    }
    expect(catalogProblems(broken)).toEqual([
      "travel site capital-one-travel-hotels: no quote says it's prepaid",
    ])
  })

  test('every travel site booking is listed, once, booking only kinds of travel', async () => {
    const { real, sites: all } = await sites()
    const [first, ...rest] = all
    if (!first) throw new Error('no travel sites')
    const broken: Catalog = {
      ...real,
      travelSites: [
        ...rest.filter((s) => s.merchant !== 'citi-travel-flights'),
        { ...first, books: ['dining'] },
        first,
      ],
    }
    expect(catalogProblems(broken)).toEqual([
      "travel site chase-travel: books 'dining', which isn't a kind of travel",
      'travel site chase-travel: listed twice',
      'merchant citi-travel-flights: a travel site booking missing from travel-sites.yaml',
    ])
  })
})
