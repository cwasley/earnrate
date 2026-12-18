import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { pickLegend } from '../src/engine/held-text.ts'
import { offerDeadline } from '../src/engine/bonus.ts'
import { cardInfo } from '../src/engine/setup.ts'
import { addToWallet, updateInWallet } from '../src/engine/wallet-change.ts'
import type { Wallet, WalletCard } from '../src/schema/wallet.ts'
import {
  openedChange,
  spentChange,
  trackingChange,
} from '../site/app/bonus-change.ts'
import { draftShown } from '../site/app/draft.ts'
import { TODAY } from './golden/fixtures.ts'

const catalog = await loadCatalog()

const daysAgo = (n: number) =>
  new Date(Date.parse(TODAY) - n * 864e5).toISOString().slice(0, 10)

function goldWith(bonus: WalletCard['bonus']): Wallet {
  const added = addToWallet(catalog, null, { id: 'amex-gold' }, TODAY)
  if (!added.ok) throw new Error(added.error)
  const w = added.wallet
  return { ...w, cards: w.cards.map((c) => ({ ...c, bonus })) }
}

const held = (w: Wallet) => {
  const c = w.cards[0]
  if (!c) throw new Error('no card')
  return c
}

describe("a field's draft", () => {
  test('shows what was typed while the saved value is unchanged', () => {
    expect(draftShown({ value: '150', over: '100' }, '100', '100')).toBe('150')
  })

  test('gives way when the saved value changes under it', () => {
    expect(draftShown({ value: '150', over: '100' }, '900', '900')).toBe('900')
    expect(draftShown(null, '900', '900')).toBe('900')
  })

  test('can be keyed by a value it stands for', () => {
    const typed = { month: 3, day: 0 }
    expect(
      draftShown({ value: typed, over: null }, { month: 0, day: 0 }, null),
    ).toBe(typed)
    expect(
      draftShown({ value: typed, over: null }, { month: 5, day: 1 }, '05-01'),
    ).toEqual({ month: 5, day: 1 })
  })
})

describe("a card's welcome bonus settings", () => {
  const opened = daysAgo(20)
  const stale = goldWith({ opened, spent: 100 })
  const server = goldWith({ opened, spent: 900 })

  test('changing the date keeps spending recorded elsewhere', () => {
    const date = daysAgo(21)
    const change = openedChange(held(stale), date, {
      tracking: true,
      introRates: false,
      unsaved: '',
    })
    expect(change).toEqual({ bonus: { opened: date, keepTerms: true } })
    const after = updateInWallet(
      catalog,
      server,
      { id: 'amex-gold', ...change },
      TODAY,
    )
    if (!after.ok) throw new Error(after.error)
    expect(held(after.wallet).bonus).toMatchObject({ opened: date, spent: 900 })
  })

  test('correcting the date keeps the offer the person entered', () => {
    const id = 'barclays-jetblue-plus'
    const card = catalog.cards.find((c) => c.id === id)
    if (!card) throw new Error(id)
    const own = { spent: 400, points: 90_000, spend: 3000 }
    const date = daysAgo(19)
    const window = offerDeadline(catalog, card, opened)
    const custom = daysAgo(-120)
    for (const [by, after] of [
      [window, offerDeadline(catalog, card, date)],
      [custom, custom],
    ]) {
      const added = addToWallet(catalog, null, { id }, TODAY)
      if (!added.ok) throw new Error(added.error)
      const wallet = {
        ...added.wallet,
        cards: added.wallet.cards.map((c) => ({
          ...c,
          bonus: { opened, by, ...own },
        })),
      }
      const change = openedChange(held(wallet), date, {
        tracking: true,
        introRates: false,
        unsaved: '',
      })
      const moved = updateInWallet(catalog, wallet, { id, ...change }, TODAY)
      if (!moved.ok) throw new Error(moved.error)
      expect(held(moved.wallet).bonus).toEqual({
        opened: date,
        by: after,
        ...own,
      })
    }
  })

  const correct = (wallet: Wallet, date: string) => {
    const change = openedChange(held(wallet), date, {
      tracking: true,
      introRates: false,
      unsaved: '',
    })
    return updateInWallet(
      catalog,
      wallet,
      { id: held(wallet).id, ...change },
      TODAY,
    )
  }

  test("correcting the date keeps an older wallet's reward past today's limits", () => {
    const legacy = { spent: 400, spend: 3000, dollars: 100.125 }
    const date = daysAgo(19)
    const moved = correct(goldWith({ opened, ...legacy }), date)
    if (!moved.ok) throw new Error(moved.error)
    expect(held(moved.wallet).bonus).toMatchObject({ opened: date, ...legacy })
  })

  test('correcting the date keeps an imported reward entry would refuse', () => {
    const cash = catalog.cards.find(
      (c) => c.currency === 'cash' && (c.welcome_offer?.spend ?? 0) > 0,
    )
    if (!cash) throw new Error('no cash back card with an offer')
    const date = daysAgo(19)
    for (const [id, imported] of [
      ['amex-gold', { spent: 0, spend: 6000, points: 60_000, dollars: 50 }],
      [cash.id, { spent: 0, spend: 500, points: 20_000 }],
    ] as const) {
      const added = addToWallet(catalog, null, { id }, TODAY)
      if (!added.ok) throw new Error(added.error)
      const wallet = {
        ...added.wallet,
        cards: [{ ...held(added.wallet), bonus: { opened, ...imported } }],
      }
      const moved = correct(wallet, date)
      if (!moved.ok) throw new Error(moved.error)
      expect(held(moved.wallet).bonus).toMatchObject({
        opened: date,
        ...imported,
      })
    }
  })

  test('a newly entered reward past the limits is still refused', () => {
    const entered = updateInWallet(
      catalog,
      goldWith({ opened, spent: 400, spend: 3000, dollars: 100 }),
      { id: 'amex-gold', bonus: { opened: daysAgo(19), dollars: 100.125 } },
      TODAY,
    )
    expect(entered).toMatchObject({ ok: false, error: /whole cents/ })
  })

  test('keeping the saved terms takes no new ones', () => {
    const sent = updateInWallet(
      catalog,
      goldWith({ opened, spent: 400, spend: 3000, points: 90_000 }),
      {
        id: 'amex-gold',
        bonus: { opened: daysAgo(19), keepTerms: true, points: 70_000 },
      },
      TODAY,
    )
    expect(sent).toMatchObject({ ok: false, error: /no new ones/ })
  })

  test('a new date alone still takes the published offer', () => {
    const id = 'barclays-jetblue-plus'
    const card = catalog.cards.find((c) => c.id === id)
    const offer = card?.welcome_offer
    if (!card || !offer) throw new Error(id)
    const added = addToWallet(catalog, null, { id }, TODAY)
    if (!added.ok) throw new Error(added.error)
    const date = daysAgo(19)
    const wallet = {
      ...added.wallet,
      cards: [
        {
          ...held(added.wallet),
          bonus: { opened, spent: 400, points: 90_000, spend: 3000 },
        },
      ],
    }
    const moved = updateInWallet(
      catalog,
      wallet,
      { id, bonus: { opened: date } },
      TODAY,
    )
    if (!moved.ok) throw new Error(moved.error)
    expect(held(moved.wallet).bonus).toEqual({
      opened: date,
      spent: 400,
      spend: offer.spend,
      by: offerDeadline(catalog, card, date),
      ...(offer.points === undefined ? {} : { points: offer.points }),
      ...(offer.dollars === undefined ? {} : { dollars: offer.dollars }),
    })
  })

  test("a card with a first-year rate sets its date and its bonus's together", () => {
    const date = daysAgo(21)
    expect(
      openedChange(held(stale), date, {
        tracking: true,
        introRates: true,
        unsaved: '',
      }),
    ).toEqual({ opened: date, bonus: { opened: date, keepTerms: true } })
    expect(
      openedChange({ ...held(stale), opened }, '', {
        tracking: true,
        introRates: true,
        unsaved: '',
      }),
    ).toEqual({ opened: null })
  })

  test('the spending sent is only what was typed, with the saved date', () => {
    expect(spentChange(held(stale), '', '250')).toEqual({
      bonus: { opened, spent: 250 },
    })
  })

  test('spending typed before a date waits for one', () => {
    const none = goldWith(undefined)
    expect(spentChange(held(none), '', '250')).toBeNull()
    expect(trackingChange(held(none), true, '', '250')).toBeNull()
    expect(
      openedChange(held(none), opened, {
        tracking: true,
        introRates: false,
        unsaved: '250',
      }),
    ).toEqual({ bonus: { opened, spent: 250 } })
  })

  test('turning tracking off removes the bonus, and on again starts one', () => {
    expect(trackingChange(held(stale), false, opened, '')).toEqual({
      bonus: null,
    })
    expect(trackingChange(held(goldWith(undefined)), true, opened, '')).toEqual(
      { bonus: { opened, spent: 0 } },
    )
    expect(trackingChange(held(stale), true, opened, '')).toBeNull()
  })
})

describe("a card's pick legend", () => {
  const added = addToWallet(
    catalog,
    null,
    { id: 'bank-of-america-customized-cash-rewards' },
    TODAY,
  )
  if (!added.ok) throw new Error(added.error)
  const card = catalog.cards.find((c) => c.id === held(added.wallet).id)
  if (!card) throw new Error('no card')
  const legend = (memberships: string[]) => {
    const wallet = { ...added.wallet, memberships }
    const choice = cardInfo(catalog, card, wallet, TODAY).choices[0]
    if (!choice) throw new Error('no choice')
    return pickLegend(catalog, card, wallet, choice, TODAY)
  }

  test("says a saved BofA tier's rate", () => {
    expect(legend(['bofa-rewards-preferred-plus'])).toBe('3.75% category')
  })

  test("says the card's own rate without a tier", () => {
    expect(legend([])).toBe('3% category')
  })
})
