import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { ALL_PERSONAL_CARDS } from '../src/engine/explore.ts'
import {
  alternativesText,
  hiddenRatesText,
  keepOrReplace,
  keepOrReplaceAssumes,
  keepOrReplaceHeadline,
  keepOrReplaceMath,
  keepOrReplaceText,
  keepOrReplaceUnsaid,
  replacementExtras,
  replacementKept,
  replacementShort,
  samePointsText,
  transferText,
} from '../src/engine/keep-or-replace.ts'
import {
  backBeforeFeesText,
  backBeforeFeeText,
  feesText,
  signedDollars,
  yearOneText,
  yearTwoText,
} from '../src/engine/next-card-text.ts'
import { compareOffers } from '../src/engine/offers.ts'
import type { Spending } from '../src/engine/renewal.ts'
import {
  resolveSpendLines,
  simulateAdditions,
  simulateCatalog,
  spendLineFor,
  typicalSpendLines,
} from '../src/engine/simulate.ts'
import {
  costsFigure,
  creditsOnlyIf,
  feeText,
  ifCreditsUsedText,
  minimumSpendText,
  offerPerksText,
  onlyIfText,
  pairCreditsUsedText,
  wholeDollars,
} from '../src/engine/text.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { WalletSchema, type Wallet } from '../src/schema/wallet.ts'
import { NEW_PERSONAL_CARDS } from '../site/app/find/steps.ts'
import {
  EVERY_CARD,
  scan,
  sweptCards,
  SWEEP_TIMEOUT,
  unexplained,
  unused,
  type Allowed,
  type Finding,
} from './no-minus-helpers.ts'

const TODAY = '2026-12-06'
const ALLOWED: Allowed[] = []

let catalog: Catalog
const found: Finding[] = []
const listed = (await loadCatalog()).cards

beforeAll(async () => {
  catalog = await loadCatalog()
})

const check = (from: number) => {
  expect(unexplained(found.slice(from), ALLOWED)).toEqual([])
}

const walletOf = (ids: string[]): Wallet =>
  WalletSchema.parse({ cards: ids.map((id) => ({ id })) })
const nameOf = (id: string) => listed.find((c) => c.id === id)?.name ?? id

// Typical spending, and spending so small that most fee cards lose money
// even with every credit used. `yarn check:no-minus` adds a travel-heavy
// month, where credits cover a fee more often.
const spendings = (c: Catalog): [string, Spending][] => {
  const lines = (rows: [string, number][]) =>
    resolveSpendLines(
      c,
      rows.map(([what, monthly]) => spendLineFor(c, what, monthly)),
    )
  return [
    ['typical', { lines: typicalSpendLines(c), typical: true }],
    [
      'tiny',
      {
        lines: lines([
          ['Dining', 10],
          ['Groceries', 5],
        ]),
        typical: false,
      },
    ],
    ...(EVERY_CARD
      ? ([
          [
            'travel',
            {
              lines: lines([
                ['Flights', 400],
                ['Hotels', 300],
                ['Dining', 200],
              ]),
              typical: false,
            },
          ],
        ] as [string, Spending][])
      : []),
  ]
}

// An empty wallet, one no-fee card, and two fee cards that already earn on
// dining and travel, beside which most candidates' credits don't cover
// their fee.
const WALLETS: string[][] = [
  [],
  ['citi-double-cash'],
  ['amex-gold', 'chase-sapphire-preferred'],
  ...(EVERY_CARD
    ? [
        ['amex-platinum'],
        ['chase-sapphire-reserve', 'amex-gold', 'citi-double-cash'],
        ['chase-freedom-unlimited', 'chase-freedom-flex'],
      ]
    : []),
]

// earnrate.dev's site/app/*.tsx put these helpers' text in its rows; the
// components can't run here, so each test calls the same helpers with the
// inputs the component gives them.
describe('no earnrate.dev screen shows a negative figure', () => {
  test(
    "Next card's rows, opened, with every card as the candidate beside several wallets",
    () => {
      const from = found.length
      let belowZero = 0
      for (const ids of WALLETS)
        for (const [label, spending] of spendings(catalog)) {
          const wallet = walletOf(ids)
          const where = `next card [${ids.join(', ')}] ${label}`
          const { current, additions, membersOnly } = simulateAdditions(
            catalog,
            wallet,
            spending.lines,
            {
              filters: ALL_PERSONAL_CARDS,
              memberships: wallet.memberships,
              valuations: wallet.valuations,
              start: TODAY,
            },
          )
          scan(where, wholeDollars(current.rewards), found)
          for (const a of [...additions, ...membersOnly]) {
            const credits = a.simulation.credits.find(
              (c) => c.cardId === a.cardId && !c.held,
            )
            if (credits && Math.round(a.gainIfCreditsUsed) < 0) belowZero++
            scan(
              `${where} ${a.cardId}`,
              [
                signedDollars(a.gain),
                `${wholeDollars(a.extraRewards)} more back a year before its fee.`,
                credits
                  ? `${ifCreditsUsedText(credits, a.gainIfCreditsUsed, 'adds')} ${creditsOnlyIf(credits)}`
                  : '',
              ].join('\n'),
              found,
            )
          }
          const offers = compareOffers(
            catalog,
            wallet,
            NEW_PERSONAL_CARDS,
            TODAY,
            spending,
          )
          for (const o of [...offers.offers, ...offers.membersOnly]) {
            const plan = o.plan
            scan(
              `${where} offer ${o.cardId}`,
              [
                ...(plan
                  ? [
                      yearOneText(plan.yearOne),
                      yearTwoText(plan.yearTwo),
                      signedDollars(plan.twoYears),
                      plan.minimumSpend
                        ? minimumSpendText(
                            o.spend,
                            o.months,
                            plan.minimumSpend,
                            spending.typical,
                          )
                        : '',
                    ]
                  : []),
                feeText(o),
                ...offerPerksText(o.credits, o.freeNights),
                onlyIfText(o.credits > 0, o.freeNights > 0),
              ].join('\n'),
              found,
            )
          }
        }
      expect(belowZero).toBeGreaterThan(0)
      check(from)
    },
    SWEEP_TIMEOUT,
  )

  test(
    "Best setups' single and pair rows, opened, from scratch and beside several wallets",
    () => {
      const from = found.length
      let belowZero = 0
      const filterSets = [
        ALL_PERSONAL_CARDS,
        { ...ALL_PERSONAL_CARDS, issuer: 'amex' },
        ...(EVERY_CARD
          ? [
              { ...ALL_PERSONAL_CARDS, business: true },
              { ...ALL_PERSONAL_CARDS, issuer: 'chase' },
              { ...ALL_PERSONAL_CARDS, issuer: 'citi' },
              { ...ALL_PERSONAL_CARDS, kind: 'points' as const },
            ]
          : []),
      ]
      for (const ids of WALLETS)
        for (const filters of filterSets)
          for (const [label, spending] of spendings(catalog)) {
            const where = `best setups [${ids.join(', ')}] ${filters.issuer ?? (filters.business ? 'business' : filters.kind)} ${label}`
            const r = simulateCatalog(catalog, spending.lines, {
              filters,
              memberships: [],
              valuations: {},
              start: TODAY,
              held: ids,
            })
            for (const s of r.singles) {
              const id = s.cards[0]?.cardId ?? ''
              const credits = s.credits.filter((c) => !c.held)
              if (credits.length > 0 && Math.round(s.netIfCreditsUsed) < 0)
                belowZero++
              scan(
                `${where} ${id}`,
                [
                  costsFigure(s.net),
                  backBeforeFeeText(s.rewards),
                  ...credits.map((c) =>
                    ifCreditsUsedText(c, s.netIfCreditsUsed),
                  ),
                ].join('\n'),
                found,
              )
            }
            for (const p of r.pairs) {
              const unheld = p.credits.filter((c) => !c.held)
              if (p.otherCredits > 0 && Math.round(p.netIfCreditsUsed) < 0)
                belowZero++
              scan(
                `${where} ${p.cards.map((c) => c.cardId).join(' + ')}`,
                [
                  costsFigure(p.net),
                  feesText(p.annualFees),
                  backBeforeFeesText(p.rewards),
                  p.otherCredits > 0
                    ? pairCreditsUsedText(
                        unheld.map((c) => nameOf(c.cardId)),
                        p.otherCredits,
                        p.netIfCreditsUsed,
                        unheld.some((c) => c.nights > 0),
                      )
                    : '',
                ].join('\n'),
                found,
              )
            }
          }
      expect(belowZero).toBeGreaterThan(0)
      check(from)
    },
    SWEEP_TIMEOUT,
  )

  // One test per card: a card's keep-or-replace takes tens of milliseconds
  // a wallet and spending.
  test.for(
    sweptCards(listed)
      .filter((c) => (c.annual_fee ?? 0) > 0)
      .map((c) => c.id),
  )("Keep or replace's sentences for %s, beside several wallets", (id) => {
    const from = found.length
    for (const others of WALLETS) {
      if (others.includes(id)) continue
      const wallet = walletOf([id, ...others])
      for (const [label, spending] of spendings(catalog)) {
        const where = `keep ${id} [${others.join(', ')}] ${label}`
        const k = keepOrReplace(catalog, wallet, id, TODAY, spending)
        if (k === null) continue
        const withAll = k.added + k.unsaid.yearly
        scan(
          where,
          [
            keepOrReplaceText(catalog, k),
            keepOrReplaceHeadline(catalog, k),
            keepOrReplaceUnsaid(k),
            keepOrReplaceMath(k),
            samePointsText(catalog, k),
            transferText(catalog, k),
            hiddenRatesText(k, ' in Best setups'),
            ...keepOrReplaceAssumes(catalog, k, ' in Best setups'),
            Math.round(withAll) > 0 ? wholeDollars(withAll) : '',
          ].join('\n'),
          found,
        )
        scan(where, k, found)
        for (const r of k.replacements)
          scan(
            `${where} ${r.cardId}`,
            [
              costsFigure(r.net),
              replacementShort(k, r),
              replacementKept(k, r),
              alternativesText(catalog, r),
              ...replacementExtras(catalog, r),
            ].join('\n'),
            found,
          )
      }
    }
    check(from)
  })

  test('every allowance still matches something', () => {
    expect(unused(found, ALLOWED)).toEqual([])
  })
})
