import path from 'node:path'
import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import {
  cardFeeCheck,
  cardPage,
  feeCheckView,
  useCatalog,
} from '../ios/engine/entry.ts'
import {
  feeCheckView as engineView,
  type FeeCheckBasis,
} from '../src/engine/fee-check.ts'
import { wholeDollars } from '../src/engine/text.ts'
import type { Wallet } from '../src/schema/wallet.ts'
import { ROOT } from './helpers.ts'

const today = '2026-12-12'
const GOLD = 'amex-gold'
const PRIORITY = 'chase-southwest-priority'
const VENTURE = 'capital-one-venture'
const RESERVE = 'amex-delta-skymiles-reserve'

let example: Wallet

beforeAll(async () => {
  useCatalog(await loadCatalog())
  example = await loadWallet(path.join(ROOT, 'wallet.example.yaml'))
})

const sure = <T>(x: T | null | undefined): T => {
  if (x === null || x === undefined) throw new Error('missing')
  return x
}

const holding = (w: Wallet, id: string, more: object = {}): Wallet => ({
  ...w,
  cards: [
    ...w.cards.filter((h) => h.id !== id),
    { id, ...more },
  ] as Wallet['cards'],
})

const dollars = (value: string) => Number(value.replace(/[^\d]/g, ''))

describe("the card page's fee section", () => {
  test('a card not held, with no cards, opens on the no-fee 2% card with no switch', () => {
    const s = cardFeeCheck({ id: PRIORITY, today })
    expect(s.title).toBe('Is the fee worth it?')
    expect(s.countedTitle).toBe("What's counted")
    expect(s.notCountedTitle).toBe('Not counted')
    const v = sure(s.view)
    expect(v.against).toBeNull()
    expect(v.resultNote).toBe('next to a no-fee 2% card')
    expect(v.headline).toBe('Covers its $229 fee')
    expect(v.result).toBe('$136 ahead')
  })

  test('Southwest Priority not held, next to the example wallet, opens on "Your cards" with the brand tap at A few trips', () => {
    const s = cardFeeCheck({ id: PRIORITY, wallet: example, today })
    const v = sure(s.view)
    expect(v.against?.options.map((o) => o.name)).toEqual([
      'Your cards',
      'A no-fee 2% card',
    ])
    expect(v.against?.selected).toBe('cards')
    expect(v.tap).toMatchObject({
      kind: 'brand',
      options: [
        { id: 'rarely', name: 'Rarely' },
        { id: 'few', name: 'A few trips' },
        { id: 'often', name: 'Often' },
      ],
      selected: 'few',
    })
    expect(v.tap?.ask).toMatch(/^Fly Southwest/)
    expect(v.legend.map((x) => x.label)).toEqual([
      'Points every year',
      'Adds to your cards',
      'Checked bags',
    ])
  })

  test('each brand level and each comparison is a tap on the same basis, and moves the figure', () => {
    const basis = sure(
      cardFeeCheck({ id: PRIORITY, wallet: example, today }).basis,
    )
    const seen = new Set<number>()
    for (const level of ['rarely', 'few', 'often'] as const)
      for (const against of ['cards', 'baseline'] as const) {
        const v = feeCheckView({ basis, level, against })
        expect(v.tap?.selected).toBe(level)
        expect(v.against?.selected).toBe(against)
        seen.add(v.covered)
      }
    expect(seen.size).toBe(6)
  })

  test("the screen is the engine's view, with presentation fields added", () => {
    const basis = sure(
      cardFeeCheck({ id: RESERVE, wallet: example, today }).basis,
    )
    for (const level of ['rarely', 'few', 'often'] as const) {
      const v = feeCheckView({ basis, level })
      const {
        display,
        legend,
        earns,
        feeLegend,
        spoken,
        more,
        fewer,
        marks,
        ...rest
      } = v
      expect(display.basis).toContain('typical month')
      expect(rest).toEqual(engineView(basis, { level }))
      expect(legend.map((x) => dollars(x.value))).toEqual([
        ...v.parts.map((p) => p.value),
        ...(v.potential === null ? [] : [v.potential.value]),
      ])
      expect(earns).toEqual({
        label: 'Earns',
        value: wholeDollars(v.covered),
      })
      expect(feeLegend).toEqual({ label: 'Fee', value: '$650' })
      expect(spoken).toMatch(/^Earns \$[\d,]+, /)
      expect(spoken).toBe(
        [earns, ...legend, feeLegend]
          .map((x) => `${x.label} ${x.value}`)
          .join(', '),
      )
      expect(more).toBe(`and ${String(v.notCounted?.more.length ?? 0)} more`)
      expect(fewer).toBe('Show fewer')
      expect(marks?.tiles.map((t) => t.id)).toEqual(
        v.credits?.tiles.map((t) => t.id),
      )
    }
  })

  test('the basis comes back from the app as JSON and gives the same screens', () => {
    const basis = sure(
      cardFeeCheck({ id: PRIORITY, wallet: example, today }).basis,
    )
    const copy = JSON.parse(JSON.stringify(basis)) as FeeCheckBasis
    for (const level of ['rarely', 'few', 'often'] as const)
      expect(feeCheckView({ basis: copy, level })).toEqual(
        feeCheckView({ basis, level }),
      )
  })

  test('with no perks behind a tap there is no "and N more"', () => {
    const v = sure(
      cardFeeCheck({ id: 'capital-one-quicksilverone', today }).view,
    )
    expect(v.notCounted).toBeNull()
    expect(v.more).toBeNull()
  })
})

describe('credits', () => {
  test("a card not held tries its credits here: every one picked but a paid membership's, whose tile says what it needs", () => {
    const s = cardFeeCheck({ id: PRIORITY, today })
    const marks = sure(s.view?.marks)
    expect(marks.title).toBe("Credits you'd use")
    expect(marks.tiles).toEqual([
      {
        id: 'instacart',
        name: 'Instacart',
        worth: '$120/yr',
        answer: null,
        state: "Wouldn't use",
        note: 'Needs paid Instacart+',
      },
    ])
    const basis = sure(s.basis)
    const off = feeCheckView({ basis })
    const on = feeCheckView({ basis, picked: ['instacart'] })
    expect(off.display.warnings).toEqual([
      'Instacart credit excluded. Instacart+ costs extra after the trial.',
    ])
    expect(on.display.warnings).toEqual([
      'Assumes you use the selected credits.',
      'Instacart credit included. Instacart+ costs extra after the trial.',
    ])
    expect(on.covered - off.covered).toBe(120)
    expect(on.marks?.tiles[0]).toMatchObject({
      answer: 'used',
      state: 'Would use',
    })
  })

  test('a card not held with every credit picked shows them all used', () => {
    const v = sure(cardFeeCheck({ id: RESERVE, today }).view)
    expect(v.marks?.summary).toBe('All 3 · $560/yr')
    expect(v.marks?.tiles.every((t) => t.answer === 'used')).toBe(true)
  })

  test("a held card's credits are the page's, marked in the wallet: none here, and the ones not marked beside the bar", () => {
    const wallet = holding(example, GOLD)
    const s = cardFeeCheck({ id: GOLD, wallet, today })
    const v = sure(s.view)
    expect(v.marks).toBeNull()
    expect(v.credits?.title).toBe('Credits you use')
    expect(
      cardPage({ id: GOLD, wallet, today, feeWorth: false }).creditUse,
    ).not.toBeNull()
    expect(v.legend.at(-1)).toEqual({
      kind: 'potential',
      label: 'Credits not yet marked',
      value: '$424',
    })
    const marked = feeCheckView({
      basis: sure(s.basis),
      picked: ['uber-cash', 'dining'],
    })
    expect(marked.legend.find((x) => x.kind === 'credits')?.value).toBe('$240')
    expect(marked.potential?.value).toBe(184)
  })
})

describe('a held card', () => {
  test('held with other cards it opens on the no-fee 2% card, listed after "Your other cards"', () => {
    const v = sure(
      cardFeeCheck({ id: GOLD, wallet: holding(example, GOLD), today }).view,
    )
    expect(v.against?.options.map((o) => o.name)).toEqual([
      'Your other cards',
      'A no-fee 2% card',
    ])
    expect(v.against?.selected).toBe('baseline')
  })

  test('held alone it has no switch', () => {
    const v = sure(
      cardFeeCheck({
        id: GOLD,
        wallet: { version: 1, cards: [{ id: GOLD }] },
        today,
      }).view,
    )
    expect(v.against).toBeNull()
  })

  test('in a wallet with problems it counts as held alone', () => {
    const broken = {
      ...holding(example, GOLD),
      cards: [...holding(example, GOLD).cards, { id: 'no-such-card' }],
    }
    const s = cardFeeCheck({ id: GOLD, wallet: broken, today })
    expect(s.basis?.held).toBe(true)
    expect(s.view?.against).toBeNull()
  })

  test('one remembered "Compared with" pick opens every card on that side, held or not', () => {
    const held = sure(
      cardFeeCheck({ id: GOLD, wallet: holding(example, GOLD), today }).basis,
    )
    const notHeld = sure(
      cardFeeCheck({ id: PRIORITY, wallet: example, today }).basis,
    )
    const heldCards = feeCheckView({ basis: held, against: 'cards' })
    expect(heldCards.against?.selected).toBe('cards')
    expect(heldCards.resultNote).not.toBe('next to a no-fee 2% card')
    const notHeldBaseline = feeCheckView({
      basis: notHeld,
      against: 'baseline',
    })
    expect(notHeldBaseline.against?.selected).toBe('baseline')
    expect(notHeldBaseline.resultNote).toBe('next to a no-fee 2% card')
  })

  test('a remembered pick where the switch is not offered shows what the page shows without one', () => {
    for (const s of [
      cardFeeCheck({ id: PRIORITY, today }),
      cardFeeCheck({
        id: GOLD,
        wallet: { version: 1, cards: [{ id: GOLD }] },
        today,
      }),
    ]) {
      const basis = sure(s.basis)
      const opened = sure(s.view)
      for (const against of ['cards', 'baseline'] as const) {
        const v = feeCheckView({ basis, against })
        expect(v.against).toBeNull()
        expect(v.headline).toBe(opened.headline)
        expect(v.resultNote).toBe(opened.resultNote)
      }
    }
  })

  test('Venture not held, next to the example wallet: the cards already cover it, and its fee adds nothing', () => {
    const v = sure(cardFeeCheck({ id: VENTURE, wallet: example, today }).view)
    expect(v.zero).toEqual({
      line: 'Your cards already cover it',
      note: 'Its $95 fee adds nothing for you',
    })
    expect(v.headline).toBe('Your cards already cover it')
  })

  test('a held card with credits not yet marked says what they would make it, without the ask, and a card not held does not', () => {
    const held = sure(cardFeeCheck({ id: GOLD, wallet: example, today }).view)
    expect(held.result).toBe('$116 short')
    expect(held.display.scenario).toBe('$308 ahead if you use $424 in credits.')
    expect(held.ifMarkedLine).toBe(
      'Counting its $424 in credits, it would be $308 ahead.',
    )
    const notHeld = sure(
      cardFeeCheck({
        id: GOLD,
        wallet: {
          ...example,
          cards: example.cards.filter((h) => h.id !== GOLD),
        },
        today,
      }).view,
    )
    expect(notHeld.ifMarkedLine).toBeNull()
    expect(sure(cardFeeCheck({ id: GOLD, today }).view).ifMarkedLine).toBeNull()
    const marked = sure(
      cardFeeCheck({
        id: GOLD,
        wallet: holding(example, GOLD, {
          enrolled: ['dunkin', 'uber-cash', 'dining', 'resy'],
        }),
        today,
      }).view,
    )
    expect(marked.ifMarkedLine).toBeNull()
  })
})
