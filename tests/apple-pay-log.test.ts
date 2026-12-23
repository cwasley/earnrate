import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { bookPurchase } from '../src/engine/record.ts'
import { purchaseUndo, undoPurchase } from '../src/engine/purchase-undo.ts'
import {
  matchWalletCard,
  walletCardName,
} from '../src/engine/wallet-card-name.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { WalletSchema, type Wallet } from '../src/schema/wallet.ts'

const today = '2026-11-19'

let catalog: Catalog

beforeAll(async () => {
  catalog = await loadCatalog()
})

const walletOf = (cards: unknown[]): Wallet =>
  WalletSchema.parse({ version: 1, valuations: {}, memberships: [], cards })

const ids = (list: string[]) => walletOf(list.map((id) => ({ id })))

describe('Apple Wallet card names', () => {
  const match = (held: string[], name: string) =>
    matchWalletCard(catalog, ids(held), name).cardId

  test('a name that fits exactly one saved card is that card', () => {
    const held = [
      'amex-gold',
      'amex-delta-skymiles-gold',
      'chase-sapphire-preferred',
    ]
    expect(match(held, 'Gold Card')).toBe('amex-gold')
    expect(match(held, 'American Express® Gold Card')).toBe('amex-gold')
    expect(match(held, 'Amex Gold')).toBe('amex-gold')
    expect(match(held, 'Delta SkyMiles® Gold')).toBe('amex-delta-skymiles-gold')
    expect(match(held, 'Sapphire Preferred')).toBe('chase-sapphire-preferred')
    expect(match(held, 'CHASE SAPPHIRE PREFERRED VISA')).toBe(
      'chase-sapphire-preferred',
    )
    expect(match(['apple-card'], 'Apple Card')).toBe('apple-card')
  })

  test("the issuer's name for its card family is the one saved card of it", () => {
    expect(match(['discover-it-cash-back'], 'Discover it')).toBe(
      'discover-it-cash-back',
    )
    expect(match(['discover-it-cash-back', 'amex-gold'], 'DISCOVER IT')).toBe(
      'discover-it-cash-back',
    )
    expect(match(['discover-it-miles'], 'Discover it')).toBe(
      'discover-it-miles',
    )
    const two = ['discover-it-cash-back', 'discover-it-miles']
    expect(matchWalletCard(catalog, ids(two), 'Discover it')).toEqual({
      cardId: null,
      candidates: two,
    })
    expect(match(['discover-it-cash-back'], 'Discover')).toBeNull()
    expect(match(['discover-it-cash-back'], 'Discover Debit')).toBeNull()
    expect(
      match(['caltech-efcu-platinum-mastercard'], 'Caltech EFCU'),
    ).toBeNull()
  })

  test('an issuer alone, or two saved cards that fit, is never a guess', () => {
    const amex = ['amex-gold', 'amex-platinum']
    expect(matchWalletCard(catalog, ids(amex), 'American Express')).toEqual({
      cardId: null,
      candidates: amex,
    })
    expect(match(['amex-gold'], 'American Express')).toBeNull()
    expect(match(['amex-gold'], 'Chase')).toBeNull()
  })

  test("a card that isn't saved doesn't match a saved card it sounds like", () => {
    expect(match(['amex-business-gold'], 'Gold Card')).toBeNull()
    expect(match(['chase-sapphire-preferred'], 'Sapphire Reserve')).toBeNull()
    expect(
      match(['chase-sapphire-preferred'], 'Chase Total Checking'),
    ).toBeNull()
    expect(match(['chase-sapphire-preferred'], 'Debit Card')).toBeNull()
    expect(match([], 'Gold Card')).toBeNull()
    expect(match(['amex-gold'], '')).toBeNull()
  })

  test('a last four is dropped and a card number never kept', () => {
    expect(walletCardName('Gold Card •••• 1005')).toBe('Gold Card')
    expect(walletCardName(['4111', '1111', '1111', '1111'].join(' '))).toBe('')
    expect(match(['amex-gold'], 'Gold Card ••1005')).toBe('amex-gold')
  })
})

describe('taking a recorded purchase back out', () => {
  test('undo after later purchases takes out only this one', () => {
    const wallet = walletOf([{ id: 'amex-gold' }])
    const first = {
      cardId: 'amex-gold',
      merchant: 'Whole Foods',
      amount: 80,
      channel: null,
      date: today,
    }
    const booked = bookPurchase(catalog, wallet, first)
    const undo = purchaseUndo('amex-gold', booked, null)
    const later = bookPurchase(catalog, booked.wallet, { ...first, amount: 20 })
    const back = undoPurchase(catalog, later.wallet, undo)
    expect(back.cards[0]?.cap_usage).toEqual({
      'us-supermarkets': { period: '2026', spent: 20 },
    })
  })

  test('a period that has rolled over is left alone', () => {
    const wallet = walletOf([{ id: 'amex-gold' }])
    const booked = bookPurchase(catalog, wallet, {
      cardId: 'amex-gold',
      merchant: 'Whole Foods',
      amount: 80,
      channel: null,
      date: '2026-12-30',
    })
    const undo = purchaseUndo('amex-gold', booked, null)
    const next = walletOf([
      {
        id: 'amex-gold',
        cap_usage: { 'us-supermarkets': { period: '2027', spent: 50 } },
      },
    ])
    expect(undoPurchase(catalog, next, undo)).toEqual(next)
  })

  test('a welcome bonus the purchase reached is open again', () => {
    const wallet = walletOf([
      {
        id: 'chase-sapphire-preferred',
        bonus: { opened: '2026-11-01', spent: 4900 },
      },
    ])
    const booked = bookPurchase(catalog, wallet, {
      cardId: 'chase-sapphire-preferred',
      merchant: 'Dining',
      amount: 200,
      channel: null,
      date: today,
    })
    expect(booked.wallet.cards[0]?.bonus).toMatchObject({
      spent: 5100,
      met: '2026-11',
    })
    const back = undoPurchase(
      catalog,
      booked.wallet,
      purchaseUndo('chase-sapphire-preferred', booked, null),
    )
    expect(back.cards[0]?.bonus).toEqual({ opened: '2026-11-01', spent: 4900 })
  })
})
