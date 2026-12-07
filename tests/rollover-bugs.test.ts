import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { checklistRows } from '../src/engine/checklist.ts'
import { recommend } from '../src/engine/recommend.ts'
import { bookPurchase } from '../src/engine/record.ts'
import { updateInWallet } from '../src/engine/wallet-change.ts'
import { WalletSchema, type Wallet } from '../src/schema/wallet.ts'

// Each test.fails here reproduces a date-rollover bug found before Jan 1,
// 2027. It passes while the bug is there; once fixed, drop the `.fails`.

const catalog = { ...(await loadCatalog()), changes: [] }

const rateOf = (wallet: Wallet, merchant: string, date: string, id: string) =>
  recommend(catalog, wallet, {
    merchant,
    amount: 50,
    channel: null,
    date,
    country: 'US',
  }).ranked.find((r) => r.cardId === id)?.effectiveReturnPct

describe('a purchase recorded late, dated in the quarter before', () => {
  const flex = WalletSchema.parse({
    cards: [
      {
        id: 'chase-freedom-flex',
        activated: ['q4-2026-grocery', 'q1-2027-grocery'],
      },
    ],
  })

  test.fails(
    'recording a Dec 31 purchase on Jan 2 keeps the Q1 cap spending already recorded',
    () => {
      let wallet = bookPurchase(catalog, flex, {
        cardId: 'chase-freedom-flex',
        merchant: 'Kroger',
        amount: 1450,
        date: '2027-01-02',
        channel: null,
      }).wallet
      wallet = bookPurchase(catalog, wallet, {
        cardId: 'chase-freedom-flex',
        merchant: 'Kroger',
        amount: 50,
        date: '2026-12-31',
        channel: null,
      }).wallet
      expect(wallet.cards[0]?.cap_usage['five-percent-quarterly']).toEqual({
        period: '2027-Q1',
        spent: 1450,
      })
    },
  )

  test.fails(
    'recording a Dec 31 Resy charge on Jan 2 keeps the Q1 Resy credit already used',
    () => {
      const platinum = WalletSchema.parse({
        cards: [{ id: 'amex-platinum', enrolled: ['resy'] }],
      })
      let wallet = bookPurchase(catalog, platinum, {
        cardId: 'amex-platinum',
        merchant: 'Resy',
        amount: 100,
        date: '2027-01-02',
        channel: null,
      }).wallet
      wallet = bookPurchase(catalog, wallet, {
        cardId: 'amex-platinum',
        merchant: 'Resy',
        amount: 30,
        date: '2026-12-31',
        channel: null,
      }).wallet
      expect(wallet.cards[0]?.credit_usage?.resy).toEqual({
        period: '2027-Q1',
        used: 100,
      })
    },
  )
})

describe("next quarter's category picks, made when the to-do asks", () => {
  const wallet = WalletSchema.parse({
    cards: [
      {
        id: 'usbank-cash-plus',
        chosen: {
          period: '2026-Q4',
          picks: {
            'five-percent': ['fast-food', 'ground-transportation'],
            'two-percent': ['grocery'],
          },
        },
      },
    ],
  })

  test.fails(
    "picks saved on Dec 20 for next quarter leave Q4's in place and count from Jan 1",
    () => {
      const [ask] = checklistRows(catalog, wallet, '2026-12-20').filter(
        (i) => i.kind === 'pick',
      )
      expect(ask?.text).toMatch(/categories for next quarter/)
      const change = updateInWallet(
        catalog,
        wallet,
        {
          id: 'usbank-cash-plus',
          picks: { 'five-percent': ['home-utilities', 'cell-phone'] },
        },
        '2026-12-20',
      )
      if (!change.ok) throw new Error('refused')
      const next = change.wallet
      expect(rateOf(next, "McDonald's", '2026-12-20', 'usbank-cash-plus')).toBe(
        5,
      )
      expect(rateOf(next, 'Verizon', '2027-01-02', 'usbank-cash-plus')).toBe(5)
    },
  )
})

describe('to-do wording at the turn of the year', () => {
  test.fails('a used-up cap says it resets on Jan 1, the day it does', () => {
    const wallet = WalletSchema.parse({
      cards: [
        {
          id: 'amex-blue-cash-preferred',
          cap_usage: { 'us-supermarkets': { period: '2026', spent: 6000 } },
        },
      ],
    })
    const [cap] = checklistRows(catalog, wallet, '2026-12-20').filter(
      (i) => i.kind === 'cap',
    )
    expect(cap?.row.when).toBe('resets Jan 1')
  })

  test.fails(
    "Freedom Flex's activation row still names Q1 2027 once activation opens on Dec 15",
    () => {
      const wallet = WalletSchema.parse({
        cards: [{ id: 'chase-freedom-flex', activated: ['q4-2026-grocery'] }],
      })
      const [row] = checklistRows(catalog, wallet, '2026-12-15').filter(
        (i) => i.kind === 'activate',
      )
      expect(row?.row.title).toMatch(/Q1 2027/)
    },
  )
})
