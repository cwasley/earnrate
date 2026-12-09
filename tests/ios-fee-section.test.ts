import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import {
  cardFeeWorth,
  cardPage,
  FEE_ABOUT_EVEN,
  feeWorthView,
  useCatalog,
  type FeeBasis,
  type FeeMode,
  type FeeView,
} from '../ios/engine/entry.ts'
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

describe("the card page's fee section", () => {
  test('a held Amex Gold with Uber and Grubhub used costs about $57 beyond the other cards', () => {
    const worth = cardFeeWorth({
      id: 'amex-gold',
      wallet: goldUsing(['uber-cash', 'dining']),
      today,
    })
    expect(worth.view).toMatchObject({
      verdict: 'Not worth it for you',
      tone: 'weak',
      figure: 'Costs about $57',
      note: 'a year after its $325 fee, beyond what your other cards earn',
      credits: null,
    })
    expect(legend(worth.view)).toEqual({
      extra: '$28',
      credits: '$240',
      fee: '$325',
    })
    expect(worth.view?.bar).toEqual({
      extra: 28,
      credits: 240,
      all: 424,
      mark: 325,
    })
    expect(worth.view?.spending).toMatchObject({
      label: 'Simulate monthly spending',
      level: 'typical',
      hint: 'Typical: about $870 a month on groceries, dining and travel',
    })
  })

  test('marking Resy used too puts it $43 ahead, worth it', () => {
    const wallet = goldUsing(['uber-cash', 'dining', 'resy'])
    const worth = cardFeeWorth({ id: 'amex-gold', wallet, today })
    expect(worth.view).toMatchObject({
      verdict: 'Worth it for you',
      tone: 'good',
      figure: '$43 ahead',
    })
    expect(legend(worth.view).credits).toBe('$340')
    const before = cardFeeWorth({
      id: 'amex-gold',
      wallet: goldUsing(['uber-cash', 'dining']),
      today,
    })
    expect(
      feeWorthView({
        basis: sure(before.basis),
        picked: ['uber-cash', 'dining', 'resy'],
      }),
    ).toEqual(worth.view)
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

describe('a held card in a ten-card wallet', () => {
  test('a Sapphire Preferred that adds nothing says why, and has no spending to try', () => {
    const worth = cardFeeWorth({
      id: 'chase-sapphire-preferred',
      wallet: ten,
      today,
    })
    expect(worth.basis?.mode).toBe('held')
    expect(worth.view).toMatchObject({
      verdict: 'Worth it for you',
      figure: '$125 ahead',
      note: 'a year after its $95 fee. Your other cards already earn as much where it earns its bonus.',
      spending: null,
    })
    expect(legend(worth.view).extra).toBe('$0')
    for (const level of LEVELS)
      expect(
        feeWorthView({ basis: sure(worth.basis), level, picked: [] }),
      ).toMatchObject({
        verdict: 'Not worth it for you',
        figure: 'Costs about $95',
        spending: null,
      })
    expect(worth.counted.join(' ')).not.toContain('Less and More')
  })

  test('an Amex Gold that adds something keeps Less, Typical and More, and its figure moves', () => {
    const { basis, view, counted } = cardFeeWorth({
      id: 'amex-gold',
      wallet: ten,
      today,
    })
    expect(view?.spending).toMatchObject({
      label: 'Simulate monthly spending',
      levels: [
        { id: 'less', name: 'Less' },
        { id: 'typical', name: 'Typical' },
        { id: 'more', name: 'More' },
      ],
    })
    expect(counted.join(' ')).toContain(
      'Less and More change only groceries, dining and travel.',
    )
    const at = (level: (typeof LEVELS)[number]) =>
      feeWorthView({
        basis: sure(basis),
        level,
        picked: ['uber-cash', 'dining'],
      })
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
})

// A $95 card's section with what it earns beyond the alternative and its
// credits made up, so the verdict's lines can be tried to the dollar.
const made = (
  mode: FeeMode,
  extra: number,
  credits: number[] = [],
): FeeBasis => ({
  mode,
  fee: 95,
  extraLabel: 'Extra points',
  lessLabel: 'Fewer points',
  spending: 'dining and travel',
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
})

describe('the verdict, by dollars against the fee', () => {
  test(`about even within $${String(FEE_ABOUT_EVEN)} either way, rounded`, () => {
    const verdict = (mode: FeeMode, extra: number) =>
      feeWorthView({ basis: made(mode, extra) })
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
      expect(verdict('not-held', extra), String(extra)).toMatchObject({
        figure,
        verdict: kind,
        tone,
      })
      for (const mode of ['held', 'alone'] as const)
        expect(verdict(mode, extra).verdict).toBe(`${kind} for you`)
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
        for (const picked of [[], sure(basis).credits.map((x) => x.id)]) {
          const seen = new Map<string, string>()
          for (const level of LEVELS) {
            const view = feeWorthView({ basis: sure(basis), level, picked })
            const before = seen.get(view.figure)
            if (before !== undefined) expect(view.verdict, id).toBe(before)
            seen.set(view.figure, view.verdict)
          }
        }
      }
  })

  test('a selector that changes nothing is hidden; one that changes the figure stays', () => {
    expect(feeWorthView({ basis: made('held', 0.4) }).spending).toBeNull()
    const moving = made('held', 50)
    moving.levels = moving.levels.map((l, i) => ({ ...l, extra: 50 + i }))
    expect(feeWorthView({ basis: moving }).spending?.levels).toHaveLength(3)
  })
})
