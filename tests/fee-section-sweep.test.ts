import { describe, expect, test } from 'vitest'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import { feeCheckAnswer } from '../src/engine/card-details.ts'
import { ABOUT_EVEN_DOLLARS } from '../src/engine/compare.ts'
import {
  FEE_CHECK_EARNS,
  FEE_CHECK_LINE_MAX,
  FEE_CHECK_PERKS_MAX,
  FEE_CHECK_WORDS_MAX,
  feeCheckBasis,
  feeCheckCollapsed,
  feeCheckView,
  hasFeeCheck,
  type FeeCheckView,
} from '../src/engine/fee-check.ts'
import { shortCardName, wholeDollars } from '../src/engine/text.ts'
import { PERK_LABELS } from '../src/schema/perks.ts'
import { WalletCardSchema, type Wallet } from '../src/schema/wallet.ts'
import { pageContext } from '../scripts/pages/context.ts'
import {
  feeRestHtml,
  feeTopHtml,
  feeWorthSection,
} from '../scripts/pages/fee-worth.ts'
import { closedWordsMax } from './fee-if-marked-words.ts'
import { EXAMPLE_WALLET } from './helpers.ts'
import { scan, type Finding } from './no-minus-helpers.ts'

// The fee section as the site draws it and as search_cards and `earnrate
// cards` say it, for every fee card in every situation at every level.

const TODAY = '2026-12-12'
const SWEEP_TIMEOUT = 240_000

const catalog = await loadCatalog()
const example = await loadWallet(EXAMPLE_WALLET)
const ctx = pageContext(catalog, { today: TODAY, dataVersion: 'test' })
const feeCards = catalog.cards.filter((c) => hasFeeCheck(catalog, c))

const holding = (id: string) => WalletCardSchema.parse({ id })
const situations: [string, (id: string) => Wallet | null][] = [
  ['no cards', () => null],
  ['held alone', (id) => ({ ...example, cards: [holding(id)] })],
  [
    'not held, with the example wallet',
    (id) => ({ ...example, cards: example.cards.filter((c) => c.id !== id) }),
  ],
  [
    'held with others',
    (id) =>
      example.cards.some((c) => c.id === id)
        ? example
        : { ...example, cards: [...example.cards, holding(id)] },
  ],
]

const unescape = (s: string) =>
  s
    .replaceAll('&amp;', '&')
    .replaceAll('&#39;', "'")
    .replaceAll('&quot;', '"')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')

// The text blocks a level shows with every dropdown closed: what it says,
// not what its switches and dropdowns are called. The line on credits not
// yet marked has a limit of its own, `closedWordsMax`.
function closedBlocks(view: FeeCheckView): string[] {
  const html = [
    feeTopHtml(view),
    view.tap === null ? '' : `<p>${view.tap.ask}</p><p>${view.tap.short}</p>`,
    feeRestHtml(view),
  ].join('')
  return unescape(
    html
      .replace(/<details[^>]*>[^]*?<\/details>/g, '')
      .replace(/<ul class="fee-perks-rest">[^]*?<\/ul>/g, ''),
  )
    .split(/<\/?(?:p|li)[^>]*>/)
    .map((t) => t.replace(/<[^>]+>/g, '').trim())
    .filter((t) => t !== '' && t !== view.ifMarkedLine)
}

// The "Earns" total over the first bar, counted in the word budget.
const earnsLine = (view: FeeCheckView) =>
  `${FEE_CHECK_EARNS} ${wholeDollars(view.covered)}`

const kindOf = (net: number) =>
  net >= ABOUT_EVEN_DOLLARS
    ? 'worth'
    : net <= -ABOUT_EVEN_DOLLARS
      ? 'not'
      : 'even'

const labelsOf = (cardId: string) => {
  const entry = catalog.perks?.card_perks?.find((e) => e.card === cardId)
  return [
    ...Object.values(PERK_LABELS),
    ...(entry?.perks ?? []).flatMap((p) =>
      p.kind === 'special' ? [p.label] : [],
    ),
  ]
}

describe('the fee section on every surface', () => {
  test('every fee details on a card page starts closed', () => {
    let sections = 0
    for (const card of feeCards) {
      const html = feeWorthSection(ctx, card)
      expect(html, card.id).not.toBe('')
      sections++
      for (const m of html.matchAll(/<details[^>]*>/g))
        expect(m[0], card.id).not.toMatch(/\bopen\b/)
    }
    expect(sections).toBeGreaterThan(50)
  })

  test.each(situations)(
    '%s',
    (situation, walletFor) => {
      const problems: string[] = []
      const minus: Finding[] = []
      let views = 0
      for (const card of feeCards) {
        const wallet = walletFor(card.id)
        const basis = feeCheckBasis(catalog, card, TODAY, { wallet })
        if (basis === null) throw new Error(card.id)
        const mine = new Set([
          card.id,
          ...(wallet?.cards ?? []).map((c) => c.id),
        ])
        const rivals = catalog.cards
          .filter((c) => !mine.has(c.id))
          .map((c) => shortCardName(c.name))
          .filter(
            (n) =>
              !shortCardName(card.name).includes(n) &&
              ![...mine].some((id) =>
                shortCardName(
                  catalog.cards.find((c) => c.id === id)?.name ?? '',
                ).includes(n),
              ),
          )
        const labels = labelsOf(card.id)
        const pickings = [
          undefined,
          ...(basis.held ? basis.credits.map((x) => [x.id]) : []),
        ]
        for (const picked of pickings)
          for (const level of basis.levels.map((l) => l.id))
            for (const against of ['baseline', 'cards'] as const) {
              const view = feeCheckView(basis, { level, against, picked })
              if (picked === undefined) views++
              const where = `${situation} ${card.id} ${level} ${view.against?.selected ?? 'baseline'}${picked === undefined ? '' : ` marked ${picked.join()}`}`
              const say = (what: string) => problems.push(`${where}: ${what}`)
              const answer = feeCheckAnswer(view)
              const shownBlocks = closedBlocks(view)
              scan(`${where} site`, shownBlocks, minus)
              if (!shownBlocks.includes(earnsLine(view)))
                say('the page does not show what it earns')
              scan(`${where} answer`, answer, minus)

              const total = view.parts.reduce((s, p) => s + p.value, 0)
              if (total !== view.covered) say('parts do not add up')
              const legend = view.parts.map(
                (p) => `${p.label} ${wholeDollars(p.value)}`,
              )
              if (
                legend.some(
                  (l) => shownBlocks.includes(l) !== !l.endsWith(' $0'),
                )
              )
                say('the page legend is not the parts that are more than $0')

              const kind = kindOf(view.covered - view.fee)
              if (view.kind !== kind || answer.kind !== kind)
                say(`${view.result} is not ${kind}`)
              if (
                view.zero === null &&
                !shownBlocks.includes(`${view.result} ${view.resultNote}`)
              )
                say('the page does not show the result')
              if (!answer.text.startsWith(view.sentence))
                say('the answer is not the sentence')
              if (
                view.zero?.note.includes('adds nothing') === true &&
                view.ifMarkedLine?.endsWith('ahead.') === true
              )
                say('adds nothing beside credits that would put it ahead')
              if (/\btap/i.test(answer.text)) say('the answer says to tap')
              if (
                view.breakEven !== null &&
                (view.potential?.value ?? 0) >= view.fee - view.covered
              )
                say('a point value beside unmarked credits that cover the gap')

              const text = [...shownBlocks, answer.text].join(' ')
              const named = rivals.find((n) => text.includes(n))
              if (named !== undefined) say(`names ${named}`)

              const shown = view.notCounted?.shown ?? []
              if (shown.length > FEE_CHECK_PERKS_MAX) say('more than 3 perks')
              const perkLines = [...shown, ...(view.notCounted?.more ?? [])]
              for (const line of perkLines)
                if (
                  !labels.some((l) => line === l || line.startsWith(`${l}: `))
                )
                  say(`a perk line not from the labels: ${line}`)
              const inAnswer = /Not counted: ([^.]+)\./.exec(answer.text)?.[1]
              if (
                inAnswer !== undefined &&
                inAnswer.split(/, | and /).filter((x) => !/^\d+ more$/.test(x))
                  .length > FEE_CHECK_PERKS_MAX
              )
                say('the answer names more than 3 perks')

              const counted = view.parts.filter((p) => p.kind === 'perks')
              if (counted.some((p) => p.label !== 'Checked bags'))
                say('a perk other than a checked bag is counted')
              const perkRows = view.rows.items.filter(
                (r) => labels.includes(r.label) && !r.zero,
              )
              if (perkRows.some((r) => r.label !== PERK_LABELS['checked-bag']))
                say('a perk row other than a checked bag')

              const words = shownBlocks.join(' ').split(/\s+/).length
              if (words > FEE_CHECK_WORDS_MAX)
                say(`${String(words)} words with every dropdown closed`)
              const withLine =
                words +
                (view.ifMarkedLine === null
                  ? 0
                  : view.ifMarkedLine.split(/\s+/).length)
              if (withLine > closedWordsMax(card.id, view.ifMarkedLine))
                say(
                  `${String(withLine)} words with the line on credits not yet marked`,
                )
              for (const line of [...shownBlocks, ...feeCheckCollapsed(view)])
                if (line.length > FEE_CHECK_LINE_MAX) say(`long line: ${line}`)
            }
      }
      expect(views).toBe(feeCards.length * 6)
      expect(minus).toEqual([])
      expect(problems).toEqual([])
    },
    SWEEP_TIMEOUT,
  )
})
