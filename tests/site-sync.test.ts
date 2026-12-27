import { readFile } from 'node:fs/promises'
import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  addToWallet,
  removeFromWallet,
  updateInWallet,
  withMemberships,
  withValuations,
  type CardInput,
  type PastCardInput,
} from '../src/engine/wallet-change.ts'
import { loadCatalog } from '../src/data/load.ts'
import { JsonWalletStore } from '../src/data/store.ts'
import { recommend } from '../src/engine/recommend.ts'
import { parseWalletYaml, walletYaml } from '../src/format/wallet-yaml.ts'
import { CardChange } from '../src/mcp/inputs.ts'
import { walletApi } from '../src/mcp/wallet-api.ts'
import {
  WalletCardSchema,
  WalletSchema,
  type Wallet,
  type WalletCard,
} from '../src/schema/wallet.ts'
import { normalizeWallet } from '../site/app/saved-wallet.ts'
import { openedChange } from '../site/app/bonus-change.ts'
import { SYNC_HEADER } from '../site/api.ts'
import {
  addOp,
  applyLocally,
  changeAfterStop,
  changedDay,
  changeLanded,
  combineOps,
  editState,
  firstConnection,
  heldToInput,
  importOp,
  keepClaudeSettings,
  membershipsOp,
  newCodePage,
  pointValueOp,
  removeOp,
  restoreOp,
  syncRequest,
  disconnect,
  syncReturn,
  signInStarted,
  takeSignInStarted,
  updateOp,
  walletDifferences,
  type LocalOp,
} from '../site/app/sync.ts'
import { purchase, TODAY } from './golden/fixtures.ts'
import { memoryBackend } from './helpers.ts'

const catalog = await loadCatalog()

const walletWith = (...ids: string[]): Wallet => {
  let w: Wallet | null = null
  for (const id of ids) {
    const change = addToWallet(catalog, w, { id }, TODAY)
    if (!change.ok) throw new Error(change.error)
    w = change.wallet
  }
  return w ?? { valuations: {}, memberships: [], cards: [] }
}

const run = (wallet: Wallet | null, ops: LocalOp[]): Wallet => {
  let w = wallet
  for (const op of ops) {
    const change = applyLocally(catalog, w, op, TODAY)
    if (!change.ok) throw new Error(change.error)
    w = change.wallet
  }
  if (!w) throw new Error('no wallet')
  return w
}

describe('fixed welcome credits with older browser tabs', () => {
  const id = 'chase-freedom-unlimited'
  const terms = {
    opened: '2026-09-30',
    spent: 50,
    by: '2027-01-15',
    spend: 1750,
    dollars: 100,
  }
  const fixed = WalletSchema.parse({
    valuations: { UR: 2 },
    cards: [
      { id, bonus: { ...terms, statement_credit: true } },
      { id: 'chase-sapphire-preferred' },
      { id: 'amex-blue-cash-preferred' },
    ],
  })
  const yaml = walletYaml(fixed)
  const update = updateOp({ id, bonus: { ...terms, statementCredit: true } })
  const restore = restoreOp(
    catalog,
    WalletCardSchema.parse(fixed.cards[0]),
    TODAY,
  )

  test('a reader dropping unknown bonus keys would turn a $100 credit into $200 and flip the pick', () => {
    const prior = normalizeWallet({
      ...fixed,
      cards: fixed.cards.map((card) =>
        card.bonus ? { ...card, bonus: terms } : card,
      ),
    })
    const current = normalizeWallet(fixed)
    if (!prior || !current) throw new Error('missing wallet')
    const shop = purchase('Whole Foods', { date: '2026-12-15', amount: 5000 })
    expect(recommend(catalog, prior, shop).bonus).toMatchObject({
      cardId: id,
      value: 200,
      costHere: 150,
    })
    expect(current).toEqual(fixed)
    expect(recommend(catalog, current, shop).decision?.cardId).toBe(
      'amex-blue-cash-preferred',
    )
  })

  test('local changes and YAML imports refuse fixed rewards before saving', () => {
    expect(parseWalletYaml(yaml, catalog)).toMatch(/fixed statement credit/i)
    expect(applyLocally(catalog, walletWith(id), update, TODAY).ok).toBe(false)
    expect(applyLocally(catalog, null, restore, TODAY).ok).toBe(false)
  })

  test('a hosted wallet that already contains a fixed credit refuses changes before writing', async () => {
    const store = new JsonWalletStore(
      catalog,
      memoryBackend(),
      'your saved wallet',
    )
    const api = walletApi({ catalog, store, today: () => TODAY })
    await store.replace(fixed)
    for (const op of [
      addOp('amex-gold'),
      removeOp(id),
      importOp(walletYaml(walletWith('amex-gold'))),
    ]) {
      const reply = await api.change(op)
      expect(reply.status).toBe(422)
      expect(reply.body.error).toMatch(/fixed statement credit/i)
      expect(await store.load()).toEqual(fixed)
    }
  })

  test('sync refuses fixed credits on every input and never sends one to a cached tab', async () => {
    const store = new JsonWalletStore(
      catalog,
      memoryBackend(),
      'your saved wallet',
    )
    const api = walletApi({ catalog, store, today: () => TODAY })
    for (const op of [
      restore,
      importOp(yaml),
      { tool: 'add_card', input: update.input },
    ]) {
      expect((await api.change(op)).status).toBeGreaterThanOrEqual(400)
      expect(await store.load()).toBeNull()
    }
    expect((await api.change(addOp(id))).status).toBe(200)
    const before = await store.load()
    expect((await api.change(update)).status).toBe(400)
    expect(await store.load()).toEqual(before)
    await store.replace(fixed)
    const read = await api.read()
    expect(read.status).toBe(422)
    expect(read.body).not.toHaveProperty('wallet')
    expect(
      await syncRequest(null, () =>
        Promise.resolve(Response.json({ wallet: fixed })),
      ),
    ).toMatchObject({ kind: 'refused' })
  })
})

describe('the operation each control produces', () => {
  test('a cached bonus add without an added date still cannot reprice a saved reward', async () => {
    const store = new JsonWalletStore(
      catalog,
      memoryBackend(),
      'your saved wallet',
    )
    const api = walletApi({ catalog, store, today: () => TODAY })
    const input = {
      cardId: 'capital-one-savor',
      bonus: { opened: '2026-10-01', spent: 0, spend: 500, by: '2027-01-01' },
    }
    const op = { tool: 'add_card', input } as const
    const repriced = run(walletWith('amex-blue-cash-preferred'), [op])
    expect(repriced.cards[1]?.bonus?.dollars).toBe(200)
    const shop = purchase('Whole Foods', { date: '2026-12-15', amount: 500 })
    expect(recommend(catalog, repriced, shop).decision?.cardId).toBe(
      input.cardId,
    )
    const conflict = await api.change(op)
    expect(conflict.status).toBe(409)
    expect(
      await syncRequest(op, () =>
        Promise.resolve(
          Response.json(conflict.body, { status: conflict.status }),
        ),
      ),
    ).toEqual({ kind: 'refused', error: conflict.body.error })
    const gift = {
      cardId: 'chase-prime-visa',
      added: TODAY,
      bonus: { opened: '2026-09-01', spent: 0, spend: 0 },
    }
    expect((await api.change({ tool: 'add_card', input: gift })).status).toBe(
      409,
    )
    expect(await store.load()).toBeNull()
    const current = await syncRequest(op, async (_, init) => {
      const reply = await api.change(JSON.parse(init.body as string))
      return Response.json(reply.body, { status: reply.status })
    })
    expect(current.kind).toBe('ok')
    expect((await store.load())?.cards[0]?.bonus?.dollars).toBe(200)
  })

  test('synced Remove requires exact bonus terms even for clients advertising restore support', async () => {
    const id = 'amex-gold'
    const terms = {
      opened: '2026-09-01',
      spent: 125,
      spend: 1750,
      by: '2027-01-15',
    }
    const bonus = { ...terms, points: 5000 }
    const backend = memoryBackend()
    const store = new JsonWalletStore(catalog, backend, 'your saved wallet')
    const api = walletApi({ catalog, store, today: () => TODAY })
    const write = vi.spyOn(backend, 'write')
    const tab = WalletCardSchema.parse({ id, bonus })
    const remove = removeOp(tab, true)

    for (const actual of [
      undefined,
      { ...terms, dollars: 5000 },
      { ...bonus, spent: 126 },
      { ...bonus, spend: 1751 },
      { ...bonus, opened: '2026-09-02' },
      { ...bonus, by: '2027-01-16' },
      { ...bonus, met: '2026-10' },
    ]) {
      const current = WalletSchema.parse({ cards: [{ id, bonus: actual }] })
      await store.replace(current)
      write.mockClear()
      const refused = await api.change({ ...remove, supportsRestoreCard: true })
      expect(refused.status, JSON.stringify(actual)).toBe(422)
      expect(refused.body.error).toMatch(/refresh/i)
      expect(write).not.toHaveBeenCalled()
    }

    await store.replace(WalletSchema.parse({ cards: [tab] }))
    write.mockClear()
    for (const op of [
      removeOp(id),
      { tool: 'remove_card', input: { cardId: id } },
    ]) {
      const refused = await api.change({ ...op, supportsRestoreCard: true })
      expect(refused.status).toBe(422)
      expect(refused.body.error).toMatch(/refresh/i)
      expect(write).not.toHaveBeenCalled()
    }
    expect((await api.change(remove)).status).toBe(200)
    expect((await store.load())?.cards).toEqual([])
    expect((await api.change(addOp(id))).status).toBe(200)
    const flagOnly = await api.change({
      tool: 'remove_card',
      supportsRestoreCard: true,
      input: { cardId: id },
    })
    expect(flagOnly.status).toBe(422)
    expect(flagOnly.body.error).toMatch(/refresh/i)
    expect((await api.change(removeOp(id))).status).toBe(200)
  })

  test('synced reward-only edits keep spending progress', async () => {
    const store = new JsonWalletStore(
      catalog,
      memoryBackend(),
      'your saved wallet',
    )
    const api = walletApi({ catalog, store, today: () => TODAY })
    const id = 'amex-gold'
    const opened = '2026-09-01'
    const bonus = { opened, spent: 125, spend: 1750, by: '2027-01-15' }
    expect((await api.change(addOp(id))).status).toBe(200)
    expect((await api.change(updateOp({ id, bonus }))).status).toBe(200)
    const edit = updateOp({ id, bonus: { opened, points: 32100 } })
    const reply = await api.change(edit)
    expect(reply.status).toBe(200)
    expect(reply.body.message).toContain('$125 spent so far')
    expect((await store.load())?.cards[0]?.bonus).toStrictEqual({
      ...bonus,
      points: 32100,
    })
  })

  test('controls produce the hosted API change format', () => {
    expect(addOp('amex-gold')).toEqual({
      tool: 'add_card',
      input: { cardId: 'amex-gold' },
    })
    expect(
      updateOp({
        id: 'amex-gold',
        activated: [],
        opened: null,
        bonus: { opened: '2026-09-01', spent: 500 },
      }),
    ).toEqual({
      tool: 'update_card',
      input: {
        cardId: 'amex-gold',
        activated: [],
        opened: null,
        bonus: { opened: '2026-09-01', spent: 500 },
      },
    })
    expect(removeOp('amex-gold')).toEqual({
      tool: 'remove_card',
      input: { cardId: 'amex-gold', expectedBonus: null },
    })
    expect(membershipsOp(['costco'])).toEqual({
      tool: 'set_memberships',
      input: { memberships: ['costco'] },
    })
    expect(pointValueOp('MR', 1.6)).toEqual({
      tool: 'set_point_values',
      input: { values: { MR: 1.6 } },
    })
    expect(pointValueOp('MR', null).input).toEqual({ values: { MR: null } })
    expect(importOp('cards: []\n')).toEqual({
      tool: 'import_wallet',
      input: { yaml: 'cards: []\n', replace: true },
    })
  })

  test('applied locally, each one does what the old control computed', () => {
    const base = walletWith('amex-gold', 'usbank-cash-plus')
    const update = {
      id: 'usbank-cash-plus',
      picks: { 'five-percent': ['fast-food', 'cell-phone'] },
      activated: [],
    }
    const cases: [LocalOp, ReturnType<typeof applyLocally>][] = [
      [
        addOp('citi-double-cash'),
        addToWallet(catalog, base, { id: 'citi-double-cash' }, TODAY),
      ],
      [updateOp(update), updateInWallet(catalog, base, update, TODAY)],
      [removeOp('amex-gold'), removeFromWallet(base, 'amex-gold')],
      [membershipsOp(['costco']), withMemberships(catalog, base, ['costco'])],
      [pointValueOp('MR', 1.6), withValuations(catalog, base, { MR: 1.6 })],
    ]
    for (const [op, expected] of cases)
      expect(applyLocally(catalog, base, op, TODAY), op.tool).toEqual(expected)
  })

  test('refusals locally are the shared rules’ refusals', () => {
    const base = walletWith('amex-gold')
    const refused = applyLocally(
      catalog,
      base,
      removeOp('citi-double-cash'),
      TODAY,
    )
    expect(refused).toEqual(removeFromWallet(base, 'citi-double-cash'))
    expect(refused.ok).toBe(false)
    expect(applyLocally(catalog, null, addOp('not-a-card'), TODAY).ok).toBe(
      false,
    )
    expect(
      applyLocally(catalog, null, membershipsOp(['costco']), TODAY),
    ).toMatchObject({ ok: true, wallet: { memberships: ['costco'] } })
  })
})

describe('combining two wallets', () => {
  test('every card from both, Claude’s settings where a card is in both', () => {
    const claude = run(walletWith('amex-gold'), [
      updateOp({ id: 'amex-gold', checkoutLabel: 'Claude Gold' }),
      membershipsOp(['amazon-prime']),
      pointValueOp('MR', 2),
    ])
    const browser = run(walletWith('amex-gold', 'usbank-cash-plus'), [
      updateOp({ id: 'amex-gold', checkoutLabel: 'Browser Gold' }),
      updateOp({
        id: 'usbank-cash-plus',
        checkoutLabel: 'Cash+',
        picks: { 'five-percent': ['fast-food', 'cell-phone'] },
        capSpent: { 'five-percent-combined': 400 },
        bonus: { opened: '2026-09-01', spent: 250 },
      }),
      membershipsOp(['costco']),
      pointValueOp('MR', 1.2),
    ])
    const ops = combineOps(catalog, claude, browser, TODAY)
    expect(ops.map((o) => o.tool)).toEqual(['restore_card', 'set_memberships'])
    const combined = run(claude, ops)
    expect(combined.cards.map((c) => c.id)).toEqual([
      'amex-gold',
      'usbank-cash-plus',
    ])
    expect(combined.cards[0]?.checkout_label).toBe('Claude Gold')
    expect(combined.cards[1]).toEqual(browser.cards[1])
    expect(combined.memberships.sort()).toEqual(['amazon-prime', 'costco'])
    expect(combined.valuations).toEqual({ MR: 2 })
  })

  test('a point value only this browser set carries over', () => {
    const claude = run(walletWith('amex-gold'), [pointValueOp('MR', 2)])
    const browser = run(walletWith('chase-sapphire-preferred'), [
      pointValueOp('UR', 1.2),
      pointValueOp('MR', 1.5),
    ])
    const combined = run(claude, combineOps(catalog, claude, browser, TODAY))
    expect(combined.valuations).toEqual({ MR: 2, UR: 1.2 })
  })

  test("an earlier period's totals don't carry over, and its picks keep their period", () => {
    const browser = run(walletWith('usbank-cash-plus'), [
      updateOp({
        id: 'usbank-cash-plus',
        picks: { 'five-percent': ['fast-food', 'cell-phone'] },
        capSpent: { 'five-percent-combined': 400 },
      }),
    ])
    const held = browser.cards[0]
    if (!held) throw new Error('no card')
    const nextQuarter = '2027-01-05'
    expect(heldToInput(catalog, held, TODAY)).toMatchObject({
      chosen: held.chosen,
      capSpent: { 'five-percent-combined': 400 },
    })
    const later = heldToInput(catalog, held, nextQuarter)
    expect(later.chosen).toEqual(held.chosen)
    expect(later.capSpent).toBeUndefined()
  })

  test.each([
    { opened: '2026-09-01', spent: 500, met: '2026-10' },
    { opened: '2026-01-01', spent: 8000, met: '2026-10' },
  ])(
    'Undo rejects completion outside published Amex Gold terms %o',
    (bonus) => {
      const held = WalletCardSchema.parse({ id: 'amex-gold', bonus })
      expect(() => run(null, [restoreOp(catalog, held, TODAY)])).toThrow(
        /terms conflict/,
      )
    },
  )

  test('Undo keeps omitted terms on a completed Amex Gold bonus', () => {
    const bonus = { opened: '2026-09-01', spent: 8000, met: '2026-10' }
    const held = WalletCardSchema.parse({ id: 'amex-gold', bonus })
    const restored = run(null, [restoreOp(catalog, held, TODAY)])
    expect(restored.cards[0]?.bonus).toStrictEqual(bonus)
  })

  test.each([
    [{ opened: '2026-10-25' }, /opening date is in the future/],
    [{ by: '2026-08-31' }, /deadline on or after/],
    [{ met: '2026-11' }, /in the future/],
    [{ met: '2026-08' }, /terms conflict/],
    [{ by: '2026-09-30', met: '2026-10' }, /terms conflict/],
    [{ spend: 500, spent: 499, met: '2026-10' }, /terms conflict/],
    [
      { opened: '2026-10-01' },
      /opening date .* and its welcome bonus's .* differ/,
    ],
  ] as const)(
    'Undo and sync refuse inconsistent bonus dates %o',
    async (dates, mismatch) => {
      const held = WalletCardSchema.parse({
        id: 'amex-gold',
        opened: '2026-09-01',
        bonus: { opened: '2026-09-01', points: 5000, dollars: 50, ...dates },
      })
      const op = restoreOp(catalog, held, TODAY)
      expect(() => run(null, [op])).toThrow(mismatch)

      const store = new JsonWalletStore(
        catalog,
        memoryBackend(),
        'your saved wallet',
      )
      const api = walletApi({ catalog, store, today: () => TODAY })
      const reply = await api.change(op)
      expect(reply.status).toBe(422)
      expect(reply.body.error).toMatch(mismatch)
      expect(await store.load()).toBeNull()
    },
  )

  test.each([
    ['published zero-spend reward', 'chase-prime-visa', { dollars: 200 }],
    [
      'previous zero-spend reward',
      'chase-prime-visa',
      { spend: 0, dollars: 150 },
    ],
    ['both units', 'amex-gold', { points: 5000, dollars: 50 }],
    ['points on a cash card', 'usbank-cash-plus', { points: 5000 }],
  ] as const)('Undo and synced Combine restore %s', async (_, id, reward) => {
    const bonus = { opened: '2026-09-01', spent: 0, ...reward }
    const saved = WalletSchema.parse({ cards: [{ id, bonus }] })
    const [held] = saved.cards
    if (!held) throw new Error('no card')
    const restored = run(null, [restoreOp(catalog, held, TODAY)])
    expect(restored.cards[0]?.bonus).toStrictEqual(bonus)

    const store = new JsonWalletStore(
      catalog,
      memoryBackend(),
      'your saved wallet',
    )
    const api = walletApi({ catalog, store, today: () => TODAY })
    for (const op of combineOps(catalog, walletWith(), saved, TODAY))
      expect((await api.change(op)).status).toBe(200)
    expect((await store.load())?.cards[0]?.bonus).toStrictEqual(
      restored.cards[0]?.bonus,
    )
  })

  const hostedWith = async (id: string, bonus: WalletCard['bonus']) => {
    const store = new JsonWalletStore(
      catalog,
      memoryBackend(),
      'your saved wallet',
    )
    await store.replace(WalletSchema.parse({ cards: [{ id, bonus }] }))
    const saved = (await store.load())?.cards[0]
    if (!saved) throw new Error('no card')
    return {
      store,
      saved,
      api: walletApi({ catalog, store, today: () => TODAY }),
    }
  }
  const correction = (saved: WalletCard, date: string) =>
    updateOp({
      id: saved.id,
      ...openedChange(saved, date, {
        tracking: true,
        introRates: false,
        unsaved: '',
      }),
    })

  test("a synced date correction keeps an older wallet's reward past today's limits", async () => {
    const legacy = { spent: 400, spend: 3000, dollars: 100.125 }
    const { store, saved, api } = await hostedWith('amex-gold', {
      opened: '2026-09-01',
      ...legacy,
    })
    const reply = await api.change(correction(saved, '2026-09-03'))
    expect(reply.body.error).toBeUndefined()
    expect(reply.status).toBe(200)
    expect((await store.load())?.cards[0]?.bonus).toMatchObject({
      opened: '2026-09-03',
      ...legacy,
    })

    const entered = updateOp({
      id: 'amex-gold',
      bonus: { opened: '2026-09-03', dollars: 100.375 },
    })
    expect((await api.change(entered)).body.error).toMatch(/whole cents/)
    expect((await store.load())?.cards[0]?.bonus?.dollars).toBe(100.125)
  })

  test('a synced date correction keeps an imported reward entry would refuse', async () => {
    const cash = catalog.cards.find(
      (c) => c.currency === 'cash' && (c.welcome_offer?.spend ?? 0) > 0,
    )
    if (!cash) throw new Error('no cash back card with an offer')
    for (const [id, imported] of [
      ['amex-gold', { spent: 0, spend: 6000, points: 60_000, dollars: 50 }],
      [cash.id, { spent: 0, spend: 500, points: 20_000 }],
    ] as const) {
      const { store, saved, api } = await hostedWith(id, {
        opened: '2026-09-01',
        ...imported,
      })
      const reply = await api.change(correction(saved, '2026-09-03'))
      expect(reply.body.error).toBeUndefined()
      expect((await store.load())?.cards[0]?.bonus).toMatchObject({
        opened: '2026-09-03',
        ...imported,
      })
    }
  })

  test('a synced date correction keeps terms changed since the page loaded', async () => {
    const id = 'barclays-jetblue-plus'
    const { store, saved, api } = await hostedWith(id, {
      opened: '2026-09-01',
      spent: 0,
    })
    const claude = await store.updateCard(
      { id, bonus: { opened: '2026-09-01', points: 90_000, spend: 3000 } },
      TODAY,
    )
    if (!claude.ok) throw new Error(claude.error)
    const reply = await api.change(correction(saved, '2026-09-03'))
    expect(reply.body.error).toBeUndefined()
    expect((await store.load())?.cards[0]?.bonus).toMatchObject({
      opened: '2026-09-03',
      points: 90_000,
      spend: 3000,
    })
  })

  test("only earnrate.dev's update_card takes keepTerms", async () => {
    const { api } = await hostedWith('amex-gold', {
      opened: '2026-09-01',
      spent: 0,
    })
    const bonus = { opened: '2026-09-03', keepTerms: true }
    expect(CardChange.safeParse({ cardId: 'amex-gold', bonus }).success).toBe(
      false,
    )
    const unknown = await api.change({
      tool: 'update_card',
      input: { cardId: 'amex-gold', bonus: { ...bonus, kept: true } },
    })
    expect(unknown).toMatchObject({ status: 400, body: { error: /kept/ } })
  })

  test('sync refuses a new personal reward with both units', async () => {
    const store = new JsonWalletStore(
      catalog,
      memoryBackend(),
      'your saved wallet',
    )
    const api = walletApi({ catalog, store, today: () => TODAY })
    const id = 'amex-gold'
    const bonus = { opened: '2026-09-01', points: 5000, dollars: 50 }
    expect((await api.change(addOp(id))).status).toBe(200)
    expect((await api.change(updateOp({ id, bonus }))).body.error).toContain(
      'not both',
    )
  })

  test.each([
    { id: 'apple-card', reward: { dollars: 125 } },
    { id: 'amex-gold', reward: { points: 32100 } },
  ])(
    'Undo and synced Combine keep the personal reward for $id',
    async ({ id, reward }) => {
      const bonus = {
        opened: '2026-09-01',
        spent: 125,
        spend: 1750,
        by: '2027-01-15',
        ...reward,
      }
      const before = run(walletWith(id), [updateOp({ id, bonus })])
      const gone = run(before, [removeOp(id)])
      const held = before.cards[0]
      if (!held) throw new Error('no card')
      const undo = restoreOp(catalog, held, TODAY)
      expect(run(gone, [undo]).cards[0]?.bonus).toStrictEqual(bonus)

      const store = new JsonWalletStore(
        catalog,
        memoryBackend(),
        'your saved wallet',
      )
      const api = walletApi({ catalog, store, today: () => TODAY })
      for (const op of combineOps(catalog, gone, before, TODAY))
        expect((await api.change(op)).status).toBe(200)
      expect((await store.load())?.cards[0]?.bonus).toStrictEqual(bonus)
    },
  )

  test('Undo after Remove card puts back everything the card held', () => {
    const before = run(walletWith('amex-gold', 'usbank-cash-plus'), [
      updateOp({
        id: 'amex-gold',
        checkoutLabel: 'Gold',
        anniversary: '03-15',
        enrolled: ['dunkin', 'resy'],
        skippedCredits: ['dining'],
        creditUsed: { dunkin: 4 },
        bonus: { opened: '2026-09-01', spent: 1200 },
      }),
      updateOp({
        id: 'usbank-cash-plus',
        picks: { 'five-percent': ['fast-food', 'cell-phone'] },
        capSpent: { 'five-percent-combined': 400 },
      }),
    ])
    for (const held of before.cards) {
      const gone = run(before, [removeOp(held.id)])
      const back = run(gone, [restoreOp(catalog, held, TODAY)])
      expect(back.cards.find((c) => c.id === held.id)).toEqual(held)
    }
  })

  test('nothing to send when the browser adds nothing', () => {
    const claude = run(walletWith('amex-gold'), [membershipsOp(['costco'])])
    expect(combineOps(catalog, claude, walletWith('amex-gold'), TODAY)).toEqual(
      [],
    )
  })
})

describe('the first connection', () => {
  const empty: Wallet = { valuations: {}, memberships: [], cards: [] }

  test('asks only when both sides have different cards', () => {
    expect(
      firstConnection(walletWith('amex-gold'), walletWith('citi-double-cash')),
    ).toBe('ask')
    expect(
      firstConnection(walletWith('amex-gold'), walletWith('amex-gold')),
    ).toBe('same')
    const earlier = walletWith('amex-gold')
    expect(
      firstConnection(
        {
          ...earlier,
          cards: earlier.cards.map((c) => ({ ...c, added: '2026-01-02' })),
        },
        walletWith('amex-gold'),
      ),
    ).toBe('same')
    expect(firstConnection(walletWith('amex-gold'), null)).toBe('claude')
    expect(firstConnection(walletWith('amex-gold'), empty)).toBe('claude')
    expect(firstConnection(empty, walletWith('amex-gold'))).toBe('browser')
    expect(firstConnection(empty, null)).toBe('same')
    const settingsOnly = run(null, [membershipsOp(['costco'])])
    expect(firstConnection(empty, settingsOnly)).toBe('browser')
    expect(firstConnection(walletWith('amex-gold'), settingsOnly)).toBe(
      'claude',
    )
  })

  test('the choice names what differs beyond the cards', () => {
    const name = (id: string) =>
      catalog.cards.find((c) => c.id === id)?.name ?? id
    const claude = walletWith('amex-platinum', 'chase-freedom-flex')
    const [platinum, flex] = claude.cards
    if (!platinum || !flex) throw new Error('no cards')
    const browser: Wallet = {
      ...claude,
      valuations: { MR: 1.5 },
      cards: [
        { ...platinum, enrolled: ['uber-cash'], skipped_credits: [] },
        { ...flex, activated: ['flex-quarterly'], cap_usage: {} },
      ],
    }
    expect(firstConnection(claude, browser)).toBe('ask')
    expect(walletDifferences(claude, browser, name)).toEqual([
      `activations on ${name('chase-freedom-flex')}`,
      `credits on ${name('amex-platinum')}`,
      'point values',
    ])
    expect(walletDifferences(claude, claude, name)).toEqual([])
    expect(
      walletDifferences(
        claude,
        { ...claude, cards: [...claude.cards].reverse() },
        name,
      ),
    ).toEqual(['the order of the cards'])
    expect(
      walletDifferences(
        claude,
        { ...walletWith('citi-double-cash'), memberships: ['costco'] },
        name,
      ),
    ).toEqual(['memberships'])
  })
})

describe('the return address and the offline flag', () => {
  test('sign-in results are read once and dropped from the address', () => {
    expect(syncReturn('#wallet&sync=on')).toEqual({
      sync: 'on',
      connect: false,
      hash: '#wallet',
    })
    expect(syncReturn('#wallet&sync=canceled').sync).toBe('canceled')
    expect(syncReturn('#wallet&sync=failed').sync).toBe('failed')
    expect(syncReturn('#wallet&sync=evil')).toEqual({
      sync: null,
      connect: false,
      hash: '#wallet',
    })
    expect(syncReturn('#wallet&connect')).toEqual({
      sync: null,
      connect: true,
      hash: '#wallet',
    })
    expect(syncReturn('#best=costco')).toEqual({
      sync: null,
      connect: false,
      hash: '#best=costco',
    })
    expect(syncReturn('')).toEqual({ sync: null, connect: false, hash: '' })
  })

  test('the day a code changed is "today" or its date', () => {
    const now = new Date(2026, 11, 25, 9)
    expect(changedDay(new Date(2026, 11, 25, 0, 5).toISOString(), now)).toBe(
      'today',
    )
    expect(changedDay(new Date(2026, 11, 24, 23, 55).toISOString(), now)).toBe(
      'Dec 24',
    )
  })

  test('a browser that stopped syncing says so for 30 days', () => {
    const day = 24 * 60 * 60 * 1000
    const now = Date.UTC(2026, 11, 25)
    const at = (days: number) => new Date(now - days * day).toISOString()
    for (const days of [0, 29])
      expect(changeAfterStop({ on: false, codeChanged: at(days) }, now)).toBe(
        at(days),
      )
    for (const saved of [
      { on: false, codeChanged: at(30) },
      { on: true, codeChanged: at(0) },
      { on: false, codeChanged: null },
      { on: false, codeChanged: 'x' },
      { on: false },
    ])
      expect(changeAfterStop(saved, now)).toBeNull()
  })

  test('a new code opens only on the sign-in page', async () => {
    const answers = (status: number, body: unknown) =>
      newCodePage(() => Promise.resolve(Response.json(body, { status })))
    const to = 'https://mcp.earnrate.dev/authorize?x=1'
    expect(await answers(200, { location: to })).toEqual({ kind: 'go', to })
    for (const location of [
      'https://evil.example/authorize?',
      'https://mcp.earnrate.dev.evil.example/authorize?',
      'javascript:alert(1)',
    ])
      expect(await answers(200, { location })).toEqual({ kind: 'offline' })
    expect(await answers(401, {})).toEqual({ kind: 'ended' })
    expect(await answers(429, {})).toEqual({ kind: 'limited' })
  })

  test('synced and offline, changes are locked with a reason', () => {
    expect(editState({ synced: true, online: false, busy: false })).toEqual({
      locked: true,
      note: 'Changes need a connection.',
    })
    expect(editState({ synced: false, online: false, busy: false })).toEqual({
      locked: false,
      note: null,
    })
    expect(editState({ synced: true, online: true, busy: true })).toEqual({
      locked: true,
      note: null,
    })
    expect(editState({ synced: true, online: true, busy: false }).locked).toBe(
      false,
    )
  })
})

describe('talking to /api/wallet', () => {
  const answer =
    (status: number, body: unknown, seen: RequestInit[] = []) =>
    (url: string, init: RequestInit) => {
      expect(url).toBe('/api/wallet')
      seen.push(init)
      return Promise.resolve(
        new Response(body === null ? null : JSON.stringify(body), { status }),
      )
    }

  test('a change is one POST with the sync header and the device’s date, and nothing else', async () => {
    const seen: RequestInit[] = []
    const wallet = walletWith('amex-gold')
    const result = await syncRequest(
      addOp('amex-gold'),
      answer(200, { message: 'Added', wallet, summary: {} }, seen),
      TODAY,
    )
    expect(result).toEqual({
      kind: 'ok',
      wallet: { valuations: {}, memberships: [], cards: wallet.cards },
    })
    expect(seen[0]?.method).toBe('POST')
    expect(seen[0]?.headers).toEqual({
      [SYNC_HEADER]: '1',
      'content-type': 'application/json',
    })
    expect(JSON.parse(seen[0]?.body as string)).toEqual({
      ...addOp('amex-gold'),
      day: TODAY,
    })
    await syncRequest(null, answer(200, { wallet, summary: {} }, seen))
    expect(seen[1]?.method).toBe('GET')
    expect(seen[1]?.body).toBeUndefined()
  })

  test('each answer becomes what the page shows', async () => {
    expect(
      await syncRequest(
        removeOp('x'),
        answer(422, { error: "x isn't in the wallet." }),
      ),
    ).toEqual({ kind: 'refused', error: "x isn't in the wallet." })
    expect(
      await syncRequest(null, answer(401, { error: 'not-synced' })),
    ).toEqual({ kind: 'ended' })
    expect(await syncRequest(null, answer(429, null))).toEqual({
      kind: 'limited',
    })
    expect(
      await syncRequest(null, answer(503, { error: 'unreachable' })),
    ).toEqual({ kind: 'offline' })
    expect(
      await syncRequest(null, () => Promise.reject(new TypeError('offline'))),
    ).toEqual({ kind: 'offline' })
  })

  test('requests go out one at a time, even when a page starts two', async () => {
    const wallet = walletWith('amex-gold')
    let open = 0
    let most = 0
    const slow: Parameters<typeof syncRequest>[1] = async () => {
      open++
      most = Math.max(most, open)
      await new Promise((resolve) => setTimeout(resolve, 5))
      open--
      return new Response(JSON.stringify({ wallet, summary: {} }), {
        status: 200,
      })
    }
    const failing: Parameters<typeof syncRequest>[1] = () =>
      Promise.reject(new TypeError('offline'))
    const results = await Promise.all([
      syncRequest(null, slow),
      syncRequest(null, failing),
      syncRequest(addOp('amex-gold'), slow),
      disconnect(slow),
    ])
    expect(most).toBe(1)
    expect(results.map((r) => (typeof r === 'boolean' ? r : r.kind))).toEqual([
      'ok',
      'offline',
      'ok',
      false,
    ])
  })
})

describe('issuers left out of next-card answers, across the sync', () => {
  const answer = (body: unknown) => () =>
    Promise.resolve(new Response(JSON.stringify(body), { status: 200 }))

  test('the synced wallet keeps them, and a local change sets them', async () => {
    const wallet = { ...walletWith('amex-gold'), skipped_issuers: ['chase'] }
    const result = await syncRequest(null, answer({ wallet, summary: {} }))
    expect(result.kind === 'ok' && result.wallet.skipped_issuers).toEqual([
      'chase',
    ])
    const local = applyLocally(
      catalog,
      walletWith('amex-gold'),
      { tool: 'set_memberships', input: { skippedIssuers: ['amex'] } },
      TODAY,
    )
    expect(local.ok && local.wallet.skipped_issuers).toEqual(['amex'])
  })

  test("a first connection keeps the Claude wallet's settings, and combining adds the browser's", () => {
    const claude: Wallet = {
      valuations: { UR: 1.5 },
      memberships: ['costco'],
      skipped_issuers: ['chase'],
      cards: [],
    }
    const browser = walletWith('amex-gold')
    expect(firstConnection(claude, browser)).toBe('browser')
    expect(keepClaudeSettings(claude, browser)).toMatchObject({
      memberships: ['costco'],
      valuations: { UR: 1.5 },
      skipped_issuers: ['chase'],
      cards: browser.cards,
    })
    expect(firstConnection(claude, { ...claude, cards: [] })).toBe('same')
    const ops = combineOps(
      catalog,
      { ...walletWith('citi-double-cash'), skipped_issuers: ['chase'] },
      { ...walletWith('amex-gold'), skipped_issuers: ['amex'] },
      TODAY,
    )
    expect(ops).toContainEqual({
      tool: 'set_memberships',
      input: { skippedIssuers: ['chase', 'amex'] },
    })
  })
})

test('the privacy page names everything a synced change can send', async () => {
  const card: Record<keyof Omit<CardInput, 'id'>, string> = {
    added: 'the day you added each',
    checkoutLabel: 'names you gave them for checkout',
    picks: 'picks',
    nextPicks: 'picks',
    pickStarts: 'picks',
    chosen: 'picks',
    nextChosen: 'picks',
    anniversary: 'anniversary',
    opened: 'opening dates',
    activated: 'activations',
    capSpent: 'cap and spending totals',
    milestoneSpent: 'cap and spending totals',
    enrolled: 'the statement credits and free nights you use',
    creditUsed: "how much of each credit you've used",
    skippedCredits: "and the ones you don't",
    nightValues: 'what a free night is worth to you',
    bonus: 'welcome bonus progress and its terms',
    bonusReceived: 'the months your welcome bonuses posted',
  }
  const wallet = [
    'memberships',
    'point values',
    'redemption notes',
    "banks you've left out of next-card answers",
  ]
  const past: Record<keyof Omit<PastCardInput, 'id'>, string> = {
    opened: "the cards you've had, with the months you opened and closed them",
    closed: "the cards you've had, with the months you opened and closed them",
    bonusReceived: 'and their bonuses posted',
    bonusMet: "the month you reached a bonus's spending",
  }
  const page = (
    await readFile(new URL('../site/privacy.html', import.meta.url), 'utf8')
  ).replace(/\s+/g, ' ')
  const section = page.slice(page.indexOf('id="sync"'))
  for (const phrase of [
    ...Object.values(card),
    ...Object.values(past),
    ...wallet,
  ])
    expect(section).toContain(phrase)
  expect(section).toContain('A card you remove goes there only if you tap')
  expect(section).not.toContain('purchase you record')
})

describe("sign-in's return", () => {
  const session = () => {
    const items = new Map<string, string>()
    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => items.get(k) ?? null,
      setItem: (k: string, v: string) => items.set(k, v),
      removeItem: (k: string) => items.delete(k),
    })
  }
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  test('counts once, and only in the tab that pressed connect', () => {
    session()
    expect(takeSignInStarted()).toBeNull()
    signInStarted('new')
    expect(takeSignInStarted()).toBe('new')
    expect(takeSignInStarted()).toBeNull()
  })

  test('counts when the page before this version started it', () => {
    session()
    sessionStorage.setItem('earnrate:sync-started', '1')
    expect(takeSignInStarted()).toBe('plain')
    expect(takeSignInStarted()).toBeNull()
  })

  test("doesn't count without session storage", () => {
    vi.stubGlobal('sessionStorage', {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
    })
    signInStarted()
    expect(takeSignInStarted()).toBeNull()
  })
})

describe('a change whose answer was lost', () => {
  const before = walletWith('amex-gold')
  const landed = (after: Wallet, op: Parameters<typeof changeLanded>[3]) =>
    changeLanded(catalog, before, after, op, TODAY)

  test('only a matching restore counts when another writer added the same card', () => {
    const id = 'capital-one-savor'
    const bonus = {
      opened: '2026-10-01',
      spent: 0,
      spend: 500,
      by: '2027-01-01',
      dollars: 10,
    }
    const held = WalletCardSchema.parse({
      id,
      added: '2026-10-02',
      checkout_label: 'Savor',
      bonus,
    })
    const op = restoreOp(catalog, held, TODAY)
    const restored = run(before, [op])
    expect(landed(restored, op)).toBe(true)
    expect(
      landed(
        run(restored, [membershipsOp(['costco']), addOp('apple-card')]),
        op,
      ),
    ).toBe(true)
    expect(landed(run(before, [addOp(id)]), op)).toBe(false)
    for (const change of [
      { bonus: undefined },
      { bonus: { ...bonus, dollars: 200 } },
      { bonus: { ...bonus, spent: 1 } },
      { bonus: { ...bonus, by: '2027-02-01' } },
      { bonus: { ...bonus, spend: 600 } },
      { added: TODAY },
      { checkout_label: 'Other' },
    ]) {
      const competing = WalletCardSchema.parse({ ...held, ...change })
      expect(
        landed({ ...before, cards: [...before.cards, competing] }, op),
      ).toBe(false)
    }
    expect(changeLanded(catalog, restored, restored, op, TODAY)).toBe(false)
  })

  test('an added card is there, or not', () => {
    const both = walletWith('amex-gold', 'citi-double-cash')
    expect(landed(both, addOp('citi-double-cash'))).toBe(true)
    expect(landed(before, addOp('citi-double-cash'))).toBe(false)
  })

  test('a removed card is gone, or not', () => {
    expect(landed(walletWith(), removeOp('amex-gold'))).toBe(true)
    expect(landed(before, removeOp('amex-gold'))).toBe(false)
  })

  test('another change makes no difference when made again', () => {
    const op = updateOp({ id: 'amex-gold', anniversary: '03-15' })
    const change = applyLocally(catalog, before, op, TODAY)
    if (!change.ok) throw new Error(change.error)
    expect(landed(change.wallet, op)).toBe(true)
    expect(landed(before, op)).toBe(false)
    const costco = membershipsOp(['costco'])
    expect(landed({ ...before, memberships: ['costco'] }, costco)).toBe(true)
    expect(landed(before, costco)).toBe(false)
  })

  test('a whole-wallet import is never taken as made', () => {
    expect(landed(before, importOp('cards: []'))).toBe(false)
  })
})
