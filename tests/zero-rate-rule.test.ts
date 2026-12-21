import { expect, test } from 'vitest'
import { evaluateCard, type PurchaseContext } from '../src/engine/evaluate.ts'
import { CardSchema } from '../src/schema/card.ts'
import { WalletCardSchema } from '../src/schema/wallet.ts'
import { loadCatalog } from '../src/data/load.ts'

const catalog = await loadCatalog()
const visa = catalog.cards.find((c) => c.id === 'td-bank-nordstrom-visa')
if (!visa) throw new Error('No Nordstrom Visa')

const cardWith = (rules: object[], more: object = {}) =>
  CardSchema.parse({ ...visa, base_rate: 1.5, rules, ...more })
const held = WalletCardSchema.parse({ id: visa.id, opened: '2026-10-01' })
const ctx: PurchaseContext = {
  category: 'department_store',
  merchantIds: ['nordstrom-rack'],
  mcc: null,
  channel: null,
  country: 'US',
  date: '2026-10-24',
  amount: 100,
  memberships: new Set(),
  payment: null,
}
const here = { merchants: ['nordstrom-rack'] }
const nothing = { id: 'nothing', match: here, rate: 0 }

test('a rule at 0 takes the place of the base rate', () => {
  const { best, nominal } = evaluateCard(cardWith([nothing]), held, ctx)
  expect(best).toMatchObject({ rate: 0, nominalRate: 0, standardRate: 0 })
  expect(best.rule?.id).toBe('nothing')
  expect(nominal).toEqual(best)
})

test('it applies only where it matches', () => {
  const { best } = evaluateCard(cardWith([nothing]), held, {
    ...ctx,
    merchantIds: ['nordstrom'],
  })
  expect(best).toMatchObject({ rule: null, rate: 1.5 })
})

test.each([1, 1.5])('a rule at %s still loses to a 1.5x base rate', (rate) => {
  const { best } = evaluateCard(
    cardWith([{ id: 'low', match: here, rate }]),
    held,
    ctx,
  )
  expect(best).toMatchObject({ rule: null, rate: 1.5 })
})

test('any rule that pays there beats it, in either order', () => {
  const pays = { id: 'pays', match: here, rate: 5 }
  for (const rules of [
    [nothing, pays],
    [pays, nothing],
  ])
    expect(evaluateCard(cardWith(rules), held, ctx).best.rule?.id).toBe('pays')
})

test('spending past a cap there earns 0, not the base rate', () => {
  const capped = {
    id: 'capped',
    match: here,
    rate: 5,
    cap: { amount: 50, period: 'month', then_rate: 0 },
  }
  const { best } = evaluateCard(cardWith([nothing, capped]), held, ctx)
  expect(best).toMatchObject({ rate: 2.5, afterCap: 0 })
})
