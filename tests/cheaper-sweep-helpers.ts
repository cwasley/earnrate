import { describe, expect, test, vi } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import {
  CHEAPER_CARDS_MAX,
  CHEAPER_WORDS_MAX,
  cheaperCardsBasis,
  cheaperCardsView,
  cheaperCollapsed,
  cheaperWords,
} from '../src/engine/cheaper-cards.ts'
import { feeCheckBasis, feeCheckView } from '../src/engine/fee-check.ts'
import {
  renewalCheck,
  renewalDue,
  type Spending,
} from '../src/engine/renewal.ts'
import { typicalSpendLines } from '../src/engine/simulate.ts'
import { walletForYear } from '../src/engine/wallet-on.ts'
import { WalletSchema } from '../src/schema/wallet.ts'

vi.mock('../src/engine/simulate.ts', async (importOriginal) =>
  (await import('./shared-years.ts')).sharingYears(await importOriginal()),
)

const TODAY = '2026-12-27'

// Every fee card held with each of `wallets`: the to-do, the fee section and
// the cheaper cards agree, and the part with every row closed keeps its word
// limit at every level, with credits as saved and all marked used.
export async function cheaperSweep(wallets: Record<string, string[]>) {
  const catalog = await loadCatalog()
  const typical: Spending = { lines: typicalSpendLines(catalog), typical: true }
  const feeCards = catalog.cards.filter((c) => (c.annual_fee ?? 0) > 0)

  describe.each(Object.entries(wallets))(
    'golden #80: every fee card held with %s',
    (_, others) => {
      test.each(feeCards.map((c) => c.id))('%s', (id) => {
        const card = catalog.cards.find((c) => c.id === id)
        const wallet = WalletSchema.parse({
          version: 1,
          cards: [
            { id, anniversary: '01-18' },
            ...others.filter((o) => o !== id).map((o) => ({ id: o })),
          ],
        })
        const given = { wallet, spending: typical }
        const section = card && feeCheckBasis(catalog, card, TODAY, given)
        if (!card || !section) throw new Error(`${id} has no fee section`)
        expect(
          feeCheckBasis(catalog, card, TODAY, { wallet }),
          'typical spending when none is given',
        ).toEqual(section)

        const opened = feeCheckView(section)
        const against = section.cards === null ? 'baseline' : 'cards'
        expect(opened.against?.selected ?? 'baseline').toBe(against)
        const net = opened.covered - opened.fee
        const [held] = wallet.cards
        const start = (held && renewalDue(held, TODAY)) ?? TODAY
        const todo = renewalCheck(
          catalog,
          walletForYear(catalog, wallet, start, TODAY),
          card,
          start,
          typical,
          true,
          TODAY,
        )
        expect(todo.net, 'the to-do').toBe(net)

        const credits = section.credits.map((c) => c.id)
        for (const { id: level } of section.levels) {
          const basis = cheaperCardsBasis(catalog, card, TODAY, {
            ...given,
            level,
            against,
          })
          if (!basis) throw new Error(`${id} has no answer`)
          for (const picked of credits.length > 0
            ? [undefined, credits]
            : [undefined]) {
            const view = cheaperCardsView(
              basis,
              feeCheckView(section, { level, against, picked }),
            )
            expect(
              cheaperWords(view),
              `${level}: ${cheaperCollapsed(view).join(' / ')}`,
            ).toBeLessThanOrEqual(CHEAPER_WORDS_MAX)
          }
          if (level !== section.tap.level) continue

          const view = cheaperCardsView(basis, opened)
          const top =
            view.rows[0] &&
            [basis.version, ...basis.best].find(
              (c) => c?.cardId === view.rows[0]?.cardId,
            )
          if (view.kind === 'better' && top) {
            expect(top.net - net).toBeGreaterThanOrEqual(25)
            expect(
              top.net - net - (opened.potential?.value ?? 0),
            ).toBeGreaterThanOrEqual(25)
          }
          expect(view.rows.length).toBeLessThanOrEqual(CHEAPER_CARDS_MAX)
          const words = [
            ...cheaperCollapsed(view),
            ...view.rows.flatMap((r) => [r.ask ?? '', r.offer ?? '']),
            view.counted ?? '',
          ].join(' ')
          expect(words).not.toMatch(/[-−–]\s?\$|\$\s?[-−–]/)
          expect(words).not.toMatch(/\b(close|cancel|closing|canceling)\b/i)
          if (basis.version && !basis.finishing)
            expect(view.rows.map((r) => r.cardId)).toContain(
              basis.version.cardId,
            )
        }
        expect(section.levels.map((l) => l.id)).toContain(section.tap.level)
      })
    },
  )
}
