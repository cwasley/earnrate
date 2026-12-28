import { describe, expect, test } from 'vitest'
import { catalogFile, loadCatalog } from '../../src/data/load.ts'
import { parseCatalogFile } from '../../src/data/catalog-file.ts'
import { cardLimits } from '../../src/engine/card-pills.ts'
import {
  cardCloseness,
  cardMatchesTyped,
  familiarName,
} from '../../src/engine/card-search.ts'
import { otherNames } from '../../src/engine/other-names.ts'
import { searchCards } from '../../src/engine/setup.ts'
import { cardText } from '../../src/format/card-text.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import { TODAY } from './fixtures.ts'

const goldenTest = test
const catalog = await loadCatalog()
const plain = await loadCatalog()
// Read before the names go: `card_names` also ties a currency to its brand.
for (const card of plain.cards) cardLimits(plain, card)
delete plain.perks?.card_names
const { shortName } = cardText(catalog)

const search = (typed: string, from = catalog) =>
  searchCards(from, typed, null, TODAY)
const ids = (typed: string, from = catalog) =>
  search(typed, from).cards.map((c) => c.id)
const listed = (typed: string, from = catalog) =>
  from.cards
    .filter((c) => cardMatchesTyped(from, c, shortName, typed))
    .map((c) => c.id)

const closest = (typed: string) => {
  const by = catalog.cards
    .filter((c) => cardMatchesTyped(catalog, c, shortName, typed))
    .map((c) => ({
      id: c.id,
      close: cardCloseness(catalog, c, shortName, typed),
    }))
  const best = Math.min(...by.map((c) => c.close))
  return by.filter((c) => c.close === best).map((c) => c.id)
}

const ATMOS = [
  'bank-of-america-atmos-rewards-ascent',
  'bank-of-america-atmos-rewards-business',
  'bank-of-america-atmos-rewards-summit',
]
const AVIATOR = [
  'citi-aadvantage-business',
  'citi-aadvantage-globe',
  'citi-aadvantage-platinum-select',
]
const SPG = ['amex-marriott-bonvoy-brilliant', 'amex-marriott-bonvoy-business']

describe('cards by their old and everyday names', () => {
  goldenTest.each([
    ['alaska', ATMOS],
    ['alaska card', ATMOS],
    ['the Alaska credit card', ATMOS],
    ['alaska airlines visa', ATMOS],
    ['mileage plan', ATMOS],
    ['hawaiian airlines', ATMOS],
    ['spg', SPG],
    ['starwood', SPG],
    ['amazon visa', ['chase-prime-visa']],
    ['chase amazon', ['chase-prime-visa']],
    ['barclays aadvantage', AVIATOR],
    ['aviator red', ['citi-aadvantage-platinum-select']],
    ['target red card', ['td-bank-target-circle-card']],
    ['redcard', ['td-bank-target-circle-card']],
    ['citi rewards+', ['citi-strata']],
    ["lowe's advantage", ['mylowes-rewards-credit-card']],
    ['hilton ascend', ['amex-hilton-honors-surpass']],
    [
      'royal caribbean',
      ['bank-of-america-royal-one', 'bank-of-america-royal-one-plus'],
    ],
    ['carnival world mastercard', ['barclays-carnival-rewards-mastercard']],
    [
      'old navy card',
      ['barclays-gap-encore-credit-card', 'barclays-gap-encore-mastercard'],
    ],
    [
      'tj maxx card',
      ['tjx-rewards-credit-card', 'tjx-rewards-platinum-mastercard'],
    ],
    ['walmart card', ['onepay-cashrewards-mastercard']],
    ['csp', ['chase-sapphire-preferred']],
    ['CIBP', ['chase-ink-business-preferred']],
    ['chase ba', ['chase-british-airways']],
    ['savorone', ['capital-one-savor', 'capital-one-savorone']],
    ['savor one', ['capital-one-savor', 'capital-one-savorone']],
  ])('%s, in the search and in the lists', (typed, cards) => {
    expect(search(typed).exact).toBe(true)
    expect(ids(typed).sort()).toEqual([...cards].sort())
    expect(listed(typed).sort()).toEqual([...cards].sort())
  })

  goldenTest('filler words never make a match fail', () => {
    expect(ids('prime visa card')).toEqual(['chase-prime-visa'])
    expect(listed('the prime visa card')).toEqual(['chase-prime-visa'])
    expect(listed('freedom flex card')).toEqual(['chase-freedom-flex'])
  })

  goldenTest('a list finds a store’s name typed without its apostrophe', () => {
    expect(listed('sams club card')).toEqual(['sams-club-mastercard'])
    expect(listed('kohls').sort()).toEqual(ids('kohls').sort())
    expect(listed('lowes')).toEqual(['mylowes-rewards-credit-card'])
  })

  goldenTest('a card earnrate lacks finds nothing', () => {
    for (const typed of [
      'uber card',
      'uber visa',
      'ritz carlton',
      'ritz carlton card',
      'frontier airlines world mastercard',
    ]) {
      expect(ids(typed), typed).toEqual([])
      expect(listed(typed), typed).toEqual([])
    }
  })

  goldenTest('a typo in another name still finds the card', () => {
    expect(ids('hawaian airlines').sort()).toEqual(ATMOS)
    expect(ids('starwod')).toEqual(ids('starwood'))
  })
})

describe('why a card matched', () => {
  const why = (typed: string) =>
    search(typed).cards.map((c) => [c.id, c.matched])

  goldenTest('says the other name in few words', () => {
    expect(why('alaska card')).toEqual([
      [ATMOS[0], 'formerly Alaska Airlines Visa'],
      [ATMOS[1], 'formerly Alaska Airlines Visa Business'],
      [ATMOS[2], 'for Alaska Airlines'],
    ])
    expect(why('hawaiian airlines')[0]?.[1]).toBe('for Hawaiian Airlines')
    expect(why('mileage plan')[0]?.[1]).toBe(
      'earns Atmos Rewards points, formerly Mileage Plan',
    )
    expect(why('ultimate rewards')[0]?.[1]).toBe('earns Chase Ultimate Rewards')
    expect(why('spg')[0]?.[1]).toBe('formerly SPG')
    expect(why('walmart')[0]?.[1]).toBe('for Walmart')
    expect(why('csr')).toEqual([['chase-sapphire-reserve', 'also called CSR']])
  })

  test('says nothing when the name typed is in the card’s own', () => {
    for (const typed of ['amex gold', 'atmos', 'prime visa', 'prime visa card'])
      for (const c of search(typed).cards)
        expect(c.matched, `${typed}: ${c.id}`).toBeUndefined()
  })
})

describe('the name shown beside a card’s own', () => {
  goldenTest('only where its own name doesn’t say what people call it', () => {
    const shown = Object.fromEntries(
      catalog.cards.flatMap((c) => {
        const name = familiarName(catalog, c.id)
        return name === null ? [] : [[c.id, name]]
      }),
    )
    expect(shown).toEqual({
      ...Object.fromEntries(ATMOS.map((id) => [id, 'Alaska Airlines'])),
      'bank-of-america-royal-one': 'Royal Caribbean',
      'bank-of-america-royal-one-plus': 'Royal Caribbean',
      'chase-prime-visa': 'Amazon',
      'usbank-amazon-prime-business': 'Amazon',
      'citi-aadvantage-business': 'American Airlines',
      'citi-aadvantage-executive': 'American Airlines',
      'citi-aadvantage-globe': 'American Airlines',
      'citi-aadvantage-platinum-select': 'American Airlines',
      'onepay-cashrewards-mastercard': 'Walmart',
      'td-bank-target-circle-card': 'RedCard',
      'tjx-rewards-credit-card': 'T.J. Maxx',
      'tjx-rewards-platinum-mastercard': 'T.J. Maxx',
    })
  })
})

const AMERICAN = [
  'citi-aadvantage-mileup',
  'citi-aadvantage-executive',
  'citi-aadvantage-globe',
  'citi-aadvantage-platinum-select',
  'citi-aadvantage-business',
]

describe('typing the airline, hotel or store name shown beside a card', () => {
  const close = (id: string, typed: string) => {
    const card = catalog.cards.find((c) => c.id === id)
    if (!card) throw new Error(id)
    return cardCloseness(catalog, card, shortName, typed)
  }

  goldenTest.each([
    'American Airlines',
    'american air',
    'American Airlines card',
  ])(
    '%s finds the airline’s cards, the one that says it in its own name first',
    (typed) => {
      expect(ids(typed, plain)).toEqual(['citi-aadvantage-mileup'])
      expect(ids(typed)).toEqual(AMERICAN)
      expect(search(typed).cards.at(-1)?.matched).toBe('for American Airlines')
      expect(listed(typed).sort()).toEqual([...AMERICAN].sort())
      expect(closest(typed)).toEqual(['citi-aadvantage-mileup'])
    },
  )

  goldenTest.each(['amer', 'american', 'american a', 'american card'])(
    '%s lists them before the American Express cards, which all stay',
    (typed) => {
      const rest = ids(typed, plain).filter((id) => !AMERICAN.includes(id))
      expect(rest).toContain('amex-gold')
      expect(ids(typed)).toEqual([...AMERICAN, ...rest])
      expect(listed(typed).sort()).toEqual(
        [...new Set([...listed(typed, plain), ...AMERICAN])].sort(),
      )
      expect(Math.max(...AMERICAN.map((id) => close(id, typed)))).toBeLessThan(
        close('amex-gold', typed),
      )
    },
  )

  goldenTest.each([
    'citi american airlines',
    'citi american',
    'citi amer',
    'american airlines citi',
    'the Citibank American Airlines card',
  ])('%s, with the card’s own issuer, finds them all', (typed) => {
    expect(ids(typed)).toEqual(AMERICAN)
    expect(listed(typed).sort()).toEqual([...AMERICAN].sort())
  })

  goldenTest('an issuer’s longest name goes before one inside it', () => {
    for (const typed of ['synchrony bank tj ma', 'tj ma synchrony'])
      expect(ids(typed).sort(), typed).toEqual([
        'tjx-rewards-credit-card',
        'tjx-rewards-platinum-mastercard',
      ])
    for (const typed of ['U.S. Bank Amazon', 'us bank amazon'])
      expect(listed(typed).sort(), typed).toEqual([
        'usbank-amazon-business',
        'usbank-amazon-prime-business',
      ])
  })

  goldenTest('another issuer’s name with it does not', () => {
    const typed = 'chase american airlines'
    expect(search(typed).exact).toBe(false)
    expect(ids(typed).filter((id) => AMERICAN.includes(id))).toEqual([])
    expect(listed(typed)).toEqual([])
    for (const typed of ['chase united', 'amex delta'])
      expect(ids(typed), typed).toEqual(ids(typed, plain))
  })

  goldenTest(
    'and nothing that goes on differently, or is too short, does',
    () => {
      for (const typed of [
        'ame',
        'amex',
        'american e',
        'american express',
        'american express card',
        'ama',
        'amazon business',
        'card',
      ]) {
        expect(ids(typed), typed).toEqual(ids(typed, plain))
        expect(listed(typed), typed).toEqual(listed(typed, plain))
      }
    },
  )

  goldenTest('finds a store’s cards from the start of its name', () => {
    for (const typed of ['amaz', 'amazo']) {
      expect(ids(typed), typed).toContain('chase-prime-visa')
      expect(listed(typed), typed).toContain('chase-prime-visa')
    }
    expect(ids('redc')[0]).toBe('td-bank-target-circle-card')
  })
})

describe('typing exactly a card’s short form', () => {
  goldenTest('puts it before the cards whose own names start that way', () => {
    for (const typed of ['ba', 'BA', 'ba visa', 'BA card', 'ba visa card']) {
      const [first, ...rest] = search(typed).cards
      expect([first?.id, first?.matched], typed).toEqual([
        'chase-british-airways',
        'also called BA',
      ])
      expect(
        rest.map((c) => c.id),
        typed,
      ).toEqual(ids(typed, plain))
      expect(listed(typed), typed).toContain('chase-british-airways')
    }
    expect(ids('ban')).toEqual(ids('ban', plain))
  })
})

describe('what most people mean by an Amazon or Prime card', () => {
  goldenTest.each([
    'amazon',
    'Amazon',
    'amazon card',
    'Amazon credit card',
    'prime card',
    'prime credit card',
  ])('%s leads with Prime Visa', (typed) => {
    const [first, ...rest] = ids(typed)
    expect(first).toBe('chase-prime-visa')
    expect(rest).toEqual(
      ids(typed, plain).filter((id) => id !== 'chase-prime-visa'),
    )
    expect(listed(typed)).toContain('chase-prime-visa')
  })

  goldenTest('says why, and the lists put it first too', () => {
    expect(search('amazon').cards[0]?.matched).toBe('for Amazon')
    expect(closest('amazon')).toEqual(['chase-prime-visa'])
  })
})

describe('the closest first', () => {
  goldenTest('counts another name typed', () => {
    expect(closest('amazon visa')).toEqual(['chase-prime-visa'])
    expect(closest('ba visa')).toEqual(['chase-british-airways'])
    expect(closest('alaska card').sort()).toEqual(ATMOS)
    expect(closest('barclays aadvantage aviator red')).toEqual([
      'citi-aadvantage-platinum-select',
    ])
    expect(closest('starwood business')).toEqual([
      'amex-marriott-bonvoy-business',
    ])
  })

  test('and only then', () => {
    expect(closest('amex gold')).toEqual(['amex-gold'])
    expect(closest('southwest plus')).toEqual(['chase-southwest-plus'])
  })
})

describe('what other names never change', () => {
  // Capital One sells a new card by a name people still call an old one.
  const REUSED = ['SavorOne']
  const typed = [
    ...new Set([
      ...catalog.cards.flatMap((c) => [
        c.name,
        c.short_name ?? c.name,
        shortName(c.id),
        c.id,
        c.issuer,
      ]),
      ...catalog.issuers.flatMap((i) => [i.name, ...i.search]),
    ]),
  ]

  test('a search by a card’s own name, id or issuer', () => {
    for (const t of typed) {
      if (REUSED.includes(t)) continue
      expect(ids(t), t).toEqual(ids(t, plain))
      expect(listed(t), t).toEqual(listed(t, plain))
    }
  })

  const names = [
    ...new Set(
      catalog.cards.flatMap((c) => otherNames(catalog, c).map((n) => n.name)),
    ),
  ]

  test('the cards, or their order, that a search by an other name finds by their own', () => {
    for (const name of names) {
      if (/^(?:BA|Amazon|(?:Amazon|Prime) .*card)$/.test(name)) continue
      if (REUSED.includes(name)) continue
      const before = ids(name, plain)
      if (search(name, plain).exact && name !== 'Target RedCard')
        expect(ids(name).slice(0, before.length), name).toEqual(before)
    }
  })

  test('the search and the lists agree on every other name', () => {
    for (const name of names) {
      if (search(name, plain).exact) continue
      const found = ids(name)
      expect(found.length, name).toBeGreaterThan(0)
      expect([...found].sort(), name).toEqual(listed(name).sort())
    }
  })

  test('the store or kind of purchase a name resolves to', () => {
    for (const name of [...names, ...names.map((n) => `${n} card`)])
      expect(resolvePlace(catalog, name, null), name).toEqual(
        resolvePlace(plain, name, null),
      )
  })
})

test('the iPhone app’s download leaves the other names out', async () => {
  const file = await catalogFile()
  expect(JSON.stringify(file.data)).not.toContain('card_names')
  const { catalog: read } = parseCatalogFile(JSON.parse(JSON.stringify(file)))
  expect(read.cards).toHaveLength(catalog.cards.length)
  expect(searchCards(read, 'alaska', null, TODAY).cards).toEqual([])
  expect(familiarName(read, 'chase-prime-visa')).toBeNull()
})
