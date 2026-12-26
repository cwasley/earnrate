import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { catalogProblems } from '../src/data/integrity.ts'
import { loadCatalog } from '../src/data/load.ts'
import { cardPills, type CardPill } from '../src/engine/card-pills.ts'
import { shortCardName } from '../src/engine/text.ts'
import { ROOT } from './helpers.ts'

const catalog = await loadCatalog()
const card = (id: string) => {
  const found = catalog.cards.find((c) => c.id === id)
  if (!found) throw new Error(`no card ${id}`)
  return found
}
const COLORED = ['cash', 'travel', 'brand', 'store', 'points']
const EARNS = [...COLORED, 'none']
const said = (pills: CardPill[]) => pills.map((p) => p.text)
const pills = catalog.cards.map((c) => ({ c, pills: cardPills(catalog, c) }))
const noted = pills.flatMap(({ c, pills }) =>
  pills.filter((p) => p.kind === 'note').map((p) => [c.id, p.text]),
)

describe('every card', () => {
  test('starts with exactly one kind of rewards and has three pills at most', () => {
    for (const { c, pills: p } of pills) {
      expect(EARNS, c.id).toContain(p[0]?.kind)
      expect(p.filter((x) => EARNS.includes(x.kind)).length, c.id).toBe(1)
      expect(p.length, c.id).toBeLessThanOrEqual(3)
      expect(new Set(p.map((x) => x.kind)).size, c.id).toBe(p.length)
    }
  })

  test('falls in the approved groups', () => {
    const counts: Record<string, number> = {}
    for (const { pills: p } of pills) {
      const kind = p[0]?.kind ?? ''
      counts[kind] = (counts[kind] ?? 0) + 1
    }
    expect(counts).toEqual({
      cash: 57,
      travel: 21,
      brand: 53,
      store: 16,
      points: 9,
      none: 3,
    })
  })

  // Written out by hand from each program, not worked out as the engine does.
  test('says what its currency is', () => {
    const says: Record<string, string> = {
      cash: 'Cash back',
      MR: 'Travel points',
      UR: 'Travel points',
      TYP: 'Travel points',
      WFR: 'Travel points',
      BILT: 'Travel points',
      C1: 'Travel miles',
      'united-miles': 'Airline miles',
      'aadvantage-miles': 'Airline miles',
      'delta-skymiles': 'Airline miles',
      'southwest-rapid-rewards': 'Airline points',
      aeroplan: 'Airline points',
      avios: 'Airline points',
      'atmos-points': 'Airline points',
      'trueblue-points': 'Airline points',
      'ihg-points': 'Hotel points',
      'hilton-honors': 'Hotel points',
      'marriott-bonvoy': 'Hotel points',
      'wyndham-rewards': 'Hotel points',
      'world-of-hyatt': 'Hotel points',
      'royal-one-points': 'Cruise points',
      'carnival-rewards-points': 'Cruise points',
      'ncl-worldpoints': 'Cruise points',
      'princess-rewards-points': 'Cruise points',
      'rei-rewards': 'Store rewards',
      'best-buy-rewards': 'Store rewards',
      'kohls-rewards': 'Store rewards',
      'nordy-club': 'Store rewards',
      'gap-encore': 'Store rewards',
      'tjx-rewards': 'Store rewards',
      'disney-rewards-dollars': 'Disney rewards',
      'discover-miles': 'Miles',
      'sofi-rewards': 'Points',
      'bofa-travel-rewards': 'Points',
      'bofa-premium-rewards': 'Points',
      'usbank-altitude': 'Points',
      'navy-federal-rewards': 'Points',
      'robinhood-points': 'Points',
      'usaa-rewards': 'Points',
    }
    for (const { c, pills: p } of pills) {
      if (c.only_at || p[0]?.kind === 'none') continue
      expect(p[0]?.text, `${c.id} (${c.currency})`).toBe(says[c.currency])
    }
  })

  test('says its fee as its file has it, and nothing with none on file', () => {
    for (const { c, pills: p } of pills) {
      const fee = p.find((x) => x.kind === 'fee')?.text
      if (c.annual_fee === undefined) expect(fee, c.id).toBeUndefined()
      else if (c.annual_fee === 0) expect(fee, c.id).toBe('No annual fee')
      else {
        const figures = [...(fee ?? '').matchAll(/\$(\d+)/g)].map((m) =>
          Number(m[1]),
        )
        const first = c.first_year_fee ?? c.annual_fee
        expect(figures, c.id).toEqual(
          first === c.annual_fee ? [c.annual_fee] : [first, c.annual_fee],
        )
      }
    }
    expect(
      pills.filter(({ c }) => c.annual_fee === undefined).map(({ c }) => c.id),
    ).toEqual([
      'amazon-store-card',
      'barclays-gap-encore-credit-card',
      'mylowes-rewards-credit-card',
    ])
  })

  test('never prints an id', () => {
    const ids = [
      ...catalog.currencies.map((c) => c.id),
      ...catalog.memberships.map((m) => m.id),
      ...catalog.merchants.overrides.map((m) => m.id),
      ...catalog.merchants.seed.map((m) => m.id),
    ]
    for (const { c, pills: p } of pills)
      for (const { text } of p) {
        expect(ids, c.id).not.toContain(text)
        expect(text, c.id).not.toMatch(/[a-z]-[a-z]{3}|_|undefined|null/)
      }
  })
})

test('a store card names where it works', () => {
  expect(
    Object.fromEntries(
      pills
        .filter(({ c }) => c.only_at)
        .map(({ c, pills: p }) => [c.id, p[0]?.text]),
    ),
  ).toEqual({
    'amazon-store-card': 'Only at Amazon',
    'barclays-gap-encore-credit-card': 'Only at Gap',
    'capital-one-kohls-card': "Only at Kohl's",
    'mylowes-rewards-credit-card': "Only at Lowe's",
    'td-bank-nordstrom-credit-card': 'Only at Nordstrom',
    'td-bank-target-circle-card': 'Only at Target',
    'tjx-rewards-credit-card': 'Only at TJX',
  })
})

test('a card whose data has nothing it earns says so in gray', () => {
  const none = pills.filter(({ pills: p }) => p[0]?.kind === 'none')
  expect(none.map(({ c }) => c.id)).toEqual([
    'caltech-efcu-platinum-mastercard',
    'capital-one-platinum-secured',
    'capital-one-platinum',
  ])
  expect(none.map(({ pills: p }) => said(p))).toEqual([
    ['No rewards', 'No annual fee', 'Caltech EFCU members'],
    ['No rewards', 'No annual fee'],
    ['No rewards', 'No annual fee'],
  ])
  const paid = { ...card('caltech-efcu-platinum-mastercard'), base_rate: 1 }
  expect(said(cardPills(catalog, paid))[0]).toBe('Cash back')
})

test('a third pill says a business card its name hides, or who can have it', () => {
  expect(noted.filter(([, text]) => text === 'Business')).toEqual([
    ['capital-one-spark-cash-plus', 'Business'],
    ['capital-one-spark-cash', 'Business'],
    ['chase-southwest-performance-business', 'Business'],
  ])
  const members = Object.fromEntries(
    noted.filter(([, text]) => text !== 'Business'),
  ) as Record<string, string>
  expect(Object.keys(members).sort()).toEqual(
    catalog.cards
      .filter((c) => c.requires_membership !== undefined)
      .map((c) => c.id)
      .sort(),
  )
  expect(new Set(Object.values(members))).toEqual(
    new Set([
      'Alliant members',
      'Caltech EFCU members',
      'Costco members',
      'Navy Federal members',
      'REI Co-op members',
      'Robinhood Gold members',
      "Sam's Club members",
      'USAA members',
      'Verizon customers',
    ]),
  )
})

test('no card both needs a membership and hides that it is a business card', () => {
  for (const c of catalog.cards)
    if (c.business && c.requires_membership !== undefined)
      for (const name of [c.name, shortCardName(c.name), c.short_name ?? ''])
        if (name !== '') expect(name, c.id).toMatch(/\b(business|biz)\b/i)
})

test('a name shown that says business needs no Business pill', () => {
  const c = card('chase-southwest-performance-business')
  expect(said(cardPills(catalog, c))).toContain('Business')
  expect(said(cardPills(catalog, c, shortCardName(c.name)))).not.toContain(
    'Business',
  )
})

test("a first year's fee comes before the usual one", () => {
  expect(said(cardPills(catalog, card('amex-blue-cash-preferred')))).toEqual([
    'Cash back',
    '$0, then $95 a year',
  ])
  expect(said(cardPills(catalog, card('credit-one-amex-rebuilding')))).toEqual([
    'Cash back',
    '$75, then $99 a year',
  ])
})

test("data/perks.yaml's card_pills name only what a card has, once", () => {
  const broken = structuredClone(catalog)
  const list = broken.perks?.card_pills
  if (!list) throw new Error('no card_pills')
  list.rewards.push({ currency: 'disney-rewards-dollars', text: 'Disney' })
  list.members.push({ membership: 'amazon-prime', text: 'Prime members' })
  expect(
    catalogProblems(broken).filter((p) => p.startsWith('perks card_pills')),
  ).toEqual([
    'perks card_pills rewards: disney-rewards-dollars is twice',
    "perks card_pills members: no card has 'amazon-prime'",
  ])
})

describe('site/app/pills.css', () => {
  const css = readFileSync(path.join(ROOT, 'site/app/pills.css'), 'utf8')
  const [light = '', rest = ''] = css.split(
    '@media (prefers-color-scheme: dark)',
  )
  const dark = rest.slice(0, rest.indexOf('.card-pills'))
  type Rgb = [number, number, number]

  // A see-through fill is blended with what's behind it.
  function rgb(value: string, behind: Rgb): Rgb {
    const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(value)
    if (hex)
      return [hex[1], hex[2], hex[3]].map((h) => parseInt(h ?? '', 16)) as Rgb
    const [r = NaN, g = NaN, b = NaN, a = NaN] = (
      /^rgba\((.*)\)$/.exec(value)?.[1] ?? ''
    )
      .split(',')
      .map(Number)
    return [r, g, b].map((v, i) => v * a + (behind[i] ?? 0) * (1 - a)) as Rgb
  }
  const luminance = (color: Rgb) => {
    const [r = 0, g = 0, b = 0] = color.map((v) => {
      const s = v / 255
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const contrast = (a: Rgb, b: Rgb) => {
    const [hi = 0, lo = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x)
    return (hi + 0.05) / (lo + 0.05)
  }

  // Every surface a pill sits on: a page, a panel, and a tapped row.
  test.each([
    ['light', light, ['#ffffff', '#fbf9f6', '#f5e9df']],
    ['dark', dark, ['#141312', '#1c1a18', '#31251c']],
  ])('reads at 4.5 to 1 or better in %s', (_, block, surfaces) => {
    const vars = new Map(
      [...block.matchAll(/--pill-([a-z-]+): ([^;]+);/g)].map((m) => [
        m[1] ?? '',
        m[2] ?? '',
      ]),
    )
    const kinds = [...COLORED, 'gray']
    expect(vars.size).toBe(kinds.length * 2)
    for (const surface of surfaces)
      for (const kind of kinds) {
        const behind = rgb(surface, [0, 0, 0])
        const fill = rgb(vars.get(kind) ?? '', behind)
        const text = rgb(vars.get(`${kind}-text`) ?? '', fill)
        expect(contrast(fill, text), `${kind} on ${surface}`).toBeGreaterThan(
          4.5,
        )
      }
  })

  test('colors every kind, and nothing in it looks or acts like a button', () => {
    for (const kind of COLORED)
      expect(css).toContain(
        `.card-pill[data-kind='${kind}'] {\n  background: var(--pill-${kind});\n  color: var(--pill-${kind}-text);\n}`,
      )
    expect(css).not.toMatch(
      /:hover|:active|cursor|box-shadow|\bborder:|transition|nowrap/,
    )
  })
})
