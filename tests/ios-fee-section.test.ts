import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import {
  cardFeeWorth,
  cardPage,
  feeWorthView,
  useCatalog,
  type FeeBasis,
  type FeeMode,
  type FeeView,
} from '../ios/engine/entry.ts'
import { ABOUT_EVEN_DOLLARS } from '../src/engine/compare.ts'
import { SPENDING_LEVELS } from '../src/engine/fee-worth.ts'
import { ROOT } from './helpers.ts'

const today = '2026-12-09'

// The simulator smoke run's wallet (`yarn ios:sim`'s `smoke`) on this day.
let smoke: Awaited<ReturnType<typeof loadWallet>>

beforeAll(async () => {
  useCatalog(await loadCatalog())
  const nine = await loadWallet(path.join(ROOT, 'wallet.example.yaml'))
  smoke = {
    ...nine,
    cards: [
      ...nine.cards.map((c) =>
        c.id === 'chase-sapphire-preferred'
          ? { ...c, bonus: { opened: '2026-11-19' } }
          : c,
      ),
      { id: 'amex-marriott-bonvoy-business' },
      { id: 'chase-southwest-performance-business' },
      { id: 'citi-costco-anywhere-visa' },
      { id: 'amex-platinum' },
    ],
  } as typeof nine
})

const goldUsing = (credits: string[]) => ({
  ...smoke,
  cards: smoke.cards.map((c) =>
    c.id === 'amex-gold' ? { ...c, enrolled: credits } : c,
  ),
})

const sure = <T>(x: T | null | undefined): T => {
  if (x === null || x === undefined) throw new Error('missing')
  return x
}

const legend = (v: FeeView | null | undefined) =>
  Object.fromEntries((v?.legend ?? []).map((x) => [x.kind, x.value]))

// A breakdown's rows in dollars: "+$105" adds, "Costs $75" takes away.
const rowSum = (rows: { value: string }[]) =>
  rows.reduce(
    (s, r) =>
      s +
      (r.value.startsWith('Costs') ? -1 : 1) *
        Number(r.value.replace(/[^\d]/g, '')),
    0,
  )

describe("the card page's fee section", () => {
  test('a held Amex Gold opens against a no-fee card, with a switch to the other cards', () => {
    const worth = cardFeeWorth({
      id: 'amex-gold',
      wallet: goldUsing(['uber-cash', 'dining']),
      today,
    })
    expect(worth.view?.against).toEqual({
      label: 'Compared with',
      options: [
        { id: 'no-fee', name: 'A no-fee card' },
        { id: 'others', name: 'Your other cards' },
      ],
      selected: 'no-fee',
    })
    expect(worth.view?.verdict).not.toContain('for you')
    expect(worth.view?.note).toMatch(
      /^a year after its \$325 fee, vs\. the [A-Z][\w ]+$/,
    )
    expect(worth.view?.legend[0]?.label).toBe('Extra points')
    expect(worth.view?.breakdown).toBeNull()
    expect(
      feeWorthView({
        basis: sure(worth.basis),
        picked: ['uber-cash', 'dining'],
      }),
    ).toEqual(worth.view)
  })

  test('against the other cards, Uber and Grubhub used, it costs about $57', () => {
    const { basis } = cardFeeWorth({
      id: 'amex-gold',
      wallet: goldUsing(['uber-cash', 'dining']),
      today,
    })
    const view = feeWorthView({
      basis: sure(basis),
      picked: ['uber-cash', 'dining'],
      against: 'others',
    })
    expect(view).toMatchObject({
      verdict: 'Not worth it for you',
      tone: 'weak',
      figure: 'Costs about $57',
      note: 'a year after its $325 fee, beyond what your other cards earn',
      against: { selected: 'others' },
      credits: null,
    })
    expect(legend(view)).toEqual({
      extra: '$28',
      credits: '$240',
      fee: '$325',
    })
    expect(view.legend[0]?.label).toBe('Adds')
    expect(view.bar).toEqual({
      extra: 28,
      credits: 240,
      all: 424,
      mark: 325,
    })
    expect(view.spending).toMatchObject({
      label: 'Simulate monthly spending',
      level: 'typical',
      hint: 'Typical: about $870 a month on groceries, dining and travel',
    })
    expect(view.counted[0]).toMatch(/^What it adds is what your cards earn/)
  })

  test('marking Resy used too puts it $43 ahead of the other cards, worth it', () => {
    const at = (credits: string[], picked: string[]) =>
      feeWorthView({
        basis: sure(
          cardFeeWorth({ id: 'amex-gold', wallet: goldUsing(credits), today })
            .basis,
        ),
        picked,
        against: 'others',
      })
    const view = at(
      ['uber-cash', 'dining', 'resy'],
      ['uber-cash', 'dining', 'resy'],
    )
    expect(view).toMatchObject({
      verdict: 'Worth it for you',
      tone: 'good',
      figure: '$43 ahead',
    })
    expect(legend(view).credits).toBe('$340')
    expect(
      at(['uber-cash', 'dining'], ['uber-cash', 'dining', 'resy']),
    ).toEqual(view)
  })

  test('a Sapphire Reserve not held opens with all 7 credits, $658 ahead if they are used', () => {
    const worth = cardFeeWorth({
      id: 'chase-sapphire-reserve',
      wallet: smoke,
      today,
    })
    expect(worth.basis?.mode).toBe('not-held')
    expect(worth.view).toMatchObject({
      verdict: 'Worth it if you use the credits',
      tone: 'maybe',
      figure: '$658 ahead',
      note: 'a year after its $795 fee, using all 7 credits, vs. the Chase Freedom Flex',
    })
    expect(legend(worth.view)).toEqual({
      extra: '$33',
      credits: '$1,420',
      fee: '$795',
    })
    expect(worth.view?.credits?.title).toBe("Credits you'd use")
    expect(worth.view?.credits?.summary).toBe('All 7 · $1,420/yr')
    expect(worth.view?.credits?.tiles.every((t) => t.answer === 'used')).toBe(
      true,
    )
    expect(worth.view?.spending?.hint).toBe(
      'Typical: about $370 a month on dining and travel',
    )
  })

  test('with only the travel, StubHub and dining credits picked it is $138 ahead, worth it', () => {
    const { basis } = cardFeeWorth({
      id: 'chase-sapphire-reserve',
      wallet: smoke,
      today,
    })
    const view = feeWorthView({
      basis: sure(basis),
      picked: ['travel', 'stubhub', 'exclusive-tables'],
    })
    expect(view).toMatchObject({
      verdict: 'Worth it',
      figure: '$138 ahead',
      note: 'a year after its $795 fee, with the credits you picked, vs. the Chase Freedom Flex',
    })
    expect(legend(view).credits).toBe('$900')
    expect(view.credits?.summary).toBe('3 of 7 · $900/yr')
    expect(view.bar).toMatchObject({ credits: 900, all: 1420 })
  })

  test('Less and More halve and double the bonus spending, and say so', () => {
    const { basis } = cardFeeWorth({
      id: 'chase-sapphire-reserve',
      wallet: smoke,
      today,
    })
    const at = (level: 'less' | 'more') =>
      feeWorthView({ basis: sure(basis), level })
    expect(at('less').spending?.hint).toBe(
      'Less: about $185 a month on dining and travel',
    )
    expect(at('more').spending?.hint).toBe(
      'More: about $740 a month on dining and travel',
    )
    expect(legend(at('less')).extra).toBe('$17')
    expect(legend(at('more')).extra).toBe('$66')
  })

  test('a what-if never writes the wallet', () => {
    const wallet = goldUsing(['uber-cash'])
    const before = JSON.stringify(wallet)
    const page = JSON.stringify(cardPage({ id: 'amex-gold', wallet, today }))
    for (const id of ['amex-gold', 'chase-sapphire-reserve']) {
      const worth = cardFeeWorth({ id, wallet, today })
      expect(worth).not.toHaveProperty('wallet')
      for (const level of ['less', 'typical', 'more'] as const)
        for (const picked of [[], ['travel'], ['uber-cash', 'resy']]) {
          const view = feeWorthView({ basis: sure(worth.basis), level, picked })
          expect(view).not.toHaveProperty('wallet')
        }
    }
    expect(JSON.stringify(wallet)).toBe(before)
    expect(JSON.stringify(cardPage({ id: 'amex-gold', wallet, today }))).toBe(
      page,
    )
  })

  test("the app's what-if taps change only the section, never the wallet", async () => {
    const swift = await readFile(
      path.join(ROOT, 'ios/earnrate/earnrate/CardPageView.swift'),
      'utf8',
    )
    const start = swift.indexOf(
      'CreditUseDisclosure(id: id, marks: marks, expanded: $creditsOpen) { tile in',
    )
    expect(start).toBeGreaterThan(0)
    const tap = swift.slice(
      start,
      swift.indexOf('\n                    }', start),
    )
    expect(tap).toContain('whatIf = picked')
    expect(tap).not.toContain('model.')
  })

  test('a card that earns less than the no-fee card says so, with no minus', () => {
    const { basis } = cardFeeWorth({ id: 'chase-united-explorer', today })
    const view = feeWorthView({ basis: sure(basis), picked: [] })
    expect(view.legend[0]).toMatchObject({
      kind: 'less',
      label: 'Fewer points',
    })
    expect(view.bar.extra).toBe(0)
    expect(view.bar.mark).toBeGreaterThan(sure(basis).fee)
    expect(JSON.stringify(view)).not.toMatch(/−|-\$/)
  })
})

const LEVELS = Object.keys(SPENDING_LEVELS) as (keyof typeof SPENDING_LEVELS)[]

// A Sapphire Preferred whose other cards out-earn it in every bonus line.
const ten = {
  version: 1,
  valuations: { MR: 1.7 },
  memberships: ['amazon-prime', 'bofa-rewards-preferred-plus'],
  cards: [
    { id: 'amex-gold', enrolled: ['uber-cash', 'dining'] },
    { id: 'amex-blue-cash-preferred' },
    { id: 'amex-platinum' },
    {
      id: 'chase-sapphire-preferred',
      enrolled: ['doordash-non-restaurant', 'chase-travel-hotels'],
    },
    { id: 'chase-freedom-unlimited' },
    { id: 'chase-prime-visa' },
    {
      id: 'usbank-cash-plus',
      chosen: {
        period: '2026-Q4',
        picks: {
          'five-percent': ['tv-internet-streaming', 'movie-theaters'],
          'two-percent': ['gas-ev-charging'],
        },
      },
    },
    { id: 'citi-my-best-buy-visa' },
    { id: 'sofi-unlimited-2' },
    { id: 'chase-freedom-flex' },
  ],
}

const tab = (
  id: string,
  against: 'no-fee' | 'others',
  level: (typeof LEVELS)[number] = 'typical',
  picked: string[] = [],
) =>
  feeWorthView({
    basis: sure(cardFeeWorth({ id, wallet: ten, today }).basis),
    level,
    picked,
    against,
  })

describe('a held card in a ten-card wallet', () => {
  test('a Sapphire Preferred that adds nothing to the other cards says why, and has no spending to try', () => {
    const worth = cardFeeWorth({
      id: 'chase-sapphire-preferred',
      wallet: ten,
      today,
    })
    expect(worth.basis?.mode).toBe('held')
    const picked = ['doordash-non-restaurant', 'chase-travel-hotels']
    const view = feeWorthView({
      basis: sure(worth.basis),
      picked,
      against: 'others',
    })
    expect(view).toMatchObject({
      verdict: 'Worth it for you',
      figure: '$125 ahead',
      note: 'a year after its $95 fee. Your other cards already earn as much where it earns its bonus.',
      spending: null,
    })
    expect(legend(view).extra).toBe('$0')
    for (const level of LEVELS)
      expect(
        tab('chase-sapphire-preferred', 'others', level, []),
      ).toMatchObject({
        verdict: 'Not worth it for you',
        figure: 'Costs about $95',
        spending: null,
      })
    expect(view.counted.join(' ')).not.toContain('Less and More')
  })

  test('against a no-fee card the same Sapphire Preferred keeps its spending to try', () => {
    const view = tab('chase-sapphire-preferred', 'no-fee', 'typical', [
      'doordash-non-restaurant',
      'chase-travel-hotels',
    ])
    expect(view.verdict).toBe('Worth it')
    expect(view.note).toMatch(/^a year after its \$95 fee, vs\. the /)
    expect(view.spending?.levels).toHaveLength(3)
    expect(view.breakdown).toBeNull()
  })

  test('an Amex Gold that adds something keeps Less, Typical and More, and its figure moves', () => {
    const at = (level: (typeof LEVELS)[number]) =>
      tab('amex-gold', 'others', level, ['uber-cash', 'dining'])
    expect(at('typical').spending).toMatchObject({
      label: 'Simulate monthly spending',
      levels: [
        { id: 'less', name: 'Less' },
        { id: 'typical', name: 'Typical' },
        { id: 'more', name: 'More' },
      ],
    })
    expect(at('typical').counted.join(' ')).toContain(
      'Less and More change only groceries, dining and travel.',
    )
    expect(LEVELS.map((l) => [at(l).verdict, at(l).figure])).toEqual([
      ['About even for you', 'Costs about $9'],
      ['Worth it for you', '$68 ahead'],
      ['Worth it for you', '$420 ahead'],
    ])
    expect(at('less').spending?.hint).toBe(
      'Less: about $435 a month on groceries, dining and travel',
    )
    expect(at('less').note).toBe(
      'a year after its $325 fee, beyond what your other cards earn',
    )
  })

  test('against a no-fee card the Gold is $312 ahead of the Savor, with no "for you"', () => {
    const view = tab('amex-gold', 'no-fee', 'typical', ['uber-cash', 'dining'])
    expect(view).toMatchObject({
      verdict: 'Worth it',
      figure: '$312 ahead',
      note: 'a year after its $325 fee, vs. the Capital One Savor Rewards',
    })
    expect(view.legend[0]).toEqual({
      kind: 'extra',
      label: 'Extra points',
      value: '$397',
    })
  })

  test('where the Gold adds: restaurants and supermarkets, flights and hotels at $0', () => {
    const view = tab('amex-gold', 'others', 'typical', ['uber-cash', 'dining'])
    expect(view.breakdown).toEqual({
      title: 'Where Amex Gold adds to your cards',
      rows: [
        {
          label: 'Restaurants',
          detail: '6.8% vs. 3% on Chase Sapphire Preferred, on $2,750 a year',
          value: '+$105',
          zero: false,
        },
        {
          label: 'Supermarkets',
          detail: '6.8% vs. 6% on Amex Blue Cash Preferred',
          value: '+$48',
          zero: false,
        },
        {
          label: 'Flights',
          detail: 'Amex Platinum 8.5% vs. its 5.1%',
          value: '$0',
          zero: true,
        },
        {
          label: 'Hotels',
          detail: 'Amex Platinum already earns the same',
          value: '$0',
          zero: true,
        },
      ],
    })
    expect(legend(view).extra).toBe('$153')
  })

  test('where the Sapphire Preferred adds: nowhere, each line to the card that wins it', () => {
    const view = tab('chase-sapphire-preferred', 'others')
    expect(view.breakdown?.title).toBe('Where your other cards already win')
    expect(view.breakdown?.rows.map((r) => [r.label, r.detail])).toEqual([
      [
        'Restaurants',
        'about 6.8% on Amex Gold and Chase Freedom Flex vs. its 3%',
      ],
      ['Gas stations', 'Amex Blue Cash Preferred already earns the same'],
      ['Streaming services', 'Amex Blue Cash Preferred 6% vs. its 3%'],
      ['Flights', 'Amex Platinum 8.5% vs. its 5%'],
      ['Hotels', 'Amex Gold 8.5% vs. its 5%'],
      ['Other travel', 'SoFi Unlimited 2% already earns the same'],
      ['Transit', 'Amex Blue Cash Preferred 3% vs. its 2%'],
    ])
    expect(view.breakdown?.rows.every((r) => r.value === '$0')).toBe(true)
  })

  test('a line one card takes at one rate gives each side its rate', () => {
    const rows = sure(
      tab('amex-gold', 'others', 'typical', ['uber-cash', 'dining']).breakdown,
    ).rows
    expect(rows.find((r) => r.label === 'Supermarkets')?.detail).toBe(
      '6.8% vs. 6% on Amex Blue Cash Preferred',
    )
  })

  test('a line split between cards is an average that names them', () => {
    const rows = sure(
      tab('amex-gold', 'others', 'more', ['uber-cash', 'dining']).breakdown,
    ).rows
    expect(rows.find((r) => r.label === 'Supermarkets')?.detail).toBe(
      '6.8% vs. about 4.3% on Amex Blue Cash Preferred and My Best Buy Visa',
    )
  })

  test("a line past the card's cap compares only the spending it takes", () => {
    const wallet = {
      cards: [
        { id: 'chase-freedom-unlimited' },
        { id: 'amex-blue-cash-preferred' },
      ],
    }
    const { basis } = cardFeeWorth({
      id: 'amex-blue-cash-preferred',
      wallet,
      today,
    })
    const supermarkets = (level: (typeof LEVELS)[number]) =>
      feeWorthView({
        basis: sure(basis),
        level,
        against: 'others',
      }).breakdown?.rows.find((r) => r.label === 'Supermarkets')?.detail
    expect(supermarkets('typical')).toBe(
      '6% vs. 1.5% on Chase Freedom Unlimited',
    )
    expect(supermarkets('more')).toBe(
      '6% vs. 1.5% on Chase Freedom Unlimited, on $7,000 a year',
    )
  })

  test("a card that takes only what's past another card's cap compares on that spending", () => {
    const wallet = {
      cards: [
        { id: 'citi-double-cash' },
        { id: 'amex-blue-cash-preferred' },
        { id: 'amex-gold' },
      ],
    }
    const supermarkets = (spending: unknown, level: (typeof LEVELS)[number]) =>
      feeWorthView({
        basis: sure(
          cardFeeWorth({ id: 'amex-gold', wallet, today, spending }).basis,
        ),
        level,
        against: 'others',
      }).breakdown?.rows.find((r) => r.label === 'Supermarkets')
    expect(supermarkets({ Groceries: 600 }, 'typical')).toMatchObject({
      value: '+$12',
      detail: '4% vs. 2% on Citi Double Cash, on $600 a year',
    })
    expect(supermarkets(undefined, 'more')).toMatchObject({
      value: '+$100',
      detail: '4% vs. 2% on Citi Double Cash, on $5,000 a year',
    })
  })

  test("no row that adds puts the card's rate below the other cards'", () => {
    const wallets = [
      ten,
      {
        cards: [
          { id: 'citi-double-cash' },
          { id: 'amex-blue-cash-preferred' },
          { id: 'amex-gold' },
          { id: 'chase-freedom-flex' },
        ],
      },
      {
        cards: [
          { id: 'capital-one-savor' },
          { id: 'amex-blue-cash-preferred' },
          { id: 'amex-gold' },
        ],
      },
    ]
    const spendings = [
      undefined,
      { Groceries: 600 },
      { Groceries: 800, Dining: 400 },
    ]
    const found: string[] = []
    for (const wallet of wallets)
      for (const spending of spendings) {
        const { basis } = cardFeeWorth({
          id: 'amex-gold',
          wallet,
          today,
          spending,
        })
        for (const level of LEVELS)
          for (const r of sure(
            feeWorthView({ basis: sure(basis), level, against: 'others' })
              .breakdown,
          ).rows) {
            const [own = 0, other = 0] = [
              ...r.detail.matchAll(/([\d.]+)%/g),
            ].map((m) => Number(m[1]))
            if (r.value.startsWith('+') && own < other)
              found.push(`${r.label} ${r.value} · ${r.detail}`)
          }
      }
    expect(found).toEqual([])
  })

  test('the rows add up to what the card adds, at every level, for every fee card held with others', () => {
    for (const id of [
      'amex-gold',
      'chase-sapphire-preferred',
      'amex-platinum',
      'capital-one-venture-x',
      'chase-southwest-priority',
    ]) {
      const wallet = ten.cards.some((c) => c.id === id)
        ? ten
        : { ...ten, cards: [...ten.cards, { id }] }
      const { basis } = cardFeeWorth({ id, wallet, today })
      for (const level of LEVELS) {
        const view = feeWorthView({
          basis: sure(basis),
          level,
          picked: [],
          against: 'others',
        })
        const rows = sure(view.breakdown).rows
        expect(`$${String(rowSum(rows))}`, `${id} ${level}`).toBe(
          legend(view).extra,
        )
        expect(JSON.stringify(rows)).not.toMatch(/−|-\$/)
      }
    }
  })

  test('a row the card costs, another card missing its spend bonus, reads as a cost and the rows still add up', () => {
    const wallet = {
      cards: [
        { id: 'chase-sapphire-preferred' },
        { id: 'chase-ihg-one-rewards-premier' },
        { id: 'amex-gold' },
      ],
    }
    const { basis } = cardFeeWorth({ id: 'amex-gold', wallet, today })
    for (const level of LEVELS) {
      const view = feeWorthView({
        basis: sure(basis),
        level,
        picked: [],
        against: 'others',
      })
      const rows = sure(view.breakdown).rows
      if (level !== 'less')
        expect(rows, level).toContainEqual({
          label: 'Spend bonus',
          detail: 'IHG One Rewards Premier misses its $15,000 spend bonus',
          value: 'Costs $75',
          zero: false,
        })
      expect(`$${String(rowSum(rows))}`, level).toBe(legend(view).extra)
      expect(JSON.stringify(rows)).not.toMatch(/−|-\$/)
    }
  })

  test('the yearly points a card gives are a row of their own', () => {
    const wallet = {
      ...ten,
      cards: [...ten.cards, { id: 'capital-one-venture-x' }],
    }
    const { basis } = cardFeeWorth({
      id: 'capital-one-venture-x',
      wallet,
      today,
    })
    const rows = feeWorthView({ basis: sure(basis), against: 'others' })
      .breakdown?.rows
    expect(rows).toContainEqual({
      label: 'Points every year',
      detail: 'Whatever you spend',
      value: '+$100',
      zero: false,
    })
  })

  test('a spend milestone is a spend bonus row, not yearly points', () => {
    const { basis } = cardFeeWorth({
      id: 'chase-ihg-one-rewards-premier',
      wallet: {
        cards: [
          { id: 'chase-sapphire-preferred' },
          { id: 'chase-ihg-one-rewards-premier' },
        ],
      },
      today,
    })
    const rows = sure(
      feeWorthView({ basis: sure(basis), against: 'others' }).breakdown,
    ).rows
    expect(rows).toContainEqual({
      label: 'Spend bonus',
      detail: '$15,000 in a calendar year',
      value: '+$75',
      zero: false,
    })
    expect(rows.map((r) => r.label)).not.toContain('Points every year')
  })

  test('a card held alone, or not held, has no switch and no breakdown', () => {
    for (const wallet of [{ cards: [{ id: 'amex-gold' }] }, undefined]) {
      const { basis, view } = cardFeeWorth({ id: 'amex-gold', wallet, today })
      expect(basis?.others).toBeNull()
      expect(view?.against).toBeNull()
      const tried = feeWorthView({ basis: sure(basis), against: 'others' })
      expect(tried.against).toBeNull()
      expect(tried.breakdown).toBeNull()
      expect(tried.verdict).not.toContain('for you')
    }
  })
})

// A $95 card's section with what it earns beyond the alternative and its
// credits made up, so the verdict's lines can be tried to the dollar. Held
// with others, it adds `extra` to them too.
const made = (
  mode: FeeMode,
  extra: number,
  credits: number[] = [],
): FeeBasis => ({
  mode,
  name: 'Sapphire Preferred',
  fee: 95,
  extraLabel: 'Extra points',
  lessLabel: 'Fewer points',
  spending: 'dining and travel',
  yours: false,
  credits: credits.map((yearly, i) => ({
    id: `credit-${String(i)}`,
    name: `Credit ${String(i)}`,
    worth: null,
    yearly,
  })),
  levels: LEVELS.map((level) => ({
    level,
    monthly: 400 * SPENDING_LEVELS[level],
    extra,
    versus: 'the Chase Freedom Flex',
  })),
  others:
    mode === 'held'
      ? LEVELS.map((level) => ({
          level,
          monthly: 400 * SPENDING_LEVELS[level],
          extra,
          rows: [],
        }))
      : null,
  counted: ['Against a no-fee card.'],
  othersCounted: mode === 'held' ? ['Against your other cards.'] : null,
})

describe('the verdict, by dollars against the fee', () => {
  test(`about even within $${String(ABOUT_EVEN_DOLLARS)} either way, rounded`, () => {
    const view = (
      mode: FeeMode,
      extra: number,
      against: 'no-fee' | 'others' = 'no-fee',
    ) => feeWorthView({ basis: made(mode, extra), against })
    const cases: [number, string, string, FeeView['tone']][] = [
      [95 + 25, '$25 ahead', 'Worth it', 'good'],
      [95 + 24.5, '$25 ahead', 'Worth it', 'good'],
      [95 + 24.49, '$24 ahead', 'About even', 'plain'],
      [95, '$0 ahead', 'About even', 'plain'],
      [95 - 24, 'Costs about $24', 'About even', 'plain'],
      [95 - 24.5, 'Costs about $24', 'About even', 'plain'],
      [95 - 25, 'Costs about $25', 'Not worth it', 'weak'],
    ]
    for (const [extra, figure, kind, tone] of cases) {
      for (const mode of ['not-held', 'alone', 'held'] as const)
        expect(view(mode, extra), `${mode} ${String(extra)}`).toMatchObject({
          figure,
          verdict: kind,
          tone,
        })
      expect(view('held', extra, 'others')).toMatchObject({
        figure,
        verdict: `${kind} for you`,
        tone,
      })
    }
  })

  test('a card not held is worth it if you use the credits only when they take it past about even', () => {
    const all = (extra: number, credits: number[]) =>
      feeWorthView({ basis: made('not-held', extra, credits) })
    expect(all(80, [40])).toMatchObject({
      verdict: 'Worth it if you use the credit',
      tone: 'maybe',
      figure: '$25 ahead',
    })
    expect(all(20, [50, 50])).toMatchObject({
      verdict: 'Worth it if you use the credits',
      figure: '$25 ahead',
    })
    expect(all(70, [40]).verdict).toBe('About even')
    expect(all(120, [40]).verdict).toBe('Worth it')
    expect(
      feeWorthView({ basis: made('not-held', 80, [40]), picked: [] }).verdict,
    ).toBe('About even')
  })

  test('the same figure gives the same verdict at every level', () => {
    for (const id of ['amex-gold', 'chase-sapphire-preferred', 'amex-platinum'])
      for (const wallet of [ten, smoke, undefined]) {
        const { basis } = cardFeeWorth({ id, wallet, today })
        for (const picked of [[], sure(basis).credits.map((x) => x.id)])
          for (const against of ['no-fee', 'others'] as const) {
            const seen = new Map<string, string>()
            for (const level of LEVELS) {
              const view = feeWorthView({
                basis: sure(basis),
                level,
                picked,
                against,
              })
              const before = seen.get(view.figure)
              if (before !== undefined) expect(view.verdict, id).toBe(before)
              seen.set(view.figure, view.verdict)
            }
          }
      }
  })

  test('a selector that changes nothing is hidden; one that changes the figure stays', () => {
    expect(feeWorthView({ basis: made('alone', 0.4) }).spending).toBeNull()
    const moving = made('alone', 50)
    moving.levels = moving.levels.map((l, i) => ({ ...l, extra: 50 + i }))
    expect(feeWorthView({ basis: moving }).spending?.levels).toHaveLength(3)
  })

  test('the switch opens on a no-fee card, and the breakdown and its counted text come only with the other cards', () => {
    const basis = made('held', 120)
    const first = feeWorthView({ basis })
    expect(first.against?.selected).toBe('no-fee')
    expect(first.breakdown).toBeNull()
    expect(first.counted).toEqual(['Against a no-fee card.'])
    const others = feeWorthView({ basis, against: 'others' })
    expect(others.against?.selected).toBe('others')
    expect(others.breakdown?.title).toBe(
      'Where Sapphire Preferred adds to your cards',
    )
    expect(others.counted).toEqual(['Against your other cards.'])
  })
})
