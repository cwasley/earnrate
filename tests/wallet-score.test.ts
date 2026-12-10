import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import {
  CARD_TO_ADD_LINE,
  NOT_A_CREDIT_SCORE,
  OUT_OF_100,
  rankLabel,
  rankOf,
  rankSpokenLabel,
  raiseRowText,
  scoreSentence,
  scoreShareTitle,
  scratchBest,
  toNextRankText,
  walletScore,
  type ScoreInput,
  type ScratchBest,
  type WalletScore,
} from '../src/engine/wallet-score.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import {
  answered,
  CHASE_TRIO,
  creditIds,
  exampleInput,
  GOLD_CSP_DC,
  HOTEL_FIVE,
  NO_FEE_FOUR,
  ORDINARY,
  plain,
  PREMIUM_TRIO,
  SCORE_TODAY,
  typical,
  withAdded,
} from './golden/score-wallets.ts'

let catalog: Catalog
let scratch: ScratchBest | null
let prime: ScratchBest | null
let wallets: { name: string; input: ScoreInput }[]

beforeAll(async () => {
  catalog = await loadCatalog()
  scratch = scratchBest(catalog, plain([]), SCORE_TODAY, typical(catalog))
  prime = scratchBest(
    catalog,
    plain([], ['amazon-prime']),
    SCORE_TODAY,
    typical(catalog),
  )
  wallets = [
    { name: 'Double Cash', input: plain(['citi-double-cash']) },
    { name: 'Apple Card', input: plain(['apple-card']) },
    { name: 'Platinum', input: plain(['amex-platinum']) },
    { name: 'Chase trio', input: plain(CHASE_TRIO) },
    { name: 'Gold + CSP + DC', input: plain(GOLD_CSP_DC) },
    { name: 'no-fee four', input: plain(NO_FEE_FOUR) },
    { name: 'premium trio', input: plain(PREMIUM_TRIO) },
    {
      name: 'co-brands',
      input: plain([
        'amex-delta-skymiles-gold',
        'chase-marriott-bonvoy-boundless',
        'chase-united-explorer',
      ]),
    },
    { name: 'example', input: await exampleInput(catalog) },
  ]
}, 60_000)

const scored = new Map<string, WalletScore>()
const ownScratch = new Map<string, ScratchBest | null>()

// The from-scratch best for the input's own point values.
function scratchFor(input: ScoreInput): ScratchBest | null {
  if (Object.keys(input.valuations).length === 0)
    return input.memberships.includes('amazon-prime') ? prime : scratch
  const key = JSON.stringify([input.memberships, input.valuations])
  if (!ownScratch.has(key))
    ownScratch.set(
      key,
      scratchBest(catalog, input, SCORE_TODAY, typical(catalog)),
    )
  return ownScratch.get(key) ?? null
}

function score(input: ScoreInput): WalletScore {
  const key = JSON.stringify(input)
  const hit = scored.get(key)
  if (hit) return hit
  const s = walletScore(catalog, input, SCORE_TODAY, typical(catalog), {
    scratch: scratchFor(input),
  })
  if (s === null) throw new Error('no score')
  scored.set(key, s)
  return s
}

const states = (input: ScoreInput) => ({
  unanswered: input,
  none: answered(catalog, input, 'none'),
  ordinary: answered(catalog, input, ORDINARY),
  all: answered(catalog, input, 'all'),
})

// The wallet with one to-do done, as the person would do it.
function done(input: ScoreInput, s: WalletScore, id: string): ScoreInput {
  const todo = s.todos.find((t) => t.id === id)
  if (!todo) throw new Error(id)
  return {
    ...input,
    cards: input.cards.map((c) =>
      c.id !== todo.cardId
        ? c
        : 'activated' in todo.done
          ? {
              ...c,
              activated: [...(c.activated ?? []), ...todo.done.activated],
            }
          : { ...c, picks: { ...todo.done.picks, ...c.picks } },
    ),
  }
}

describe('the score keeps its rules', () => {
  test('never below 0 or above 100, and its rank matches its band', () => {
    for (const w of wallets)
      for (const [state, input] of Object.entries(states(w.input))) {
        const s = score(input)
        expect(s.score, `${w.name} ${state}`).toBeGreaterThanOrEqual(0)
        expect(s.score, `${w.name} ${state}`).toBeLessThanOrEqual(100)
        expect(Number.isInteger(s.score)).toBe(true)
        expect(s.rank).toBe(rankOf(s.score))
      }
  }, 120_000)

  test('finishing any to-do never lowers it, and raises it by its points', () => {
    let checked = 0
    for (const w of wallets) {
      const input = answered(catalog, w.input, ORDINARY)
      const s = score(input)
      for (const todo of s.todos) {
        const after = score(done(input, s, todo.id))
        expect(after.score, `${w.name} ${todo.id}`).toBeGreaterThanOrEqual(
          s.score,
        )
        expect(after.score, `${w.name} ${todo.id}`).toBe(s.score + todo.points)
        expect(after.todos.map((t) => t.id)).not.toContain(todo.id)
        checked++
      }
    }
    expect(checked).toBeGreaterThanOrEqual(3)
  }, 120_000)

  test('adding the card to add raises it by exactly its points, own point values and milestones included', () => {
    const valued = (input: ScoreInput, valuations: Record<string, number>) => ({
      ...input,
      valuations,
    })
    const points = { UR: 2.05, MR: 2, TYP: 1.9, C1: 1.85 }
    const cases: { name: string; input: ScoreInput }[] = [
      ...wallets.flatMap((w) => [
        { name: w.name, input: w.input },
        { name: `${w.name} none`, input: answered(catalog, w.input, 'none') },
        {
          name: `${w.name} ordinary`,
          input: answered(catalog, w.input, ORDINARY),
        },
        {
          name: `${w.name} all, valued`,
          input: valued(answered(catalog, w.input, 'all'), points),
        },
      ]),
      {
        name: 'hotel five, all used',
        input: answered(catalog, plain(HOTEL_FIVE), 'all'),
      },
      {
        name: 'no-fee trio, TYP 1.9',
        input: valued(
          plain([
            'amex-blue-cash-everyday',
            'usbank-cash-plus',
            'wells-fargo-active-cash',
          ]),
          { TYP: 1.9 },
        ),
      },
    ]
    let checked = 0
    for (const c of cases) {
      const s = score(c.input)
      const row = s.raise.find((r) => r.kind === 'card')
      if (row?.kind !== 'card') continue
      expect(row.points, c.name).toBeGreaterThanOrEqual(0)
      const after = score(withAdded(c.input, row))
      expect(after.score, `${c.name} ${row.cardId}`).toBe(s.score + row.points)
      checked++
    }
    expect(checked).toBeGreaterThanOrEqual(20)
  }, 600_000)

  test('answering a credit either way never lowers it', () => {
    for (const w of wallets) {
      const s = states(w.input)
      const before = score(s.unanswered).score
      for (const state of ['none', 'ordinary', 'all'] as const)
        expect(
          score(s[state]).score,
          `${w.name} ${state}`,
        ).toBeGreaterThanOrEqual(before)
      // One credit at a time, too.
      for (const card of w.input.cards)
        for (const id of creditIds(catalog, card.id).slice(0, 1))
          for (const mark of ['used', 'skipped'] as const) {
            const one: ScoreInput = {
              ...w.input,
              cards: w.input.cards.map((c) =>
                c.id === card.id ? { ...c, [mark]: [id] } : c,
              ),
            }
            expect(
              score(one).score,
              `${w.name} ${card.id} ${id} ${mark}`,
            ).toBeGreaterThanOrEqual(before)
          }
    }
  }, 240_000)

  test('an unanswered credit is never counted', () => {
    for (const w of wallets) {
      const s = states(w.input)
      const a = score(s.unanswered)
      const b = score(s.none)
      expect(a.net, w.name).toBeCloseTo(b.net, 6)
      expect(a.score).toBe(b.score)
      expect(a.rows.credits.dollars).toBe(0)
      expect(a.creditsUnanswered).toBe(
        w.input.cards.reduce((n, c) => n + creditIds(catalog, c.id).length, 0),
      )
      expect(b.creditsUnanswered).toBe(0)
    }
  }, 120_000)

  test(`no card worth under $${String(CARD_TO_ADD_LINE)} a year is ever named`, () => {
    for (const w of wallets) {
      const s = score(answered(catalog, w.input, ORDINARY))
      for (const row of s.raise)
        if (row.kind === 'card')
          expect(Math.round(row.dollars)).toBeGreaterThanOrEqual(
            CARD_TO_ADD_LINE,
          )
      expect(s.cardPoints.length).toBeLessThanOrEqual(1)
      for (const c of s.cardPoints) {
        expect(Math.round(c.dollars)).toBeGreaterThanOrEqual(CARD_TO_ADD_LINE)
        expect(c.points).toBeGreaterThanOrEqual(0)
      }
      const row = s.raise.find((r) => r.kind === 'card')
      if (row?.kind === 'card')
        expect(s.cardPoints).toEqual([
          { cardId: row.cardId, points: row.points, dollars: row.dollars },
        ])
      for (const c of s.cardPoints)
        expect(s.rows.cards).toEqual({ cardId: c.cardId, points: c.points })
      if (s.rows.cards.cardId === null) {
        expect(s.rows.cards.points).toBe(0)
        expect(s.cardPoints).toEqual([])
      }
    }
  }, 120_000)

  test('the raise list: at most five, to-dos by points, then credits, then the card', () => {
    for (const w of wallets) {
      const s = score(w.input)
      expect(s.raise.length).toBeLessThanOrEqual(5)
      const kinds = s.raise.map((r) => r.kind)
      const order = { todo: 0, credits: 1, card: 2 }
      expect([...kinds].sort((a, b) => order[a] - order[b])).toEqual(kinds)
      const points = s.raise.flatMap((r) =>
        r.kind === 'todo' ? [r.points] : [],
      )
      expect([...points].sort((a, b) => b - a)).toEqual(points)
      for (const r of s.raise)
        if (r.kind === 'todo') expect(r.points).toBeGreaterThan(0)
      const card = s.raise.find((r) => r.kind === 'card')
      if (card?.kind === 'card') {
        expect(s.rows.cards.cardId).toBe(card.cardId)
        expect(card.points).toBeGreaterThanOrEqual(0)
      }
      if (s.rows.cards.cardId === null) expect(card).toBeUndefined()
      if (s.creditsUnanswered > 0)
        expect(s.raise.some((r) => r.kind === 'credits')).toBe(true)
    }
  }, 120_000)
})

describe('ranks', () => {
  test('match the bands at every edge', () => {
    const edges: [number, string][] = [
      [0, '1x'],
      [49, '1x'],
      [50, '2x'],
      [69, '2x'],
      [70, '3x'],
      [79, '3x'],
      [80, '4x'],
      [89, '4x'],
      [90, '5x'],
      [96, '5x'],
      [97, '10x'],
      [100, '10x'],
    ]
    for (const [n, rank] of edges) expect(rankOf(n), String(n)).toBe(rank)
  })

  test('say how far the next one is', () => {
    expect(toNextRankText({ next: { rank: '5x', points: 2 } })).toBe(
      '2 points to 5x',
    )
    expect(toNextRankText({ next: { rank: '2x', points: 1 } })).toBe(
      '1 point to 2x',
    )
    expect(toNextRankText({ next: null })).toBeNull()
  })

  test('are labeled as earnrate ranks, never as a rate', () => {
    expect(rankLabel('4x')).toBe('earnrate 4x')
    expect(rankSpokenLabel('4x')).toBe('earnrate rank 4x')
  })
})

describe('the score in words', () => {
  test('the sentence behind the number', () => {
    const gold = score(answered(catalog, plain(GOLD_CSP_DC), ORDINARY))
    expect(scoreSentence(gold)).toBe(
      "Your cards, as set up today, earn $644 a year after fees. With the best card added, they'd earn $729.",
    )
    const trio = score(answered(catalog, plain(CHASE_TRIO), ORDINARY))
    expect(scoreSentence(trio)).toBe(
      "Your cards, as set up today, earn $555 a year after fees. With your to-do done and the best card added, they'd earn $706.",
    )
    expect(scoreSentence(score(plain(['citi-double-cash'])))).toBe(
      "Your card, as set up today, earns $499 a year after fees. Swapped for the best two cards for this spending, from every card earnrate knows, it'd earn $698, counting no credits.",
    )
    expect(scoreSentence(score(plain(PREMIUM_TRIO)))).toBe(
      "Your cards, as set up today, cost $1,405 a year after fees. Swapped for the best two cards for this spending, from every card earnrate knows, they'd earn $698, counting no credits.",
    )
  })

  test('the second figure says what it adds: to-dos, the card, both or neither', () => {
    const base = {
      score: 90,
      cards: 2,
      net: 1768,
      netSetUp: 1768,
      yardstick: 1869,
      yardstickKind: 'add' as const,
      scratch: { cardIds: ['a', 'b'], net: 700 },
      scratchWithYours: false,
    }
    const rows = (todos: number, cardId: string | null) => ({
      setUp: { points: 0, todos },
      credits: { used: 0, skipped: 0, unanswered: 0, dollars: 0 },
      cards: { points: 0, cardId },
    })
    // The to-dos the raise-it list shows.
    const listed = (n: number): WalletScore['raise'] =>
      Array.from({ length: n }, (_, i) => ({
        kind: 'todo' as const,
        action: 'activate' as const,
        id: `activate:x:${String(i)}`,
        cardId: 'x',
        title: 'Activate X this quarter',
        due: null,
        points: 2,
        dollars: 30,
        done: { activated: [] },
      }))
    const second = (s: Parameters<typeof scoreSentence>[0]) =>
      scoreSentence(s).replace(/^.*?fees\. /, '')
    expect(
      second({ ...base, netSetUp: 1800, rows: rows(1, 'x'), raise: listed(1) }),
    ).toBe("With your to-do done and the best card added, they'd earn $1,869.")
    expect(
      second({ ...base, netSetUp: 1800, rows: rows(2, 'x'), raise: listed(2) }),
    ).toBe(
      "With your 2 to-dos done and the best card added, they'd earn $1,869.",
    )
    expect(second({ ...base, rows: rows(0, 'x'), raise: [] })).toBe(
      "With the best card added, they'd earn $1,869.",
    )
    expect(
      second({
        ...base,
        netSetUp: 1869,
        cards: 1,
        rows: rows(1, null),
        raise: listed(1),
      }),
    ).toBe("With your to-do done, it'd earn $1,869.")
    expect(
      second({ ...base, yardstick: 1768, rows: rows(0, null), raise: [] }),
    ).toBe('No card earnrate knows would add $25 a year to them.')
    expect(
      second({
        ...base,
        yardstickKind: 'scratch',
        scratch: { cardIds: ['a'], net: 1869 },
        rows: rows(0, null),
        raise: [],
      }),
    ).toBe(
      "Swapped for the best card for this spending, from every card earnrate knows, they'd earn $1,869, counting no credits.",
    )
  })

  test("it'd and they'd follow the person's cards, not the best cards", () => {
    const base = {
      score: 70,
      net: 1300,
      netSetUp: 1300,
      yardstick: 1869,
      yardstickKind: 'scratch' as const,
      rows: {
        setUp: { points: 0, todos: 0 },
        credits: { used: 0, skipped: 0, unanswered: 0, dollars: 0 },
        cards: { points: 0, cardId: null },
      },
      raise: [],
    }
    const pronoun = (cards: number, best: string[]) =>
      /(it'd|they'd) earn/.exec(
        scoreSentence({
          ...base,
          cards,
          scratch: { cardIds: best, net: 1869 },
          scratchWithYours: false,
        }),
      )?.[1]
    expect(pronoun(1, ['a'])).toBe("it'd")
    expect(pronoun(1, ['a', 'b'])).toBe("it'd")
    expect(pronoun(3, ['a'])).toBe("they'd")
    expect(pronoun(3, ['a', 'b'])).toBe("they'd")
  })

  test("a one-card wallet's own card with the card to add isn't the best two cards", () => {
    const s = {
      score: 70,
      cards: 1,
      net: 1300,
      netSetUp: 1300,
      yardstick: 1869,
      yardstickKind: 'scratch' as const,
      scratch: { cardIds: ['mine', 'x'], net: 1869 },
      scratchWithYours: true,
      rows: {
        setUp: { points: 0, todos: 0 },
        credits: { used: 0, skipped: 0, unanswered: 0, dollars: 0 },
        cards: { points: 0, cardId: null },
      },
      raise: [],
    }
    expect(scoreSentence(s)).toBe(
      "Your card, as set up today, earns $1,300 a year after fees. With the best card to add next to yours, they'd earn $1,869, counting no credits.",
    )
    expect(scoreSentence({ ...s, score: 100, net: 1869 })).toBe(
      "Your card, as set up today, earns $1,869 a year after fees. That's as much as it'd earn with the best card to add next to it.",
    )
    for (const w of wallets) {
      const real = score(w.input)
      const held = w.input.cards.map((c) => c.id)
      expect(real.scratchWithYours, w.name).toBe(
        held.length === 1 &&
          real.scratch.cardIds.length === 2 &&
          real.scratch.cardIds.some((id) => held.includes(id)),
      )
      if (!real.scratchWithYours)
        expect(scoreSentence(real), w.name).not.toContain('next to yours')
    }
  }, 240_000)

  test('the sentence names a to-do count only when the raise-it list shows every to-do', () => {
    const s = {
      score: 90,
      cards: 2,
      net: 1768,
      netSetUp: 1800,
      yardstick: 1869,
      yardstickKind: 'add' as const,
      scratch: { cardIds: ['a', 'b'], net: 700 },
      scratchWithYours: false,
      rows: {
        setUp: { points: 2, todos: 2 },
        credits: { used: 0, skipped: 0, unanswered: 0, dollars: 0 },
        cards: { points: 0, cardId: 'x' },
      },
    }
    const todo = {
      kind: 'todo' as const,
      action: 'activate' as const,
      id: 'activate:x:a',
      cardId: 'x',
      title: 'Activate X this quarter',
      due: null,
      points: 2,
      dollars: 30,
      done: { activated: [] },
    }
    const one = {
      ...s,
      rows: { ...s.rows, setUp: { points: 2, todos: 1 } },
    }
    expect(scoreSentence({ ...one, raise: [todo] })).toContain(
      'With your to-do done and the best card added',
    )
    expect(
      scoreSentence({ ...s, raise: [todo, { ...todo, id: 'activate:x:b' }] }),
    ).toContain('With your 2 to-dos done and the best card added')
    expect(scoreSentence({ ...s, raise: [todo] })).toContain(
      'With everything set up and the best card added',
    )
    expect(scoreSentence({ ...s, raise: [] })).toContain(
      'With everything set up and the best card added',
    )
    for (const w of wallets)
      for (const input of Object.values(states(w.input))) {
        const real = score(input)
        const shown = real.raise.filter((r) => r.kind === 'todo').length
        const said = scoreSentence(real)
        if (shown < real.rows.setUp.todos)
          expect(said, w.name).not.toMatch(/to-dos? done/)
        const n = /your (\d+) to-dos done/.exec(said)?.[1]
        if (n !== undefined) {
          expect(Number(n), w.name).toBe(shown)
          expect(Number(n), w.name).toBe(real.rows.setUp.todos)
        }
        if (/your to-do done/.test(said))
          expect([shown, real.rows.setUp.todos], w.name).toEqual([1, 1])
      }
  }, 240_000)

  test('the share picture and labels', () => {
    expect(scoreShareTitle(88)).toBe('My earnrate score: 88')
    expect(OUT_OF_100).toBe('out of 100')
    expect(NOT_A_CREDIT_SCORE).toMatch(/not a credit score/i)
  })

  test('raise rows carry their points', () => {
    const trio = score(answered(catalog, plain(CHASE_TRIO), ORDINARY))
    expect(trio.raise.map(raiseRowText)).toEqual([
      'Activate Freedom Flex this quarter · +3',
      'A card to add · +9',
    ])
    const four = score(plain(NO_FEE_FOUR))
    expect(raiseRowText(four.raise[0] ?? never())).toBe(
      'Pick your Cash+ categories · +10',
    )
    const gold = score(plain(GOLD_CSP_DC))
    expect(gold.raise.map(raiseRowText)).toContain('Answer 6 credits')
  })

  test('nothing carries a raw id, a minus sign or "undefined"', () => {
    const ids = new Set([
      ...catalog.cards.map((c) => c.id),
      ...catalog.cards.flatMap((c) => [
        ...c.credits.map((x) => x.id),
        ...c.rules.map((r) => r.id),
      ]),
      ...catalog.categories.map((c) => c.id),
    ])
    const hyphenated = [...ids].filter((id) => id.includes('-'))
    for (const w of wallets)
      for (const input of Object.values(states(w.input))) {
        const s = score(input)
        const words = [
          scoreSentence(s),
          rankLabel(s.rank),
          rankSpokenLabel(s.rank),
          toNextRankText(s) ?? '',
          scoreShareTitle(s.score),
          ...s.raise.map(raiseRowText),
          ...s.todos.map((t) => t.title),
        ]
        for (const t of words) {
          expect(t, w.name).not.toMatch(/[-−]\$|[−]|undefined|NaN/)
          expect(t).not.toMatch(/\$-/)
          for (const id of hyphenated)
            expect(t, `${w.name}: ${id}`).not.toContain(id)
        }
      }
  }, 240_000)
})

function never(): never {
  throw new Error('missing')
}
