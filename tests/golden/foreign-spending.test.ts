import { afterEach, describe, expect, test } from 'vitest'
import { recommend } from '../../src/engine/recommend.ts'
import {
  resolveSpendLines,
  simulateCatalog,
  simulateHeld,
  simulateWallet,
  spendLineFor,
} from '../../src/engine/simulate.ts'
import { ALL_PERSONAL_CARDS } from '../../src/engine/explore.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'
import { text } from '../helpers.ts'
import { catalog, closeClients, connect, walletCopy } from '../mcp-helpers.ts'
import { purchase } from './fixtures.ts'

afterEach(closeClients)

const DATE = '2026-12-28'
const DOUBLE = 'citi-double-cash' // 2%, charges 3% abroad
const QUICKSILVER = 'capital-one-quicksilver' // 1.5%, charges none
const walletOf = (ids: string[]) =>
  WalletSchema.parse({ cards: ids.map((id) => ({ id })) })
const lines = (spend: Record<string, number>) =>
  resolveSpendLines(
    catalog,
    Object.entries(spend).map(([what, n]) => spendLineFor(catalog, what, n)),
  )
const year = (ids: string[], spend: Record<string, number>) =>
  simulateWallet(catalog, walletOf(ids), lines(spend), DATE, ids)

describe('#84 a year at a foreign store’s address counts what one purchase there does', () => {
  test.each([
    [[DOUBLE, QUICKSILVER]],
    [[DOUBLE]],
    [[QUICKSILVER]],
    [['chase-sapphire-preferred', DOUBLE]],
  ])('#84a %s', (ids) => {
    const one = recommend(
      catalog,
      walletOf(ids),
      purchase('amazon.co.uk', { amount: 100, date: DATE }),
      resolvePlace(catalog, 'amazon.co.uk', null),
      { today: DATE },
    )
    const [line] = year(ids, { 'amazon.co.uk': 100 }).lines
    expect(line?.cards).toEqual([one.ranked[0]?.cardId])
    expect(line?.returnPct).toBeCloseTo(
      one.ranked[0]?.effectiveReturnPct ?? NaN,
    )
  })

  test('#84b only that line takes the fee', () => {
    const { rewards, notes } = year([DOUBLE], {
      'amazon.co.uk': 100,
      groceries: 500,
    })
    expect(rewards).toBe(120 - 12)
    expect(notes).toContain('Assumes amazon.co.uk charges in the U.K.')
    expect(year([DOUBLE], { groceries: 500 }).notes.join(' ')).not.toMatch(
      /foreign/,
    )
  })

  test('#84c every card is ranked after its fee', () => {
    const { singles } = simulateCatalog(
      catalog,
      lines({ 'amazon.co.uk': 100 }),
      {
        filters: ALL_PERSONAL_CARDS,
        memberships: [],
        valuations: {},
        start: DATE,
      },
    )
    const best = catalog.cards.find(
      (c) => c.id === singles[0]?.cards[0]?.cardId,
    )
    expect(best?.foreign_transaction_fee).toBe(0)
    const double = singles.find((s) => s.cards[0]?.cardId === DOUBLE)
    expect(double?.rewards).toBe(-12)
  })

  test('#84d a card whose issuer picks its categories counts it too', () => {
    const ids = ['citi-custom-cash']
    const held = (spend: Record<string, number>) =>
      simulateHeld(catalog, walletOf(ids), lines(spend), DATE, ids).rewards
    expect(held({ 'amazon.co.uk': 100, restaurants: 300 })).toBeCloseTo(
      held({ restaurants: 300 }) - 24,
    )
  })

  test('#84e simulate_spending answers for it', async () => {
    const client = await connect(await walletCopy('cards: []\n'))
    const call = async (merchant: string, cards?: string[]) =>
      client.callTool({
        name: 'simulate_spending',
        arguments: {
          spending: [{ merchant, monthly: 100 }],
          ...(cards && { cards: cards.map((cardId) => ({ cardId })) }),
        },
      })
    const both = await call('amazon.co.uk', [DOUBLE, QUICKSILVER])
    expect(both.isError).toBeFalsy()
    expect(text(both)).toContain(
      'The cards you named earn about $18 a year on this spending.',
    )
    expect(text(both)).toContain('Assumes amazon.co.uk charges in the U.K.')
    const loses = text(await call('amazon.co.uk', [DOUBLE]))
    expect(loses).toContain('The cards you named cost about $12 a year')
    expect(loses).not.toMatch(/[-−]\$?\d/)
    expect((await call('amazon.co.uk')).isError).toBeFalsy()
    expect(text(await call('zorvix labs'))).toContain(
      'earnrate doesn\'t know "zorvix labs"',
    )
  })
})
