import { expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { recommend } from '../src/engine/recommend.ts'
import { resolveMerchant } from '../src/merchants/resolve.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { purchase } from './golden/fixtures.ts'

const catalog = await loadCatalog()
const runs = Number(process.env.EARNRATE_BONUS_CASES ?? 300)
const opened = '2026-10-01'
const merchants = [
  'Whole Foods',
  'Home Depot',
  'Lululemon',
  'Holiday Inn',
  'Chipotle',
]

test(`welcome bonus affordability and removal across ${String(runs)} wallets`, () => {
  let seed = 20261215
  const random = (limit: number) => {
    seed = (seed * 48271) % 2147483647
    return Math.floor((seed / 2147483647) * limit)
  }
  const seen = new Set<string>()
  for (let i = 0; i < runs; i++) {
    const context = `wallet ${String(i)}, seed ${String(seed)}`
    const ur = 1 + random(5) / 4
    const values = new Map<string, number | null>()
    const reward = (id: string, cents: number | null, fields: object) => {
      values.set(id, cents)
      return {
        id,
        opened,
        bonus: {
          opened,
          by: random(2) ? '2026-12-31' : '2027-01-15',
          spend: 100 + random(2000),
          ...fields,
        },
      }
    }
    const cash = (id: string) => {
      const dollars = 1 + random(80)
      const fixed = random(2) === 0
      const pooled = id === 'chase-freedom-unlimited' && !fixed
      return reward(id, dollars * 100 * (pooled ? ur : 1), {
        dollars,
        ...(fixed ? { statement_credit: true } : {}),
      })
    }
    const points = (1 + random(80)) * 100
    const wallet = WalletSchema.parse({
      valuations: { UR: ur },
      cards: [
        cash('chase-freedom-unlimited'),
        reward('chase-sapphire-preferred', points * ur, { points }),
        cash('capital-one-savor'),
        ...(random(2) ? [cash('citi-double-cash')] : []),
        ...(random(2) ? [reward('sofi-unlimited-2', null, {})] : []),
        ...(random(2) ? [{ id: 'amex-blue-cash-preferred' }] : []),
        ...(random(2)
          ? [{ id: 'amex-platinum', enrolled: ['lululemon'] }]
          : []),
        {
          ...(random(2)
            ? reward('chase-ihg-one-rewards-premier', 100, {
                dollars: 1,
                statement_credit: true,
              })
            : { id: 'chase-ihg-one-rewards-premier' }),
          milestone_usage: {
            'spend-15k': { period: '2026', spent: random(2) ? 14990 : 0 },
          },
        },
      ],
    })
    const shop = purchase(
      merchants[random(merchants.length)] ?? 'Whole Foods',
      {
        amount: 10 + random(500000) / 100,
        date: '2026-12-15',
      },
    )
    const merchant = resolveMerchant(catalog, shop.merchant, shop.channel)
    const rec = recommend(catalog, wallet, shop, merchant)
    const earnings = rec.ranked.map((row) => ({
      id: row.cardId,
      cents: Math.round(((row.earned ?? 0) + (row.credit?.dollars ?? 0)) * 100),
    }))
    const best = Math.max(...earnings.map((e) => e.cents))
    if (rec.ranked.some((row) => row.milestoneBonus)) seen.add('milestone')
    for (const { id, cents } of earnings) {
      const value = values.get(id)
      if (rec.bonus?.cardId === id) {
        expect(rec.decision?.cardId, context).toBe(id)
        expect(rec.bonus.value, context).toBe(
          value == null ? null : value / 100,
        )
        expect(rec.bonus.costHere ?? 0, context).toBe((best - cents) / 100)
        if (value != null) {
          if (id === 'chase-freedom-unlimited' && ur > 1)
            seen.add(
              wallet.cards[0]?.bonus?.statement_credit ? 'fixed' : 'pooled',
            )
          expect(cents + value, context).toBeGreaterThan(best)
        } else seen.add('unknown')
      }
      if (value == null || cents + value > best) continue
      seen.add('removal')
      const without = {
        ...wallet,
        cards: wallet.cards.map((card) => {
          if (card.id !== id) return card
          const copy = { ...card }
          delete copy.bonus
          return copy
        }),
      }
      const after = recommend(catalog, without, shop, merchant)
      expect(after.decision?.cardId, `${context}, removing ${id}`).toBe(
        rec.decision?.cardId,
      )
      expect(after.bonus?.cardId, context).toBe(rec.bonus?.cardId)
    }
  }
  expect(seen).toEqual(
    new Set(['fixed', 'pooled', 'unknown', 'milestone', 'removal']),
  )
})
