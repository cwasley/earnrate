import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { bookPurchase } from '../src/engine/record.ts'
import {
  addToWallet,
  removeFromWallet,
  updateInWallet,
  withMemberships,
} from '../src/engine/wallet-change.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { addDays } from '../src/engine/periods.ts'
import { shortDate } from '../src/engine/text.ts'
import { TODAY } from './golden/fixtures.ts'

const catalog = await loadCatalog()

function walletOf(change: ReturnType<typeof addToWallet>) {
  if (!change.ok) throw new Error(change.error)
  return change.wallet
}

describe('wallet changes without a file', () => {
  test('adding to no wallet starts one that parses like a wallet file', () => {
    const change = addToWallet(catalog, null, { id: 'chase-prime-visa' }, TODAY)
    const wallet = walletOf(change)
    expect(WalletSchema.parse(wallet)).toEqual(wallet)
    expect(change.ok && change.notes.map((n) => n.kind)).toEqual(['membership'])
  })

  test("a bonus can't be marked activated before its activation opens", () => {
    const card = catalog.cards.find((c) =>
      c.rules.some((r) => r.activate_from !== undefined),
    )
    const rule = card?.rules.find((r) => r.activate_from !== undefined)
    const opens = rule?.activate_from
    if (!card || !rule || opens === undefined) return
    const before = addDays(opens, -1)
    const wallet = walletOf(addToWallet(catalog, null, { id: card.id }, before))
    const mark = (w: typeof wallet, ids: string[], today: string) =>
      updateInWallet(catalog, w, { id: card.id, activated: ids }, today)
    const early = mark(wallet, [rule.id], before)
    expect(!early.ok && early.error).toBe(
      `'${rule.id}' can't be activated until ${shortDate(opens)}; mark it once you have.`,
    )
    const open = walletOf(mark(wallet, [rule.id], opens))
    expect(open.cards[0]?.activated).toEqual([rule.id])
    // One saved already stays, so other changes still go through.
    expect(mark(open, [rule.id], before).ok).toBe(true)
  })

  test('a credit passed as activated is refused with the input that marks it', () => {
    const mark = (id: string, ids: string[]) =>
      updateInWallet(
        catalog,
        walletOf(addToWallet(catalog, null, { id }, TODAY)),
        { id, activated: ids },
        TODAY,
      )
    const error = (change: ReturnType<typeof mark>) =>
      !change.ok && change.error
    expect(error(mark('chase-sapphire-reserve', ['doordash']))).toBe(
      "'doordash' is a credit on chase-sapphire-reserve, not a rule: mark it with enrolled.",
    )
    expect(error(mark('chase-sapphire-reserve', ['stubhub']))).toBe(
      "'stubhub' is a credit on chase-sapphire-reserve, not a rule: mark it with enrolled.",
    )
    expect(error(mark('chase-sapphire-reserve', ['nope']))).toBe(
      'chase-sapphire-reserve has no rules that need activating.',
    )
    expect(error(mark('discover-it-cash-back', ['nope']))).toMatch(
      /^'nope' isn't a discover-it-cash-back rule that needs activating\. Those are: /,
    )
    const rule = mark('discover-it-cash-back', ['q4-2026-restaurants'])
    expect(rule.ok && rule.wallet.cards[0]?.activated).toEqual([
      'q4-2026-restaurants',
    ])
  })

  test('picks are checked and filed under the current period', () => {
    const wallet = walletOf(
      addToWallet(catalog, null, { id: 'usbank-cash-plus' }, TODAY),
    )
    const bad = updateInWallet(
      catalog,
      wallet,
      { id: 'usbank-cash-plus', picks: { 'five-percent': ['nope'] } },
      TODAY,
    )
    expect(bad.ok).toBe(false)
    const good = walletOf(
      updateInWallet(
        catalog,
        wallet,
        { id: 'usbank-cash-plus', picks: { 'five-percent': ['fast-food'] } },
        TODAY,
      ),
    )
    expect(good.cards[0]?.chosen).toEqual({
      period: '2026-Q4',
      picks: { 'five-percent': ['fast-food'] },
    })
  })

  test('refuses card numbers, duplicates, unknown memberships and removing the last card', () => {
    const wallet = walletOf(
      addToWallet(catalog, null, { id: 'amex-gold' }, TODAY),
    )
    const numbered = updateInWallet(
      catalog,
      wallet,
      { id: 'amex-gold', checkoutLabel: 'Gold 12345678' },
      TODAY,
    )
    expect(!numbered.ok && numbered.error).toMatch(/card number/)
    const dotted = updateInWallet(
      catalog,
      wallet,
      { id: 'amex-gold', checkoutLabel: '3782.822463.10006' },
      TODAY,
    )
    expect(!dotted.ok && dotted.error).toMatch(/card number/)
    expect(addToWallet(catalog, wallet, { id: 'amex-gold' }, TODAY).ok).toBe(
      false,
    )
    expect(withMemberships(catalog, wallet, ['costco-gold']).ok).toBe(false)
    const emptied = removeFromWallet(wallet, 'amex-gold')
    expect(emptied.ok && emptied.wallet.cards).toEqual([])
  })
})

describe('welcome bonuses', () => {
  const base = () =>
    walletOf(
      addToWallet(catalog, null, { id: 'amex-blue-cash-preferred' }, TODAY),
    )

  test('tracking starts from the opening date, with the published offer', () => {
    const wallet = walletOf(
      updateInWallet(
        catalog,
        base(),
        {
          id: 'amex-blue-cash-preferred',
          bonus: { opened: '2026-10-01', spent: 400 },
        },
        TODAY,
      ),
    )
    expect(wallet.cards[0]?.bonus).toEqual({
      opened: '2026-10-01',
      spent: 400,
      spend: 3000,
      by: '2027-04-01',
      dollars: 300,
    })
    const booked = bookPurchase(catalog, wallet, {
      cardId: 'amex-blue-cash-preferred',
      merchant: 'Whole Foods',
      amount: 100,
      date: TODAY,
      channel: null,
    })
    expect(booked.bonus).toMatchObject({ before: 400, after: 500, spend: 3000 })
    expect(booked.cap?.after).toBe(100)
    expect(booked.wallet.cards[0]?.bonus?.spent).toBe(500)

    const stopped = walletOf(
      updateInWallet(
        catalog,
        wallet,
        { id: 'amex-blue-cash-preferred', bonus: null },
        TODAY,
      ),
    )
    expect(stopped.cards[0]?.bonus).toBeUndefined()
  })

  test('bad bonus details are refused', () => {
    const update = (bonus: { opened: string; by?: string }) =>
      updateInWallet(
        catalog,
        base(),
        { id: 'amex-blue-cash-preferred', bonus },
        TODAY,
      )
    expect(update({ opened: 'soon' }).ok).toBe(false)
    expect(update({ opened: '2027-01-01' }).ok).toBe(false)
    expect(update({ opened: '2026-10-01', by: '2026-09-01' }).ok).toBe(false)
  })
})
