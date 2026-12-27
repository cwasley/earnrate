import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { passContents } from '../pass/src/pass.ts'
import { VaultWalletStore } from '../remote/src/account-store.ts'
import { newWalletKey } from '../remote/src/vault-crypto.ts'
import { WalletVault } from '../remote/src/vault.ts'
import { passForm } from '../site/app/pass-request.ts'
import {
  applyLocally,
  combineOps,
  removeOp,
  restoreOp,
  syncRequest,
  updateOp,
  type WalletOp,
} from '../site/app/sync.ts'
import { walletReportInput } from '../site/rate/own-report.ts'
import { decodeSheet, encodeSheet } from '../site/sheet/link.ts'
import { WALLET_ENV_VAR } from '../src/brand.ts'
import { run } from '../src/cli/run.ts'
import { loadWallet } from '../src/data/load.ts'
import { billsAudit } from '../src/engine/bills.ts'
import { cheatSheet } from '../src/engine/cheat-sheet.ts'
import { checklistCalendar, checklistRows } from '../src/engine/checklist.ts'
import { feeLevels, feeWorthKit } from '../src/engine/fee-worth.ts'
import { keepOrReplace } from '../src/engine/keep-or-replace.ts'
import { decodeMove, encodeMove } from '../src/engine/move-link.ts'
import { picksNext, picksNow } from '../src/engine/next-picks.ts'
import { setupNotes } from '../src/engine/setup.ts'
import { walletSummary } from '../src/engine/wallet-summary.ts'
import { recommend } from '../src/engine/recommend.ts'
import { picksWaiting, walletOn } from '../src/engine/wallet-on.ts'
import { formatWalletSummary, stalePicksText } from '../src/format/wallet.ts'
import { walletYaml } from '../src/format/wallet-yaml.ts'
import { walletApi } from '../src/mcp/wallet-api.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { WalletSchema, type Wallet } from '../src/schema/wallet.ts'
import { text } from './helpers.ts'
import { catalog, closeClients, serve } from './mcp-helpers.ts'
import { memoryStorage } from './remote-helpers.ts'

afterEach(closeClients)

const ID = 'usbank-cash-plus'
const found = catalog.cards.find((c) => c.id === ID)
if (!found) throw new Error(ID)
const CASH = found

type Picks = Record<string, string[]>
const OLD: Picks = {
  'five-percent': ['fast-food', 'movie-theaters'],
  'two-percent': ['gas-ev-charging'],
}
const NEW: Picks = {
  'five-percent': ['gyms-fitness', 'cell-phone'],
  'two-percent': ['restaurants'],
}
const Q1 = { period: '2027-Q1', picks: OLD }
const Q2 = { period: '2027-Q2', picks: NEW }
const LATE = {
  ...Q2,
  starts: { 'five-percent': '2027-04-02', 'two-percent': '2027-04-02' },
}
const wallet = (card: object = {}, ...others: string[]): Wallet =>
  WalletSchema.parse({
    cards: [{ id: ID, ...card }, ...others.map((id) => ({ id }))],
  })
const BOTH = wallet({ chosen: Q1, next_chosen: Q2 })
const held = (w: Wallet | null) => {
  const card = w?.cards.find((c) => c.id === ID)
  if (!card) throw new Error('no Cash+')
  return card
}
const MAR_31 = '2027-03-31'
const APR_1 = '2027-04-01'

const file = async (w: Wallet) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-picks-'))
  const to = path.join(dir, 'wallet.yaml')
  await writeFile(to, walletYaml(w))
  return to
}
const cli = async (wallet: string, today: string, ...argv: string[]) => {
  let out = ''
  let err = ''
  const code = await run(argv, {
    env: { EARNRATE_MISSED_MERCHANTS: 'off', [WALLET_ENV_VAR]: wallet },
    today,
    stdout: (t) => (out += t),
    stderr: (t) => (err += t),
  })
  return { code, out, err }
}
const vaultStore = async (w: Wallet) => {
  const vault = new WalletVault(memoryStorage(), catalog)
  await vault.create('wallet', 'wrapped')
  const done = () => Promise.resolve()
  const store = new VaultWalletStore(vault, newWalletKey(), done, done, done)
  await store.replace(w)
  return store
}
// The hosted server on its own day, and a browser's changes on the browser's.
const hosted = async (start: Wallet, serverDay: string) => {
  const store = await vaultStore(start)
  const api = walletApi({ catalog, store, today: () => serverDay })
  const send = async (_path: string, init: RequestInit) => {
    const { status, body } =
      init.method === 'POST'
        ? await api.change(JSON.parse(init.body as string))
        : await api.read()
    return Response.json(body, { status })
  }
  const make = async (op: WalletOp, day: string) => {
    const result = await syncRequest(op, send, day)
    if (result.kind !== 'ok') throw new Error(JSON.stringify(result))
    return result.wallet
  }
  return { store, api, make, send }
}
const local = (
  w: Wallet,
  op: Parameters<typeof applyLocally>[2],
  d: string,
) => {
  const change = applyLocally(catalog, w, op, d)
  if (!change.ok) throw new Error(change.error)
  return change.wallet
}

// Which card of two a surface names for a gym, whose 5% starts April 1.
const TWO = wallet({ chosen: Q1, next_chosen: Q2 }, 'wells-fargo-active-cash')
const PASS_ID = { passTypeIdentifier: 'pass.test', teamIdentifier: 'T' }
const passOf = (w: Wallet, day: string) => {
  const form = passForm(w, day)
  return passContents(
    catalog,
    JSON.parse(form.wallet) as Parameters<typeof passContents>[1],
    form.date,
    PASS_ID,
    'serial',
  )
}
const dining = (rows: { label: string; cardId: string | null }[]) =>
  rows.find((r) => r.label === 'Fast food' || r.label === 'Dining')

describe('March 31 has the old picks and April 1 the new ones', () => {
  const surfaces: [string, (day: string) => string | Promise<string>][] = [
    [
      'connector: list_wallet',
      async (day) => {
        const store = await vaultStore(BOTH)
        const client = await serve(
          { savedWallets: 'account', store },
          null,
          null,
          day,
        )
        return text(
          await client.callTool({ name: 'list_wallet', arguments: {} }),
        )
      },
    ],
    [
      'local MCP server: list_wallet',
      async (day) => {
        const { FileWalletStore } = await import('../src/data/file-store.ts')
        const store = new FileWalletStore(catalog, await file(BOTH))
        const client = await serve(
          { savedWallets: 'file', store },
          null,
          null,
          day,
        )
        return text(
          await client.callTool({ name: 'list_wallet', arguments: {} }),
        )
      },
    ],
  ]
  test.each(surfaces)('%s', async (_name, say) => {
    const march = await say(MAR_31)
    expect(march).toContain('Picks for Q1 2027')
    expect(march).toContain('fast food, movie theaters')
    expect(march).toContain(
      'Next quarter, from Apr 1: 5% on gyms and fitness, cell phone service; 2% on restaurants.',
    )
    expect(march).not.toContain('Pick again after that')
    const april = await say(APR_1)
    expect(april).toContain(
      'Picks for Q2 2027, through Jun 30, 2027: 5%: gyms and fitness, cell phone service; 2%: restaurants. Pick again after that.',
    )
    expect(april).not.toContain('Next quarter, from')
    expect(april).not.toContain('fast food')
  })

  test('CLI: cheat sheet and to-do', async () => {
    const at = await file(BOTH)
    for (const [day, chosen] of [
      [MAR_31, Q1],
      [APR_1, Q2],
    ] as const) {
      const plain = await file(wallet({ chosen }))
      const rows = async (from: string) =>
        (await cli(from, day, 'cheatsheet')).out.match(/^ {2,3}\S.*%$/gm)
      expect((await rows(at))?.length).toBeGreaterThan(5)
      expect(await rows(at)).toEqual(await rows(plain))
      expect((await cli(at, day, 'todo')).out).not.toContain('ategories')
    }
    const unset = await file(wallet({ chosen: Q1 }))
    const todo = (await cli(unset, '2027-03-20', 'todo')).out
    expect(todo.replace(/\s+/g, ' ')).toContain('Pick them here too.')
  })

  test('CLI and connector: one purchase', async () => {
    const at = await file(TWO)
    const store = await vaultStore(TWO)
    for (const [day, card] of [
      [MAR_31, 'Wells Fargo Active Cash'],
      [APR_1, 'U.S. Bank Cash+'],
    ] as const) {
      const { out } = await cli(at, day, 'Planet Fitness', '50')
      expect(/Use (.*?):/.exec(out)?.[1]).toContain(card)
      const client = await serve(
        { savedWallets: 'account', store },
        null,
        null,
        day,
      )
      const answer = await client.callTool({
        name: 'best_card_for_purchase',
        arguments: { merchant: 'Planet Fitness', amount: 50 },
      })
      expect(text(answer).slice(0, 200)).toContain(card)
    }
  })

  test('pass: the picks of the browser’s day, on the sheet and in its to-do', () => {
    const rows = (day: string) => JSON.stringify(passOf(BOTH, day).pass)
    const sheet = (chosen: object, day: string) =>
      JSON.stringify(passOf(wallet({ chosen }), day).strip)
    expect(JSON.stringify(passOf(BOTH, MAR_31).strip)).toBe(sheet(Q1, MAR_31))
    expect(JSON.stringify(passOf(BOTH, APR_1).strip)).toBe(sheet(Q2, APR_1))
    expect(sheet(Q1, MAR_31)).not.toBe(sheet(Q2, APR_1))
    for (const day of ['2027-03-20', MAR_31, APR_1])
      expect(rows(day)).not.toContain('Pick Cash+ categories')
    expect(
      JSON.stringify(passOf(wallet({ chosen: Q1 }), '2027-03-20').pass),
    ).toContain('Pick Cash+ categories by Mar 26')
  })

  test('site: cheat sheet, its link, the app’s link, a report and bills', () => {
    const only = (day: string) => wallet({ chosen: day < APR_1 ? Q1 : Q2 })
    for (const day of [MAR_31, APR_1]) {
      const want = only(day)
      const picks = day < APR_1 ? OLD : NEW
      expect(cheatSheet(catalog, BOTH, day).rows).toEqual(
        cheatSheet(catalog, want, day).rows,
      )
      expect(dining(cheatSheet(catalog, BOTH, day).rows)).toBeDefined()
      expect(encodeSheet(catalog, BOTH, day)).toBe(
        encodeSheet(catalog, want, day),
      )
      const sent = decodeSheet(catalog, `#${encodeSheet(catalog, BOTH, day)}`)
      expect(JSON.stringify(sent)).toContain(picks['two-percent']?.[0])
      const move = decodeMove(catalog, `#${encodeMove(catalog, BOTH, day)}`)
      expect(move.ok && held(move.link.wallet).chosen).toEqual(
        day < APR_1 ? Q1 : Q2,
      )
      expect(walletReportInput(catalog, BOTH, day).cards[0]?.picks).toEqual(
        picks,
      )
      const bills = (w: Wallet) =>
        billsAudit(
          catalog,
          w,
          [{ merchant: 'verizon', category: null, monthly: 100 }],
          { date: day, memberships: [], valuations: {} },
        )
      expect(JSON.stringify(bills(BOTH))).toBe(JSON.stringify(bills(want)))
    }
  })

  test('New Year’s: Q4 to Q1, late picks past the holiday', () => {
    const w = wallet({
      chosen: { period: '2026-Q4', picks: OLD },
      next_chosen: {
        period: '2027-Q1',
        picks: NEW,
        starts: { 'five-percent': '2027-01-05', 'two-percent': '2027-01-05' },
      },
    })
    const says = (day: string) =>
      formatWalletSummary(walletSummary(catalog, w, day))
    expect(says('2026-12-31')).toContain('Picks for Q4 2026')
    expect(says('2026-12-31')).toContain('Next quarter, from Jan 5, 2027: 5%')
    for (const day of ['2027-01-01', '2027-01-04']) {
      expect(says(day)).toContain('  From Jan 5: 5% on gyms and fitness')
      expect(says(day)).not.toContain('Q4 2026')
      expect(picksNow(CASH, held(w), day).picks).toEqual(NEW)
    }
    expect(says('2027-01-05')).toContain('Picks for Q1 2027')
  })

  test('a late purchase from March still matches March’s picks', () => {
    expect(stalePicksText(catalog, BOTH, ID, '2027-04-10')).toBeNull()
    expect(stalePicksText(catalog, BOTH, ID, '2027-03-10')).toBeNull()
    expect(stalePicksText(catalog, BOTH, ID, '2027-07-10')).toContain('Q2 2027')
  })
})

describe('the to-do', () => {
  const picks = (w: Wallet, day: string, c: Catalog = catalog) =>
    checklistRows(c, w, day).filter((i) => i.kind === 'pick')

  test('asks once, with a Pick button and the bank’s last day, and is gone once set', () => {
    const w = wallet({ chosen: Q1 })
    expect(picks(w, '2027-03-11')).toEqual([])
    for (const day of ['2027-03-12', '2027-03-26']) {
      const [ask, ...more] = picks(w, day)
      expect(more).toEqual([])
      expect(ask?.text).toBe(
        "Choose U.S. Bank Cash+ Visa Signature Card's categories for next quarter at U.S. Bank by Mar 26, 2027, its last day to choose them. Pick them here too. They start Apr 1, 2027.",
      )
      expect(ask?.row).toMatchObject({
        title: "Choose next quarter's categories at U.S. Bank",
        when: 'by Mar 26',
        button: 'Pick',
        next: true,
      })
      expect(picks(BOTH, day)).toEqual([])
    }
    const [late] = picks(w, '2027-03-27')
    expect(late?.row).toMatchObject({ button: 'Pick', when: 'now', next: true })
    expect(late?.text).toContain("aren't backdated. Pick them here too.")
    expect(picks(BOTH, '2027-03-27')).toEqual([])
    for (const day of [APR_1, '2027-06-10'])
      expect(picks(BOTH, day)).toEqual([])
  })

  test('its calendar entry keeps the id it had, so none is made twice', () => {
    const items = checklistRows(catalog, wallet({ chosen: Q1 }), '2027-03-20')
    expect(checklistCalendar(items, 'S')).toContain(
      `UID:pick-${ID}-2027-03-26@earnrate.dev`,
    )
  })

  test('stays until each choice is set', () => {
    const five = {
      period: '2027-Q2',
      picks: { 'five-percent': ['gyms-fitness'] },
    }
    expect(
      picks(wallet({ chosen: Q1, next_chosen: five }), '2027-03-20'),
    ).toHaveLength(1)
  })

  test('asks again when the bank drops a picked category', () => {
    const dropped: Catalog = {
      ...catalog,
      cards: catalog.cards.map((c) =>
        c.id === ID
          ? {
              ...c,
              choices: c.choices.map((x) => {
                const { 'cell-phone': _, ...options } = x.options
                return { ...x, options }
              }),
            }
          : c,
      ),
    }
    expect(picks(BOTH, '2027-03-20', dropped)).toHaveLength(1)
    const card = dropped.cards.find((c) => c.id === ID) ?? CASH
    expect(picksWaiting(card, held(BOTH), '2027-03-20')).toMatchObject({
      picks: { 'five-percent': ['gyms-fitness'] },
      dropped: ['five-percent'],
    })
  })

  test('a missed quarter asks for this one’s, and shows none as picked', () => {
    const [ask, ...more] = picks(BOTH, '2027-07-01')
    expect(more).toEqual([])
    expect(ask?.row).toMatchObject({ when: 'this quarter', button: 'Pick' })
    expect(ask?.row.next).toBeUndefined()
    expect(picksNow(CASH, held(BOTH), '2027-07-01').picks).toEqual({})
  })

  test('late picks waiting for their day aren’t asked for again', () => {
    const w = wallet({ chosen: Q1, next_chosen: LATE })
    expect(picks(w, APR_1)).toEqual([])
    expect(
      setupNotes(catalog, w, held(w), APR_1).filter((n) => n.kind === 'pick'),
    ).toEqual([])
    expect(formatWalletSummary(walletSummary(catalog, w, APR_1))).toContain(
      'From Apr 2: 5% on gyms and fitness, cell phone service; 2% on restaurants.',
    )
  })
})

describe('a card’s Settings', () => {
  const next = (card: object, day: string) =>
    picksNext(catalog, CASH, held(wallet(card)), day, 'U.S. Bank')

  test('nothing for next quarter until the window opens', () => {
    expect(next({ chosen: Q1 }, '2027-02-14')).toBeNull()
    expect(next({ chosen: Q1 }, '2027-02-15')).toMatchObject({
      ask: 'Choose at U.S. Bank by Mar 26, then here',
      same: OLD,
      picks: {},
      starts: null,
    })
    expect(next({}, '2027-02-15')?.same).toBeNull()
    expect(next({ chosen: Q1 }, '2027-03-27')?.ask).toBe(
      'Choose at U.S. Bank, then here · starts 3 business days after choosing',
    )
    expect(next({ chosen: Q1, next_chosen: Q2 }, APR_1)).toBeNull()
    const cash = catalog.cards.find((c) => c.id === 'citi-custom-cash')
    if (!cash) throw new Error('citi-custom-cash')
    const plain = WalletSchema.parse({ cards: [{ id: cash.id }] }).cards[0]
    if (!plain) throw new Error('no card')
    expect(picksNext(catalog, cash, plain, '2027-03-20', 'Citi')).toBeNull()
  })

  test('says when they start, once or by choice', () => {
    expect(next({ next_chosen: Q2 }, '2027-03-26')?.ask).toBe(
      'Choose at U.S. Bank by Mar 26 too',
    )
    expect(next({ next_chosen: Q2 }, MAR_31)).toMatchObject({
      ask: null,
      same: null,
      picks: NEW,
      starts: { text: 'Starts Apr 1', late: false },
      startsBy: {},
    })
    expect(next({ next_chosen: LATE }, MAR_31)?.starts).toEqual({
      text: 'Starts Apr 2',
      late: true,
    })
    const mixed = { ...Q2, starts: { 'two-percent': '2027-04-02' } }
    expect(next({ next_chosen: mixed }, MAR_31)).toMatchObject({
      starts: null,
      startsBy: {
        'five-percent': { text: 'Starts Apr 1', late: false },
        'two-percent': { text: 'Starts Apr 2', late: true },
      },
    })
    const now = held(wallet({ chosen: Q1, next_chosen: mixed }))
    expect(picksNow(CASH, now, APR_1)).toEqual({
      picks: NEW,
      starts: null,
      startsBy: { 'two-percent': { text: 'Starts Apr 2', late: true } },
      from: { 'two-percent': '2027-04-02' },
    })
    expect(picksNow(CASH, now, '2027-04-02').startsBy).toEqual({})
  })
})

describe('late picks waiting for their day', () => {
  const starts = { 'five-percent': '2027-04-05', 'two-percent': '2027-04-05' }
  const APR_2 = '2027-04-02'
  const late = wallet({ chosen: Q1, next_chosen: { ...Q2, starts } })
  const at = (w: Wallet, merchant: string, date = APR_2) =>
    recommend(catalog, w, {
      merchant,
      amount: 50,
      country: 'US',
      channel: null,
      payment: null,
      date,
    })

  test('an answer says when they start, only where they’d earn more', () => {
    const gym = at(late, 'planet fitness')
    expect(gym.ranked[0]?.warnings).toEqual(['Your picks start Apr 5.'])
    expect(gym.pickFirst).toBeUndefined()
    expect(gym.notes).toEqual([])
    for (const store of ['amc', 'safeway', 'mcdonalds']) {
      const rec = at(late, store)
      const said = JSON.stringify([rec.ranked, rec.notes, rec.pickFirst])
      expect(said, store).not.toMatch(/chosen categories|if .* picks/)
    }
    expect(at(late, 'planet fitness', '2027-04-05').ranked[0]).toMatchObject({
      rate: 5,
      warnings: [],
    })
  })

  test('beside picks that count already, it names the ones that wait', () => {
    const some = (id: string) =>
      wallet({
        chosen: Q1,
        next_chosen: { ...Q2, starts: { [id]: '2027-04-05' } },
      })
    expect(
      at(some('five-percent'), 'planet fitness').ranked[0]?.warnings,
    ).toEqual(['Your 5% picks start Apr 5.'])
    expect(at(some('two-percent'), 'olive garden').ranked[0]?.warnings).toEqual(
      ['Your 2% pick starts Apr 5.'],
    )
  })

  test('cheat sheet, wallet and a recorded purchase', async () => {
    const said = JSON.stringify(cheatSheet(catalog, late, APR_2))
    expect(said).toContain('Your picks start Apr 5.')
    expect(said).not.toContain('chosen categories')
    const summary = formatWalletSummary(walletSummary(catalog, late, APR_2))
    expect(summary).toContain('From Apr 5: 5% on gyms and fitness')
    expect(summary).not.toContain('Q1 2027')
    expect(stalePicksText(catalog, late, ID, APR_2)).toBeNull()
    const out = await cli(await file(late), APR_2, 'planet fitness', '50')
    expect(out.out).toContain('! Your picks start Apr 5.\n')
    expect(out.out).not.toContain('5% picks')
  })

  test('changed by --pick or the connector, they keep that day and say it', async () => {
    const to = await file(late)
    const done = await cli(
      to,
      APR_2,
      'update',
      ID,
      '--pick',
      'five-percent=fast-food',
    )
    expect(done.out).toContain(
      '\nFrom Apr 5: 5% on fast food; 2% on restaurants.\n',
    )
    const after = { chosen: Q1, next_chosen: { period: '2027-Q2', starts } }
    expect(held(await loadWallet(to))).toMatchObject(after)
    const store = await vaultStore(late)
    const client = await serve(
      { savedWallets: 'account', store },
      null,
      null,
      APR_2,
    )
    const reply = text(
      await client.callTool({
        name: 'update_card',
        arguments: { cardId: ID, picks: { 'five-percent': ['fast-food'] } },
      }),
    )
    expect(reply).toContain('from Apr 5: 5% on fast food; 2% on restaurants')
    expect(reply).not.toContain('5% picks')
    expect(held(await store.load())).toMatchObject(after)
  })

  test('swapped chip by chip on a synced wallet, too', async () => {
    const { make } = await hosted(late, APR_2)
    await make(updateOp({ id: ID, picks: { 'five-percent': [] } }), APR_2)
    const after = await make(
      updateOp({
        id: ID,
        picks: { 'five-percent': ['fast-food'] },
        pickStarts: { 'five-percent': '2027-04-05' },
      }),
      APR_2,
    )
    expect(held(after).chosen).toEqual(Q1)
    expect(held(after).next_chosen).toEqual({
      ...Q2,
      picks: { ...NEW, 'five-percent': ['fast-food'] },
      starts,
    })
  })
})

describe('Undo', () => {
  const Q3 = { period: '2027-Q3', picks: { 'five-percent': ['fast-food'] } }
  const cases: [string, object, string][] = [
    ['before the switch', { chosen: Q1, next_chosen: Q2 }, MAR_31],
    ['after the switch', { chosen: Q1, next_chosen: Q2 }, APR_1],
    ['a missed quarter', { chosen: Q1, next_chosen: Q2 }, '2027-07-10'],
    [
      'an older set kept beside a newer',
      { chosen: Q3, next_chosen: Q2 },
      '2027-08-20',
    ],
    [
      'the same, a quarter later',
      { chosen: Q3, next_chosen: Q2 },
      '2027-10-10',
    ],
    ['late ones', { chosen: Q1, next_chosen: LATE }, APR_1],
    ['one set', { chosen: Q1 }, APR_1],
  ]
  test.each(cases)(
    'puts back exactly what was saved: %s',
    async (_n, card, day) => {
      const w = wallet(card)
      const undo = restoreOp(catalog, held(w), day)
      expect(held(local(local(w, removeOp(ID), day), undo, day))).toEqual({
        ...held(w),
        added: day,
      })
      const { make } = await hosted(w, day)
      await make(removeOp(ID), day)
      expect(held(await make(undo, day))).toMatchObject(card)
    },
  )

  test('across midnight, and with the server already in April', async () => {
    for (const [undoDay, serverDay] of [
      [APR_1, APR_1],
      [MAR_31, APR_1],
    ] as const) {
      const { make } = await hosted(BOTH, serverDay)
      await make(removeOp(ID), MAR_31)
      const back = await make(restoreOp(catalog, held(BOTH), undoDay), undoDay)
      expect(held(back).chosen).toEqual(Q1)
      expect(held(back).next_chosen).toEqual(Q2)
    }
  })

  test('keeps only what the card lists', async () => {
    const { api, store } = await hosted(wallet({}, 'amex-gold'), MAR_31)
    await store.removeCard(ID)
    const added = await api.change({
      tool: 'add_card',
      input: {
        cardId: ID,
        chosen: {
          period: '2027-Q1',
          picks: {
            'five-percent': ['fast-food', '4111-1111-1111-1112'],
            '4111-1111-1111-1112': ['fast-food'],
          },
        },
      },
    })
    expect(added.status).toBe(200)
    expect(held(await store.load()).chosen).toEqual({
      period: '2027-Q1',
      picks: { 'five-percent': ['fast-food'] },
    })
  })

  test('on a server from before it, this quarter’s picks aren’t lost', async () => {
    const { api, store } = await hosted(wallet({}, 'amex-gold'), MAR_31)
    await store.removeCard(ID)
    const dropped = { ...OLD, 'five-percent': ['fast-food', 'gone'] }
    const undo = restoreOp(
      catalog,
      held(wallet({ chosen: { ...Q1, picks: dropped }, next_chosen: Q2 })),
      MAR_31,
    )
    const { chosen: _, ...input } = undo.input as { chosen?: object }
    expect((await api.change({ tool: undo.tool, input })).status).toBe(200)
    expect(held(await store.load())).toMatchObject({
      chosen: { ...Q1, picks: { ...OLD, 'five-percent': ['fast-food'] } },
      next_chosen: Q2,
    })
    const april = restoreOp(catalog, held(BOTH), APR_1)
    expect(april.input).not.toHaveProperty('picks')
  })

  test('from a tab opened before this, which sends its picks alone', async () => {
    const { api, store } = await hosted(wallet({}, 'amex-gold'), MAR_31)
    await store.removeCard(ID)
    const added = await api.change({
      tool: 'add_card',
      input: { cardId: ID, picks: OLD, nextChosen: Q2 },
    })
    expect(added.status).toBe(200)
    expect(held(await store.load())).toMatchObject({
      chosen: Q1,
      next_chosen: Q2,
    })
  })
})

describe('the hosted server on U.S. Eastern time, a browser on Pacific', () => {
  // 10 pm on March 31 in Los Angeles is April 1 in New York.
  test('this quarter’s and next quarter’s picks are filed by the browser’s day', async () => {
    const { make } = await hosted(wallet({ chosen: Q1 }), APR_1)
    const five = { 'five-percent': ['home-utilities'] }
    const now = await make(updateOp({ id: ID, picks: five }), MAR_31)
    expect(held(now).chosen).toEqual({
      period: '2027-Q1',
      picks: { ...OLD, ...five },
    })
    const ahead = await make(updateOp({ id: ID, nextPicks: NEW }), MAR_31)
    expect(held(ahead).chosen?.period).toBe('2027-Q1')
    expect(held(ahead).next_chosen).toEqual({
      ...Q2,
      starts: { 'five-percent': '2027-04-05', 'two-percent': '2027-04-05' },
    })
  })

  test('a browser ahead of it, too', async () => {
    const { make } = await hosted(BOTH, MAR_31)
    const five = { 'five-percent': ['home-utilities'] }
    const after = await make(updateOp({ id: ID, picks: five }), APR_1)
    expect(held(after).chosen).toEqual({
      period: '2027-Q2',
      picks: { ...NEW, ...five },
    })
  })

  test('a day that isn’t near its own, or isn’t one, counts for nothing', async () => {
    const { api, store } = await hosted(wallet(), MAR_31)
    for (const day of ['2027-04-02', '2026-12-31', 'tomorrow', 7, null]) {
      const change = await api.change({
        tool: 'update_card',
        input: { cardId: ID, picks: OLD },
        day,
      })
      expect(change.status).toBe(200)
      expect(held(await store.load()).chosen?.period).toBe('2027-Q1')
    }
  })

  test.each([
    ['2027-03-01', '2027-02-29'],
    ['2027-03-02', '2027-02-30'],
    ['2027-05-01', '2027-04-31'],
    ['2027-03-01', '2027-03-00'],
  ])('on %s, %s isn’t a date, and the wallet still opens', async (own, day) => {
    const { api, store } = await hosted(wallet(), own)
    const change = await api.change({
      tool: 'add_card',
      input: { cardId: 'amex-gold' },
      day,
    })
    expect(change.status).toBe(200)
    expect((await store.load())?.cards[1]?.added).toBe(own)
    expect((await api.read()).status).toBe(200)
  })

  const FIVE = { 'five-percent': ['home-utilities'] }
  test('picks saved in New York on April 1 outlive a tap in Los Angeles on March 31', async () => {
    for (const card of [{ chosen: Q1 }, { chosen: Q1, next_chosen: Q2 }, {}]) {
      const { make } = await hosted(wallet(card), APR_1)
      await make(updateOp({ id: ID, picks: NEW }), APR_1)
      const after = await make(updateOp({ id: ID, picks: FIVE }), MAR_31)
      expect(held(after).chosen).toMatchObject({
        period: '2027-Q1',
        picks: FIVE,
      })
      expect(held(after).next_chosen).toEqual(Q2)
      expect(held(walletOn(catalog, after, APR_1)).chosen).toEqual(Q2)
      const again = await make(updateOp({ id: ID, picks: FIVE }), APR_1)
      expect(held(again).chosen).toEqual({
        period: '2027-Q2',
        picks: { ...NEW, ...FIVE },
      })
    }
  })

  test('next quarter’s, changed in Los Angeles that evening, only change what was tapped', async () => {
    const { make } = await hosted(wallet({ chosen: Q1 }), APR_1)
    await make(updateOp({ id: ID, picks: NEW }), APR_1)
    const after = await make(updateOp({ id: ID, nextPicks: FIVE }), MAR_31)
    expect(held(after).next_chosen).toEqual({
      period: '2027-Q2',
      picks: { ...NEW, ...FIVE },
    })
  })

  test('with one choice still waiting, its day is kept too', async () => {
    const two = { 'two-percent': NEW['two-percent'] ?? [] }
    const start = {
      chosen: { period: '2027-Q2', picks: FIVE },
      next_chosen: {
        period: '2027-Q2',
        picks: two,
        starts: { 'two-percent': '2027-04-05' },
      },
    }
    const { make } = await hosted(wallet(start), APR_1)
    const after = await make(updateOp({ id: ID, picks: OLD }), MAR_31)
    expect(held(after).chosen).toEqual(Q1)
    expect(held(after).next_chosen).toEqual({
      period: '2027-Q2',
      picks: { ...FIVE, ...two },
      starts: { 'two-percent': '2027-04-05' },
    })
  })

  test('a card with no picks ahead keeps the newer month’s, and says so', async () => {
    const start = WalletSchema.parse({
      cards: [
        {
          id: 'citi-custom-cash',
          chosen: { period: '2027-04', picks: { 'top-category': ['gas'] } },
        },
      ],
    })
    const { api, store } = await hosted(start, APR_1)
    const change = await api.change({
      tool: 'update_card',
      input: {
        cardId: 'citi-custom-cash',
        picks: { 'top-category': ['restaurants'] },
      },
      day: MAR_31,
    })
    expect(change.status).toBe(422)
    expect(change.body.error).toBe(
      'Citi Custom Cash already has its picks for April 2027, so none were saved for March 2027.',
    )
    expect(await store.load()).toEqual(start)
    const [cash] = start.cards
    const typed = WalletSchema.parse({
      cards: [{ ...cash, chosen: { ...cash?.chosen, period: '2026-Q3' } }],
    })
    const fixed = local(
      typed,
      updateOp({
        id: 'citi-custom-cash',
        picks: { 'top-category': ['restaurants'] },
      }),
      MAR_31,
    )
    expect(fixed.cards[0]?.chosen?.period).toBe('2027-03')
  })

  test('a total never replaces a later period’s', async () => {
    const { api, store } = await hosted(wallet({}, 'amex-gold'), APR_1)
    const set = (cardId: string, input: object, day: string) =>
      api.change({ tool: 'update_card', input: { cardId, ...input }, day })
    const cap = (dollars: number) => ({
      capSpent: { 'five-percent-combined': dollars },
    })
    const credit = (dollars: number) => ({
      creditUsed: { 'uber-cash': dollars },
    })
    expect((await set(ID, cap(700), APR_1)).status).toBe(200)
    const refused = await set(ID, cap(1900), MAR_31)
    expect(refused.body.error).toBe(
      'Its cap is already counting Q2 2027, so nothing was saved for Q1 2027.',
    )
    expect((await set('amex-gold', credit(4), APR_1)).status).toBe(200)
    const spent = await set('amex-gold', credit(9), MAR_31)
    expect(spent.status).toBe(422)
    expect(spent.body.error).toBe(
      'Its Uber Cash is already counting April 2027, so nothing was saved for March 2027.',
    )
    const after = await store.load()
    expect(held(after).cap_usage).toEqual({
      'five-percent-combined': { period: '2027-Q2', spent: 700 },
    })
    expect(after?.cards[1]?.credit_usage).toEqual({
      'uber-cash': { period: '2027-04', used: 4 },
    })
    expect((await set(ID, cap(800), APR_1)).status).toBe(200)
  })

  test.each([
    [
      'chase-united-explorer',
      '2027-12-31',
      '2028',
      'Its spend bonus is already counting 2028, so nothing was saved for 2027.',
    ],
    [
      'capital-one-spark-cash-plus',
      '2027-05-09',
      '2027',
      'Its spend bonus is already counting the next year, so nothing was saved for this one.',
    ],
  ])(
    'a spend bonus’s year on %s is said once, in words',
    (id, day, period, says) => {
      const ids = (
        catalog.cards.find((c) => c.id === id)?.milestones ?? []
      ).map((m) => m.id)
      const each = <T>(value: T) =>
        Object.fromEntries(ids.map((m) => [m, value]))
      const start = WalletSchema.parse({
        cards: [
          {
            id,
            anniversary: '05-10',
            milestone_usage: each({ period, spent: 50 }),
          },
        ],
      })
      const change = updateOp({ id, milestoneSpent: each(900) })
      expect(applyLocally(catalog, start, change, day)).toEqual({
        ok: false,
        error: says,
      })
    },
  )

  test('two tabs, one past midnight: picks saved for April win, and March’s are kept for March', async () => {
    const { make } = await hosted(BOTH, APR_1)
    const five = { 'five-percent': ['home-utilities'] }
    await make(updateOp({ id: ID, picks: five }), APR_1)
    const after = await make(
      updateOp({ id: ID, checkoutLabel: 'Cash' }),
      MAR_31,
    )
    expect(held(after).chosen).toEqual({
      period: '2027-Q2',
      picks: { ...NEW, ...five },
    })
    expect(held(after).next_chosen).toEqual(Q1)
  })
})

describe('combining two wallets', () => {
  const combined = async (claude: object, browser: object, day: string) => {
    const [theirs, mine] = [wallet(claude), wallet(browser)]
    const { make, store } = await hosted(theirs, day)
    for (const op of combineOps(catalog, theirs, mine, day)) await make(op, day)
    return held(await store.load())
  }

  test('next picks only this browser has carry over, with their start days', async () => {
    const after = await combined({ chosen: Q1 }, { next_chosen: LATE }, MAR_31)
    expect(after.chosen).toEqual(Q1)
    expect(after.next_chosen).toEqual(LATE)
  })

  test('with none in the Claude wallet, this quarter’s carry over as well', async () => {
    for (const claude of [{}, { chosen: { period: '2026-Q4', picks: OLD } }]) {
      const both = await combined(
        claude,
        { chosen: Q1, next_chosen: Q2 },
        MAR_31,
      )
      expect(both).toMatchObject({ chosen: Q1, next_chosen: Q2 })
      expect((await combined(claude, { chosen: Q1 }, MAR_31)).chosen).toEqual(
        Q1,
      )
    }
    const own = { period: '2027-Q1', picks: { 'two-percent': ['restaurants'] } }
    expect(
      (await combined({ chosen: own }, { chosen: Q1 }, MAR_31)).chosen,
    ).toEqual(own)
    const ahead = await combined({ next_chosen: LATE }, { chosen: Q1 }, MAR_31)
    expect(ahead).toMatchObject({ chosen: Q1, next_chosen: LATE })
  })

  test('the Claude wallet’s own stay, and ended ones don’t come back', async () => {
    const own = { ...Q2, picks: { 'two-percent': ['grocery-stores'] } }
    expect(
      (await combined({ next_chosen: own }, { next_chosen: Q2 }, MAR_31))
        .next_chosen,
    ).toEqual(own)
    expect(
      (await combined({}, { next_chosen: Q2 }, '2027-07-01')).next_chosen,
    ).toBeUndefined()
  })
})

describe('setting them', () => {
  test('CLI: --next-pick, on update and add', async () => {
    const at = await file(wallet({ chosen: Q1 }))
    const flags = [
      '--next-pick',
      'five-percent=gyms-fitness,cell-phone',
      '--next-pick',
      'two-percent=restaurants',
    ]
    const early = await cli(at, '2027-02-14', 'update', ID, ...flags)
    expect(early.code).not.toBe(0)
    expect(early.err).toContain('can be picked from Feb 15, 2027')
    const done = await cli(at, '2027-03-20', 'update', ID, ...flags)
    expect(done.err).toBe('')
    expect(done.out).toContain(
      '\nNext quarter, from Apr 1: 5% on gyms and fitness, cell phone service; 2% on restaurants.\n',
    )
    expect(held(await loadWallet(at))).toMatchObject({
      chosen: Q1,
      next_chosen: Q2,
    })
    const fresh = await file(WalletSchema.parse({}))
    const added = await cli(fresh, MAR_31, 'add', ID, ...flags)
    expect(added.out).toContain('Next quarter, from Apr 5: 5% on gyms')
    const bad = await cli(at, '2027-03-20', 'update', ID, '--next-pick', 'x')
    expect(bad.err).toContain(
      '"--next-pick x" should look like --next-pick five-percent=',
    )
  })

  test('connector: nextPicks on update_card and add_card, and cleared with []', async () => {
    const store = await vaultStore(wallet({ chosen: Q1 }))
    const client = await serve(
      { savedWallets: 'account', store },
      null,
      null,
      '2027-03-20',
    )
    const call = async (name: string, args: Record<string, unknown>) =>
      text(await client.callTool({ name, arguments: args }))
    expect(await call('update_card', { cardId: ID, nextPicks: NEW })).toContain(
      ': next quarter, from Apr 1: 5% on gyms and fitness, cell phone service; 2% on restaurants.',
    )
    const listed = await client.callTool({ name: 'list_wallet', arguments: {} })
    expect(
      (listed.structuredContent as { cards: object[] }).cards[0],
    ).toMatchObject({
      nextChosen: {
        period: '2027-Q2',
        now: false,
        picks: NEW,
        from: { 'five-percent': APR_1, 'two-percent': APR_1 },
      },
    })
    const none = { 'five-percent': [], 'two-percent': [] }
    expect(
      await call('update_card', { cardId: ID, nextPicks: none }),
    ).toContain('no picks for next quarter')
    expect(held(await store.load()).next_chosen).toBeUndefined()
    await call('remove_card', { cardId: ID })
    expect(await call('add_card', { cardId: ID, nextPicks: NEW })).toContain(
      'Next quarter, from Apr 1: 5% on gyms and fitness',
    )
  })

  test('Claude’s tools don’t take a saved set whole', async () => {
    const store = await vaultStore(wallet())
    const client = await serve({ savedWallets: 'account', store })
    for (const key of ['chosen', 'nextChosen']) {
      const refused = await client.callTool({
        name: 'update_card',
        arguments: { cardId: ID, [key]: Q2 },
      })
      expect(refused.isError).toBe(true)
    }
  })
})

describe('the year after a renewal', () => {
  const SAPPHIRE = 'chase-sapphire-preferred'
  const wallet = (cash: object) =>
    WalletSchema.parse({
      cards: [
        { id: SAPPHIRE, opened: '2024-03-28' },
        { id: ID, ...cash },
      ],
    })
  const page = (cash: object, today: string) =>
    keepOrReplace(catalog, wallet(cash), SAPPHIRE, today)
  const toDo = (cash: object, today: string) =>
    checklistRows(catalog, wallet(cash), today).find(
      (r) => r.kind === 'renewal',
    )?.text
  const levels = (cash: object, today: string) => {
    const card = catalog.cards.find((c) => c.id === SAPPHIRE)
    const year = card && feeWorthKit(catalog, today).feeYear(card)
    if (!year) throw new Error('no fee year')
    return feeLevels(catalog, year, today, wallet(cash)).map((l) => l.extra)
  }
  const ahead = { chosen: Q1, next_chosen: Q2 }
  // A category changed once the quarter began keeps the older set beside it.
  const changed = () => {
    const change = applyLocally(
      catalog,
      WalletSchema.parse({ cards: [{ id: ID, ...ahead }] }),
      updateOp({ id: ID, picks: Q2.picks }),
      '2027-04-02',
    )
    const cash = change.ok ? change.wallet.cards[0] : undefined
    expect(cash?.next_chosen?.period).toBe('2027-Q1')
    return { ...cash }
  }

  test.each([
    ['keep or replace', page],
    ['the to-do', toDo],
    ['the fee check', levels],
  ])('%s counts the picks in force today', (_, figure) => {
    const right = figure({ chosen: Q2 }, '2027-04-08')
    expect(figure({ chosen: Q1 }, '2027-04-08')).not.toEqual(right)
    expect(figure(ahead, '2027-04-08')).toEqual(right)
    expect(figure(changed(), '2027-04-08')).toEqual(right)
  })

  test.each([
    [{ 'two-percent': '2027-04-05' }],
    [{ 'five-percent': '2027-04-05' }],
    [{ 'two-percent': '2027-04-05', 'five-percent': '2027-04-05' }],
  ])('late picks are the year’s before they start: %o', (starts) => {
    const late = { chosen: Q1, next_chosen: { ...Q2, starts } }
    expect(toDo(late, '2027-04-02')).toBe(toDo({ chosen: Q2 }, '2027-04-02'))
    expect(toDo(late, '2027-03-31')).toBe(toDo({ chosen: Q1 }, '2027-03-31'))
  })
})
