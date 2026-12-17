import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { beforeAll, describe, expect, test } from 'vitest'
import {
  editCard,
  scoreScratch,
  useCatalog,
  walletHome,
  walletScore,
  type WalletScoreScreen,
} from '../ios/engine/entry.ts'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import { typicalSpendLines } from '../src/engine/simulate.ts'
import {
  CARD_TO_ADD_LINE,
  RAISE_ROWS,
  walletScore as engineScore,
  walletScoreInput,
} from '../src/engine/wallet-score.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import {
  CHASE_TRIO,
  creditIds,
  HOTEL_FIVE,
  ORDINARY,
  SCORE_TODAY,
} from './golden/score-wallets.ts'
import { EXAMPLE_WALLET, ROOT } from './helpers.ts'

const today = SCORE_TODAY
const CARD_LINE = `A card to add counts once it adds $${String(CARD_TO_ADD_LINE)} a year or more`
const TIMEOUT = 120_000

type Wallet = { cards: { id: string }[] } & Record<string, unknown>

let catalog: Catalog
let example: Wallet

beforeAll(async () => {
  catalog = await loadCatalog()
  useCatalog(catalog)
  example = JSON.parse(
    JSON.stringify(await loadWallet(EXAMPLE_WALLET)),
  ) as Wallet
}, TIMEOUT)

const walletWith = (ids: string[]): Wallet => ({
  cards: ids.map((id) => ({ id })),
})

// Each credit answered as the person would: None, then a tap on each used.
function answered(
  wallet: Wallet,
  used: Record<string, string[]> = ORDINARY,
): Wallet {
  let w = wallet
  const edit = (id: string, e: Parameters<typeof editCard>[0]['edit']) => {
    const r = editCard({ wallet: w, id, edit: e, today })
    if (!r.ok) throw new Error(r.error)
    w = r.wallet as Wallet
  }
  for (const { id } of wallet.cards) {
    edit(id, { credits: 'none' })
    for (const credit of used[id] ?? [])
      edit(id, { credit: { tap: credit, before: 'skipped' } })
  }
  return w
}

// The slow half, worked out once per memberships and point values.
const scratches = new Map<string, unknown>()
function score(wallet: Wallet | undefined): WalletScoreScreen {
  const key = JSON.stringify([wallet?.memberships, wallet?.valuations])
  if (!scratches.has(key)) scratches.set(key, scoreScratch({ wallet, today }))
  return walletScore({ wallet, today, scratch: scratches.get(key) })
}

function platinumUnused(): Wallet {
  const r = editCard({
    wallet: walletWith(['amex-platinum']),
    id: 'amex-platinum',
    edit: { credits: 'rest' },
    today,
  })
  if (!r.ok) throw new Error(r.error)
  return r.wallet as Wallet
}

function ready(s: WalletScoreScreen) {
  if (s === null) throw new Error('no score')
  return s
}

describe("the iPhone app's earnrate score", () => {
  test('no cards, no score', () => {
    expect(score(undefined)).toBeNull()
    expect(score(walletWith([]))).toBeNull()
    expect(walletHome({ wallet: walletWith([]), today }).score).toBeNull()
  })

  test(
    'the nine-card example with its credits answered is ready',
    () => {
      const s = ready(score(answered(example)))
      expect(s.credits).toBeNull()
      expect(s.dataChanged).toBe('Card terms changed since your last score.')
      expect(s.score).toBeTypeOf('number')
      expect(s.rank.id).toBeDefined()
      expect(s.label).toBe(`earnrate score ${String(s.score)} out of 100`)
      expect(s.share.url).toBe('https://earnrate.dev/rate')
      expect(s.share.cards.map((c) => c.cardId)).toEqual(
        example.cards.map((c) => c.id),
      )
    },
    TIMEOUT,
  )

  test(
    'a Platinum with unanswered credits scores them as not used, and leads with answering them',
    () => {
      const wallet = walletWith(['amex-platinum'])
      const s = ready(score(wallet))
      const unanswered = s.credits?.unanswered ?? 0
      expect(unanswered).toBeGreaterThan(0)
      expect(s.credits?.cardIds).toEqual(['amex-platinum'])
      expect(s.rank.id).toBeDefined()
      expect(s.sentence).not.toBe('')
      expect(s.rows.credits.value).toBe(`${String(unanswered)} to answer`)
      expect(s.raise.rows[0]).toMatchObject({
        kind: 'credits',
        title: `Answer ${String(unanswered)} credits`,
        detail: "They don't count until you do",
        points: null,
      })
      expect(s.raise.rows.slice(1).every((r) => r.detail === '')).toBe(true)
      expect(s.share.url).toBe('https://earnrate.dev/rate')
      expect(walletHome({ wallet, today }).score).toEqual({
        open: 'See your earnrate score',
      })
      const notUsed = ready(score(answered(wallet, {})))
      expect(notUsed.credits).toBeNull()
      expect(notUsed.score).toBe(s.score)
      expect(ready(score(answered(wallet))).credits).toBeNull()
    },
    TIMEOUT,
  )

  test(
    "the credits step's button marks the rest not used and keeps what was tapped",
    () => {
      const wallet = walletWith(['citi-double-cash', 'amex-gold'])
      const credits = ready(score(wallet)).credits
      if (!credits) throw new Error('no credits to answer')
      expect(credits.cardIds).toEqual(['amex-gold'])
      expect(credits.lead).toMatch(/^Tap the credits you use\./)
      let w = wallet
      const edit = (id: string, e: Parameters<typeof editCard>[0]['edit']) => {
        const r = editCard({ wallet: w, id, edit: e, today })
        if (!r.ok) throw new Error(r.error)
        w = r.wallet as Wallet
      }
      const used = ORDINARY['amex-gold']?.[0]
      if (!used) throw new Error('no ordinary Gold credit')
      edit('amex-gold', { credit: { tap: used, before: null } })
      for (const { id } of wallet.cards) edit(id, { credits: 'rest' })
      const after = ready(score(w))
      expect(after.credits).toBeNull()
      expect(after.rows.credits.value).toBe(
        `1 of ${String(credits.unanswered)} used`,
      )
      const again = w
      edit('amex-gold', { credits: 'rest' })
      expect(w).toEqual(again)
    },
    TIMEOUT,
  )

  test('a card that left the wallet is refused without its id', () => {
    const r = editCard({
      wallet: walletWith(['citi-double-cash']),
      id: 'amex-gold',
      edit: { credits: 'rest' },
      today,
    })
    expect(r).toEqual({
      ok: false,
      error: "That card isn't in your wallet anymore.",
    })
  })

  test(
    'nothing in raise says close, and no card under the line is offered',
    () => {
      for (const ids of [
        ['citi-double-cash'],
        ['amex-gold'],
        CHASE_TRIO,
        example.cards.map((c) => c.id),
      ]) {
        const wallet = answered(ids.length > 3 ? example : walletWith(ids))
        const s = ready(score(wallet))
        for (const row of s.raise.rows)
          expect(`${row.title} ${row.label}`).not.toMatch(/close/i)
        const engine = engineScore(
          catalog,
          walletScoreInput(catalog, WalletSchema.parse(wallet), today),
          today,
          { lines: typicalSpendLines(catalog), typical: true },
        )
        const gains = new Map(
          engine?.cardPoints.map((p) => [p.cardId, p.dollars]) ?? [],
        )
        const offered = [
          ...s.cardPoints.map((p) => p.cardId),
          ...s.raise.rows
            .filter((r) => r.kind === 'card')
            .map((r) => r.id.replace(/^card:/, '')),
        ]
        for (const id of offered)
          expect(Math.round(gains.get(id) ?? 0)).toBeGreaterThanOrEqual(
            CARD_TO_ADD_LINE,
          )
        for (const p of s.cardPoints) {
          expect(p.points).toMatch(/^\+[1-9]\d*$/)
          expect(p.label).toBe(
            `Adds ${p.points.slice(1)} to your earnrate score`,
          )
        }
      }
    },
    TIMEOUT,
  )

  test(
    'cardPoints holds at most the one card the raise-it list names, with its points',
    () => {
      for (const wallet of [
        walletWith(['citi-double-cash']),
        answered(walletWith(CHASE_TRIO)),
        answered(example),
        answered(walletWith(['amex-gold', 'chase-sapphire-reserve'])),
      ]) {
        const s = ready(score(wallet))
        expect(s.cardPoints.length).toBeLessThanOrEqual(1)
        const card = s.raise.rows.find((r) => r.kind === 'card')
        if (card?.points == null) expect(s.cardPoints).toEqual([])
        else
          expect(s.cardPoints).toEqual([
            {
              cardId: card.id.replace(/^card:/, ''),
              points: card.points,
              label: `Adds ${card.points.slice(1)} to your earnrate score`,
            },
          ])
      }
      const one = ready(score(walletWith(['citi-double-cash'])))
      expect(one.cardPoints).toEqual([
        {
          cardId: 'amex-blue-cash-preferred',
          points: '+16',
          label: 'Adds 16 to your earnrate score',
        },
      ])
    },
    TIMEOUT,
  )

  test(
    'finishing a to-do raises the score by its points',
    () => {
      const wallet = answered(walletWith(CHASE_TRIO))
      const s = ready(score(wallet))
      const row = s.raise.rows.find((r) => r.id.startsWith('activate:'))
      if (!row) throw new Error('no activation to-do')
      expect(row.opens).toEqual({
        kind: 'settings',
        cardId: 'chase-freedom-flex',
        focus: 'activations',
      })
      let after = wallet
      for (const rule of row.id.split(':')[2]?.split(',') ?? []) {
        const r = editCard({
          wallet: after,
          id: 'chase-freedom-flex',
          edit: { activate: { rule, on: true } },
          today,
        })
        if (!r.ok) throw new Error(r.error)
        after = r.wallet as Wallet
      }
      const done = ready(score(after))
      const points = Number(row.points)
      expect(done.score).toBeGreaterThanOrEqual(s.score + points - 1)
      expect(done.score).toBeLessThanOrEqual(s.score + points + 1)
      expect(done.raise.rows.map((r) => r.id)).not.toContain(row.id)
    },
    TIMEOUT,
  )

  test(
    "this quarter's to-dos carry a tag with their last day, the rest none",
    () => {
      const flex = ready(score(walletWith(['chase-freedom-flex'])))
      const activate = flex.raise.rows.find((r) => r.id.startsWith('activate:'))
      expect(activate?.tag).toBe('This quarter · by Dec 14')
      expect(activate?.title).toMatch(/^Activate (Chase )?Freedom Flex$/)
      expect(activate?.label).toMatch(
        /^Activate (Chase )?Freedom Flex this quarter, by Dec 14, \d+ points?$/,
      )
      const cash = ready(score(walletWith(['usbank-cash-plus'])))
      const pick = cash.raise.rows.find((r) => r.id.startsWith('pick:'))
      expect(pick?.tag).toBe('This quarter · by Dec 31')
      expect(pick?.title).toMatch(
        /^Pick your (U\.S\. Bank )?Cash\+ categories$/,
      )
      expect(pick?.label).toMatch(
        /^Pick your (U\.S\. Bank )?Cash\+ categories this quarter, by Dec 31, \d+ points?$/,
      )
      for (const row of [activate, pick]) {
        expect(row?.label.match(/quarter/gi)).toHaveLength(1)
        expect(
          [row?.title, row?.tag].join(' ').match(/quarter/gi),
        ).toHaveLength(1)
      }
      for (const s of [flex, cash, ready(score(answered(example)))])
        for (const row of s.raise.rows)
          if (row.kind !== 'todo') expect(row.tag).toBeNull()
    },
    TIMEOUT,
  )

  test(
    'the rows say nothing the raise-it rows already show',
    () => {
      for (const wallet of [
        answered(example),
        answered(walletWith(CHASE_TRIO)),
        walletWith(['citi-double-cash']),
      ]) {
        const s = ready(score(wallet))
        for (const row of Object.values(s.rows))
          expect(`${row.value} ${row.detail}`).not.toMatch(/point|\+\d/)
        expect(s.rows.setUp.value).toMatch(/^(All set|1 to-do|\d+ to-dos)$/)
        const todos = s.raise.rows.filter((r) => r.kind === 'todo')
        expect(s.rows.setUp.value).toBe(
          todos.length === 0
            ? 'All set'
            : `${String(todos.length)} to-do${todos.length === 1 ? '' : 's'}`,
        )
        expect(s.rows.setUp.detail).toBe('')
        expect(s.rows.setUp.opens).toEqual(
          todos.length === 0 ? null : { kind: 'todo' },
        )
        expect(s.rows.credits.opens).toEqual(
          s.rows.credits.value === 'None on your cards'
            ? null
            : { kind: 'credits' },
        )
        for (const r of todos)
          if (r.points === null) expect(r.label).toBe(r.title)
        if (s.raise.rows.some((r) => r.kind === 'card'))
          expect(s.rows.cards.value).toBe('One worth adding')
        const card = s.raise.rows.find((r) => r.kind === 'card')
        if (card) {
          expect(card.title).toMatch(/^A card to add · \S/)
          expect(card.opens).toEqual({
            kind: 'card',
            cardId: card.id.replace(/^card:/, ''),
          })
          expect(s.rows.cards.opens).toEqual(card.opens)
          expect(card.title).toBe(`A card to add · ${s.rows.cards.detail}`)
        }
        if (s.rows.cards.value === 'None to add') {
          expect(s.rows.cards.detail).toBe('')
          expect(s.rows.cards.opens).toEqual({ kind: 'next' })
        }
      }
    },
    TIMEOUT,
  )

  test(
    "how it's worked out adds to the sentence: the division, what 100 means, and the card line only when a card to add sets 100",
    () => {
      const seen = new Set<string>()
      for (const wallet of [
        walletWith(['citi-double-cash']),
        answered(example),
        answered(walletWith(['amex-gold', 'chase-sapphire-reserve'])),
      ]) {
        const s = ready(score(wallet))
        expect(s.how.title).toBe('How this is worked out')
        const lines = s.how.lines
        expect(lines.length).toBeLessThanOrEqual(4)
        const first = lines[0]?.replace(/\u00a0/g, ' ')
        expect(first).toMatch(/^\$[\d,]+ ÷ \$[\d,]+ = \d+ out of 100$/)
        expect(first).toContain(`= ${String(s.score)} out of 100`)
        expect(lines[0]).toMatch(/=\u00a0\d+\u00a0out\u00a0of\u00a0100$/)
        for (const line of lines) {
          expect(s.sentence).not.toContain(line)
          expect(line).not.toMatch(/after fees|of every/)
        }
        const card = lines[1]?.endsWith('the best card added') === true
        expect(lines.includes(CARD_LINE)).toBe(card)
        const credits =
          s.rows.credits.value === 'None on your cards'
            ? []
            : !/^[1-9]/.test(s.rows.credits.value)
              ? ['No credits count, since none are marked used']
              : lines[1]?.startsWith('100 means your') === true
                ? ["Both figures count only the credits you've marked used"]
                : [
                    `Your ${s.share.cards.length === 1 ? 'card counts' : 'cards count'} only the credits you've marked used`,
                  ]
        expect(lines.slice(card ? 3 : 2)).toEqual(credits)
        if (lines[1]?.startsWith('100 means the best') === true)
          expect(lines[1]).toMatch(/, counted without any credits$/)
        seen.add(card ? 'add' : 'scratch')
      }
      expect([...seen].sort()).toEqual(['add', 'scratch'])
    },
    TIMEOUT,
  )

  test(
    'a fee card whose credits are all not used scores 0 and says why',
    () => {
      const s = ready(score(platinumUnused()))
      expect(s.score).toBe(0)
      expect(s.sentence).toMatch(
        /^Your card, as set up today, costs \$[\d,]+ a year after fees\./,
      )
      expect(s.how.lines[0]).toBe(
        'Your card earns less than its fee, so it scores 0',
      )
      expect(s.how.lines[1]).toMatch(
        /^100 means the best (two cards|card) for this spending, counted without any credits$/,
      )
      expect(s.how.lines[2]).toBe(
        'No credits count, since none are marked used',
      )
    },
    TIMEOUT,
  )

  test(
    "the JSON has exactly the fields of the Swift contract's samples",
    async () => {
      const source = await readFile(
        path.join(ROOT, 'ios/earnrate/earnrate/ScoreModels.swift'),
        'utf8',
      )
      const samples = new Map(
        [
          ...source.matchAll(
            /static let (\w+JSON) = #"""\n([\s\S]*?)\n\s*"""#/g,
          ),
        ].map((m) => [m[1], JSON.parse(m[2] ?? '') as unknown]),
      )
      // Every object's keys match the sample's at the same place; a list is
      // checked against the sample's entry of the same kind (else its
      // first), null against anything.
      const kindOf = (v: unknown) =>
        typeof v === 'object' && v !== null && 'kind' in v ? v.kind : undefined
      const mismatches = (
        value: unknown,
        like: unknown,
        at: string,
      ): string[] => {
        if (value === null || like === null) return []
        if (Array.isArray(value))
          return Array.isArray(like) && like.length > 0
            ? value.flatMap((v, i) =>
                mismatches(
                  v,
                  like.find(
                    (l) => kindOf(v) !== undefined && kindOf(l) === kindOf(v),
                  ) ?? like[0],
                  `${at}[${String(i)}]`,
                ),
              )
            : []
        if (typeof value !== 'object')
          return typeof value === typeof like ? [] : [`${at}: ${typeof value}`]
        if (typeof like !== 'object' || Array.isArray(like)) return [at]
        const a = Object.keys(value).sort()
        const b = Object.keys(like).sort()
        const opens = 'kind' in like && !('label' in like)
        if (!opens && a.join() !== b.join()) return [`${at}: ${a.join()}`]
        return a.flatMap((k) =>
          mismatches(
            (value as Record<string, unknown>)[k],
            (like as Record<string, unknown>)[k],
            `${at}.${k}`,
          ),
        )
      }
      for (const wallet of [
        answered(example),
        walletWith(['amex-platinum']),
        answered(walletWith(CHASE_TRIO)),
      ]) {
        const s = ready(score(wallet))
        const like = samples.get(
          s.credits === null ? 'sampleJSON' : 'creditsSampleJSON',
        )
        expect(like).toBeDefined()
        expect(mismatches(s, like, 'score')).toEqual([])
      }
    },
    TIMEOUT,
  )

  describe("the credits step's rest", () => {
    const rest = (wallet: Wallet, id: string) => {
      const r = editCard({ wallet, id, edit: { credits: 'rest' }, today })
      if (!r.ok) throw new Error(r.error)
      return r.wallet as Wallet
    }

    test('leaves a card with no credits as it was', () => {
      const wallet = walletWith(['citi-double-cash'])
      expect(rest(wallet, 'citi-double-cash')).toEqual(
        WalletSchema.parse(wallet),
      )
    })

    test(
      'marks a free night not used',
      () => {
        const wallet = walletWith(['chase-marriott-bonvoy-boundless'])
        const before = ready(score(wallet))
        expect(before.credits).not.toBeNull()
        const after = ready(
          score(rest(wallet, 'chase-marriott-bonvoy-boundless')),
        )
        expect(after.credits).toBeNull()
        expect(after.rows.credits.value).toBe(
          `0 of ${String(before.credits?.unanswered)} used`,
        )
      },
      TIMEOUT,
    )

    test(
      'keeps a credit that has already paid out as used',
      () => {
        const used = editCard({
          wallet: walletWith(['amex-gold']),
          id: 'amex-gold',
          edit: { creditUsed: { id: 'uber-cash', dollars: 10 } },
          today,
        })
        if (!used.ok) throw new Error(used.error)
        const wallet = used.wallet as Wallet
        const before = ready(score(wallet))
        const after = ready(score(rest(wallet, 'amex-gold')))
        expect(after.credits).toBeNull()
        expect(after.rows.credits.value).toBe(
          `1 of ${String((before.credits?.unanswered ?? 0) + 1)} used`,
        )
      },
      TIMEOUT,
    )
  })

  test(
    "the raise-it list shows the engine's raise rows, as /rate does, and the Set up row counts every to-do",
    async () => {
      const copies = await loadCatalog()
      const ids: string[] = []
      for (const id of [
        'chase-freedom-flex',
        'discover-it-cash-back',
        'usbank-cash-plus',
        'bank-of-america-customized-cash-rewards',
      ]) {
        const card = copies.cards.find((k) => k.id === id)
        if (!card) throw new Error(`no card ${id}`)
        ids.push(id)
        for (const n of ['two', 'three']) {
          const copy = structuredClone(card)
          copy.id = `${id}-${n}`
          copies.cards.push(copy)
          ids.push(copy.id)
        }
      }
      useCatalog(copies)
      try {
        const wallet = answered(walletWith(ids))
        const s = ready(walletScore({ wallet, today }))
        const engine = engineScore(
          copies,
          walletScoreInput(copies, WalletSchema.parse(wallet), today),
          today,
          { lines: typicalSpendLines(copies), typical: true },
          { cardName: (id) => id },
        )
        if (engine === null) throw new Error('no engine score')
        const todos = s.raise.rows.filter((r) => r.kind === 'todo')
        expect(todos.map((r) => r.id)).toEqual(
          engine.raise.filter((r) => r.kind === 'todo').map((r) => r.id),
        )
        expect(s.raise.rows.length).toBeLessThanOrEqual(RAISE_ROWS)
        expect(engine.todos.length).toBeGreaterThan(todos.length)
        expect(s.rows.setUp.value).toBe(`${String(engine.todos.length)} to-dos`)
        expect(s.rows.setUp.detail).toBe('')
        expect(s.sentence).not.toMatch(/to-dos? done/)
        expect(s.sentence).toMatch(/^.*? With everything set up[ ,]/)
        expect(s.how.lines.join('\n')).not.toMatch(/to-dos? done/)
        expect(s.how.lines.join('\n')).toContain('with everything set up')
      } finally {
        useCatalog(catalog)
      }
    },
    TIMEOUT,
  )

  test(
    'the Cards row says One worth adding, and only the card it names carries points',
    () => {
      const s = ready(
        score(
          answered(
            walletWith([
              'amex-gold',
              'chase-freedom-flex',
              'bank-of-america-customized-cash-rewards',
            ]),
          ),
        ),
      )
      expect(s.rows.cards.value).toBe('One worth adding')
      const cards = s.raise.rows.filter((r) => r.kind === 'card')
      expect(cards).toHaveLength(1)
      expect(s.cardPoints).toEqual([
        {
          cardId: cards[0]?.id.replace(/^card:/, ''),
          points: cards[0]?.points,
          label: `Adds ${String(cards[0]?.points?.slice(1))} to your earnrate score`,
        },
      ])
    },
    TIMEOUT,
  )

  test(
    'a card that would lower the score stays out of the raise-it list, and the Cards row still says One worth adding',
    () => {
      const used = Object.fromEntries(
        HOTEL_FIVE.map((id) => [id, creditIds(catalog, id)]),
      )
      // Without Credit One Wander, which adds under a point to this wallet,
      // so the best card left is one that would lower it.
      useCatalog({
        ...catalog,
        cards: catalog.cards.filter((c) => c.id !== 'credit-one-wander-amex'),
      })
      try {
        const wallet = answered(walletWith(HOTEL_FIVE), used)
        const s = ready(
          walletScore({
            wallet,
            today,
            scratch: scoreScratch({ wallet, today }),
          }),
        )
        expect(s.score).toBe(96)
        expect(s.rows.cards.value).toBe('One worth adding')
        expect(s.raise.rows.some((r) => r.kind === 'card')).toBe(false)
        expect(s.cardPoints).toEqual([])
      } finally {
        useCatalog(catalog)
      }
    },
    TIMEOUT,
  )

  test(
    'a card that adds under a point is named with no points chip',
    () => {
      const used = Object.fromEntries(
        HOTEL_FIVE.map((id) => [id, creditIds(catalog, id)]),
      )
      const s = ready(score(answered(walletWith(HOTEL_FIVE), used)))
      expect(s.score).toBe(96)
      const card = s.raise.rows.find((r) => r.kind === 'card')
      expect(card).toMatchObject({
        id: 'card:credit-one-wander-amex',
        points: null,
      })
      expect(s.cardPoints).toEqual([])
    },
    TIMEOUT,
  )

  test(
    'a Platinum alone, no credits used, still names a card to add, with no points chip',
    () => {
      const s = ready(score(platinumUnused()))
      expect(s.score).toBe(0)
      expect(s.rows.cards.value).toBe('One worth adding')
      const card = s.raise.rows.find((r) => r.kind === 'card')
      expect(card).toMatchObject({
        id: 'card:amex-blue-cash-preferred',
        points: null,
        label: 'A card to add, Amex Blue Cash Preferred',
      })
      expect(s.cardPoints).toEqual([])
    },
    TIMEOUT,
  )

  test(
    "each rank's moving-up line is one plain sentence that doesn't repeat its title",
    () => {
      const { ranks } = ready(score(walletWith(CHASE_TRIO)))
      expect(ranks.map((r) => r.moveUp.text)).toEqual([
        'Your cards earn under half of what they could for your spending.',
        'Your cards earn half or more of what they could for your spending.',
        'Your cards earn 70% or more of what they could for your spending.',
        'Your cards earn 80% or more of what they could for your spending.',
        'Your cards earn 90% or more of what they could for your spending.',
        'Your cards earn about all they could for your spending.',
      ])
      const one = ready(score(walletWith(['citi-double-cash']))).ranks
      expect(one.map((r) => r.moveUp.text)).toEqual([
        'Your card earns under half of what it could for your spending.',
        'Your card earns half or more of what it could for your spending.',
        'Your card earns 70% or more of what it could for your spending.',
        'Your card earns 80% or more of what it could for your spending.',
        'Your card earns 90% or more of what it could for your spending.',
        'Your card earns about all it could for your spending.',
      ])
      for (const r of [...ranks, ...one]) {
        expect(r.moveUp.text.match(/[.!?]/g)).toHaveLength(1)
        expect(r.moveUp.text).not.toMatch(/\bnow\b|rank|earnrate|\dx\b/)
      }
    },
    TIMEOUT,
  )

  test(
    'a wallet that nets below zero shows no minus sign anywhere',
    () => {
      const s = ready(score(platinumUnused()))
      const text = JSON.stringify(s)
      expect(text).not.toContain('\u2212')
      expect(text).not.toMatch(/(?<![\w-])-\$?\d/)
    },
    TIMEOUT,
  )
})
