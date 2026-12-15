import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { checklist } from '../src/engine/checklist.ts'
import { bonusStatus } from '../src/engine/bonus.ts'
import { recommend } from '../src/engine/recommend.ts'
import { decodeMove, encodeMove } from '../src/engine/move-link.ts'
import { bookPurchase } from '../src/engine/record.ts'
import {
  addToWallet,
  updateInWallet,
  type WalletChange,
} from '../src/engine/wallet-change.ts'
import { CardChange } from '../src/mcp/inputs.ts'
import type { Card } from '../src/schema/card.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { purchase } from './golden/fixtures.ts'

const catalog = await loadCatalog()
const id = 'amex-gold'
const today = '2026-12-15'
const opened = '2026-09-30'
const terms = { opened, by: '2027-01-15', spend: 1750 }
const personal = { ...terms, spent: 125.25, points: 32100 }
const published = { spend: 4000, months: 3, points: 50000 }

const withOffer = (offer?: Card['welcome_offer']) => ({
  ...catalog,
  cards: catalog.cards.map((card) =>
    card.id === id ? { ...card, welcome_offer: offer } : card,
  ),
})

function saved(change: WalletChange) {
  if (!change.ok) throw new Error(change.error)
  expect(WalletSchema.parse(change.wallet)).toEqual(change.wallet)
  if (change.fields.bonus)
    expect(change.fields.bonus).toStrictEqual(change.wallet.cards[0]?.bonus)
  return change.wallet
}

describe('personal welcome offers', () => {
  const source = withOffer(published)
  const wallet = saved(
    addToWallet(source, null, { id, bonus: personal }, today),
  )

  test('the to-do and pick agree on a weekly pace with 31 days left', () => {
    const both = saved(
      addToWallet(source, wallet, { id: 'citi-double-cash' }, today),
    )
    const pace = 'about $367 a week'
    const todo = (date: string) =>
      checklist(source, both, date).find((i) => i.kind === 'bonus')?.text
    expect(todo(today)).toContain(pace)
    expect(todo('2027-01-09')).not.toMatch(/a week|a month/)
    const pick = recommend(
      source,
      both,
      purchase('Target', { amount: 500, date: today }),
    )
    expect(pick.notes.join(' ')).toContain(pace)
  })

  test('points and a statement credit replace each other without changing public terms or progress', () => {
    expect(wallet.cards[0]?.bonus).toStrictEqual(personal)
    const credit = saved(
      updateInWallet(
        source,
        wallet,
        { id, bonus: { opened, dollars: 315.5 } },
        today,
      ),
    )
    expect(credit.cards[0]?.bonus).toStrictEqual({
      ...terms,
      spent: personal.spent,
      dollars: 315.5,
    })
    const back = saved(
      updateInWallet(
        source,
        credit,
        { id, bonus: { opened, points: 42000 } },
        today,
      ),
    )
    expect(back.cards[0]?.bonus).toStrictEqual({ ...personal, points: 42000 })
    expect(wallet.cards[0]?.bonus).toStrictEqual(personal)
    expect(source.cards.find((c) => c.id === id)?.welcome_offer).toEqual({
      spend: 4000,
      months: 3,
      points: 50000,
    })
  })

  test.each([
    { points: 30000.5 },
    { points: 0.4 },
    { points: 1_000_000_000 },
    { dollars: 0.004 },
    { dollars: 315.555 },
    { dollars: 10_000_000 },
  ])(
    'engine and MCP reject rewards a move link cannot preserve %o',
    (reward) => {
      const bonus = { opened, ...reward }
      expect
        .soft(updateInWallet(source, wallet, { id, bonus }, today).ok)
        .toBe(false)
      expect(CardChange.safeParse({ cardId: id, bonus }).success).toBe(false)
    },
  )

  test.each([
    { points: 999_999_999 },
    { dollars: 0.01 },
    { dollars: 9_999_999.99 },
  ])('a move link preserves accepted reward %o', (reward) => {
    const bonus = { opened, ...reward }
    const input = CardChange.parse({ cardId: id, bonus })
    const edited = saved(updateInWallet(source, wallet, { id, bonus }, today))
    const moved = decodeMove(source, encodeMove(source, edited, today))
    expect(moved).toMatchObject({
      ok: true,
      link: { wallet: { cards: [{ bonus: input.bonus }] } },
    })
  })

  test('Freedom Unlimited pools $100 cash but a $100 statement credit stays fixed at 2 cents per UR point', () => {
    const cardId = 'chase-freedom-unlimited'
    const base = WalletSchema.parse({
      valuations: { UR: 2 },
      cards: [
        { id: cardId },
        { id: 'chase-sapphire-preferred' },
        { id: 'amex-blue-cash-preferred' },
      ],
    })
    const edit = (w: typeof base, fields: object) => {
      return saved(
        updateInWallet(
          catalog,
          w,
          { id: cardId, bonus: { opened, ...fields } },
          today,
        ),
      )
    }
    const fixed = edit(base, { ...terms, dollars: 100, statementCredit: true })
    const updated = edit(fixed, { spent: 50 })
    const moved = decodeMove(catalog, encodeMove(catalog, updated, today))
    if (!moved.ok) throw new Error('move failed')
    expect(moved.link.wallet.cards[0]?.bonus).toStrictEqual({
      ...terms,
      dollars: 100,
      statement_credit: true,
      spent: 50,
    })
    const held = moved.link.wallet.cards[0]
    if (!held) throw new Error('missing Freedom Unlimited')
    expect(bonusStatus(catalog, moved.link.wallet, held, today)?.value).toBe(
      100,
    )
    const shop = purchase('Whole Foods', { amount: 5000, date: today })
    expect(recommend(catalog, updated, shop).decision?.cardId).toBe(
      'amex-blue-cash-preferred',
    )

    const cash = edit(updated, { dollars: 100 })
    expect(cash.cards[0]?.bonus).not.toHaveProperty('statement_credit')
    expect(recommend(catalog, cash, shop).bonus).toMatchObject({
      cardId,
      value: 200,
      costHere: 150,
    })
  })

  test('a cash card accepts dollars only', () => {
    const cash = 'amex-blue-cash-preferred'
    const bonus = { ...terms, dollars: 212.5 }
    const added = saved(addToWallet(catalog, null, { id: cash, bonus }, today))
    expect(added.cards[0]?.bonus).toStrictEqual({ ...bonus, spent: 0 })
    expect(
      updateInWallet(catalog, added, { id: cash, bonus: personal }, today).ok,
    ).toBe(false)
  })

  test.each([id, 'amex-blue-cash-preferred'])(
    'progress edits preserve both saved reward fields in an older %s wallet',
    (cardId) => {
      const bonus = { ...personal, dollars: 200 }
      const legacy = WalletSchema.parse({ cards: [{ id: cardId, bonus }] })
      const edited = saved(
        updateInWallet(
          source,
          legacy,
          { id: cardId, bonus: { opened, spent: 500 } },
          today,
        ),
      )
      expect(edited.cards[0]?.bonus).toStrictEqual({ ...bonus, spent: 500 })
    },
  )

  test('one explicit reward replaces both fields in an older wallet', () => {
    const legacy = WalletSchema.parse({
      cards: [{ id, bonus: { ...personal, dollars: 200 } }],
    })
    const edited = saved(
      updateInWallet(
        source,
        legacy,
        { id, bonus: { opened, points: 25000 } },
        today,
      ),
    )
    expect(edited.cards[0]?.bonus).toStrictEqual({ ...personal, points: 25000 })
  })

  test('a reward alone uses a published target and deadline but needs positive spend', () => {
    const input = { id, bonus: { opened, dollars: 200 } }
    const added = saved(addToWallet(source, null, input, today))
    expect(added.cards[0]?.bonus).toStrictEqual({
      ...input.bonus,
      spent: 0,
      spend: published.spend,
      by: '2026-12-30',
    })
    const zero = withOffer({ ...published, spend: 0 })
    expect(addToWallet(zero, null, input, today).ok).toBe(false)
    const legacy = saved(
      addToWallet(zero, null, { id, bonus: { opened } }, today),
    )
    expect(legacy.cards[0]?.bonus?.spend).toBe(0)
  })

  test('CLI and MCP can track unpublished spending without a known reward', () => {
    const none = withOffer()
    const added = saved(addToWallet(none, null, { id, bonus: terms }, today))
    expect(added.cards[0]?.bonus).toStrictEqual({ ...terms, spent: 0 })
    const updated = saved(
      updateInWallet(none, added, { id, bonus: { opened, spent: 500 } }, today),
    )
    expect(updated.cards[0]?.bonus).toStrictEqual({ ...terms, spent: 500 })
  })

  test('an unpublished offer needs a target and deadline with or without a reward', () => {
    const none = withOffer()
    for (const bonus of [
      { opened, spend: 500 },
      { opened, by: terms.by },
      { opened, spend: 500, points: 6000 },
      { opened, by: terms.by, dollars: 80 },
    ])
      expect(addToWallet(none, null, { id, bonus }, today).ok).toBe(false)
    const added = saved(addToWallet(none, null, { id, bonus: personal }, today))
    const updated = saved(
      updateInWallet(none, added, { id, bonus: { ...terms, spent: 0 } }, today),
    )
    expect(updated.cards[0]?.bonus).toStrictEqual({ ...personal, spent: 0 })
  })

  test.each([{ dollars: 250 }, { spent: 500 }])(
    'reuses unpublished terms for a same-opening edit %o',
    (edit) => {
      const none = withOffer()
      const added = saved(
        addToWallet(none, null, { id, bonus: personal }, today),
      )
      const updated = saved(
        updateInWallet(none, added, { id, bonus: { opened, ...edit } }, today),
      )
      expect(updated.cards[0]?.bonus).toStrictEqual(
        'dollars' in edit
          ? { ...terms, spent: personal.spent, ...edit }
          : { ...personal, ...edit },
      )
      const bonus = { opened: '2026-10-01', ...edit }
      expect(updateInWallet(none, added, { id, bonus }, today).ok).toBe(false)
    },
  )

  test.each([
    { dollars: 100, points: 10000 },
    ...[0, -1, NaN, Infinity].flatMap((value) => [
      { points: value },
      { dollars: value },
      { spend: value },
    ]),
    { spent: -1 },
    { spent: Infinity },
    { spent: NaN },
    { opened: '2026-02-29' },
    { opened: '2026-13-01' },
    { opened: '2026-12-16' },
    { by: '2026-09-29' },
    { by: '2027-02-29' },
    { by: '2027-01-00' },
  ])('rejects invalid terms %o', (invalid) => {
    const bonus = { ...terms, ...invalid }
    expect(updateInWallet(source, wallet, { id, bonus }, today).ok).toBe(false)
  })

  test('opening and deadline can both be today, with no inferred completion or posting month', () => {
    const bonus = { ...personal, opened: today, by: today, spent: terms.spend }
    const added = saved(addToWallet(source, null, { id, bonus }, today))
    expect(added.cards[0]?.bonus).toStrictEqual(bonus)
    expect(added.cards[0]).not.toHaveProperty('bonus_received')
  })

  test('a narrow progress edit retains saved terms after a public offer changes', () => {
    const changed = withOffer({ spend: 5500, months: 5, dollars: 450 })
    const after = saved(
      updateInWallet(
        changed,
        wallet,
        { id, bonus: { opened, spent: 850 } },
        today,
      ),
    )
    expect(after.cards[0]?.bonus).toStrictEqual({ ...personal, spent: 850 })
    const omitted = saved(
      updateInWallet(changed, after, { id, bonusReceived: 'none' }, today),
    )
    expect(omitted.cards[0]?.bonus).toEqual(after.cards[0]?.bonus)
    const stopped = saved(
      updateInWallet(changed, omitted, { id, bonus: null }, today),
    )
    expect(stopped.cards[0]).not.toHaveProperty('bonus')
    expect(stopped.cards[0]?.bonus_received).toBe(false)
  })

  test('a changed opening day takes fresh defaults unless given personal terms, keeping progress', () => {
    const date = '2026-10-31'
    const legacy = saved(
      updateInWallet(source, wallet, { id, bonus: { opened: date } }, today),
    )
    expect(legacy.cards[0]?.bonus).toStrictEqual({
      opened: date,
      spent: personal.spent,
      spend: published.spend,
      by: '2027-01-31',
      points: published.points,
    })
    const bonus = { ...terms, opened: date, dollars: 155 }
    const edited = saved(
      updateInWallet(source, wallet, { id, opened: date, bonus }, today),
    )
    expect(edited.cards[0]?.bonus).toStrictEqual({
      ...bonus,
      spent: personal.spent,
    })
    expect(
      updateInWallet(source, edited, { id, bonus: personal }, today).ok,
    ).toBe(false)
  })

  test('edits preserve the recorded completion month separately from the posting month', () => {
    const booked = bookPurchase(source, wallet, {
      cardId: id,
      date: '2026-11-20',
      merchant: 'Whole Foods',
      amount: 1650,
      channel: null,
    })
    const completed = saved(
      updateInWallet(
        source,
        booked.wallet,
        { id, bonusReceived: '2026-12' },
        today,
      ),
    )
    const bonus = { ...terms, dollars: 125 }
    for (const edit of [
      { spend: 2000 },
      { spent: 100 },
      { by: '2026-10-31' },
      { opened: '2026-12-01' },
      { met: '2026-10' },
    ])
      expect(
        updateInWallet(
          source,
          completed,
          { id, bonus: { ...bonus, ...edit } },
          today,
        ).ok,
      ).toBe(false)
    const corrected = { ...bonus, opened: '2026-10-01' }
    const updated = saved(
      updateInWallet(source, completed, { id, bonus: corrected }, today),
    )
    expect(updated.cards[0]?.bonus).toStrictEqual({
      ...corrected,
      spent: 1775.25,
      met: '2026-11',
    })
    expect(updated.cards[0]?.bonus_received).toBe('2026-12')
  })
})
