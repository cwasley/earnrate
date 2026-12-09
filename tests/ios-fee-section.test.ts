import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import {
  cardFeeWorth,
  cardPage,
  feeWorthView,
  useCatalog,
  type FeeView,
} from '../ios/engine/entry.ts'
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
      label: 'Groceries, dining and travel',
      level: 'typical',
      hint: 'Typical is about $870 a month',
    })
  })

  test('marking Resy used too puts it $43 ahead, just', () => {
    const wallet = goldUsing(['uber-cash', 'dining', 'resy'])
    const worth = cardFeeWorth({ id: 'amex-gold', wallet, today })
    expect(worth.view).toMatchObject({
      verdict: 'Worth it for you, just',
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
    expect(worth.view?.spending.label).toBe('Dining and travel')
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
    expect(at('less').spending.hint).toBe('Less is about $185 a month')
    expect(at('more').spending.hint).toBe('More is about $740 a month')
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
