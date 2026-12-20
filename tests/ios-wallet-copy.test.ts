import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import {
  applyLogged,
  applyRestore,
  preview,
  reminders,
  walletHome,
  restoreOffer,
  useCatalog,
  WALLET_COPY_FORMAT,
  WALLET_COPY_MAX_BYTES,
  walletCopy,
} from '../ios/engine/entry.ts'
import { TYPICAL_MONTHLY_SPEND } from '../src/engine/simulate.ts'
import { addToWallet } from '../src/engine/wallet-change.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import type { Wallet } from '../src/schema/wallet.ts'
import { novemberHistory } from './ios-app-text-helpers.ts'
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

const reversed = (x: unknown): unknown =>
  Array.isArray(x)
    ? x.map(reversed)
    : x !== null && typeof x === 'object'
      ? Object.fromEntries(
          Object.entries(x)
            .reverse()
            .map(([k, v]) => [k, reversed(v)]),
        )
      : x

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

test('adopted monthly amounts restore like manual amounts without local history', () => {
  const wallet = ids('amex-gold', 'chase-freedom-flex')
  sure(wallet.cards[0]).anniversary = '01-08'
  sure(wallet.cards[0]).opened = '2024-01-08'
  const request = { ...novemberHistory, wallet, spending: { Dining: 0 } }
  const result = applyLogged({
    ...request,
    selected: ['Groceries'],
    revision: preview(request).revision,
  })
  expect(result.status).toBe('applied')
  expect(result.evidence.Groceries?.months).toHaveLength(1)
  const manual = { wallet, today, spending: { Groceries: 650, Dining: 0 } }
  const adopted = {
    ...request,
    today,
    spending: result.overrides,
    evidence: result.evidence,
    revision: result.preview.revision,
  }
  const copy = written(adopted)
  expect(JSON.parse(copy)).toEqual(JSON.parse(written(manual)))
  const restored = applyRestore({ copy, mode: 'restore', today })
  if (!restored.ok) throw new Error(restored.error)
  expect(restored.spending).toEqual(manual.spending)
  expect(restored).not.toHaveProperty('evidence')
  expect(restored).not.toHaveProperty('totals')
  const home = walletHome(manual)
  const scheduled = reminders(manual)
  expect(home.todo.some((r) => r.opens === 'keep')).toBe(true)
  expect(scheduled.reminders.some((r) => r.opens === 'keep')).toBe(true)
  for (const spending of [result.overrides, restored.spending]) {
    expect(walletHome({ wallet, today, spending })).toEqual(home)
    expect(reminders({ wallet, today, spending })).toEqual(scheduled)
  }
})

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

// One phone's side of iCloud, as `writeCopy` in AppModel.swift keeps it:
// the copy, and the key of what this phone last wrote (`walletCopyWrote`).
type Cloud = { copy?: string }
type Prefs = { last?: string }
type Contents = Omit<Parameters<typeof walletCopy>[0], 'current' | 'launch'>

function sync(
  phone: Contents,
  cloud: Cloud,
  prefs: Prefs,
  launch: boolean,
): boolean {
  const result = walletCopy({
    today,
    ...phone,
    current: cloud.copy,
    launch,
    last: prefs.last,
  })
  if (result.write !== null) cloud.copy = result.write
  if (result.write !== null || result.same) prefs.last = sure(result.key)
  return result.write !== null
}

const keyOf = (phone: Contents) => sure(walletCopy({ today, ...phone }).key)

describe('a launch', () => {
  let a: Contents
  let b: Contents
  beforeAll(() => {
    a = { wallet: example, spending: { Groceries: 600 } }
    b = { wallet: example, spending: { Groceries: 900 } }
  })

  test('writes when this phone has never written', () => {
    const cloud: Cloud = { copy: written(b) }
    expect(sync(a, cloud, {}, true)).toBe(true)
    expect(JSON.parse(sure(cloud.copy))).toMatchObject({
      spending: { Groceries: 600 },
    })
    expect(sync(a, {}, {}, true)).toBe(true)
  })

  test("doesn't write when this phone's contents are what it last wrote, whatever another phone saved since", () => {
    const cloud: Cloud = {}
    const prefs: Prefs = {}
    expect(sync(a, cloud, prefs, true)).toBe(true)
    const other = written(b)
    cloud.copy = other
    for (let i = 0; i < 3; i++) expect(sync(a, cloud, prefs, true)).toBe(false)
    expect(cloud.copy).toBe(other)
  })

  test('writes again when its copy is gone from iCloud, though nothing here changed', () => {
    const cloud: Cloud = {}
    const prefs: Prefs = {}
    expect(sync(a, cloud, prefs, true)).toBe(true)
    expect(sync(a, cloud, prefs, true)).toBe(false)
    const gone: Cloud = {}
    expect(sync(a, gone, prefs, true)).toBe(true)
    expect(JSON.parse(sure(gone.copy))).toMatchObject({
      spending: { Groceries: 600 },
    })
  })

  test('writes once this phone changed something since it last wrote', () => {
    const cloud: Cloud = {}
    const prefs: Prefs = {}
    sync(a, cloud, prefs, true)
    cloud.copy = written(b)
    const changed = { ...a, bills: [{ key: 'phone', monthly: 85 }] }
    expect(sync(changed, cloud, prefs, true)).toBe(true)
    expect(JSON.parse(sure(cloud.copy))).toMatchObject({
      spending: { Groceries: 600 },
      bills: [{ key: 'phone', monthly: 85 }],
    })
    expect(sync(changed, cloud, prefs, true)).toBe(false)
  })

  test('after Start fresh the old copy stays through reopens until something changes', () => {
    const old = written({ wallet: example, spending: { Groceries: 600 } })
    const cloud: Cloud = { copy: old }
    const fresh: Contents = { wallet: null }
    const prefs: Prefs = { last: keyOf(fresh) }
    for (let i = 0; i < 3; i++)
      expect(sync(fresh, cloud, prefs, true), `launch ${String(i)}`).toBe(false)
    expect(cloud.copy).toBe(old)
    const added: Contents = { wallet: ids('amex-gold') }
    expect(sync(added, { ...cloud }, { ...prefs }, true)).toBe(true)
    expect(sync(added, cloud, prefs, false)).toBe(true)
    expect(JSON.parse(sure(cloud.copy))).toMatchObject({
      wallet: { cards: [{ id: 'amex-gold' }] },
    })
  })

  test('a save writes whenever the copy differs from the phone, as it did before', () => {
    const cloud: Cloud = {}
    const prefs: Prefs = {}
    sync(a, cloud, prefs, false)
    cloud.copy = written(b)
    expect(sync(a, cloud, prefs, false)).toBe(true)
    expect(JSON.parse(sure(cloud.copy))).toMatchObject({
      spending: { Groceries: 600 },
    })
    expect(sync(a, cloud, prefs, false)).toBe(false)
  })

  test("finding the phone's own contents in iCloud counts as written", () => {
    const prefs: Prefs = {}
    expect(sync(a, { copy: written(a) }, prefs, true)).toBe(false)
    expect(prefs.last).toBe(keyOf(a))
  })
})

describe('the content key', () => {
  let saved: Contents
  beforeAll(() => {
    saved = {
      wallet: example,
      spending: { Groceries: 600, Restaurants: 300 },
      bills: [{ key: 'phone', monthly: 85 }],
      against: 'cards',
    }
  })

  test('ignores key order and filled-in defaults, as the equality check does', () => {
    expect(
      keyOf({
        ...saved,
        wallet: reversed(example),
        spending: { Restaurants: 300, Groceries: 600 },
      }),
    ).toBe(keyOf(saved))
    expect(
      keyOf({ wallet: { version: 1, cards: [{ id: 'amex-gold' }] } }),
    ).toBe(keyOf({ wallet: ids('amex-gold') }))
    expect(keyOf({ ...saved, today: '2027-03-01' })).toBe(keyOf(saved))
  })

  test('differs when a card setting, membership, spending, bills or pick differs', () => {
    const [first, ...rest] = example.cards
    const changed = {
      'card setting': {
        ...saved,
        wallet: {
          ...example,
          cards: [{ ...sure(first), checkout_label: 'Blue one' }, ...rest],
        },
      },
      membership: { ...saved, wallet: { ...example, memberships: [] } },
      spending: { ...saved, spending: { Groceries: 601, Restaurants: 300 } },
      bills: { ...saved, bills: [{ key: 'phone', monthly: 86 }] },
      pick: { ...saved, against: 'baseline' },
    }
    const base = keyOf(saved)
    for (const [what, phone] of Object.entries(changed))
      expect(keyOf(phone), what).not.toBe(base)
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

  test('Start fresh on an empty phone asks once before the copy is replaced', () => {
    const offer = restoreOffer({ copy: written({ wallet: example }) })
    if (offer.kind !== 'offer') throw new Error(offer.kind)
    expect(offer.confirmFresh).toEqual({
      title: 'Start fresh?',
      message:
        'Your wallet in iCloud will be replaced once you change anything.',
      fresh: 'Start fresh',
    })
  })

  test("Keep this phone's cards asks once, whether the copy adds cards or only settings", () => {
    const keepAsk = {
      title: 'Keep these cards?',
      message:
        'Your wallet in iCloud will be replaced once you change anything.',
      fresh: 'Keep',
    }
    const [first] = example.cards
    const adding = restoreOffer({
      copy: written({ wallet: example }),
      wallet: ids(sure(first).id),
    })
    if (adding.kind !== 'offer') throw new Error(adding.kind)
    expect(adding.add).not.toBeNull()
    expect(adding.confirmFresh).toEqual(keepAsk)
    const same = restoreOffer({
      copy: written({ wallet: example, spending: { Groceries: 600 } }),
      wallet: example,
    })
    if (same.kind !== 'offer') throw new Error(same.kind)
    expect(same.add).toBeNull()
    expect(same.fresh).toBe("Keep this phone's cards")
    expect(same.confirmFresh).toEqual(keepAsk)
  })

  test('a copy with nothing in it settles it', () => {
    expect(restoreOffer({ copy: written({ wallet: null }) })).toEqual({
      kind: 'settle',
    })
    expect(
      restoreOffer({
        copy: written({ wallet: { version: 1, cards: [] }, bills: [] }),
        wallet: example,
      }),
    ).toEqual({ kind: 'settle' })
  })

  test('a copy with no cards but My spending is offered to an empty phone in one line', () => {
    const copy = written({ wallet: null, spending: { Groceries: 600 } })
    const offer = restoreOffer({ copy })
    if (offer.kind !== 'offer') throw new Error(offer.kind)
    expect(offer).toMatchObject({
      title: 'Welcome back',
      message: 'My spending is in your iCloud.',
      cards: [],
      also: null,
      unknown: null,
      restore: null,
      add: 'Restore',
      replace: null,
      fresh: 'Start fresh',
      confirmFresh: { title: 'Start fresh?' },
    })
    const restored = applyRestore({ copy, mode: 'add' })
    if (!restored.ok) throw new Error(restored.error)
    expect(restored).toMatchObject({
      wallet: null,
      spending: { Groceries: 600 },
      bills: [],
      against: null,
    })
  })

  test("a copy with no cards but memberships is offered to a phone with cards, and Restore keeps the phone's", () => {
    const copy = written({
      wallet: { version: 1, cards: [], memberships: ['costco'] },
    })
    const offer = restoreOffer({ copy, wallet: ids('amex-gold') })
    if (offer.kind !== 'offer') throw new Error(offer.kind)
    expect(offer).toMatchObject({
      message: 'Your saved settings are in your iCloud.',
      cards: [],
      add: 'Restore',
      restore: null,
      replace: null,
      fresh: "Keep this phone's cards",
      confirmFresh: { title: 'Keep these cards?', fresh: 'Keep' },
    })
    const restored = applyRestore({
      copy,
      mode: 'add',
      wallet: ids('amex-gold'),
      spending: { Groceries: 900 },
    })
    if (!restored.ok) throw new Error(restored.error)
    expect(restored.wallet?.cards.map((h) => h.id)).toEqual(['amex-gold'])
    expect(restored.wallet?.memberships).toEqual(['costco'])
    expect(restored.spending).toEqual({ Groceries: 900 })
  })

  test('the one line names what a copy with no cards holds', () => {
    const line = (c: Contents) => {
      const offer = restoreOffer({ copy: written(c) })
      if (offer.kind !== 'offer') throw new Error(offer.kind)
      return offer.message
    }
    expect(
      line({
        wallet: null,
        spending: { Groceries: 600 },
        bills: [{ key: 'phone', monthly: 85 }],
        against: 'baseline',
      }),
    ).toBe(
      'Your saved settings, My spending and your bills are in your iCloud.',
    )
    expect(line({ wallet: null, bills: [{ key: 'phone', monthly: 85 }] })).toBe(
      'Your bills are in your iCloud.',
    )
    expect(line({ wallet: null, against: 'cards' })).toBe(
      'Your saved settings are in your iCloud.',
    )
  })

  test('a copy with no cards equal to the phone settles it', () => {
    const saved = { wallet: null, spending: { Groceries: 600 } }
    expect(restoreOffer({ copy: written(saved), ...saved })).toEqual({
      kind: 'settle',
    })
  })

  test('a copy the same as the phone settles it, whatever order its keys come in', () => {
    const saved = {
      wallet: example,
      spending: { Groceries: 600, Restaurants: 300 },
      bills: [{ key: 'phone', monthly: 85 }],
      against: 'cards',
    }
    expect(
      restoreOffer({
        copy: written(saved),
        ...saved,
        spending: { Restaurants: 300, Groceries: 600 },
        wallet: reversed(example),
      }),
    ).toEqual({ kind: 'settle' })
  })

  test('the same cards with other settings, spending, bills or pick are offered, never settled', () => {
    const saved = {
      wallet: example,
      spending: { Groceries: 600 },
      bills: [{ key: 'phone', monthly: 85 }],
      against: 'cards',
    }
    const copy = written(saved)
    const [first, ...rest] = example.cards
    const phones = {
      settings: {
        ...saved,
        wallet: {
          ...example,
          cards: [{ ...sure(first), checkout_label: 'Blue one' }, ...rest],
        },
      },
      memberships: { ...saved, wallet: { ...example, memberships: [] } },
      spending: { ...saved, spending: {} },
      bills: { ...saved, bills: [] },
      pick: { ...saved, against: 'baseline' },
    }
    for (const [what, phone] of Object.entries(phones)) {
      const offer = restoreOffer({ copy, ...phone })
      if (offer.kind !== 'offer') throw new Error(`${what}: ${offer.kind}`)
      expect(offer.add, what).toBeNull()
      expect(offer.restore, what).toBeNull()
      expect(offer.replace, what).toBe('Replace my wallet')
      expect(offer.confirmReplace?.title, what).toBe('Replace your wallet?')
      expect(offer.fresh, what).toBe("Keep this phone's cards")
      expect(
        offer.cards.every((c) => c.held),
        what,
      ).toBe(true)
    }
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
  test.each([{ points: 32100 }, { dollars: 325.75 }])(
    'keeps the exact personal offer %j in a format 1 copy',
    (reward) => {
      const bonus = {
        opened: '2026-10-15',
        by: '2027-01-31',
        spend: 2100,
        spent: 2175.25,
        met: '2026-11',
        ...reward,
      }
      const added = addToWallet(
        catalog,
        null,
        { id: 'amex-gold', bonus, bonusReceived: '2026-12' },
        today,
      )
      if (!added.ok) throw new Error(added.error)
      const copy = written({ wallet: added.wallet })
      const file = JSON.parse(copy) as { format: number; wallet: Wallet }
      expect(file.format).toBe(1)
      expect(file.wallet.cards[0]?.bonus).toStrictEqual(bonus)
      const restored = applyRestore({ copy, mode: 'restore', today })
      if (!restored.ok) throw new Error(restored.error)
      expect(restored.wallet?.cards[0]?.bonus).toStrictEqual(bonus)
      expect(restored.wallet?.cards[0]?.bonus_received).toBe('2026-12')
    },
  )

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

const swift = (file: string) =>
  readFile(path.join(ROOT, 'ios/earnrate/earnrate', file), 'utf8')

// The body of the first `func <name>`, braces balanced.
function block(source: string, head: string): string {
  const start = source.indexOf(head)
  if (start < 0) throw new Error(`No ${head}`)
  const open = source.indexOf('{', start)
  let depth = 0
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++
    if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1)
  }
  throw new Error(`${head} never closes`)
}

describe('the app', () => {
  test('a restore settles the phone only after its wallet is saved', async () => {
    const restore = block(await swift('AppModel.swift'), 'func restoreCopy(')
    const settled = restore.indexOf('WalletCopy.settled = true')
    const welcomed = restore.indexOf('forKey: Self.welcomedKey')
    expect(restore.match(/WalletCopy\.settled = true/g)).toHaveLength(1)
    for (const step of [
      'try wallet.save(',
      'try wallet.clear()',
      'Self.save(amounts',
      'setBillPicks(',
      'setFeeAgainst(',
    ])
      expect(restore.indexOf(step), step).toBeLessThan(settled)
    expect(welcomed).toBeGreaterThan(settled)
    expect(restore.indexOf('walletCopyChanged()')).toBeGreaterThan(settled)
  })

  test('Welcome back waits while any sheet is up, the welcome aside', async () => {
    const look = block(await swift('AppModel.swift'), 'func lookForCopy()')
    expect(look).toContain('showingWelcome || !Self.presenting')
  })

  test('the fee section falls back to the section as it opened, never a spinner', async () => {
    const show = block(await swift('CardPageView.swift'), 'func showFee()')
    expect(show).toContain('feeView = next ?? fee.section.view')
    expect(show).toContain('feeView = fee?.section.view')
  })

  test('"Compared with" shows the comparison on screen, not the one remembered', async () => {
    const rows = block(await swift('CardPageView.swift'), 'func feeRows(')
    expect(rows).toContain(
      'FeeCheckAgainst(against: choice, selected: Binding(get: { choice.selected }',
    )
    expect(rows).not.toContain('model.feeAgainst ?? choice.selected')
  })
})

describe("Easy mode's saved rules", () => {
  test('stay out of the copy, whatever the app hands the engine', () => {
    const text = written({
      wallet: example,
      easy: { defaultId: 'citi-double-cash' },
      easyMode: { format: 1, defaultId: 'citi-double-cash', saved: today },
    } as Parameters<typeof walletCopy>[0])
    expect(text).not.toMatch(/easy|defaultId/i)
  })

  test('the app never sends them with the copy or keeps them in the wallet', async () => {
    const app = await swift('AppModel.swift')
    expect(block(app, 'private func copyFields(')).not.toMatch(/easy/i)
    expect(block(app, 'private var copySettings')).not.toMatch(/easy/i)
    expect(await swift('WalletCopy.swift')).not.toMatch(/easy/i)
    const store = await swift('EasyModeStore.swift')
    expect(store).toContain('"easy-mode.json"')
    expect(store).toContain('isExcludedFromBackup = true')
    expect(store).not.toMatch(
      /WalletFile|NSUbiquitousKeyValueStore|groupContainer/,
    )
  })

  test('a replacing restore or move turns them off; adding cards checks them', async () => {
    const app = await swift('AppModel.swift')
    expect(block(app, 'func restoreCopy(_ copy')).toContain(
      'draft.replaces = mode != "add"',
    )
    expect(block(app, 'func applyMove(')).toContain('replaces: replace)')
    expect(app).toMatch(
      /replaced: \{ \[unowned self\] in\s*try easy\.reset\(notice: nil\)/,
    )
    const commit = await swift('PurchaseCommit.swift')
    const finish = block(commit, 'private func finish(')
    expect(finish.indexOf('try replaced()')).toBeLessThan(
      finish.indexOf('try cleanup()'),
    )
    expect(block(app, 'private func refreshWallet(')).toContain(
      'await checkEasy()',
    )
    const load = block(app, 'func loadEasy(')
    expect(load).toContain('easy.load(hasCards: hasCards)')
    expect(load).toContain('await checkEasy()')
  })
})
