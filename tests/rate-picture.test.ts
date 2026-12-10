import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import type { Spending } from '../src/engine/renewal.ts'
import {
  resolveSpendLines,
  spendLineFor,
  typicalSpendLines,
} from '../src/engine/simulate.ts'
import { wholeDollars } from '../src/engine/text.ts'
import {
  bestNote,
  breakdownText,
  cardShares,
  feeCardCreditsShort,
  feeCardLead,
  feeCardShort,
  flatNote,
  gapText,
  nextText,
  reportBest,
  reportFeeCards,
  reportGaps,
  reportNext,
  reportNotes,
  reportStart,
  type ReportInput,
} from '../src/engine/wallet-report.ts'
import {
  activationsText,
  amountText,
  comparisonRows,
  countedNote,
  perYear,
  rateHeadline,
  rateNotes,
  ratePictureText,
  upToRoom,
  upToText,
  type RatePicture,
} from '../site/rate/picture-text.ts'
import {
  countedText,
  feeFigure,
  otherCardsEarn,
  shareFigures,
} from '../site/rate/fee-figures.ts'
import { TODAY } from './golden/fixtures.ts'

const catalog = await loadCatalog()
const name = (id: string) => catalog.cards.find((c) => c.id === id)?.name ?? id

const typical: Spending = { lines: typicalSpendLines(catalog), typical: true }
const own: Spending = {
  lines: resolveSpendLines(catalog, [
    spendLineFor(catalog, 'Groceries', 615),
    spendLineFor(catalog, 'Dining', 335),
    spendLineFor(catalog, 'Amazon', 145),
  ]),
  typical: false,
}

const input = (): ReportInput => ({
  cards: [
    { id: 'amex-platinum', picks: {} },
    { id: 'amex-gold', picks: {} },
    { id: 'chase-freedom-flex', picks: {} },
  ],
  memberships: [],
  valuations: { 'amex-mr': 1.7 },
})

// Every credit answered: each card's first one used, the rest not.
function answered(spending: Spending): ReportInput {
  const given = input()
  const open = reportStart(catalog, given, TODAY, spending)
  return {
    ...given,
    cards: given.cards.map((c) => {
      const [first, ...rest] =
        open.creditChoices
          .find((x) => x.cardId === c.id)
          ?.choices.map((x) => x.id) ?? []
      return first === undefined ? c : { ...c, used: [first], skipped: rest }
    }),
  }
}

function picture(given: ReportInput, spending: Spending) {
  const start = reportStart(catalog, given, TODAY, spending)
  const best = reportBest(catalog, given, TODAY, spending)
  const text = ratePictureText(start, best, name, TODAY)
  if (!text) throw new Error('no picture')
  return { start, best, text }
}

const everyWord = (t: RatePicture) =>
  [
    t.title,
    t.subtitle,
    ...t.cards.map((c) => c.name),
    t.figure,
    t.per,
    t.upTo ?? '',
    ...t.rows.flatMap((r) => [r.label, r.amount]),
    ...t.notes,
    t.link,
    t.score?.title ?? '',
    t.score?.rank ?? '',
    t.score?.note ?? '',
  ].join('\n')

describe("the report's picture", () => {
  test('with credits unanswered and the figure below zero, leads with what every credit used would make', () => {
    const { start, best, text } = picture(input(), typical)
    expect(start.range).not.toBeNull()
    expect(start.net).toBeLessThan(0)
    const high = wholeDollars(start.range?.high ?? NaN)
    expect(text.figure).toBe(`Up to ${high}`)
    expect(text.per).toBe(
      'a\u00a0year if I use every\u00a0credit, after\u00a0fees',
    )
    expect(text.upTo).toBeNull()
    expect(upToText(start)).toBe(`Up to +${high} if you use every\u00a0credit`)
    expect(upToText(start, 'neutral')).toMatch(/if every credit is\u00a0used$/)
    const page = comparisonRows(start, best, name)
    expect(text.rows.map((r) => r.amount)).toEqual(
      page.map((r) => amountText(r.value ?? NaN)),
    )
    expect(text.rows[0]?.label).toBe('My cards before credits')
    expect(page[0]?.label).toBe('Your cards before credits')
    expect(text.notes.at(-1)).toBe(
      'On typical U.S. spending. Credits count only once marked used.',
    )
  })

  test('once a credit is answered, the "Up to" figure says it counts the rest of the credits', () => {
    const given = input()
    const [card] = reportStart(catalog, given, TODAY, typical).creditChoices
    const skipped = card?.choices[0]?.id ?? ''
    const start = reportStart(
      catalog,
      {
        ...given,
        cards: given.cards.map((c) =>
          c.id === card?.cardId ? { ...c, skipped: [skipped] } : c,
        ),
      },
      TODAY,
      typical,
    )
    expect(start.range).not.toBeNull()
    expect(upToText(start)).toMatch(
      /^Up to \+?\$[\d,]+ if you use the rest of your\u00a0credits$/,
    )
    expect(upToText(start, 'I')).toMatch(
      /if I use the rest of my\u00a0credits$/,
    )
    expect(upToText(start, 'neutral')).toMatch(
      /if the rest of the credits are\u00a0used$/,
    )
    for (const voice of ['you', 'I', 'neutral'] as const)
      expect(upToRoom(voice).replace(/^Up to \+\$8,888/, '')).toBe(
        (upToText(start, voice) ?? '').replace(/^Up to \+?\$[\d,]+/, ''),
      )
    const headline = rateHeadline(start)
    expect(headline.kind).toBe('credits')
    expect(headline.per).toBe(
      ' a\u00a0year if you use the rest of your\u00a0credits, after\u00a0fees',
    )
  })

  test('with every credit answered, shows the one number the page shows', () => {
    const { start, best, text } = picture(answered(own), own)
    expect(start.range).toBeNull()
    expect(comparisonRows(start, best, name)[0]?.label).toBe('Your cards')
    expect(text.figure).toBe(rateHeadline(start, 'I').figure)
    expect(text.upTo).toBeNull()
    expect(text.per).toBe(
      'a\u00a0year in rewards and credits I use, after\u00a0fees',
    )
    expect(text.notes).toEqual([
      'On my own spending. Credits count only in my figure, once marked used.',
    ])
  })

  test("a picture of someone else's report never says my or I", () => {
    for (const [given, spending] of [
      [input(), typical],
      [answered(own), own],
    ] as const) {
      const start = reportStart(catalog, given, TODAY, spending)
      const best = reportBest(catalog, given, TODAY, spending)
      const text = ratePictureText(start, best, name, TODAY, 'neutral')
      if (!text) throw new Error('no picture')
      const words = everyWord(text).replace(/^Rate my wallet$/m, '')
      expect(words).not.toMatch(/\b(my|I|me|mine)\b/i)
      expect(text.subtitle).toMatch(/^These 3 cards · /)
      expect(text.rows[0]?.label).toMatch(/^These cards( before credits)?$/)
    }
    const { start, best } = picture(answered(own), own)
    const text = ratePictureText(start, best, name, TODAY, 'neutral')
    expect(text?.per).toBe('a year in rewards and credits used, after fees')
    expect(text?.notes.at(-1)).toMatch(/^On the cardholder’s spending\./)
  })

  test('never holds spending, point values, card ids, credit answers or a link id', () => {
    const { start: open } = picture(input(), own)
    const choices = open.creditChoices.flatMap((c) => c.choices)
    for (const given of [input(), answered(own)]) {
      const { start, text } = picture(given, own)
      const words = everyWord(text)
      for (const l of start.lines) {
        expect(words).not.toContain(wholeDollars(l.monthly))
      }
      expect(words).not.toContain(wholeDollars(start.monthly))
      expect(words).not.toMatch(/[\d.]+¢|1\.7/)
      expect(words).not.toMatch(/a month|monthly/i)
      for (const c of given.cards) expect(words).not.toContain(c.id)
      for (const c of choices) expect(words).not.toContain(c.name)
      expect(words).not.toMatch(/\/r\/|#w=|https?:/)
      expect(text.link).toBe('earnrate.dev/rate')
    }
  })

  test('carries the badge, "My earnrate score" and what it counts, and nothing else of the score', () => {
    const { start, best, text } = picture(answered(own), own)
    expect(text.score).toBeNull()
    const scored = ratePictureText(start, best, name, TODAY, 'I', {
      score: 88,
      rank: '4x',
    })
    expect(scored?.score).toEqual({
      rank: '4x',
      title: 'My earnrate score: 88',
      note: 'It counts what my to-dos and one more card would add.',
    })
    const words = scored ? everyWord(scored) : ''
    for (const l of start.lines)
      expect(words).not.toContain(wholeDollars(l.monthly))
    expect(words).not.toMatch(/[\d.]+¢|1\.7|a month|monthly|\+\d/i)
    for (const c of answered(own).cards) expect(words).not.toContain(c.id)
    for (const c of start.creditChoices.flatMap((x) => x.choices))
      expect(words).not.toContain(c.name)
    expect(words).not.toMatch(/#\d|https?:/)
    const neutral = ratePictureText(start, best, name, TODAY, 'neutral', {
      score: 88,
      rank: '4x',
    })
    expect(neutral?.score).toBeNull()
  })

  test('waits for the best cards, and needs a card', () => {
    const start = reportStart(catalog, input(), TODAY, typical)
    expect(ratePictureText(start, null, name, TODAY)).toBeNull()
    const none = { cards: [], memberships: [], valuations: {} }
    const empty = reportStart(catalog, none, TODAY, typical)
    expect(
      ratePictureText(
        empty,
        reportBest(catalog, none, TODAY, typical),
        name,
        TODAY,
      ),
    ).toBeNull()
  })

  test("a shared report's own sentences say these cards, never you or your", () => {
    const you = /\b(you|your|yours|you'd)\b/i
    for (const [given, spending] of [
      [input(), typical],
      [answered(own), own],
    ] as const) {
      const start = reportStart(catalog, given, TODAY, spending, 'neutral')
      const best = reportBest(catalog, given, TODAY, spending)
      const fees = reportFeeCards(
        catalog,
        given,
        TODAY,
        spending,
        undefined,
        'neutral',
      )
      const gaps = reportGaps(
        catalog,
        given,
        TODAY,
        spending,
        start.simulation,
        null,
      )
      expect(fees.length).toBeGreaterThan(0)
      expect(gaps.length).toBeGreaterThan(0)
      const words = [
        perYear(start, 'neutral'),
        upToText(start, 'neutral') ?? '',
        countedNote('neutral'),
        ...comparisonRows(start, best, name, 'neutral').map((r) => r.label),
        breakdownText(catalog, start, 'neutral'),
        bestNote(catalog, start, best),
        flatNote(start),
        nextText(catalog, reportNext(catalog, given, TODAY, spending)),
        ...fees.flatMap((v) => [
          feeCardLead(catalog, { ...v, paysForItself: false }, 'neutral'),
          v.verdict,
          v.credits,
          feeCardShort(catalog, v, 'neutral'),
          feeCardCreditsShort(v, 'neutral'),
          feeCardCreditsShort(
            { ...v, unsaid: { ...v.unsaid, yearly: 0 }, unvaluedNight: true },
            'neutral',
          ),
        ]),
        ...gaps.map((g) => gapText(catalog, g, 'neutral')),
        ...reportNotes(catalog, start, 'test', 'neutral'),
      ]
      for (const w of words) expect(w).not.toMatch(you)
      if (given.cards.some((c) => (c.used ?? []).length > 0)) {
        const counted = reportNotes(
          catalog,
          reportStart(catalog, given, TODAY, spending),
          'test',
        )
        expect(counted.join(' ')).toMatch(/credits? you use \(/)
        expect(
          reportNotes(catalog, start, 'test', 'neutral').join(' '),
        ).toMatch(/credits? marked as used \(/)
      }
      const own_ = reportFeeCards(catalog, given, TODAY, spending)
      expect(own_.map((v) => v.verdict).join(' ')).toMatch(you)
    }
    const start = reportStart(catalog, answered(own), TODAY, own)
    expect(breakdownText(catalog, start, 'neutral')).toMatch(/in credits used/)
    expect(breakdownText(catalog, start)).toMatch(/in credits you use/)
  })

  test("the page's notes say this quarter's activations count as done, naming the cards, right after the picks", () => {
    const given: ReportInput = {
      cards: [
        { id: 'chase-freedom-flex', picks: {} },
        { id: 'discover-it-cash-back', picks: {} },
        { id: 'bank-of-america-customized-cash-rewards', picks: {} },
      ],
      memberships: [],
      valuations: {},
    }
    const start = reportStart(catalog, given, TODAY, typical)
    const notes = rateNotes(catalog, start, 'test', 'you', TODAY)
    const at = notes.findIndex((n) => n.startsWith('Assumes the best picks'))
    expect(at).toBeGreaterThan(-1)
    expect(notes[at + 1]).toBe(
      "Counts this quarter's activations as done: Chase Freedom Flex and Discover it Cash Back.",
    )
    expect(notes.filter((n) => n !== notes[at + 1])).toEqual(
      reportNotes(catalog, start, 'test', 'you'),
    )
    const none = reportStart(
      catalog,
      { ...given, cards: [{ id: 'amex-gold', picks: {} }] },
      TODAY,
      typical,
    )
    const plain = rateNotes(catalog, none, 'test', 'neutral', TODAY)
    expect(plain.join(' ')).not.toMatch(/activation/)
    expect(activationsText(catalog, none, TODAY)).toBe('')
  })

  test("the activations note names only cards with a dated, quarterly activation, not an undated one like Bilt's Lyft linking", () => {
    const cards = (ids: string[]) =>
      reportStart(
        catalog,
        {
          cards: ids.map((id) => ({ id, picks: {} })),
          memberships: [],
          valuations: {},
        },
        TODAY,
        typical,
      )
    expect(
      activationsText(
        catalog,
        cards(['bilt-blue', 'bilt-palladium', 'chase-freedom-flex']),
        TODAY,
      ),
    ).toBe("Counts this quarter's activations as done: Chase Freedom Flex.")
    expect(activationsText(catalog, cards(['bilt-blue']), TODAY)).toBe('')
  })

  test('a card with a fee shows one figure, what it adds or how far short of its fee it falls, with no minus', () => {
    expect(feeFigure(2103.2)).toBe('Adds $2,103 after its fee')
    expect(feeFigure(-107)).toBe('$107 short of its fee')
    expect(feeFigure(0.2)).toBe('About what its fee costs')
  })

  test('behind its tap, a card with a fee is three figures that add up, its part of the headline: what it earns here, its fee as a fee with no minus, and its share, a share below zero as a cost', () => {
    for (const given of [input(), answered(own)]) {
      const start = reportStart(catalog, given, TODAY, typical)
      const shares = cardShares(catalog, start)
      for (const s of shares) {
        const figures = shareFigures(s, null)
        expect(figures.map((f) => f.label)).toEqual([
          'Earns',
          'Fee',
          'Its share',
        ])
        expect(figures.map((f) => f.value)).toEqual([
          wholeDollars(s.earned),
          wholeDollars(s.fee),
          Math.round(s.net) < 0
            ? `Costs ${wholeDollars(-s.net)}`
            : wholeDollars(s.net),
        ])
        expect(shareFigures(s).map((f) => f.label)).toEqual(['Earns', 'Fee'])
      }
      expect(wholeDollars(shares.reduce((n, s) => n + s.net, 0))).toBe(
        wholeDollars(start.net),
      )
      for (const c of start.counted)
        expect(countedText(c.names)).toMatch(/^Counts .+\.$/)
    }
    expect(countedText([])).toBe('')
    expect(countedText(['A', 'B', 'C', 'D'])).toBe('Counts 4 credits.')
  })

  test('with other cards, the third figure is what they would earn of it, and earns less fee less that is the figure beside its tag', () => {
    const given = input()
    const start = reportStart(catalog, given, TODAY, typical)
    const verdicts = reportFeeCards(catalog, given, TODAY, typical)
    expect(verdicts.length).toBeGreaterThan(0)
    for (const v of verdicts) {
      const s = cardShares(catalog, start).find((x) => x.cardId === v.cardId)
      if (!s) throw new Error(v.cardId)
      expect(v.alone).toBe(false)
      const kept = otherCardsEarn(s, v)
      expect(kept).toBeGreaterThanOrEqual(0)
      expect(s.earned - s.fee - kept).toBe(Math.round(v.net))
      const [, , third] = shareFigures(s, v)
      expect(third).toEqual({
        label: 'Your other cards would earn',
        value: kept > 0 ? wholeDollars(kept) : 'None',
        after: 'of that',
      })
      expect(shareFigures(s, v, 'neutral')[2]?.label).toBe(
        'The other cards would earn',
      )
    }
  })

  test('a card held alone keeps its share as the third figure', () => {
    const given: ReportInput = {
      cards: [{ id: 'chase-sapphire-reserve', picks: {} }],
      memberships: [],
      valuations: {},
    }
    const start = reportStart(catalog, given, TODAY, typical)
    const [v] = reportFeeCards(catalog, given, TODAY, typical)
    const [s] = cardShares(catalog, start)
    if (!v || !s) throw new Error('no verdict')
    expect(v.alone).toBe(true)
    expect(shareFigures(s, v)[2]?.label).toBe('Its share')
  })
})
