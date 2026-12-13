import { describe, expect, test } from 'vitest'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import {
  cardFeeCheck,
  feeCheckView,
  useCatalog,
  type FeeCheckScreen,
} from '../ios/engine/entry.ts'
import { ABOUT_EVEN_DOLLARS } from '../src/engine/compare.ts'
import {
  FEE_CHECK_LINE_MAX,
  FEE_CHECK_PERKS_MAX,
  FEE_CHECK_WORDS_MAX,
  feeCheckCollapsed,
} from '../src/engine/fee-check.ts'
import { shortCardName, wholeDollars } from '../src/engine/text.ts'
import { morePerks } from '../src/format/fee-bar.ts'
import type { Wallet } from '../src/schema/wallet.ts'
import { closedWordsMax } from './fee-if-marked-words.ts'
import { EXAMPLE_WALLET } from './helpers.ts'
import { scan, type Finding } from './no-minus-helpers.ts'

const TODAY = '2026-12-12'
const SWEEP_TIMEOUT = 180_000

const catalog = await loadCatalog()
useCatalog(catalog)
const example = await loadWallet(EXAMPLE_WALLET)

const feeCards = catalog.cards.filter(
  (c) => (c.annual_fee ?? 0) > 0 && c.applications_closed === undefined,
)

const without = (id: string): Wallet => ({
  ...example,
  cards: example.cards.filter((h) => h.id !== id),
})

const situations: [string, (id: string) => Wallet | undefined][] = [
  ['no cards', () => undefined],
  ['held alone', (id) => ({ version: 1, cards: [{ id }] }) as Wallet],
  ['not held, next to the example wallet', without],
  [
    'held with the example wallet',
    (id) =>
      ({ ...without(id), cards: [...without(id).cards, { id }] }) as Wallet,
  ],
]

const words = (lines: string[]) =>
  lines
    .join(' ')
    .split(/\s+/)
    .filter((w) => w !== '').length

// What the phone shows with every fold closed, as `FeeCheckSection.swift`
// lays it out: the headline, what it earns and the fee over their bars,
// the legend, the result (or why the fee adds nothing) and a held card's
// credits not yet marked, the point value, the tap's question and what the
// level means, and the perks named.
function closedText(v: FeeCheckScreen, notCountedTitle: string): string[] {
  return [
    v.headline,
    `${v.earns.label} ${v.earns.value}`,
    `${v.feeLegend.label} ${v.feeLegend.value}`,
    ...v.legend.map((x) => `${x.label} ${x.value}`),
    v.zero === null ? `${v.result} ${v.resultNote}` : v.zero.note,
    ...(v.ifMarkedLine === null ? [] : [v.ifMarkedLine]),
    ...(v.breakEven === null ? [] : [v.breakEven]),
    ...(v.tap === null ? [] : [v.tap.ask, v.tap.short]),
    ...(v.notCounted === null ? [] : [notCountedTitle, ...v.notCounted.shown]),
  ]
}

describe("the iPhone's fee section, for every fee card", () => {
  test('there are fee cards to sweep', () => {
    expect(feeCards.length).toBeGreaterThan(50)
  })

  test.each(situations)(
    '%s, at every level and both comparisons',
    (_, walletFor) => {
      const problems: string[] = []
      const minus: Finding[] = []
      for (const card of feeCards) {
        const section = cardFeeCheck({
          id: card.id,
          wallet: walletFor(card.id),
          today: TODAY,
        })
        const { basis } = section
        if (basis === null || section.view === null) {
          problems.push(`${card.id}: no section`)
          continue
        }
        const rivals = catalog.cards
          .filter((c) => c.id !== card.id)
          .flatMap((c) => [c.name, shortCardName(c.name), c.short_name ?? ''])
          .filter(
            (n) =>
              n !== '' &&
              !card.name.includes(n) &&
              !shortCardName(card.name).includes(n),
          )
        const pickings = [
          undefined,
          ...(basis.held ? basis.credits.map((x) => [x.id]) : []),
        ]
        for (const picked of pickings)
          for (const { id: level } of basis.levels)
            for (const against of ['baseline', 'cards'] as const) {
              const where = `${card.id} ${level} ${against}${picked === undefined ? '' : ` marked ${picked.join()}`}`
              const say = (what: string) => problems.push(`${where}: ${what}`)
              const v = feeCheckView({ basis, level, against, picked })
              scan(where, v, minus)

              const total = v.parts.reduce((s, p) => s + p.value, 0)
              if (total !== v.covered) say('parts do not add up to the total')
              const legend = v.legend
                .filter((x) => x.kind !== 'potential')
                .map((x) => x.value)
              const nonzero = v.parts
                .map((p) => wholeDollars(p.value))
                .filter((d) => d !== '$0')
              if (legend.join() !== nonzero.join())
                say('the legend is not the parts that are more than $0')
              if (v.legend.some((x) => x.value === '$0'))
                say('the legend shows $0')
              if (v.feeLegend.value !== wholeDollars(v.fee))
                say('the fee legend is not the fee')
              if (v.earns.value !== wholeDollars(v.covered))
                say('earns is not the total')

              const net = v.covered - v.fee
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
              if (v.kind !== kind || v.result !== result)
                say(`${v.result} does not follow ${String(net)}`)

              if (v.against === null || v.against.selected === 'baseline') {
                const text = JSON.stringify(v)
                const named = rivals.find((n) => text.includes(n))
                if (named !== undefined) say(`names ${named}`)
              }

              const shown = v.notCounted?.shown ?? []
              if (shown.length > FEE_CHECK_PERKS_MAX) say('more than 3 perks')
              const more = v.notCounted?.more.length ?? 0
              if (
                v.more !== (more === 0 ? null : morePerks(shown.length, more))
              )
                say(`"${String(v.more)}" for ${String(more)} more`)

              const lines = closedText(v, section.notCountedTitle)
              const budgeted = lines.filter((l) => l !== v.ifMarkedLine)
              if (words(budgeted) !== words(feeCheckCollapsed(v)))
                say("the phone's closed text is not the engine's")
              if (words(budgeted) > FEE_CHECK_WORDS_MAX)
                say(`${String(words(budgeted))} words with everything closed`)
              if (words(lines) > closedWordsMax(card.id, v.ifMarkedLine))
                say(
                  `${String(words(lines))} words with everything closed, with "${String(v.ifMarkedLine)}"`,
                )
              for (const line of budgeted)
                if (line.length > FEE_CHECK_LINE_MAX) say(`long line: ${line}`)

              if (v.credits !== null && basis.held !== (v.marks === null))
                say('a held card tries credits here, or one not held does not')
            }
      }
      expect(minus).toEqual([])
      expect(problems).toEqual([])
    },
    SWEEP_TIMEOUT,
  )
})
