import { beforeAll, describe, expect, test } from 'vitest'
import { catalogProblems, missingCardPerks } from '../src/data/integrity.ts'
import { loadCatalog } from '../src/data/load.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { withPerkEvidence } from '../src/schema/checks.ts'
import {
  COUNTED_PERK_KINDS,
  PERK_LABEL_MAX,
  PERK_LABELS,
  PerksFileSchema,
  TOP_PERK_KINDS,
  perkLabel,
  perkPrice,
  type BrandPrices,
  type CardPerk,
  type CardPerks,
  type Perks,
} from '../src/schema/perks.ts'

const PRIORITY =
  'https://creditcards.chase.com/travel-credit-cards/southwest/priority'
const FEES = 'https://www.southwest.com/html/customer-service/travel-fees.html'

let real: Catalog

beforeAll(async () => {
  real = await loadCatalog()
})

// A test catalog lists only the cards it's about.
const listedProblems = (catalog: Catalog): string[] => {
  const missing = new Set(missingCardPerks(catalog))
  return catalogProblems(catalog).filter((p) => !missing.has(p))
}

const bag: CardPerk = {
  kind: 'checked-bag',
  order: 1,
  brand: 'southwest',
  evidence: [{ url: PRIORITY, quote: 'first checked bag free for you' }],
}
const legroom: CardPerk = {
  kind: 'seat-upgrade',
  order: 2,
  with: 'Extra Legroom',
  evidence: [{ url: PRIORITY, quote: 'upgrade to an Extra Legroom seat' }],
}
const promo: CardPerk = {
  kind: 'special',
  order: 3,
  label: '15% off a Southwest fare',
  evidence: [{ url: PRIORITY, quote: 'promo code for 15% off a fare' }],
}
const prices: BrandPrices = {
  last_verified: '2026-12-11',
  verified_by: 'claude',
  source_urls: [FEES],
  prices: [{ merchant: 'southwest', kind: 'checked-bag', each_way: 45 }],
  evidence: [
    { rule: 'southwest.checked-bag', url: FEES, quote: '1st checked bag $45' },
  ],
}

function withPerks(cardPerks: CardPerks[], more: Partial<Perks> = {}): Catalog {
  const perks = real.perks ?? { checkout: [], perks: [], activate: [] }
  return {
    ...real,
    perks: {
      ...perks,
      brands: [
        {
          merchant: 'southwest',
          kind: 'airline',
          cards: ['chase-southwest-priority', 'chase-southwest-plus'],
        },
      ],
      brand_prices: prices,
      card_perks: cardPerks,
      account_terms: undefined,
      ...more,
    },
  }
}

const priority = (perks: CardPerk[]): CardPerks => ({
  card: 'chase-southwest-priority',
  perks,
})

describe('the perk kinds', () => {
  test(`each label is ${String(PERK_LABEL_MAX)} characters or fewer and used once`, () => {
    const labels = Object.values(PERK_LABELS)
    expect(labels.filter((l) => l.length > PERK_LABEL_MAX)).toEqual([])
    expect(new Set(labels).size).toBe(labels.length)
  })

  test('labels say what every card of the kind gives', () => {
    expect(PERK_LABELS.companion).toBe('Companion fare or pass')
    expect(PERK_LABELS['transfer-partners']).toBe('Points transfer to partners')
    expect(PERK_LABELS['trusted-traveler-credit']).toBe(
      'Global Entry fee credit',
    )
    expect(PERK_LABELS.subscription).toBe('Free membership or trial')
  })

  test('only a checked bag is counted, and it may show in the top three', () => {
    expect(COUNTED_PERK_KINDS).toEqual(['checked-bag'])
    expect(TOP_PERK_KINDS.has('checked-bag')).toBe(true)
    expect(TOP_PERK_KINDS.has('special')).toBe(true)
    expect(TOP_PERK_KINDS.has('inflight-discount')).toBe(false)
  })

  test('a kind says its fixed label, a special its own', () => {
    expect(perkLabel(legroom)).toBe('Seat upgrades')
    expect(perkLabel(promo)).toBe('15% off a Southwest fare')
  })

  test("a perk is priced only through its brand's row", () => {
    const perks = { brand_prices: prices }
    expect(perkPrice(perks, bag)?.each_way).toBe(45)
    const { brand: _brand, ...named } = bag
    expect(perkPrice(perks, named)).toBeUndefined()
    expect(perkPrice({}, bag)).toBeUndefined()
  })
})

describe('data/perks.yaml schema', () => {
  const parse = (card_perks: unknown) =>
    PerksFileSchema.safeParse({
      card_perks: [{ card: 'chase-southwest-priority', perks: card_perks }],
    }).success

  test('a file from before these sections still reads', () => {
    const old = PerksFileSchema.parse({ checkout: [], perks: [], activate: [] })
    expect(old.card_perks).toBeUndefined()
    expect(old.fee_baseline).toBeUndefined()
    expect(old.brands).toBeUndefined()
    expect(old.brand_prices).toBeUndefined()
  })

  test('takes an explicit empty list and the closed kinds', () => {
    expect(parse([])).toBe(true)
    expect(parse([bag, legroom, promo])).toBe(true)
  })

  test('refuses a kind outside the list', () => {
    expect(parse([{ ...legroom, kind: 'travel-insurance' }])).toBe(false)
  })

  test('a special needs its own label, and only a special takes one', () => {
    const { label: _label, ...unlabeled } = promo
    expect(parse([unlabeled])).toBe(false)
    expect(parse([{ ...legroom, label: 'Roomier seats' }])).toBe(false)
  })

  test('a label is 28 characters or fewer and a with 24 or fewer', () => {
    expect(parse([{ ...promo, label: 'x'.repeat(28) }])).toBe(true)
    expect(parse([{ ...promo, label: 'x'.repeat(29) }])).toBe(false)
    expect(parse([{ ...legroom, with: 'x'.repeat(24) }])).toBe(true)
    expect(parse([{ ...legroom, with: 'x'.repeat(25) }])).toBe(false)
  })

  test('a brand price is for a counted kind', () => {
    const file = (kind: string) =>
      PerksFileSchema.safeParse({
        brand_prices: {
          ...prices,
          prices: [{ merchant: 'southwest', kind, each_way: 45 }],
        },
      }).success
    expect(file('checked-bag')).toBe(true)
    expect(file('lounge')).toBe(false)
  })
})

describe('card_perks integrity', () => {
  test('the data on file passes', () => {
    expect(catalogProblems(real)).toEqual([])
  })

  test('a counted bag, a named upgrade and a special pass', () => {
    expect(
      listedProblems(withPerks([priority([bag, legroom, promo])])),
    ).toEqual([])
  })

  test('an empty entry passes', () => {
    expect(listedProblems(withPerks([priority([])]))).toEqual([])
  })

  test("a quote is 3 to 20 words from the card's own source_urls", () => {
    const broken = withPerks([
      priority([
        {
          ...legroom,
          order: 1,
          evidence: [
            { url: 'https://www.southwest.com/', quote: 'Extra Legroom seats' },
            { url: PRIORITY, quote: 'Extra Legroom' },
          ],
        },
      ]),
    ])
    expect(listedProblems(broken)).toEqual([
      "perks card_perks chase-southwest-priority 1 seat-upgrade: https://www.southwest.com/ isn't in chase-southwest-priority's source_urls",
      'perks card_perks chase-southwest-priority 1 seat-upgrade: quote should be 3-20 words, not 2',
    ])
  })

  test('order runs 1 to n with no repeats', () => {
    expect(
      listedProblems(withPerks([priority([bag, { ...legroom, order: 1 }])])),
    ).toEqual([
      'perks card_perks chase-southwest-priority: order should run 1 to 2',
    ])
    expect(
      listedProblems(withPerks([priority([bag, { ...legroom, order: 3 }])])),
    ).toEqual([
      'perks card_perks chase-southwest-priority: order should run 1 to 2',
    ])
  })

  test('a card is listed once, and only a card on file', () => {
    expect(
      listedProblems(
        withPerks([priority([]), priority([]), { card: 'no-card', perks: [] }]),
      ),
    ).toEqual([
      'perks card_perks chase-southwest-priority: listed twice',
      "perks card_perks no-card: card 'no-card' is not in the catalog",
    ])
  })

  test('at most two specials a card', () => {
    const specials = [1, 2, 3].map((order): CardPerk => ({
      ...promo,
      order,
      label: `15% off fare ${'x'.repeat(order)}`,
    }))
    expect(
      listedProblems(withPerks([priority(specials)])).filter(
        (p) => !p.includes("label's"),
      ),
    ).toEqual([
      'perks card_perks chase-southwest-priority: more than two special perks',
    ])
  })

  test("every figure in a special's label is in a quote", () => {
    expect(
      listedProblems(
        withPerks([
          priority([
            { ...promo, order: 1, label: '$25 off a $250 Southwest fare' },
          ]),
        ]),
      ),
    ).toEqual([
      "perks card_perks chase-southwest-priority 1 special: no quote has the label's $25",
      "perks card_perks chase-southwest-priority 1 special: no quote has the label's $250",
    ])
  })

  test("a label's figure matches a whole figure in a quote, not part of one", () => {
    const special = (label: string, quote: string) =>
      listedProblems(
        withPerks([
          priority([
            {
              ...promo,
              order: 1,
              label,
              evidence: [{ url: PRIORITY, quote }],
            },
          ]),
        ]),
      )
    expect(special('5% off a fare', 'promo code for 15% off a fare')).toEqual([
      "perks card_perks chase-southwest-priority 1 special: no quote has the label's 5%",
    ])
    expect(special('$1 off rides', 'up to $100 off rides')).toEqual([
      "perks card_perks chase-southwest-priority 1 special: no quote has the label's $1",
    ])
    expect(special('15% off a fare', 'get 15% off a fare.')).toEqual([])
    expect(special('$1,000 travel credit', 'a $1,000 travel credit')).toEqual(
      [],
    )
    expect(special('$1,000 travel credit', 'a $1000 travel credit')).toEqual([])
  })

  test('every word of a with is in one quote', () => {
    const quoted = (w: string, ...quotes: string[]) =>
      listedProblems(
        withPerks([
          priority([
            {
              ...legroom,
              order: 1,
              with: w,
              evidence: quotes.map((quote) => ({ url: PRIORITY, quote })),
            },
          ]),
        ]),
      )
    expect(
      quoted('Extra Legroom Plus', 'upgrade to an Extra Legroom seat'),
    ).toEqual([
      "perks card_perks chase-southwest-priority 1 seat-upgrade: no one quote has every word of with 'Extra Legroom Plus', the closest lacks: plus",
    ])
    expect(
      quoted(
        'Extra Legroom',
        'upgrade to an Extra seat',
        'Legroom seats when available',
      ),
    ).toEqual([
      "perks card_perks chase-southwest-priority 1 seat-upgrade: no one quote has every word of with 'Extra Legroom', the closest lacks: legroom",
    ])
    expect(
      quoted(
        'Extra Legroom',
        'upgrade to a better seat',
        'upgrade to an Extra Legroom seat',
      ),
    ).toEqual([])
  })

  test('the same label and with is shown once', () => {
    expect(
      listedProblems(
        withPerks([priority([legroom, { ...legroom, order: 1 }])]),
      ),
    ).toEqual([
      'perks card_perks chase-southwest-priority 1 seat-upgrade: shown twice',
    ])
  })

  test('only a counted kind takes a brand', () => {
    expect(
      listedProblems(
        withPerks([priority([{ ...legroom, order: 1, brand: 'southwest' }])]),
      ),
    ).toEqual([
      'perks card_perks chase-southwest-priority 1 seat-upgrade: only a counted kind takes a brand',
    ])
  })

  test("a counted bag's brand lists the card and has a price row", () => {
    expect(
      listedProblems(
        withPerks([priority([bag])], {
          brands: [
            {
              merchant: 'southwest',
              kind: 'airline',
              cards: ['chase-southwest-plus'],
            },
          ],
        }),
      ),
    ).toEqual([
      "perks card_perks chase-southwest-priority 1 checked-bag: brand 'southwest' isn't a brand that lists chase-southwest-priority",
    ])
    expect(
      listedProblems(withPerks([priority([bag])], { brand_prices: undefined })),
    ).toEqual([
      "perks card_perks chase-southwest-priority 1 checked-bag: brand 'southwest' has no brand_prices row for checked-bag",
    ])
  })

  test('a bag with no brand is named, not counted, and passes', () => {
    const { brand: _brand, ...named } = bag
    expect(
      listedProblems(
        withPerks([priority([named])], { brand_prices: undefined }),
      ),
    ).toEqual([])
  })

  test('a brand is a merchant on file, listed once, and a card has one brand', () => {
    expect(
      listedProblems(
        withPerks([], {
          brands: [
            {
              merchant: 'southwest',
              kind: 'airline',
              cards: ['chase-southwest-plus'],
            },
            {
              merchant: 'no-airline',
              kind: 'airline',
              cards: ['chase-southwest-plus', 'no-card'],
            },
          ],
          brand_prices: undefined,
        }),
      ),
    ).toEqual([
      "perks brand no-airline: 'no-airline' is not a merchant",
      "perks brand no-airline: chase-southwest-plus is already southwest's",
      "perks brand no-airline: card 'no-card' is not in the catalog",
    ])
  })

  test("a brand's short name is shorter than its name and made of its words", () => {
    const named = (short_name: string) =>
      listedProblems(
        withPerks([], {
          brands: [
            {
              merchant: 'southwest',
              kind: 'airline',
              short_name,
              cards: ['chase-southwest-plus'],
            },
          ],
        }),
      )
    expect(named('Southwest')).toEqual([])
    expect(named('Southwest Airlines')).toEqual([
      "perks brand southwest: short_name 'Southwest Airlines' isn't shorter than 'Southwest Airlines'",
    ])
    expect(named('SWA')).toEqual([
      "perks brand southwest: short_name 'SWA' isn't made of the words of 'Southwest Airlines'",
    ])
  })

  test('a brand lists a card once', () => {
    const listing = (cards: string[]) =>
      listedProblems(
        withPerks([], {
          brands: [{ merchant: 'southwest', kind: 'airline', cards }],
        }),
      )
    expect(
      listing([
        'chase-southwest-plus',
        'chase-southwest-priority',
        'chase-southwest-plus',
      ]),
    ).toEqual(['perks brand southwest: chase-southwest-plus listed twice'])
    expect(
      listing(['chase-southwest-plus', 'chase-southwest-priority']),
    ).toEqual([])
  })

  test("a brand price is quoted, stating it, from the file's own source_urls, for a brand on file", () => {
    expect(
      listedProblems(
        withPerks([], {
          brands: [],
          brand_prices: {
            ...prices,
            prices: [
              { merchant: 'southwest', kind: 'checked-bag', each_way: 40 },
            ],
            evidence: [
              {
                rule: 'southwest.checked-bag',
                url: 'https://www.southwest.com/',
                quote: '1st checked bag $45',
              },
              { rule: 'delta.checked-bag', url: FEES, quote: 'bag $45' },
            ],
          },
        }),
      ),
    ).toEqual([
      "perks brand_prices southwest.checked-bag: https://www.southwest.com/ isn't in its source_urls",
      'perks brand_prices delta.checked-bag: quote should be 3-20 words, not 2',
      "perks brand_prices southwest.checked-bag: 'southwest' isn't in brands",
      'perks brand_prices southwest.checked-bag: no quote states $40',
      'perks brand_prices delta.checked-bag: a quote for no price',
    ])
  })

  test('a brand price matches a whole figure in its quote, not part of one', () => {
    const quoted = (quote: string) =>
      listedProblems(
        withPerks([], {
          brand_prices: {
            ...prices,
            evidence: [{ rule: 'southwest.checked-bag', url: FEES, quote }],
          },
        }),
      )
    expect(quoted('1st and 2nd checked bags $450')).toEqual([
      'perks brand_prices southwest.checked-bag: no quote states $45',
    ])
    expect(quoted('1st checked bag $45.')).toEqual([])
    expect(quoted('1st checked bag $45.00')).toEqual([])
  })
})

describe('every fee card has a card_perks entry', () => {
  test('names each fee card with no entry, an empty one counting', () => {
    const feeCards = real.cards.filter((c) => (c.annual_fee ?? 0) > 0)
    const missing = missingCardPerks(withPerks([priority([])]))
    expect(missing).toHaveLength(feeCards.length - 1)
    expect(missing).toContain(
      'perks card_perks: fee card chase-southwest-plus has no entry',
    )
    expect(missing.join(' ')).not.toContain('chase-southwest-priority')
  })

  test('passes when every fee card has one', () => {
    const all = real.cards
      .filter((c) => (c.annual_fee ?? 0) > 0)
      .map((c) => ({ card: c.id, perks: [] }))
    expect(missingCardPerks(withPerks(all))).toEqual([])
  })
})

describe('fee_baseline', () => {
  const baseline = (cards: string[], rate = 2): Catalog =>
    withPerks([], { fee_baseline: { rate, cards } })

  type Card = Catalog['cards'][number]
  type Rule = Card['rules'][number]
  const ACTIVE_CASH = 'wells-fargo-active-cash'
  const changed = (change: (c: Card) => Card): Catalog => {
    const catalog = baseline([ACTIVE_CASH])
    catalog.cards = catalog.cards.map((c) =>
      c.id === ACTIVE_CASH ? change(c) : c,
    )
    return catalog
  }
  const withRule = (rule: Partial<Rule>): Catalog =>
    changed((c) => ({
      ...c,
      rules: [
        {
          id: 'dining',
          match: { categories: ['dining'] },
          rate: 2,
          channel: 'any',
          geography: 'worldwide',
          ...rule,
        },
      ],
    }))
  const baselineProblems = (catalog: Catalog) =>
    listedProblems(catalog).filter((p) => p.startsWith('perks fee_baseline'))

  test('the cards on file are the plain 2% cards anyone can apply for', () => {
    expect(real.perks?.fee_baseline).toEqual({
      rate: 2,
      cards: ['wells-fargo-active-cash', 'bread-cashback-amex'],
    })
    expect(catalogProblems(real)).toEqual([])
  })

  test('refuses a fee, a membership, closed applications, a store card and another rate', () => {
    expect(
      listedProblems(
        baseline([
          'wells-fargo-active-cash',
          'amex-gold',
          'navy-federal-cash-rewards-plus',
          'chase-freedom-rise',
          'no-card',
          'wells-fargo-active-cash',
        ]),
      ),
    ).toEqual([
      'perks fee_baseline: wells-fargo-active-cash listed twice',
      'perks fee_baseline amex-gold: has an annual fee, or none on file',
      'perks fee_baseline navy-federal-cash-rewards-plus: needs a membership',
      'perks fee_baseline chase-freedom-rise: earns 1.5%, not 2%',
      "perks fee_baseline no-card: card 'no-card' is not in the catalog",
    ])
    expect(
      baselineProblems(
        changed((c) => ({ ...c, applications_closed: '2026-01-01' })),
      ),
    ).toEqual([
      'perks fee_baseline wells-fargo-active-cash: is closed to applications',
    ])
    expect(
      baselineProblems(
        changed((c) => ({ ...c, network: 'store', only_at: ['target'] })),
      ),
    ).toEqual([
      'perks fee_baseline wells-fargo-active-cash: works only at its store',
    ])
  })

  test('refuses a higher rate at a merchant or a travel site', () => {
    expect(baselineProblems(baseline(['sofi-unlimited-2']))).toEqual([
      'perks fee_baseline sofi-unlimited-2: rule sofi-travel earns 3%, not 2%',
    ])
    expect(
      baselineProblems(baseline(['citi-double-cash'])).length,
    ).toBeGreaterThan(0)
  })

  test('refuses a lower rate anywhere', () => {
    expect(
      baselineProblems(
        withRule({ id: 'gas', match: { categories: ['gas'] }, rate: 1 }),
      ),
    ).toEqual([
      'perks fee_baseline wells-fargo-active-cash: rule gas earns 1%, not 2%',
    ])
  })

  test('a rule at the same rate passes', () => {
    expect(baselineProblems(withRule({}))).toEqual([])
  })

  test('a rule that earns more only for a while still counts', () => {
    expect(
      baselineProblems(
        withRule({
          rate: 3,
          valid_from: '2099-01-01',
          valid_to: '2099-12-31',
        }),
      ),
    ).toEqual([
      'perks fee_baseline wells-fargo-active-cash: rule dining earns 3%, not 2%',
    ])
  })

  test('refuses a cap that drops the rate, an intro rate and category picks', () => {
    expect(
      baselineProblems(
        withRule({ cap: { amount: 500, period: 'month', then_rate: 1 } }),
      ),
    ).toEqual([
      'perks fee_baseline wells-fargo-active-cash: rule dining earns 1% past its cap, not 2%',
    ])
    expect(
      baselineProblems(
        changed((c) => ({
          ...c,
          intro_rates: [{ id: 'first-year', days: 365, add: 1 }],
        })),
      ),
    ).toEqual([
      'perks fee_baseline wells-fargo-active-cash: has an intro rate (first-year)',
    ])
    expect(
      baselineProblems(
        changed((c) => ({
          ...c,
          choices: real.cards.find((x) => x.id === 'citi-custom-cash')
            ?.choices as Card['choices'],
        })),
      ),
    ).toEqual([
      'perks fee_baseline wells-fargo-active-cash: has category picks',
    ])
  })
})

test('the source check reads card_perks quotes with their card, as perk.<kind>', () => {
  const card = withPerkEvidence(
    withPerks([priority([bag, legroom])]),
  ).cards.find((c) => c.id === 'chase-southwest-priority')
  expect(
    card?.evidence.filter((e) => e.rule.startsWith('perk.')).map((e) => e.rule),
  ).toEqual(['perk.checked-bag', 'perk.seat-upgrade'])
})
