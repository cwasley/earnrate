import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import {
  CHEAPER_WORDS_MAX,
  cheaperCardsBasis,
  cheaperCardsView,
  cheaperCollapsed,
  cheaperWords,
} from '../src/engine/cheaper-cards.ts'
import { feeCheckBasis, feeCheckView } from '../src/engine/fee-check.ts'
import { WalletSchema } from '../src/schema/wallet.ts'

const TODAY = '2026-12-27'

// Every fee card held with each of `wallets`, at every level of its section,
// with its credits as saved and all marked used.
export async function cheaperWordsHold(wallets: Record<string, string[]>) {
  const catalog = await loadCatalog()
  describe.each(Object.entries(wallets))(
    'the closed part keeps its word limit, held with %s',
    (_, others) => {
      test.each(
        catalog.cards.filter((c) => (c.annual_fee ?? 0) > 0).map((c) => c.id),
      )('%s', (id) => {
        const card = catalog.cards.find((c) => c.id === id)
        const wallet = WalletSchema.parse({
          version: 1,
          cards: [
            { id, anniversary: '01-18' },
            ...others.filter((o) => o !== id).map((o) => ({ id: o })),
          ],
        })
        const section = card && feeCheckBasis(catalog, card, TODAY, { wallet })
        if (!card || !section) throw new Error(`${id} has no fee section`)
        const credits = section.credits.map((c) => c.id)
        for (const { id: level } of section.levels) {
          const against = section.cards === null ? 'baseline' : 'cards'
          const basis = cheaperCardsBasis(catalog, card, TODAY, {
            wallet,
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
        }
      })
    },
  )
}
