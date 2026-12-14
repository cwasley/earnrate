import path from 'node:path'
import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import {
  applyRestore,
  restoreOffer,
  useCatalog,
  WALLET_COPY_FORMAT,
  WALLET_COPY_MAX_BYTES,
  walletCopy,
} from '../ios/engine/entry.ts'
import { TYPICAL_MONTHLY_SPEND } from '../src/engine/simulate.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import type { Wallet } from '../src/schema/wallet.ts'
import { ROOT } from './helpers.ts'

const today = '2026-12-13'
let catalog: Catalog
let example: Wallet

beforeAll(async () => {
  catalog = await loadCatalog()
  useCatalog(catalog)
  example = await loadWallet(path.join(ROOT, 'wallet.example.yaml'))
})

const sure = <T>(x: T | null | undefined): T => {
  if (x === null || x === undefined) throw new Error('missing')
  return x
}

const written = (request: Parameters<typeof walletCopy>[0]) =>
  sure(walletCopy({ today, ...request }).write)

const dated = (w: Wallet): Wallet => ({
  ...w,
  cards: w.cards.map((h, i) => ({
    ...h,
    added: `2026-0${String((i % 9) + 1)}-15`,
  })),
})

const ids = (...xs: string[]): Wallet => ({
  version: 1,
  valuations: {},
  memberships: [],
  cards: xs.map((id) => ({ id, cap_usage: {}, activated: [] })),
})

// Every card earnrate knows, each with every field a wallet can hold filled
// in: far past any real wallet, so a real one fits with room to spare.
function largestWallet(): Wallet {
  const period = '2026-Q4'
  const cards = catalog.cards.slice(0, 60).map((card, i) => {
    const capped = card.rules.flatMap((r) =>
      r.cap === undefined ? [] : [typeof r.cap === 'string' ? r.cap : r.id],
    )
    const credits = card.credits.map((k) => k.id)
    const activations = card.rules
      .filter((r) => r.requires?.activation === true)
      .map((r) => r.id)
    return {
      id: card.id,
      added: '2026-01-15',
      checkout_label: `${card.name} ending in the blue wallet ${String(i)}`,
      anniversary: '03-15',
      opened: '2024-03-15',
      cap_usage: Object.fromEntries(
        [...capped, ...card.rules.map((r) => r.id)].map((id) => [
          id,
          { period, spent: 1234.56 },
        ]),
      ),
      activated: activations,
      milestone_usage: { 'spend-15000': { period: '2026', spent: 9876.54 } },
      enrolled: credits,
      credit_usage: Object.fromEntries(
        credits.map((id) => [id, { period, used: 99.99 }]),
      ),
      skipped_credits: credits.slice(0, 1),
      night_values: { 'anniversary-night': 250 },
      bonus: {
        opened: '2026-10-01',
        spent: 2500,
        spend: 6000,
        by: '2027-01-01',
        points: 100000,
        dollars: 1000,
        met: '2026-11',
      },
      bonus_received: '2025-06',
    }
  })
  return {
    version: 1,
    valuations: Object.fromEntries(
      catalog.currencies.map((c) => [
        c.id,
        {
          value: 1.5,
          range: [1, 2] as [number, number],
          redemption: 'Transfers to airline partners for business class seats',
        },
      ]),
    ),
    memberships: catalog.memberships.map((m) => m.id),
    skipped_issuers: [...new Set(catalog.cards.map((c) => c.issuer))],
    cards,
    past_cards: catalog.cards.slice(60, 160).map((c) => ({
      id: c.id,
      opened: '2019-04',
      closed: '2022-05',
      bonus_received: '2019-07' as const,
      bonus_met: '2019-06',
    })),
  }
}

const allSpending = Object.fromEntries(
  TYPICAL_MONTHLY_SPEND.map((t) => [t.what, t.monthly * 3]),
)
const manyBills = Array.from({ length: 40 }, (_, i) => ({
  key: `bill-${String(i)}`,
  monthly: 123.45,
}))

describe('the copy written to iCloud', () => {
  test('holds the wallet, My spending, Bills picks and "Compared with", and nothing else given', () => {
    const text = written({
      wallet: example,
      spending: { Groceries: 600 },
      bills: [{ key: 'phone', monthly: 85 }, { key: 'internet' }],
      against: 'cards',
      applePayLog: [{ merchant: 'Costco', amount: 120 }],
      recents: ['Whole Foods'],
      score: 71,
    } as Parameters<typeof walletCopy>[0])
    const file = JSON.parse(text) as Record<string, unknown>
    expect(Object.keys(file).sort()).toEqual([
      'against',
      'bills',
      'format',
      'saved',
      'spending',
      'wallet',
    ])
    expect(file.format).toBe(WALLET_COPY_FORMAT)
    expect(file.saved).toBe(today)
    expect(file.spending).toEqual({ Groceries: 600 })
    expect(file.bills).toEqual([
      { key: 'phone', monthly: 85 },
      { key: 'internet', monthly: null },
    ])
    expect(file.against).toBe('cards')
    expect((file.wallet as Wallet).cards.map((h) => h.id)).toEqual(
      example.cards.map((h) => h.id),
    )
  })

  test('an emptied wallet still writes a copy, with no wallet in it', () => {
    const file = JSON.parse(written({ wallet: null })) as { wallet: unknown }
    expect(file.wallet).toBeNull()
  })

  test('is never written over a copy this app cannot read', () => {
    const newer = JSON.stringify({
      ...(JSON.parse(written({ wallet: example })) as object),
      format: WALLET_COPY_FORMAT + 1,
    })
    expect(
      walletCopy({ wallet: ids('amex-gold'), current: newer, today }),
    ).toMatchObject({ write: null })
    for (const damaged of ['{', '[]', '{"format":1}', 'null'])
      expect(
        walletCopy({ wallet: ids('amex-gold'), current: damaged, today }),
        damaged,
      ).toMatchObject({ write: null })
    const unknownField = JSON.stringify({
      format: WALLET_COPY_FORMAT,
      saved: today,
      wallet: { version: 1, cards: [{ id: 'amex-gold', new_field: 1 }] },
    })
    expect(
      walletCopy({ wallet: ids('amex-gold'), current: unknownField, today }),
    ).toMatchObject({ write: null })
  })

  test('writes over a readable copy only when something in it changes', () => {
    const current = written({ wallet: example, spending: { Groceries: 600 } })
    expect(
      walletCopy({
        wallet: example,
        spending: { Groceries: 600 },
        current,
        today: '2026-12-20',
      }).write,
    ).toBeNull()
    expect(
      walletCopy({
        wallet: example,
        spending: { Groceries: 700 },
        current,
        today,
      }).write,
    ).not.toBeNull()
  })

  test('the largest plausible wallet fits far under the store limits', () => {
    const w = largestWallet()
    const { write, bytes } = walletCopy({
      wallet: w,
      spending: allSpending,
      bills: manyBills,
      against: 'baseline',
      today,
    })
    expect(write).not.toBeNull()
    expect(bytes).toBeLessThan(WALLET_COPY_MAX_BYTES / 4)
    expect(WALLET_COPY_MAX_BYTES).toBeLessThan(1024 * 1024)
  })

  test('a copy that would not fit is skipped, and the phone keeps its wallet', () => {
    const w = largestWallet()
    const huge: Wallet = {
      ...w,
      valuations: Object.fromEntries(
        Array.from({ length: 2000 }, (_, i) => [
          `currency-${String(i)}`,
          { value: 1, redemption: 'x'.repeat(500) },
        ]),
      ),
    }
    const result = walletCopy({ wallet: huge, today })
    expect(result.write).toBeNull()
    expect(result.bytes).toBeGreaterThan(WALLET_COPY_MAX_BYTES)
  })
})

describe('the offer after a reinstall', () => {
  test('no copy, or one this app cannot read, offers nothing yet', () => {
    expect(restoreOffer({})).toEqual({ kind: 'none' })
    expect(restoreOffer({ copy: '' })).toEqual({ kind: 'none' })
    expect(restoreOffer({ copy: '{' })).toEqual({ kind: 'none' })
    const newer = JSON.stringify({
      ...(JSON.parse(written({ wallet: example })) as object),
      format: WALLET_COPY_FORMAT + 1,
    })
    expect(restoreOffer({ copy: newer })).toEqual({ kind: 'none' })
  })

  test('an empty phone is offered the cards: Restore my wallet or Start fresh', () => {
    const copy = written({ wallet: example })
    const offer = restoreOffer({ copy })
    if (offer.kind !== 'offer') throw new Error(offer.kind)
    expect(offer.title).toBe('Welcome back')
    expect(offer.message).toBe(
      'Your wallet from Dec 13, 2026 is saved in your iCloud.',
    )
    expect(offer.cards.map((c) => c.id)).toEqual(example.cards.map((h) => h.id))
    expect(offer.cards.every((c) => !c.held)).toBe(true)
    expect(offer.restore).toBe('Restore my wallet')
    expect(offer.fresh).toBe('Start fresh')
    expect(offer.add).toBeNull()
    expect(offer.replace).toBeNull()
    expect(offer.unknown).toBeNull()
  })

  test('a phone that already has cards is offered adding the others or replacing its own', () => {
    const copy = written({ wallet: example })
    const [first] = example.cards
    const offer = restoreOffer({ copy, wallet: ids(sure(first).id) })
    if (offer.kind !== 'offer') throw new Error(offer.kind)
    const others = example.cards.length - 1
    expect(offer.message).toBe(
      'Your wallet from Dec 13, 2026 is saved in your iCloud. This phone has 1 card now.',
    )
    expect(offer.restore).toBeNull()
    expect(offer.add).toBe(`Add ${String(others)} cards`)
    expect(offer.replace).toBe('Replace my wallet')
    expect(offer.confirmReplace?.message).toBe(
      `The card on this phone and its settings will be replaced by the ${String(example.cards.length)} cards from iCloud.`,
    )
    expect(offer.fresh).toBe("Keep this phone's cards")
    expect(offer.cards.at(-1)).toMatchObject({ id: sure(first).id, held: true })
    expect(offer.held).toBe('On this phone')
  })

  test('nothing to bring back settles it: a copy with no cards, or one whose cards are all here', () => {
    expect(restoreOffer({ copy: written({ wallet: null }) })).toEqual({
      kind: 'settle',
    })
    expect(
      restoreOffer({ copy: written({ wallet: example }), wallet: example }),
    ).toEqual({ kind: 'settle' })
  })

  test("cards the phone's card data doesn't have yet are said, not dropped", () => {
    const copy = JSON.stringify({
      format: WALLET_COPY_FORMAT,
      saved: today,
      wallet: {
        version: 1,
        cards: [{ id: 'amex-gold' }, { id: 'no-such-card' }],
      },
    })
    const offer = restoreOffer({ copy })
    if (offer.kind !== 'offer') throw new Error(offer.kind)
    expect(offer.cards.map((c) => c.id)).toEqual(['amex-gold'])
    expect(offer.unknown).toBe(
      "1 card isn't in the app's card data yet. It shows once the app has newer card data.",
    )
    const restored = applyRestore({ copy, mode: 'restore' })
    if (!restored.ok) throw new Error(restored.error)
    expect(restored.wallet?.cards.map((h) => h.id)).toEqual([
      'amex-gold',
      'no-such-card',
    ])
  })
})

describe('restoring', () => {
  test('Restore brings back the wallet as it was saved, with My spending, Bills and "Compared with"', () => {
    const saved = dated(example)
    const copy = written({
      wallet: saved,
      spending: { Groceries: 600 },
      bills: [{ key: 'phone', monthly: 85 }],
      against: 'baseline',
    })
    const restored = applyRestore({
      copy,
      mode: 'restore',
      today: '2027-02-01',
    })
    if (!restored.ok) throw new Error(restored.error)
    expect(restored.wallet).toEqual(
      (JSON.parse(copy) as { wallet: unknown }).wallet,
    )
    expect(restored.wallet?.cards.map((h) => h.added)).toEqual(
      saved.cards.map((h) => h.added),
    )
    expect(restored.spending).toEqual({ Groceries: 600 })
    expect(restored.bills).toEqual([{ key: 'phone', monthly: 85 }])
    expect(restored.against).toBe('baseline')
  })

  test("Add keeps the phone's cards and settings and adds the others as saved", () => {
    const saved = dated(example)
    const copy = written({
      wallet: saved,
      spending: { Groceries: 600, Restaurants: 300 },
      bills: [{ key: 'phone', monthly: 85 }],
      against: 'baseline',
    })
    const [first] = saved.cards
    const phone = {
      ...ids(sure(first).id),
      cards: [{ id: sure(first).id, checkout_label: 'Blue one' }],
    }
    const restored = applyRestore({
      copy,
      mode: 'add',
      wallet: phone,
      spending: { Groceries: 900 },
      against: 'cards',
      today: '2027-02-01',
    })
    if (!restored.ok) throw new Error(restored.error)
    const cards = sure(restored.wallet).cards
    expect(cards.map((h) => h.id)).toEqual(saved.cards.map((h) => h.id))
    expect(cards[0]?.checkout_label).toBe('Blue one')
    expect(cards.slice(1).map((h) => h.added)).toEqual(
      saved.cards.slice(1).map((h) => h.added),
    )
    expect(restored.spending).toEqual({ Groceries: 900, Restaurants: 300 })
    expect(restored.bills).toEqual([{ key: 'phone', monthly: 85 }])
    expect(restored.against).toBe('cards')
  })

  test("Replace puts the copy in place of the phone's wallet", () => {
    const copy = written({ wallet: example, against: 'cards' })
    const restored = applyRestore({
      copy,
      mode: 'replace',
      wallet: ids('amex-gold'),
      spending: { Groceries: 900 },
    })
    if (!restored.ok) throw new Error(restored.error)
    expect(restored.wallet?.cards.map((h) => h.id)).toEqual(
      example.cards.map((h) => h.id),
    )
    expect(restored.spending).toEqual({})
    expect(restored.against).toBe('cards')
  })

  test('a copy this app cannot read is refused, and nothing changes', () => {
    const newer = JSON.stringify({
      ...(JSON.parse(written({ wallet: example })) as object),
      format: WALLET_COPY_FORMAT + 1,
    })
    expect(applyRestore({ copy: newer, mode: 'restore' })).toEqual({
      ok: false,
      error:
        "This copy of your wallet can't be read by this version of earnrate.",
    })
  })
})
