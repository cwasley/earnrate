import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { VaultWalletStore } from '../remote/src/account-store.ts'
import { newWalletKey } from '../remote/src/vault-crypto.ts'
import { WalletVault } from '../remote/src/vault.ts'
import { loadWallet as loadSaved } from '../site/app/saved-wallet.ts'
import {
  addOp,
  applyLocally,
  combineOps,
  firstConnection,
  importOp,
  keepClaudeSettings,
  membershipsOp,
  pointValueOp,
  removeOp,
  restoreOp,
  skippedIssuersOp,
  syncRequest,
  updateOp,
  walletDifferences,
  type LocalOp,
  type WalletOp,
} from '../site/app/sync.ts'
import { importDone } from '../site/app/wallet-import.ts'
import { WALLET_ENV_VAR } from '../src/brand.ts'
import { run } from '../src/cli/run.ts'
import { loadWallet } from '../src/data/load.ts'
import { FileWalletStore } from '../src/data/file-store.ts'
import {
  addMoved,
  decodeMove,
  encodeMove,
  MOVE_MAX_CARDS,
  MOVE_MAX_LENGTH,
  replaceWithMoved,
} from '../src/engine/move-link.ts'
import { parseWalletYaml, walletYaml } from '../src/format/wallet-yaml.ts'
import { walletApi } from '../src/mcp/wallet-api.ts'
import { CARD_NUMBER_PICK } from '../src/schema/card-number.ts'
import {
  WalletCardSchema,
  WalletSchema,
  type Wallet,
} from '../src/schema/wallet.ts'
import { TODAY } from './golden/fixtures.ts'
import { text } from './helpers.ts'
import { catalog, cleanups, closeClients, serve } from './mcp-helpers.ts'
import { memoryStorage } from './remote-helpers.ts'

vi.mock('virtual:catalog', () => ({ catalog: {} }))
const { saveWallet } = await vi.importActual<{
  saveWallet: (wallet: Wallet | null) => boolean
}>('../site/app/settings.ts')

afterEach(closeClients)

const ID = 'usbank-cash-plus'
const NEXT = {
  period: '2027-Q1',
  picks: {
    'five-percent': ['gyms-fitness', 'cell-phone'],
    'two-percent': ['restaurants'],
  },
  starts: { 'two-percent': '2027-01-05' },
}
// Fails the check digit, so this file holds no real card number.
const CARD_NUMBER = '4111-1111-1111-1112'
const ids = (count: number) =>
  Array.from({ length: count }, (_, i) => `a${String(i)}`.padEnd(64, 'a'))
const FULL = Object.fromEntries(ids(8).map((id) => [id, ids(24)]))
const BONUS = {
  opened: '2026-09-02',
  spent: 100,
  spend: 1000,
  by: '2026-12-02',
  dollars: 200,
}
const wallet = (card: object = {}): Wallet =>
  WalletSchema.parse({
    version: 1,
    cards: [
      { id: 'amex-gold' },
      {
        id: ID,
        chosen: {
          period: '2026-Q4',
          picks: { 'five-percent': ['fast-food', 'movie-theaters'] },
        },
        next_chosen: NEXT,
        ...card,
      },
    ],
  })
const HELD = wallet()
const cashPlus = (w: Wallet | null) => w?.cards.find((c) => c.id === ID)
const only = (w: Wallet): Wallet => ({
  ...w,
  cards: w.cards.filter((c) => c.id === ID),
})
const without = (w: Wallet): Wallet => ({
  ...w,
  cards: w.cards.filter((c) => c.id !== ID),
})
const held = (w: Wallet) => {
  const card = cashPlus(w)
  if (!card) throw new Error('no Cash+')
  return card
}
const parsed = (yaml: string): Wallet => {
  const w = parseWalletYaml(yaml, catalog)
  if (typeof w === 'string') throw new Error(w)
  return w
}

const YAML = `# mine
version: 1
cards:
  - id: amex-gold
  - id: usbank-cash-plus
    chosen:
      period: 2026-Q4
      picks:
        five-percent: [fast-food, movie-theaters]
    next_chosen: # set early
      period: 2027-Q1
      picks:
        five-percent: [gyms-fitness, cell-phone]
        two-percent: [restaurants]
      starts: { two-percent: 2027-01-05 }
`
const STATEMENT = `Date,Description,Amount,Extended Details,Appears On Your Statement As,Address,City/State,Zip Code,Country,Reference,Category
10/01/2026,WHOLEFDS SMO 10,100.00,,WHOLEFDS SMO 10,,,,UNITED STATES,'1',Merchandise & Supplies-Groceries
`

async function walletFile() {
  const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-next-'))
  const file = path.join(dir, 'wallet.yaml')
  await writeFile(file, YAML)
  return file
}

const cli = async (argv: string[]) => {
  const file = await walletFile()
  const csv = path.join(path.dirname(file), 'activity.csv')
  await writeFile(csv, STATEMENT)
  let stderr = ''
  const code = await run(
    argv.map((a) => (a === 'CSV' ? csv : a)),
    {
      env: { EARNRATE_MISSED_MERCHANTS: 'off', [WALLET_ENV_VAR]: file },
      today: TODAY,
      stdout: () => undefined,
      stderr: (t) => (stderr += t),
    },
  )
  if (code !== 0) throw new Error(stderr)
  const after = await readFile(file, 'utf8')
  expect(after).not.toBe(YAML)
  expect(after).toContain('next_chosen: # set early')
  return loadWallet(file)
}

type Call = [name: string, args: Record<string, unknown>]
async function called(client: Awaited<ReturnType<typeof serve>>, call: Call) {
  const result = await client.callTool({ name: call[0], arguments: call[1] })
  if (result.isError) throw new Error(text(result))
  return result
}

const local = async (...call: Call) => {
  const file = await walletFile()
  const store = new FileWalletStore(catalog, file)
  await called(await serve({ savedWallets: 'file', store }), call)
  const after = await readFile(file, 'utf8')
  expect(after).not.toBe(YAML)
  expect(after).toContain('next_chosen: # set early')
  return loadWallet(file)
}

const vaultStore = async () => {
  const vault = new WalletVault(memoryStorage(), catalog)
  await vault.create('wallet', 'wrapped')
  const signOut = () => Promise.resolve()
  return new VaultWalletStore(vault, newWalletKey(), signOut, signOut, signOut)
}

const hosted = async (...call: Call) => {
  const store = await vaultStore()
  await store.replace(HELD)
  await called(await serve({ savedWallets: 'account', store }), call)
  return store.load()
}

// earnrate.dev with sync on: each change goes over the hosted server's API,
// and the wallet it answers with is the browser's copy.
const synced = async (start: Wallet, ops: WalletOp[]) => {
  const store = await vaultStore()
  await store.replace(start)
  const api = walletApi({ catalog, store, today: () => TODAY })
  const send = async (_path: string, init: RequestInit) => {
    const { status, body } =
      init.method === 'POST'
        ? await api.change(JSON.parse(init.body as string))
        : await api.read()
    return Response.json(body, { status })
  }
  for (const op of ops) {
    const result = await syncRequest(op, send)
    if (result.kind !== 'ok') throw new Error(JSON.stringify(result))
  }
  const result = await syncRequest(null, send)
  if (result.kind !== 'ok') throw new Error(result.kind)
  expect(cashPlus(result.wallet)).toEqual(cashPlus(await store.load()))
  return result.wallet
}

const inBrowser = (start: Wallet, ops: LocalOp[]) =>
  ops.reduce((w, op) => {
    const change = applyLocally(catalog, w, op, TODAY)
    if (!change.ok) throw new Error(change.error)
    return change.wallet
  }, start)

const undone = (w: Wallet) => [
  removeOp(held(w)),
  restoreOp(catalog, held(w), TODAY),
]
const WITH_BONUS = wallet({ bonus: BONUS })
const edits: [string, LocalOp][] = [
  [
    'picks',
    updateOp({ id: ID, picks: { 'five-percent': ['home-utilities'] } }),
  ],
  ['no picks', updateOp({ id: ID, picks: { 'five-percent': [] } })],
  ['a label', updateOp({ id: ID, checkoutLabel: 'Blue' })],
  ['another card', updateOp({ id: 'amex-gold', checkoutLabel: 'Gold' })],
  ['a card added', addOp('citi-double-cash')],
  ['another card removed', removeOp('amex-gold')],
  ['memberships', membershipsOp(['costco'])],
  ['banks left out', skippedIssuersOp(['chase'])],
  ['point values', pointValueOp('MR', 1.6)],
]

const moved = (w: Wallet) => {
  const d = decodeMove(catalog, `#${encodeMove(catalog, w, TODAY)}`)
  if (!d.ok) throw new Error(d.message)
  return d.link.wallet
}

const PATHS: [string, () => Wallet | null | Promise<Wallet | null>][] = [
  ...(
    [
      ['update', ID, '--label', 'Blue'],
      ['update', ID, '--pick', 'five-percent=home-utilities'],
      ['update', 'amex-gold', '--label', 'Gold'],
      ['add', 'citi-double-cash'],
      ['remove', 'amex-gold'],
      ['remove', 'amex-gold', '--keep-history'],
      ['memberships', 'costco'],
      ['skip-issuers', 'chase'],
      ['values', 'MR=1.6'],
      ['history', 'citi-double-cash'],
      ['import', 'CSV', '--card', 'amex-gold', '--apply'],
    ] as const
  ).map((argv): [string, () => Promise<Wallet>] => [
    `CLI: ${argv.join(' ')}`,
    () => cli([...argv]),
  ]),
  ...[['file', local] as const, ['hosted', hosted] as const].flatMap(
    ([where, make]) =>
      (
        [
          ['update_card', { cardId: ID, checkoutLabel: 'Blue' }],
          [
            'update_card',
            { cardId: ID, picks: { 'five-percent': ['home-utilities'] } },
          ],
          ['add_card', { cardId: 'citi-double-cash' }],
          ['remove_card', { cardId: 'amex-gold' }],
          ['set_memberships', { memberships: ['costco'] }],
          ['set_point_values', { values: { MR: 1.6 } }],
          ['set_card_history', { pastCards: [{ cardId: 'citi-double-cash' }] }],
          [
            'record_purchase',
            { cardId: 'amex-gold', merchant: 'Whole Foods', amount: 100 },
          ],
        ] as Call[]
      ).map((call): [string, () => Promise<Wallet | null>] => [
        `MCP, ${where}: ${call[0]} ${JSON.stringify(call[1])}`,
        () => make(...call),
      ]),
  ),
  [
    'hosted: export_wallet, then import_wallet',
    async () => {
      const from = await vaultStore()
      await from.replace(HELD)
      const out = await called(
        await serve({ savedWallets: 'account', store: from }),
        ['export_wallet', {}],
      )
      const to = await vaultStore()
      await called(await serve({ savedWallets: 'account', store: to }), [
        'import_wallet',
        { yaml: (out.structuredContent as { yaml: string }).yaml },
      ])
      return to.load()
    },
  ],
  ...edits.flatMap(([name, op]): [string, () => Wallet | Promise<Wallet>][] => [
    [`site: ${name}`, () => inBrowser(HELD, [op])],
    [`site, synced: ${name}`, () => synced(HELD, [op])],
  ]),
  ...[
    ['a plain card', HELD] as const,
    ['a card with a bonus', WITH_BONUS] as const,
  ].flatMap(([name, w]): [string, () => Wallet | Promise<Wallet>][] => [
    [`site: Undo, ${name}`, () => inBrowser(w, undone(w))],
    [`site, synced: Undo, ${name}`, () => synced(w, undone(w))],
    [
      `site: combine, ${name}`,
      () =>
        inBrowser(without(w), combineOps(catalog, without(w), only(w), TODAY)),
    ],
    [
      `site, synced: combine, ${name}`,
      () => synced(without(w), combineOps(catalog, without(w), only(w), TODAY)),
    ],
  ]),
  [
    'site: saved in the browser',
    () => {
      const values = new Map<string, string>()
      vi.stubGlobal('localStorage', {
        getItem: (k: string) => values.get(k) ?? null,
        setItem: (k: string, v: string) => values.set(k, v),
      })
      cleanups.push(() => Promise.resolve(void vi.unstubAllGlobals()))
      expect(saveWallet(HELD)).toBe(true)
      return loadSaved()
    },
  ],
  ['site: export, then import', () => parsed(walletYaml(HELD))],
  [
    'site: Undo of an import',
    () =>
      parsed(
        importDone(catalog, HELD, 'cards: [{ id: amex-gold }]').restore ?? '',
      ),
  ],
  [
    'site, synced: import',
    () => synced(without(HELD), [importOp(walletYaml(HELD))]),
  ],
  [
    'site: the browser’s wallet kept at the first connection',
    () => keepClaudeSettings(WalletSchema.parse({}), HELD),
  ],
  ['link: add', () => addMoved(catalog, without(HELD), moved(HELD), TODAY)],
  ['link: replace', () => replaceWithMoved(moved(HELD), TODAY)],
]

describe("next quarter's picks", () => {
  test.each(PATHS)('are kept: %s', async (_name, after) => {
    expect(cashPlus(await after())?.next_chosen).toEqual(NEXT)
  })

  test.each<[string, () => Wallet | null | Promise<Wallet | null>]>([
    ['CLI', () => cliRemoved()],
    ['MCP, hosted', () => hosted('remove_card', { cardId: ID })],
    ['site', () => inBrowser(HELD, [removeOp(held(HELD))])],
    ['site, synced', () => synced(HELD, [removeOp(held(HELD))])],
  ])('go with a removed card: %s', async (_name, after) => {
    const left = await after()
    expect(left?.cards.map((c) => c.id)).toEqual(['amex-gold'])
    expect(JSON.stringify(left)).not.toContain('gyms-fitness')
    const again = inBrowser(left ?? HELD, [addOp(ID)])
    expect(cashPlus(again)?.next_chosen).toBeUndefined()
  })

  const cliRemoved = async () => {
    const file = await walletFile()
    const store = new FileWalletStore(catalog, file)
    const result = await store.removeCard(ID, { today: TODAY })
    if (!result.ok) throw new Error(result.error)
    expect(await readFile(file, 'utf8')).not.toContain('next_chosen')
    return loadWallet(file)
  }

  test('a card put back in a wallet file keeps them, with or without a start day', async () => {
    const { starts: _, ...whole } = NEXT
    for (const nextChosen of [NEXT, whole]) {
      const file = await walletFile()
      const store = new FileWalletStore(catalog, file)
      await store.removeCard(ID)
      const added = await store.addCard({ id: ID, nextChosen }, TODAY)
      expect(added.ok).toBe(true)
      expect(cashPlus(await store.load())?.next_chosen).toEqual(nextChosen)
    }
  })

  test('two wallets that differ only in them are told apart as picks', () => {
    const { next_chosen: _, ...plain } = held(HELD)
    const other = { ...HELD, cards: [...without(HELD).cards, plain] }
    expect(firstConnection(other, HELD)).toBe('ask')
    expect(walletDifferences(other, HELD, () => 'Cash+')).toEqual([
      'picks on Cash+',
    ])
  })

  test('a wallet without them is saved and linked as before', () => {
    const { next_chosen: _, ...plain } = held(HELD)
    const before = { ...HELD, cards: [...without(HELD).cards, plain] }
    expect(JSON.stringify(WalletSchema.parse(before))).not.toContain('next')
    expect(walletYaml(before)).not.toContain('next')
    const link = encodeMove(catalog, before, TODAY)
    expect(link).not.toContain('&')
    expect(encodeMove(catalog, HELD, TODAY).split('&')[0]).toBe(link)
  })

  test.each<[string, unknown, boolean]>([
    ['whole', NEXT, true],
    ['no start day', { period: '2027-Q1', picks: NEXT.picks }, true],
    ['a bad quarter', { ...NEXT, period: '2027-Q5' }, false],
    ['no quarter', { picks: NEXT.picks }, false],
    ['no picks', { ...NEXT, picks: {} }, false],
    ['an empty pick', { ...NEXT, picks: { 'five-percent': [] } }, false],
    ['a pick that is no id', { ...NEXT, picks: { x: ['Gyms!'] } }, false],
    [
      'a start day for each choice',
      {
        ...NEXT,
        starts: { 'five-percent': '2027-01-04', 'two-percent': '2027-01-05' },
      },
      true,
    ],
    ['a bad date', { ...NEXT, starts: { 'two-percent': '2027-02-30' } }, false],
    ['one date for every choice', { ...NEXT, starts: '2027-01-05' }, false],
    ['no start days', { ...NEXT, starts: {} }, false],
    [
      'a start day for a choice with no pick',
      { ...NEXT, starts: { 'three-percent': '2027-01-05' } },
      false,
    ],
    [
      'an option the card doesn’t list',
      {
        ...NEXT,
        picks: { 'five-percent': ['not-listed-yet'] },
        starts: undefined,
      },
      true,
    ],
    ['as much as fits', { period: '2027-Q1', picks: FULL }, true],
    ['too many options', { period: '2027-Q1', picks: { x: ids(25) } }, false],
    [
      'too many choices',
      {
        period: '2027-Q1',
        picks: Object.fromEntries(ids(9).map((id) => [id, ['a']])),
      },
      false,
    ],
    [
      'an option id too long',
      { period: '2027-Q1', picks: { x: ['a'.repeat(65)] } },
      false,
    ],
    [
      'a choice id too long',
      { period: '2027-Q1', picks: { ['a'.repeat(65)]: ['a'] } },
      false,
    ],
    ['a field it has no place for', { ...NEXT, until: '2027-03-31' }, false],
  ])('%s: read or refused', (_name, next_chosen, ok) => {
    expect(WalletCardSchema.safeParse({ id: ID, next_chosen }).success).toBe(ok)
  })

  test.each([
    ['an option', { 'five-percent': [CARD_NUMBER] }],
    ['a choice', { [CARD_NUMBER]: ['gyms-fitness'] }],
  ])(
    'a card number as %s is refused everywhere, and says so',
    async (_name, picks) => {
      const next_chosen = { period: '2027-Q1', picks }
      const yaml = JSON.stringify({ cards: [{ id: ID, next_chosen }] })
      expect(parseWalletYaml(yaml, catalog)).toBe(CARD_NUMBER_PICK)

      const file = await walletFile()
      await writeFile(file, yaml)
      await expect(loadWallet(file)).rejects.toThrow("isn't valid")

      const store = await vaultStore()
      const imported = await (
        await serve({ savedWallets: 'account', store })
      ).callTool({ name: 'import_wallet', arguments: { yaml } })
      expect(imported.isError).toBe(true)
      expect(text(imported)).toContain(CARD_NUMBER_PICK)
      const api = walletApi({ catalog, store, today: () => TODAY })
      const added = await api.change({
        tool: 'add_card',
        input: { id: ID, nextChosen: next_chosen },
      })
      expect(added.status).toBe(400)
      expect(added.body.error).toContain(CARD_NUMBER_PICK)
      expect((await store.load())?.cards ?? []).toEqual([])
    },
  )

  test('every link a wallet makes can be read, with every card’s picks at the limit', () => {
    const choosers = catalog.cards.filter((c) => c.choices.length > 0)
    const others = catalog.cards.filter((c) => c.choices.length === 0)
    const cards = [...choosers, ...others]
      .slice(0, MOVE_MAX_CARDS)
      .map((card) => {
        const listed = card.choices.map((c) => [
          c.id,
          Array.from(
            { length: 24 },
            (_, i) => Object.keys(c.options)[i % Object.keys(c.options).length],
          ),
        ])
        const picks = Object.fromEntries([
          ...listed,
          ...Object.entries(FULL).slice(listed.length),
        ]) as Record<string, string[]>
        return {
          id: card.id,
          opened: '2026-01-02',
          anniversary: '01-02',
          enrolled: card.credits.map((c) => c.id),
          next_chosen: {
            period: '2027-Q1',
            picks,
            starts: Object.fromEntries(
              Object.keys(picks).map((id) => [id, '2027-01-05']),
            ),
          },
        }
      })
    const full = WalletSchema.parse({ version: 1, cards })
    const link = encodeMove(catalog, full, TODAY)
    expect(link.length).toBeLessThan(MOVE_MAX_LENGTH)
    const read = moved(full)
    for (const card of choosers) {
      const ids = card.choices.map((c) => c.id)
      const of = (w: Wallet) => w.cards.find((c) => c.id === card.id)
      const next = of(read)?.next_chosen
      expect(Object.keys(next?.picks ?? {}), card.id).toEqual(ids)
      for (const id of ids) {
        expect(next?.picks[id]).toEqual(of(full)?.next_chosen?.picks[id])
        expect(next?.starts?.[id]).toBe('2027-01-05')
      }
    }
  })

  test('a link past the limits is refused', () => {
    const [m = '', n = ''] = encodeMove(catalog, HELD, TODAY).split('&')
    const pick = n.split('.').find((s) => s.startsWith('p')) ?? ''
    const many = (count: number) =>
      decodeMove(
        catalog,
        `${m}&${n.replace('.s', `${`.${pick}`.repeat(count)}.s`)}`,
      ).ok
    expect(many(22)).toBe(true)
    expect(many(23)).toBe(false)
  })

  test('a link part that is damaged refuses the link; what it does not know is left out', () => {
    const link = encodeMove(catalog, HELD, TODAY)
    const [m = '', n = ''] = link.split('&')
    const code = n.slice(2, 6)
    const read = (part: string) => decodeMove(catalog, `${m}&n=${part}`)
    for (const bad of [
      '',
      code,
      `${code}.q2027-Q1`,
      `${code}.pabcd`,
      `${code}.q2027-Q5.pabcd`,
      `${code}.q2027-Q1.pabcd.s20270105`,
      `${code}.q2027-Q1.pabcd.sabcd`,
      `${code}.q2027-Q1.pabcd.sabcd~20270230`,
      `${code}.q2027-Q1.pabcd.sabcd~20270105~1`,
      `${code}.q2027-Q1.pabcd.sabcd~20270105.sabcd~20270106`,
      `${code}.q2027-Q1.sabcd~20270105`,
      `${code}.q2027-Q1.q2027-Q1.pabcd`,
      `${code}.q2027-Q1.p<b>`,
      `${code}.q2027-Q1.zabcd`,
      `${n.slice(2)},${n.slice(2)}`,
      '%E0%A4%A',
    ])
      expect(read(bad).ok, bad).toBe(false)
    for (const unknown of [
      `${code}.q2027-Q1.p0000`,
      `${code}.q2027-Q1.p0000.s0000~20270105`,
      '0000.q2027-Q1.p0000',
    ]) {
      const d = read(unknown)
      expect(d.ok && held(d.link.wallet).next_chosen).toBeUndefined()
      expect(d.ok && held(d.link.wallet).chosen).toEqual(held(HELD).chosen)
    }
    const known = n.slice(2).replace(/\.s.*$/, '')
    const { starts: _, ...whole } = NEXT
    const d = read(`${known}.s0000~20270105`)
    expect(d.ok && held(d.link.wallet).next_chosen).toEqual(whole)
  })
})
