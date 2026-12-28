import { describe, expect, test } from 'vitest'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import { ABOUT_EVEN_DOLLARS } from '../src/engine/compare.ts'
import {
  FEE_CHECK_LINE_MAX,
  FEE_CHECK_PERKS_MAX,
  FEE_CHECK_WORDS_MAX,
  feeCheckBasis,
  feeCheckCollapsed,
  feeCheckView,
  type FeeCheckAgainst,
  type FeeCheckBasis,
  type FeeCheckLevelId,
  type FeeCheckView,
} from '../src/engine/fee-check.ts'
import { BRAND_LEVELS, typicalSpendLines } from '../src/engine/simulate.ts'
import { shortCardName, wholeDollars } from '../src/engine/text.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import {
  PERK_LABELS,
  type Brand,
  type BrandPrices,
  type CardPerk,
  type CardPerks,
  type Perks,
} from '../src/schema/perks.ts'
import { WalletCardSchema, type Wallet } from '../src/schema/wallet.ts'
import { EXAMPLE_WALLET } from './helpers.ts'
import { scan, type Finding } from './no-minus-helpers.ts'

const TODAY = '2026-12-11'
const SWEEP_TIMEOUT = 180_000

const real = await loadCatalog()
const example = await loadWallet(EXAMPLE_WALLET)

const PAGE = 'https://example.com/card'
const quoted = [{ url: PAGE, quote: 'a quote from the page' }]
const perk = (
  kind: Exclude<CardPerk['kind'], 'special'>,
  order: number,
  more: { with?: string; brand?: string } = {},
): CardPerk => ({ kind, order, evidence: quoted, ...more })
const special = (label: string, order: number): CardPerk => ({
  kind: 'special',
  label,
  order,
  evidence: quoted,
})

const PRIORITY = 'chase-southwest-priority'
const PLUS = 'chase-southwest-plus'
const VENTURE = 'capital-one-venture'
const GOLD = 'amex-gold'
const RESERVE = 'amex-delta-skymiles-reserve'
const EXPLORER = 'chase-united-explorer'
const BOUNDLESS = 'chase-marriott-bonvoy-boundless'

const CARD_PERKS: CardPerks[] = [
  {
    card: PRIORITY,
    perks: [
      perk('checked-bag', 1, { brand: 'southwest' }),
      perk('seat-upgrade', 2, { with: 'Extra Legroom' }),
      perk('priority-boarding', 3),
      perk('inflight-discount', 4),
      perk('companion', 5),
      special('Fare promo codes each year', 6),
      perk('award-discount', 7),
    ],
  },
  { card: PLUS, perks: [perk('checked-bag', 1, { brand: 'southwest' })] },
  {
    card: RESERVE,
    perks: [
      perk('lounge', 1, { with: 'Delta Sky Club' }),
      perk('checked-bag', 2, { brand: 'delta' }),
      perk('companion', 3),
      perk('elite-status', 4),
      perk('hotel-collection', 5),
    ],
  },
  {
    card: VENTURE,
    perks: [
      perk('rental-car-status', 1),
      perk('transfer-partners', 2),
      perk('trusted-traveler-credit', 3),
      perk('hotel-collection', 4),
    ],
  },
  { card: GOLD, perks: [] },
  {
    card: EXPLORER,
    perks: [perk('checked-bag', 1), perk('priority-boarding', 2)],
  },
  {
    card: BOUNDLESS,
    perks: [perk('elite-status', 1, { with: 'Marriott Bonvoy Silver Elite' })],
  },
]
const BRANDS: Brand[] = [
  { merchant: 'southwest', kind: 'airline', cards: [PRIORITY, PLUS] },
  { merchant: 'delta', kind: 'airline', cards: [RESERVE] },
  { merchant: 'united', kind: 'airline', cards: [EXPLORER] },
  { merchant: 'marriott', kind: 'hotel', cards: [BOUNDLESS] },
]
const PRICES: BrandPrices = {
  last_verified: TODAY,
  verified_by: 'test',
  source_urls: [PAGE],
  prices: [
    { merchant: 'southwest', kind: 'checked-bag', each_way: 45 },
    { merchant: 'delta', kind: 'checked-bag', each_way: 45 },
  ],
  evidence: [{ rule: 'southwest.checked-bag', url: PAGE, quote: 'a bag $45' }],
}

const realPerks: Perks = real.perks ?? { checkout: [], perks: [], activate: [] }
const withPerks = (more: Partial<Perks>): Catalog => ({
  ...real,
  perks: { ...realPerks, ...more },
})

const fixture = withPerks({
  card_perks: CARD_PERKS,
  brands: BRANDS,
  brand_prices: PRICES,
})
const noPerks = withPerks({ card_perks: [], brands: [] })

// Whatever perks, brands and prices the data has, with the fixture's for
// the cards and brands it doesn't have yet.
function merged(): Catalog {
  const entries = realPerks.card_perks ?? []
  const brands = (realPerks.brands ?? []).map((b) => ({
    ...b,
    cards: [...b.cards],
  }))
  for (const b of BRANDS) {
    const cards = b.cards.filter(
      (id) => !brands.some((x) => x.cards.includes(id)),
    )
    const same = brands.find((x) => x.merchant === b.merchant)
    if (same) same.cards.push(...cards)
    else if (cards.length > 0) brands.push({ ...b, cards })
  }
  const prices = realPerks.brand_prices?.prices ?? []
  return withPerks({
    card_perks: [
      ...entries,
      ...CARD_PERKS.filter((e) => !entries.some((x) => x.card === e.card)),
    ],
    brands,
    brand_prices: {
      ...(realPerks.brand_prices ?? PRICES),
      prices: [
        ...prices,
        ...PRICES.prices.filter(
          (p) => !prices.some((x) => x.merchant === p.merchant),
        ),
      ],
    },
  })
}

const cardOf = (catalog: Catalog, id: string) => {
  const card = catalog.cards.find((c) => c.id === id)
  if (!card) throw new Error(id)
  return card
}

const holding = (id: string) => WalletCardSchema.parse({ id })
const without = (wallet: Wallet, id: string): Wallet => ({
  ...wallet,
  cards: wallet.cards.filter((c) => c.id !== id),
})
const withCard = (wallet: Wallet, id: string): Wallet =>
  wallet.cards.some((c) => c.id === id)
    ? wallet
    : { ...wallet, cards: [...wallet.cards, holding(id)] }
const alone = (id: string): Wallet => ({ ...example, cards: [holding(id)] })

function basisOf(
  id: string,
  wallet: Wallet | null = null,
  catalog: Catalog = fixture,
): FeeCheckBasis {
  const basis = feeCheckBasis(catalog, cardOf(catalog, id), TODAY, { wallet })
  if (basis === null) throw new Error(`${id} has no fee section`)
  return basis
}

const figures = (v: FeeCheckView) => ({
  headline: v.headline,
  result: v.result,
  parts: v.parts.map((p) => [p.kind, p.value]),
})

const at = (
  b: FeeCheckBasis,
  level: FeeCheckLevelId,
  against?: FeeCheckAgainst,
  picked?: string[],
) => figures(feeCheckView(b, { level, against, picked }))

describe('Southwest Priority, a brand card with a counted bag', () => {
  const b = basisOf(PRIORITY)

  test('each brand level adds the brand spending at 4% against 2% and two bags a trip, its Instacart credit untapped', () => {
    expect(at(b, 'rarely')).toEqual({
      headline: 'Covers $171 of its $229 fee',
      result: '$58 short',
      parts: [
        ['points', 75],
        ['earning', 6],
        ['perks', 90],
      ],
    })
    expect(at(b, 'few')).toEqual({
      headline: 'Covers its $229 fee',
      result: '$136 ahead',
      parts: [
        ['points', 75],
        ['earning', 20],
        ['perks', 270],
      ],
    })
    expect(at(b, 'often')).toEqual({
      headline: 'Covers its $229 fee',
      result: '$446 ahead',
      parts: [
        ['points', 75],
        ['earning', 60],
        ['perks', 540],
      ],
    })
  })

  test('it opens on a few trips, next to a no-fee 2% card, with no switch', () => {
    const v = feeCheckView(b)
    expect(v.against).toBeNull()
    expect(v.resultNote).toBe('next to a no-fee 2% card')
    expect(v.kind).toBe('worth')
    expect(v.tap).toEqual({
      kind: 'brand',
      ask: 'Fly Southwest Airlines?',
      options: [
        { id: 'rarely', name: 'Rarely' },
        { id: 'few', name: 'A few trips' },
        { id: 'often', name: 'Often' },
      ],
      selected: 'few',
      hint: '3 round trips, $1,000 a year, one bag',
      short: '3 trips, $1,000 a year',
    })
    expect(v.parts.map((p) => p.label)).toEqual([
      'Points every year',
      'Extra earning',
      'Checked bags',
    ])
    const rarely = feeCheckView(b, { level: 'rarely' })
    expect(rarely.tap?.hint).toBe('1 round trip, $300 a year, one bag')
    expect(rarely.tap?.short).toBe('1 trip, $300 a year')
    expect(rarely.counted).toContain(
      'A trip is a round trip, with one bag checked each way.',
    )
    expect(rarely.said).not.toContain(
      'A trip is a round trip, with one bag checked each way.',
    )
  })

  test('in words it names the one brand level used; on screen, all three', () => {
    const v = feeCheckView(b)
    expect(v.counted).toContain(
      'Southwest Airlines spending comes on top: $300, $1,000 or $3,000 a year.',
    )
    expect(v.said).toContain(
      'Southwest Airlines spending comes on top: $1,000 a year, about right for a few trips a year.',
    )
    expect(feeCheckView(b, { level: 'often' }).said).toContain(
      'Southwest Airlines spending comes on top: $3,000 a year, about right for flying it often.',
    )
    expect(v.said.join(' ')).not.toMatch(/\$300|\btap/)
  })

  test('the rows say what covers it and add up to the bar', () => {
    expect(feeCheckView(b).rows).toEqual({
      title: 'What covers it',
      items: [
        {
          label: 'Points every year',
          detail: '7,500 Southwest Rapid Rewards points every year',
          value: '+$75',
          zero: false,
        },
        {
          label: 'Southwest Airlines',
          detail: '4% vs. 2%, on $1,000 a year',
          value: '+$20',
          zero: false,
        },
        {
          label: 'Free first checked bag',
          detail: '6 flights, one bag each, $45 a bag at Southwest Airlines',
          value: '+$270',
          zero: false,
        },
        {
          label: 'Everything else',
          detail: 'A no-fee 2% card earns as much or more',
          value: '$0',
          zero: true,
        },
      ],
    })
  })

  test('the counted bag is left out of Not counted, which shows three kinds that may lead', () => {
    expect(feeCheckView(b).notCounted).toEqual({
      shown: [
        'Seat upgrades: Extra Legroom',
        'Priority boarding',
        'Companion fare or pass',
      ],
      more: [
        'Money off inflight purchases',
        'Fare promo codes each year',
        'Discount on award travel',
      ],
    })
  })

  test('short at Rarely, its points would have to be worth more than they can be', () => {
    const v = feeCheckView(b, { level: 'rarely' })
    expect(v.kind).toBe('not')
    expect(v.breakEven).toBeNull()
  })

  test('next to the example wallet it adds only where it beats Amex Gold on Southwest fares', () => {
    const mine = basisOf(PRIORITY, example)
    expect(feeCheckView(mine).against).toEqual({
      label: 'Compared with',
      options: [
        { id: 'cards', name: 'Your cards' },
        { id: 'baseline', name: 'A no-fee 2% card' },
      ],
      selected: 'cards',
    })
    expect(at(mine, 'rarely')).toEqual({
      headline: 'Covers $168 of its $229 fee',
      result: '$61 short',
      parts: [
        ['points', 75],
        ['earning', 3],
        ['perks', 90],
      ],
    })
    expect(at(mine, 'few')).toEqual({
      headline: 'Covers its $229 fee',
      result: '$126 ahead',
      parts: [
        ['points', 75],
        ['earning', 10],
        ['perks', 270],
      ],
    })
    expect(at(mine, 'often')).toEqual({
      headline: 'Covers its $229 fee',
      result: '$416 ahead',
      parts: [
        ['points', 75],
        ['earning', 30],
        ['perks', 540],
      ],
    })
    const v = feeCheckView(mine)
    expect(v.resultNote).toBe('next to your cards')
    expect(v.parts[1]?.label).toBe('Adds to your cards')
    expect(v.rows.title).toBe('What it adds to your cards')
    expect(v.rows.items[1]).toEqual({
      label: 'Southwest Airlines',
      detail: '4% vs. 3% on Amex Gold',
      value: '+$10',
      zero: false,
    })
    expect(at(mine, 'few', 'baseline')).toEqual(at(b, 'few'))
  })
})

describe('a credit that needs a membership paid for after a trial', () => {
  const LEFT_OUT =
    'Left out until you tap it: Instacart, which needs Instacart+, free for a trial and then paid for.'

  test('not held, Southwest Priority starts with its Instacart credit untapped and says what it needs', () => {
    const v = feeCheckView(basisOf(PRIORITY))
    expect(v.credits).toEqual({
      title: "Credits you'd use",
      summary: 'None counted',
      tiles: [
        {
          id: 'instacart',
          name: 'Instacart',
          worth: '$120/yr',
          picked: false,
          needs: 'Needs paid Instacart+',
        },
      ],
    })
    expect(v.parts.some((p) => p.kind === 'credits')).toBe(false)
    expect(v.counted).toContain(LEFT_OUT)
    expect(v.counted.some((s) => s.startsWith('Credits at face value'))).toBe(
      false,
    )
    expect(v.sentence).toMatch(/, using none of its credits\.$/)
  })

  test('in words, the credit is named by what it needs, with nothing to tap', () => {
    const NEEDS =
      "The $120 Instacart credit isn't counted: it needs a paid Instacart+ membership."
    for (const wallet of [null, example, alone(PRIORITY)]) {
      const v = feeCheckView(basisOf(PRIORITY, wallet))
      expect(v.said).toContain(NEEDS)
      expect(v.said.join(' ')).not.toMatch(/\btap/i)
    }
    const marked: Wallet = {
      ...example,
      cards: [{ ...holding(PRIORITY), enrolled: ['instacart'] }],
    }
    expect(feeCheckView(basisOf(PRIORITY, marked)).said).not.toContain(NEEDS)
  })

  test('tapped on, it counts $120 a year at every brand level', () => {
    const b = basisOf(PRIORITY)
    const on = (level: FeeCheckLevelId) =>
      at(b, level, undefined, ['instacart'])
    expect(on('rarely')).toEqual({
      headline: 'Covers its $229 fee',
      result: '$62 ahead',
      parts: [
        ['credits', 120],
        ['points', 75],
        ['earning', 6],
        ['perks', 90],
      ],
    })
    expect(on('few')).toEqual({
      headline: 'Covers its $229 fee',
      result: '$256 ahead',
      parts: [
        ['credits', 120],
        ['points', 75],
        ['earning', 20],
        ['perks', 270],
      ],
    })
    expect(on('often')).toEqual({
      headline: 'Covers its $229 fee',
      result: '$566 ahead',
      parts: [
        ['credits', 120],
        ['points', 75],
        ['earning', 60],
        ['perks', 540],
      ],
    })
    const v = feeCheckView(b, { level: 'rarely', picked: ['instacart'] })
    expect(v.kind).toBe('worth')
    expect(v.credits?.summary).toBe('$120/yr')
    expect(v.credits?.tiles[0]?.needs).toBe('Needs paid Instacart+')
  })

  test('held, the credit counts as the person marked it', () => {
    const unmarked = feeCheckView(basisOf(PRIORITY, alone(PRIORITY)))
    expect(unmarked.credits?.summary).toBe('None marked')
    expect(unmarked.credits?.tiles[0]).toMatchObject({
      picked: false,
      needs: 'Needs paid Instacart+',
    })
    expect(unmarked.potential).toBeNull()
    expect(unmarked.counted).not.toContain(LEFT_OUT)
    const marked: Wallet = {
      ...example,
      cards: [{ ...holding(PRIORITY), enrolled: ['instacart'] }],
    }
    const v = feeCheckView(basisOf(PRIORITY, marked))
    expect(figures(v)).toEqual({
      headline: 'Covers its $229 fee',
      result: '$256 ahead',
      parts: [
        ['credits', 120],
        ['points', 75],
        ['earning', 20],
        ['perks', 270],
      ],
    })
    expect(v.credits?.tiles[0]).toMatchObject({ picked: true, needs: null })
  })

  test('held with nothing marked, its credits not yet marked leave out Instacart', () => {
    const IHG = 'chase-ihg-one-rewards-premier'
    const b = basisOf(IHG, alone(IHG))
    const v = feeCheckView(b)
    const others = b.credits.filter((x) => x.id !== 'instacart')
    expect(others.length).toBeGreaterThan(0)
    expect(v.potential).toEqual({
      label: 'Credits not yet marked',
      value: Math.round(others.reduce((s, x) => s + x.yearly, 0)),
    })
    expect(v.credits?.tiles.find((t) => t.id === 'instacart')).toMatchObject({
      picked: false,
      needs: 'Needs paid Instacart+',
    })
  })

  test("IHG Premier's other credits start picked, and only Instacart waits", () => {
    const v = feeCheckView(basisOf('chase-ihg-one-rewards-premier'))
    const tiles = v.credits?.tiles ?? []
    expect(tiles.filter((t) => !t.picked).map((t) => [t.id, t.needs])).toEqual([
      ['instacart', 'Needs paid Instacart+'],
    ])
    expect(tiles.filter((t) => t.picked).length).toBeGreaterThan(0)
    expect(tiles.filter((t) => t.picked).every((t) => t.needs === null)).toBe(
      true,
    )
    expect(v.counted).toContain(LEFT_OUT)
    expect(v.counted.some((s) => s.startsWith('Credits at face value'))).toBe(
      true,
    )
  })

  test('a membership the card gives free while its credits last is no reason to wait', () => {
    for (const id of [
      'chase-united-club',
      'chase-united-club-business',
      'chase-sapphire-reserve',
    ]) {
      const tiles = feeCheckView(basisOf(id)).credits?.tiles ?? []
      expect(tiles.length).toBeGreaterThan(0)
      expect(tiles.every((t) => t.picked && t.needs === null)).toBe(true)
    }
  })
})

describe('Southwest Premier Business, as a Southwest brand card with no counted perks', () => {
  const PREMIER_BIZ = 'chase-southwest-premier-business'
  const catalog = withPerks({
    card_perks: CARD_PERKS,
    brands: BRANDS.map((x) =>
      x.merchant === 'southwest'
        ? { ...x, cards: [...x.cards, PREMIER_BIZ] }
        : x,
    ),
    brand_prices: PRICES,
  })
  const b = basisOf(PREMIER_BIZ, null, catalog)

  test('with Instacart untapped, its points and 3% at Southwest fall short at every level', () => {
    expect(at(b, 'rarely')).toEqual({
      headline: 'Covers $63 of its $149 fee',
      result: '$86 short',
      parts: [
        ['points', 60],
        ['earning', 3],
      ],
    })
    expect(at(b, 'few')).toEqual({
      headline: 'Covers $70 of its $149 fee',
      result: '$79 short',
      parts: [
        ['points', 60],
        ['earning', 10],
      ],
    })
    expect(at(b, 'often')).toEqual({
      headline: 'Covers $90 of its $149 fee',
      result: '$59 short',
      parts: [
        ['points', 60],
        ['earning', 30],
      ],
    })
  })

  test('with Instacart tapped on, it covers its fee at every level', () => {
    const on = (level: FeeCheckLevelId) =>
      at(b, level, undefined, ['instacart'])
    expect(on('rarely')).toEqual({
      headline: 'Covers its $149 fee',
      result: '$34 ahead',
      parts: [
        ['credits', 120],
        ['points', 60],
        ['earning', 3],
      ],
    })
    expect(on('few')).toEqual({
      headline: 'Covers its $149 fee',
      result: '$41 ahead',
      parts: [
        ['credits', 120],
        ['points', 60],
        ['earning', 10],
      ],
    })
    expect(on('often')).toEqual({
      headline: 'Covers its $149 fee',
      result: '$61 ahead',
      parts: [
        ['credits', 120],
        ['points', 60],
        ['earning', 30],
      ],
    })
  })
})

describe('Southwest Plus, whose 2X only matches a 2% card', () => {
  const b = basisOf(PLUS)

  test('its points and bags cover it: about even at Rarely, ahead from a few trips', () => {
    expect(at(b, 'rarely')).toEqual({
      headline: 'Just covers its $99 fee',
      result: 'About even',
      parts: [
        ['points', 30],
        ['perks', 90],
      ],
    })
    expect(at(b, 'few')).toEqual({
      headline: 'Covers its $99 fee',
      result: '$201 ahead',
      parts: [
        ['points', 30],
        ['perks', 270],
      ],
    })
    expect(at(b, 'often')).toEqual({
      headline: 'Covers its $99 fee',
      result: '$471 ahead',
      parts: [
        ['points', 30],
        ['perks', 540],
      ],
    })
    expect(feeCheckView(b, { level: 'rarely' }).kind).toBe('even')
  })

  test('next to the example wallet the figures are the same: it adds nothing on spending', () => {
    const mine = basisOf(PLUS, example)
    for (const level of ['rarely', 'few', 'often'] as const)
      expect(at(mine, level, 'cards')).toEqual(at(b, level))
  })

  test('with no perks entry and no brand it has only its points, no tap and no Not counted block', () => {
    const bare = basisOf(PLUS, null, noPerks)
    for (const level of ['less', 'typical', 'more'] as const)
      expect(at(bare, level)).toEqual({
        headline: 'Covers $30 of its $99 fee',
        result: '$69 short',
        parts: [['points', 30]],
      })
    const v = feeCheckView(bare)
    expect(v.tap).toBeNull()
    expect(v.notCounted).toBeNull()
    expect(v.breakEven).toBeNull()
    expect(v.rows.title).toBe('What covers it')
  })
})

describe('Capital One Venture, one rate everywhere', () => {
  const b = basisOf(VENTURE)

  test('only hotels through its travel site beat 2%, at every level of the whole month', () => {
    expect(at(b, 'less')).toEqual({
      headline: 'Covers $11 of its $95 fee',
      result: '$84 short',
      parts: [['earning', 11]],
    })
    expect(at(b, 'typical')).toEqual({
      headline: 'Covers $22 of its $95 fee',
      result: '$73 short',
      parts: [['earning', 22]],
    })
    expect(at(b, 'more')).toEqual({
      headline: 'Covers $43 of its $95 fee',
      result: '$52 short',
      parts: [['earning', 43]],
    })
  })

  test('the point value that covers the fee is solved for each level and rounded up to 0.05¢', () => {
    const value = (level: FeeCheckLevelId) => {
      const v = feeCheckView(b, { level })
      return [v.pointValue, v.breakEven]
    }
    expect(value('less')).toEqual([
      1.35,
      'Covers its fee if a mile is worth 1.35¢',
    ])
    expect(value('typical')).toEqual([
      1.15,
      'Covers its fee if a mile is worth 1.15¢',
    ])
    expect(value('more')).toEqual([
      1.1,
      'Covers its fee if a mile is worth 1.1¢',
    ])
  })

  test('the spending tap and the rows', () => {
    const v = feeCheckView(b)
    expect(v.tap).toEqual({
      kind: 'spending',
      ask: 'How much do you spend?',
      options: [
        { id: 'less', name: 'Less' },
        { id: 'typical', name: 'Typical' },
        { id: 'more', name: 'More' },
      ],
      selected: 'typical',
      hint: 'About $1,990 a month on everything',
      short: '$1,990 a month',
    })
    expect(v.rows).toEqual({
      title: 'Where it earns more',
      items: [
        {
          label: 'Hotels through Capital One Travel',
          detail: '5% vs. 2%, on $720 a year',
          value: '+$22',
          zero: false,
        },
        {
          label: 'Everything else',
          detail: 'A no-fee 2% card earns as much or more',
          value: '$0',
          zero: true,
        },
      ],
    })
    expect(v.notCounted).toEqual({
      shown: ['Points transfer to partners', 'Global Entry fee credit'],
      more: ['Rental car status', 'Extras at luxury hotels'],
    })
    expect(v.sentence).toBe(
      'At typical spending the Capital One Venture Rewards covers $22 of its $95 fee next to a no-fee 2% card, $73 short.',
    )
  })

  test('next to the example wallet it adds nothing at any level', () => {
    const mine = basisOf(VENTURE, example)
    for (const level of ['less', 'typical', 'more'] as const) {
      const v = feeCheckView(mine, { level })
      expect(v.against?.selected).toBe('cards')
      expect(v.headline).toBe('Your cards already cover it')
      expect(v.zero).toEqual({
        line: 'Your cards already cover it',
        note: 'Its $95 fee adds nothing for you',
      })
      expect(v.parts).toEqual([
        { kind: 'earning', label: 'Adds to your cards', value: 0 },
      ])
      expect(v.result).toBe('$95 short')
      expect(v.resultNote).toBe('next to your cards')
      expect(v.breakEven).toBeNull()
      expect(v.tap).toBeNull()
      expect(v.rows.title).toBe('Where your cards earn as much')
    }
    expect(at(mine, 'typical', 'baseline')).toEqual(at(b, 'typical'))
  })
})

describe('Amex Gold, not held', () => {
  const b = basisOf(GOLD)

  test('with every credit picked it covers its fee at every level', () => {
    expect(at(b, 'less')).toEqual({
      headline: 'Covers its $325 fee',
      result: '$203 ahead',
      parts: [
        ['credits', 424],
        ['earning', 104],
      ],
    })
    expect(at(b, 'typical')).toEqual({
      headline: 'Covers its $325 fee',
      result: '$308 ahead',
      parts: [
        ['credits', 424],
        ['earning', 209],
      ],
    })
    expect(at(b, 'more')).toEqual({
      headline: 'Covers its $325 fee',
      result: '$517 ahead',
      parts: [
        ['credits', 424],
        ['earning', 418],
      ],
    })
  })

  test('the credits picked change the figure and the picker says how many', () => {
    const all = feeCheckView(b)
    expect(all.credits?.title).toBe("Credits you'd use")
    expect(all.credits?.summary).toBe('All 4 · $424/yr')
    expect(all.credits?.tiles.map((t) => [t.name, t.worth, t.picked])).toEqual([
      ['Uber', '$120/yr', true],
      ['Grubhub', '$120/yr', true],
      ['Resy', '$100/yr', true],
      ["Dunkin'", '$84/yr', true],
    ])
    expect(all.potential).toBeNull()
    expect(all.sentence).toBe(
      'At typical spending the Amex Gold covers its $325 fee next to a no-fee 2% card, $308 ahead, using all 4 credits ($424 a year).',
    )
    const two = feeCheckView(b, { picked: ['uber-cash', 'dining'] })
    expect(figures(two)).toEqual({
      headline: 'Covers its $325 fee',
      result: '$124 ahead',
      parts: [
        ['credits', 240],
        ['earning', 209],
      ],
    })
    expect(two.credits?.summary).toBe('2 of 4 · $240/yr')
    const none = feeCheckView(b, { picked: [] })
    expect(figures(none)).toEqual({
      headline: 'Covers $209 of its $325 fee',
      result: '$116 short',
      parts: [['earning', 209]],
    })
    expect(none.credits?.summary).toBe('None counted')
    expect(none.breakEven).toBe('Covers its fee if a point is worth 1.3¢')
  })

  test('an empty perks entry shows no Not counted block', () => {
    expect(feeCheckView(b).notCounted).toBeNull()
  })
})

describe('Amex Gold held with the example wallet', () => {
  const b = basisOf(GOLD, example)

  test('it opens next to the other cards', () => {
    expect(feeCheckView(b)).toEqual(feeCheckView(b, { against: 'cards' }))
    expect(feeCheckView(b).resultNote).toBe('next to your other cards')
  })

  test('next to a no-fee 2% card it does not count its credits yet', () => {
    const v = feeCheckView(b, { against: 'baseline' })
    expect(v.against).toEqual({
      label: 'Compared with',
      options: [
        { id: 'cards', name: 'Your other cards' },
        { id: 'baseline', name: 'A no-fee 2% card' },
      ],
      selected: 'baseline',
    })
    expect(figures(v)).toEqual({
      headline: 'Covers $209 of its $325 fee',
      result: '$116 short',
      parts: [['earning', 209]],
    })
    expect(v.potential).toEqual({ label: 'Credits not yet marked', value: 424 })
    expect(v.credits?.title).toBe('Credits you use')
    expect(v.credits?.summary).toBe('None marked')
    expect(at(b, 'less', 'baseline')).toEqual({
      headline: 'Covers $104 of its $325 fee',
      result: '$221 short',
      parts: [['earning', 104]],
    })
    expect(
      feeCheckView(b, { level: 'less', against: 'baseline' }).breakEven,
    ).toBeNull()
    expect(at(b, 'more', 'baseline')).toEqual({
      headline: 'Covers its $325 fee',
      result: '$93 ahead',
      parts: [['earning', 418]],
    })
  })

  test('no point value is given while its credits not yet marked would cover the $116', () => {
    const v = feeCheckView(b, { against: 'baseline' })
    expect(v.potential?.value).toBeGreaterThanOrEqual(116)
    expect(v.breakEven).toBeNull()
    expect(v.pointValue).toBeNull()
    expect(feeCheckView(basisOf(GOLD)).breakEven).toBeNull()
  })

  test('in words it says what its credits not yet marked would make it', () => {
    const v = feeCheckView(b, { against: 'baseline' })
    expect(v.ifMarked).toBe(
      "Counting its $424 in credits, it would be $308 ahead. Say which ones you use and they'll be counted.",
    )
    expect(
      feeCheckView(b, {
        against: 'baseline',
        picked: b.credits.map((x) => x.id),
      }).result,
    ).toBe('$308 ahead')
    expect(feeCheckView(basisOf(GOLD)).ifMarked).toBeNull()
    const preferred = 'chase-sapphire-preferred'
    const held = feeCheckView(basisOf(preferred, example, real), {
      against: 'baseline',
    })
    expect(held.kind).toBe('even')
    expect(held.ifMarked).toMatch(
      /^Counting its \$\d+ in credits, it would be \$\d+ ahead\. Say which ones you use and they'll be counted\.$/,
    )
  })

  test('a point value is still given where the credits not yet marked fall short, and it says what they would make it', () => {
    const PALLADIUM = 'bilt-palladium'
    const v = feeCheckView(basisOf(PALLADIUM, alone(PALLADIUM), real))
    expect(v.result).toMatch(/short$/)
    expect(v.potential?.value).toBeLessThan(v.fee - v.covered)
    expect(v.breakEven).toMatch(/^Covers its fee if a point is worth /)
    expect(v.pointValue).not.toBeNull()
    expect(v.ifMarked).toBe(
      "Counting its $400 in credits, it would be $73 short. Say which ones you use and they'll be counted.",
    )
  })

  test('a held card with no credits says nothing about counting them', () => {
    const v = feeCheckView(basisOf(VENTURE, alone(VENTURE)))
    expect(v.credits).toBeNull()
    expect(v.potential).toBeNull()
    expect(v.ifMarked).toBeNull()
  })

  test('credits answered not used are not "not yet marked"', () => {
    const skipping = (skipped: string[]): Wallet => ({
      ...example,
      cards: example.cards.map((c) =>
        c.id === GOLD ? { ...c, skipped_credits: skipped } : c,
      ),
    })
    const all = feeCheckView(
      basisOf(GOLD, skipping(['dunkin', 'uber-cash', 'dining', 'resy'])),
      { against: 'baseline' },
    )
    expect(figures(all)).toEqual({
      headline: 'Covers $209 of its $325 fee',
      result: '$116 short',
      parts: [['earning', 209]],
    })
    expect(all.potential).toBeNull()
    expect(all.ifMarked).toBeNull()
    expect(all.breakEven).toBe('Covers its fee if a point is worth 1.3¢')
    expect(all.sentence).toMatch(/, \$116 short, not counting its credits\.$/)

    const two = feeCheckView(basisOf(GOLD, skipping(['dunkin', 'uber-cash'])), {
      against: 'baseline',
    })
    expect(two.potential).toEqual({
      label: 'Credits not yet marked',
      value: 220,
    })
    expect(two.ifMarked).toBe(
      "Counting its $220 in credits, it would be $104 ahead. Say which ones you use and they'll be counted.",
    )
    expect(two.breakEven).toBeNull()
    expect(two.sentence).toMatch(/, not counting its credits yet\.$/)
  })

  test('next to the other cards it adds at restaurants and on flights booked direct', () => {
    expect(at(b, 'less', 'cards')).toEqual({
      headline: 'Covers $17 of its $325 fee',
      result: '$308 short',
      parts: [['earning', 17]],
    })
    expect(at(b, 'typical', 'cards')).toEqual({
      headline: 'Covers $35 of its $325 fee',
      result: '$290 short',
      parts: [['earning', 35]],
    })
    const v = feeCheckView(b, { against: 'cards' })
    expect(v.resultNote).toBe('next to your other cards')
    expect(v.rows.title).toBe('Where it adds to your cards')
    expect(v.rows.items.slice(0, 2)).toEqual([
      {
        label: 'Restaurants',
        detail: '4% vs. 3% on Chase Sapphire Preferred, on $2,750 a year',
        value: '+$28',
        zero: false,
      },
      {
        label: 'Flights',
        detail: '3% vs. 2% on Chase Sapphire Preferred',
        value: '+$7',
        zero: false,
      },
    ])
    expect(v.rows.items.slice(2).map((r) => [r.label, r.value])).toEqual([
      ['Supermarkets', '$0'],
      ['Hotels', '$0'],
    ])
    expect(v.breakEven).toBeNull()
  })

  test('credits marked used count, and the rest wait beside the bar', () => {
    const marked: Wallet = {
      ...example,
      cards: example.cards.map((c) =>
        c.id === GOLD ? { ...c, enrolled: ['uber-cash', 'dining'] } : c,
      ),
    }
    const v = feeCheckView(basisOf(GOLD, marked), { against: 'baseline' })
    expect(figures(v)).toEqual({
      headline: 'Covers its $325 fee',
      result: '$124 ahead',
      parts: [
        ['credits', 240],
        ['earning', 209],
      ],
    })
    expect(v.potential).toEqual({ label: 'Credits not yet marked', value: 184 })
    expect(v.credits?.summary).toBe('2 of 4 · $240/yr')
    expect(v.ifMarked).toBe(
      "Counting its other $184 in credits, it would be $308 ahead. Say which ones you use and they'll be counted.",
    )
  })
})

describe('Delta SkyMiles Reserve, credits and a counted bag', () => {
  const b = basisOf(RESERVE)

  test('each brand level, with all three credits', () => {
    expect(at(b, 'rarely')).toEqual({
      headline: 'Just covers its $650 fee',
      result: 'About even',
      parts: [
        ['credits', 560],
        ['earning', 3],
        ['perks', 90],
      ],
    })
    expect(at(b, 'few')).toEqual({
      headline: 'Covers its $650 fee',
      result: '$190 ahead',
      parts: [
        ['credits', 560],
        ['earning', 10],
        ['perks', 270],
      ],
    })
    expect(at(b, 'often')).toEqual({
      headline: 'Covers its $650 fee',
      result: '$480 ahead',
      parts: [
        ['credits', 560],
        ['earning', 30],
        ['perks', 540],
      ],
    })
  })

  test('without its credits it is short, and no point value in range covers it', () => {
    const v = feeCheckView(b, { picked: [] })
    expect(figures(v)).toEqual({
      headline: 'Covers $280 of its $650 fee',
      result: '$370 short',
      parts: [
        ['earning', 10],
        ['perks', 270],
      ],
    })
    expect(v.breakEven).toBeNull()
    expect(v.pointValue).toBeNull()
  })

  test('the lounge leads Not counted with its program, and the bag is counted', () => {
    const v = feeCheckView(b)
    expect(v.tap?.ask).toBe('Fly Delta Air Lines?')
    expect(v.credits?.summary).toBe('All 3 · $560/yr')
    expect(v.notCounted).toEqual({
      shown: [
        'Airport lounge access: Delta Sky Club',
        'Companion fare or pass',
        'Elite status',
      ],
      more: ['Extras at luxury hotels'],
    })
  })

  test('next to the example wallet its Delta fares add nothing over Amex Gold', () => {
    const mine = basisOf(RESERVE, example)
    expect(at(mine, 'rarely')).toEqual({
      headline: 'Just covers its $650 fee',
      result: 'About even',
      parts: [
        ['credits', 560],
        ['perks', 90],
      ],
    })
    expect(at(mine, 'few')).toEqual({
      headline: 'Covers its $650 fee',
      result: '$180 ahead',
      parts: [
        ['credits', 560],
        ['perks', 270],
      ],
    })
    expect(at(mine, 'often')).toEqual({
      headline: 'Covers its $650 fee',
      result: '$450 ahead',
      parts: [
        ['credits', 560],
        ['perks', 540],
      ],
    })
  })
})

describe('brands and perks', () => {
  test('a bag with no published price is named, and the hint leaves bags out', () => {
    const v = feeCheckView(basisOf(EXPLORER))
    expect(v.tap?.ask).toBe('Fly United Airlines?')
    expect(v.tap?.hint).toBe('About $1,000 a year')
    expect(v.tap?.short).toBe('$1,000 a year')
    expect(v.counted.join(' ')).not.toContain('round trip')
    expect(v.parts.some((p) => p.kind === 'perks')).toBe(false)
    expect(v.notCounted).toEqual({
      shown: ['Free first checked bag', 'Priority boarding'],
      more: [],
    })
  })

  test("a brand's short name asks the question; a short full name stays", () => {
    const ask = (id: string) =>
      feeCheckView(basisOf(id, null, real)).tap?.ask ?? null
    expect(ask(PRIORITY)).toBe('Fly Southwest?')
    expect(ask(RESERVE)).toBe('Fly Delta?')
    expect(ask('citi-aadvantage-executive')).toBe('Fly American?')
    expect(ask('barclays-jetblue-plus')).toBe('Fly JetBlue?')
    expect(ask('amex-marriott-bonvoy-bevy')).toBe('Stay at Marriott?')
    expect(ask('chase-ihg-one-rewards-premier')).toBe('Stay at IHG?')
  })

  test('a hotel brand asks about stays, and a program too long for a line is left off', () => {
    const v = feeCheckView(basisOf(BOUNDLESS))
    expect(v.tap?.kind).toBe('brand')
    expect(v.tap?.ask).toBe('Stay at Marriott?')
    expect(v.tap?.options.map((o) => o.name)).toEqual([
      'Rarely',
      'A few stays',
      'Often',
    ])
    expect(v.notCounted?.shown).toEqual(['Elite status'])
  })

  test('the brand levels are the three placeholders', () => {
    expect(BRAND_LEVELS).toEqual({
      rarely: { trips: 1, yearly: 300 },
      few: { trips: 3, yearly: 1000 },
      often: { trips: 6, yearly: 3000 },
    })
  })

  test('long perks give way so the closed section stays within its words', () => {
    const wordy = withPerks({
      card_perks: [
        {
          card: PRIORITY,
          perks: [
            perk('checked-bag', 1, { brand: 'southwest' }),
            special('A b c d e f g h i j k l m n', 2),
            perk('lounge', 3, { with: 'a b c d e f g' }),
            perk('companion', 4),
          ],
        },
      ],
      brands: BRANDS,
      brand_prices: PRICES,
    })
    const v = feeCheckView(basisOf(PRIORITY, example, wordy), {
      level: 'rarely',
    })
    const lines = feeCheckCollapsed(v)
    expect(lines.join(' ').split(/\s+/)).toHaveLength(52)
    expect(v.notCounted).toEqual({
      shown: ['A b c d e f g h i j k l m n'],
      more: ['Airport lounge access: a b c d e f g', 'Companion fare or pass'],
    })
  })

  test('a card with no fee, or data with no baseline, has no section', () => {
    expect(
      feeCheckBasis(fixture, cardOf(fixture, 'citi-double-cash'), TODAY),
    ).toBeNull()
    const { fee_baseline: _, ...rest } = realPerks
    expect(
      feeCheckBasis({ ...real, perks: rest }, cardOf(real, GOLD), TODAY),
    ).toBeNull()
  })

  test("the person's own spending takes the typical month's place", () => {
    const lines = typicalSpendLines(fixture).map((l) => ({
      ...l,
      monthly: l.monthly * 2,
    }))
    const b = feeCheckBasis(fixture, cardOf(fixture, VENTURE), TODAY, {
      spending: { lines, typical: false },
    })
    if (b === null) throw new Error('no section')
    const v = feeCheckView(b)
    expect(v.tap?.options.map((o) => o.name)).toEqual(['Less', 'Yours', 'More'])
    expect(v.tap?.hint).toBe('About $3,980 a month on everything')
    expect(v.tap?.short).toBe('$3,980 a month')
    const spent = v.counted.findIndex((l) => l.startsWith('The spending is '))
    expect(v.counted[spent + 1]).toBe(
      'Less and More are half and twice that, on everything.',
    )
    expect(v.said).not.toContain(
      'Less and More are half and twice that, on everything.',
    )
    expect(figures(v)).toEqual(at(basisOf(VENTURE), 'more'))
    expect(v.sentence).toMatch(/^On your spending the Capital One Venture /)
  })

  test('the basis is plain JSON, and a copy of it gives the same views', () => {
    const b = basisOf(PRIORITY, example)
    const copy = JSON.parse(JSON.stringify(b)) as FeeCheckBasis
    expect(copy).toEqual(b)
    for (const level of ['rarely', 'few', 'often'] as const)
      for (const against of ['baseline', 'cards'] as const)
        expect(feeCheckView(copy, { level, against })).toEqual(
          feeCheckView(b, { level, against }),
        )
  })
})

describe('a spend bonus, next to a no-fee 2% card', () => {
  const bonus = {
    id: 'spend-10k',
    spend: 10000,
    period: 'calendar_year' as const,
    points: 10000,
  }
  const withVenture = (baseRate: number): Catalog => ({
    ...fixture,
    cards: fixture.cards.map((c) =>
      c.id === VENTURE ? { ...c, base_rate: baseRate, milestones: [bonus] } : c,
    ),
  })

  test('counts when the spending the card matches or beats 2% on reaches it', () => {
    const v = feeCheckView(basisOf(VENTURE, null, withVenture(2)))
    expect(figures(v)).toEqual({
      headline: 'Covers its $95 fee',
      result: '$27 ahead',
      parts: [['earning', 122]],
    })
    expect(v.rows.items.map((r) => [r.label, r.detail, r.value])).toEqual([
      [
        'Hotels through Capital One Travel',
        '5% vs. 2%, on $720 a year',
        '+$22',
      ],
      ['Spend bonus', '$10,000 in a calendar year', '+$100'],
      ['Everything else', 'A no-fee 2% card earns as much or more', '$0'],
    ])
  })

  test('is left out when only $720 a year beats 2%, until a point value that brings the rest in', () => {
    const v = feeCheckView(basisOf(VENTURE, null, withVenture(1.5)))
    expect(figures(v)).toEqual({
      headline: 'Covers $22 of its $95 fee',
      result: '$73 short',
      parts: [['earning', 22]],
    })
    expect(v.rows.items.map((r) => r.label)).toEqual([
      'Hotels through Capital One Travel',
      'Everything else',
    ])
    expect(v.pointValue).toBe(1.35)
  })
})

describe('a card with a fee and a membership it needs', () => {
  const costco = real.memberships.find((m) => m.id === 'costco')
  const needsCostco: Catalog = {
    ...fixture,
    cards: fixture.cards.map((c) =>
      c.id === VENTURE ? { ...c, requires_membership: 'costco' } : c,
    ),
  }
  const member: Wallet = { ...example, memberships: ['costco'], cards: [] }
  const feeLine = (v: FeeCheckView) =>
    v.counted.find((s) => s.startsWith('The regular'))

  test('the fixture uses a membership with a yearly cost on file', () => {
    expect(costco?.annual_fee).toBe(65)
  })

  test('not said to be held, the membership is counted like a fee', () => {
    const v = feeCheckView(basisOf(VENTURE, null, needsCostco))
    expect(figures(v)).toEqual({
      headline: 'Covers $22 of its $160 fee',
      result: '$138 short',
      parts: [['earning', 22]],
    })
    expect(v.fee).toBe(160)
    expect(feeLine(v)).toBe(
      'The regular $95 annual fee, and the membership it needs counted like a fee; no welcome bonus or first-year rates.',
    )
  })

  test('with the membership saved, only the annual fee is counted', () => {
    const v = feeCheckView(basisOf(VENTURE, member, needsCostco))
    expect(figures(v)).toEqual({
      headline: 'Covers $22 of its $95 fee',
      result: '$73 short',
      parts: [['earning', 22]],
    })
    expect(feeLine(v)).toBe(
      'The regular $95 annual fee; no welcome bonus or first-year rates.',
    )
  })
})

describe('rows worth the same', () => {
  test("Sapphire Preferred's flights and hotels show the same figure, and the larger never sorts below", () => {
    const v = feeCheckView(basisOf('chase-sapphire-preferred'))
    expect(v.rows.items.map((r) => [r.label, r.value])).toEqual([
      ['Restaurants', '+$30'],
      ['Flights through Chase Travel', '+$22'],
      ['Hotels through Chase Travel', '+$21'],
      ['Gas stations', '+$18'],
      ['Streaming services', '+$5'],
      ['Everything else', '$0'],
    ])
    expect(v.parts.find((p) => p.kind === 'earning')?.value).toBe(96)
  })
})

describe('next to your cards, a rate only through a travel site counts only against bookings through a travel site', () => {
  const FLEX = 'chase-freedom-flex'
  const PLATINUM = 'amex-platinum'
  const held = (...ids: string[]): Wallet => ({
    ...example,
    cards: ids.map(holding),
  })
  const rowsOf = (id: string, wallet: Wallet) =>
    feeCheckView(basisOf(id, wallet, real), { against: 'cards' })

  test("Amex Platinum's flights booked direct are weighed against Freedom Flex booked direct, not through Chase Travel", () => {
    const v = rowsOf(PLATINUM, held(FLEX, PLATINUM))
    expect(v.zero).toBeNull()
    expect(v.rows.items.find((r) => r.label === 'Flights')).toEqual({
      label: 'Flights',
      detail: '5% vs. 1% on Chase Freedom Flex',
      value: '+$29',
      zero: false,
    })
  })

  test("Amex Platinum's hotels through Amex Travel still meet Freedom Flex through Chase Travel", () => {
    const v = rowsOf(PLATINUM, held(FLEX, PLATINUM))
    expect(v.rows.items.find((r) => r.label === 'Hotels')).toEqual({
      label: 'Hotels',
      detail: 'Chase Freedom Flex already earns 5%',
      value: '$0',
      zero: true,
    })
  })

  test("Amex Gold's 3% on flights booked direct adds to Freedom Flex", () => {
    const v = rowsOf(GOLD, held(FLEX, GOLD))
    expect(v.rows.items.find((r) => r.label === 'Flights')).toEqual({
      label: 'Flights',
      detail: '3% vs. 1% on Chase Freedom Flex',
      value: '+$14',
      zero: false,
    })
  })

  test("a held card's own rate on flights booked direct still covers them", () => {
    const v = rowsOf(GOLD, held(PLATINUM, GOLD))
    expect(v.rows.items.find((r) => r.label === 'Flights')).toEqual({
      label: 'Flights',
      detail: 'Amex Platinum already earns 5%',
      value: '$0',
      zero: true,
    })
  })
})

describe('a held card your cards already cover, with credits not yet marked', () => {
  const zeroOf = (id: string) => {
    const v = feeCheckView(basisOf(id, withCard(example, id), real), {
      against: 'cards',
    })
    return {
      zero: v.zero,
      sentence: v.sentence,
      ifMarkedLine: v.ifMarkedLine,
    }
  }

  test('says only its credits can cover the fee when they would put it ahead', () => {
    expect(zeroOf('chase-sapphire-preferred')).toEqual({
      zero: {
        line: 'Your cards already cover it',
        note: 'Only its credits cover its $95 fee',
      },
      sentence:
        'At typical spending your cards already cover what the Chase Sapphire Preferred would add, so only its credits cover its $95 fee.',
      ifMarkedLine: 'Counting its $220 in credits, it would be $125 ahead.',
    })
  })

  test('says the same when its credits would only make it about even', () => {
    expect(zeroOf('bank-of-america-premium-rewards')).toEqual({
      zero: {
        line: 'Your cards already cover it',
        note: 'Only its credits cover its $95 fee',
      },
      sentence:
        'At typical spending your cards already cover what the Bank of America Premium Rewards would add, so only its credits cover its $95 fee.',
      ifMarkedLine: 'Counting its $100 in credits, it would be about even.',
    })
  })

  test('says the fee adds nothing when its credits fall short of it', () => {
    expect(zeroOf('chase-disney-inspire-visa')).toMatchObject({
      zero: { note: 'Its $149 fee adds nothing for you' },
      ifMarkedLine: 'Counting its $120 in credits, it would be $29 short.',
    })
  })
})

describe('every fee card, in every situation, at every level', () => {
  const catalog = merged()
  const feeCards = catalog.cards.filter(
    (c) => (c.annual_fee ?? 0) > 0 && c.applications_closed === undefined,
  )
  const situations: [string, (id: string) => Wallet | null][] = [
    ['no cards', () => null],
    ['held alone', (id) => alone(id)],
    ['not held, with the example wallet', (id) => without(example, id)],
    ['held with others', (id) => withCard(example, id)],
  ]
  const topLines = new Set(
    (catalog.perks?.card_perks ?? []).flatMap((e) =>
      e.perks.flatMap((p) => {
        const label = p.kind === 'special' ? p.label : PERK_LABELS[p.kind]
        return [label, `${label}: ${p.with ?? ''}`]
      }),
    ),
  )

  // Every view of a card in a situation: each level and comparison, with
  // its credits as it opens, with none and with all.
  function views(basis: FeeCheckBasis) {
    const out: { where: string; view: FeeCheckView; credits: number }[] = []
    const all = basis.credits.map((x) => x.id)
    for (const level of basis.levels.map((l) => l.id))
      for (const against of ['baseline', 'cards'] as const)
        for (const picked of [undefined, [], all]) {
          const view = feeCheckView(basis, { level, against, picked })
          const chosen =
            picked ??
            basis.credits
              .filter((x) => (basis.held ? x.used : x.membership === null))
              .map((x) => x.id)
          out.push({
            where: `${basis.cardId} ${level} ${against} ${picked === undefined ? 'as opened' : String(picked.length)}`,
            view,
            credits: Math.round(
              basis.credits
                .filter((x) => chosen.includes(x.id))
                .reduce((s, x) => s + x.yearly, 0),
            ),
          })
        }
    return out
  }

  test('there are fee cards to sweep, each with a section', () => {
    expect(feeCards.length).toBeGreaterThan(50)
    for (const card of feeCards)
      expect(feeCheckBasis(catalog, card, TODAY)).not.toBeNull()
  })

  test.each(situations)(
    '%s',
    (_, walletFor) => {
      const problems: string[] = []
      const minus: Finding[] = []
      for (const card of feeCards) {
        const wallet = walletFor(card.id)
        const basis = feeCheckBasis(catalog, card, TODAY, { wallet })
        if (basis === null) throw new Error(card.id)
        const others = catalog.cards
          .filter((c) => c.id !== card.id)
          .flatMap((c) => [c.name, shortCardName(c.name), c.short_name ?? ''])
          .filter(
            (n) =>
              n !== '' &&
              !card.name.includes(n) &&
              !shortCardName(card.name).includes(n),
          )
        for (const { where, view, credits } of views(basis)) {
          const say = (what: string) => problems.push(`${where}: ${what}`)
          scan(where, view, minus)

          if (view.parts.some((p) => !Number.isInteger(p.value) || p.value < 0))
            say('a part is not a whole dollar amount of zero or more')
          const total = view.parts.reduce((s, p) => s + p.value, 0)
          if (total !== view.covered) say('parts do not add up to the total')
          const creditsPart =
            view.parts.find((p) => p.kind === 'credits')?.value ?? 0
          if (creditsPart !== credits) say('credits part is not the picked')

          const net = view.covered - view.fee
          const kind =
            net >= ABOUT_EVEN_DOLLARS
              ? 'worth'
              : net <= -ABOUT_EVEN_DOLLARS
                ? 'not'
                : 'even'
          const result =
            kind === 'even'
              ? 'About even'
              : kind === 'worth'
                ? `${wholeDollars(net)} ahead`
                : `${wholeDollars(-net)} short`
          if (view.kind !== kind || view.result !== result)
            say(`${view.result} does not follow ${String(net)}`)
          const fee = wholeDollars(view.fee)
          const headline =
            view.zero !== null
              ? 'Your cards already cover it'
              : view.covered >= view.fee
                ? `${kind === 'even' ? 'Just covers' : 'Covers'} its ${fee} fee`
                : view.covered === 0
                  ? `Covers none of its ${fee} fee`
                  : `Covers ${wholeDollars(view.covered)} of its ${fee} fee`
          if (view.headline !== headline) say(`headline ${view.headline}`)
          if (
            (view.zero !== null) !==
            (view.against?.selected === 'cards' && view.covered === 0)
          )
            say('the zero case is for nothing added to the cards')

          const rows = view.rows.items.reduce((s, r) => {
            const n = Number(r.value.replace(/[^\d]/g, ''))
            return r.value.startsWith('Costs') ? s - n : s + n
          }, 0)
          const costs = view.rows.items.some((r) => r.value.startsWith('Costs'))
          const added = view.covered - creditsPart
          if (costs ? rows > added + 1 : rows !== added)
            say(`rows add up to ${String(rows)}, not ${String(added)}`)

          if (view.against === null || view.against.selected === 'baseline') {
            const text = JSON.stringify(view)
            const named = others.find((n) => text.includes(n))
            if (named !== undefined) say(`names ${named}`)
            if (view.resultNote !== 'next to a no-fee 2% card')
              say(view.resultNote)
          } else if (view.breakEven !== null)
            say('a point value next to the cards')
          if (view.breakEven !== null && view.kind !== 'not')
            say('a point value for a card that is not short')

          const shown = view.notCounted?.shown ?? []
          if (shown.length > FEE_CHECK_PERKS_MAX) say('too many perks shown')
          if (shown.some((line) => !topLines.has(line)))
            say('a perk shown that is not from the data')
          if ((view.notCounted === null) !== (basis.perks.length === 0))
            say('Not counted is for a card with perks to name')
          if (
            view.notCounted !== null &&
            shown.length + view.notCounted.more.length !== basis.perks.length
          )
            say('a named perk is missing')

          const lines = feeCheckCollapsed(view)
          const words = lines.join(' ').split(/\s+/).length
          if (words > FEE_CHECK_WORDS_MAX)
            say(`${String(words)} words with everything closed`)
          for (const line of lines)
            if (line.length > FEE_CHECK_LINE_MAX) say(`long line: ${line}`)
          if (
            view.tap !== null &&
            !view.tap.options.some((o) => o.id === view.tap?.selected)
          )
            say('the tap shows a level it does not offer')
        }
      }
      expect(minus).toEqual([])
      expect(problems).toEqual([])
    },
    SWEEP_TIMEOUT,
  )
})
