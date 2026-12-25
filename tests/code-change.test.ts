import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { type Env, makeWorker } from '../remote/src/app.ts'
import { CONNECTION_IDLE_DAYS } from '../remote/src/policy.ts'
import { keysFromCode, newRecoveryCode } from '../remote/src/vault-crypto.ts'
import { WalletVault, type VaultStorage } from '../remote/src/vault.ts'
import { TODAY } from './golden/fixtures.ts'
import {
  BUILD,
  catalog,
  changeCode,
  memoryKv,
  memoryStorage,
  ORIGIN,
  shownCode,
  signIn,
  startWallet,
} from './remote-helpers.ts'

const MINUTE = 61 * 1000
const DAY = 24 * 60 * 60 * 1000

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 13) })
})
afterEach(() => {
  vi.useRealTimers()
})

type Kill = { at: number; when: 'before' | 'after' }

// A server whose storage outlives it. Every storage call is a step: a kill
// stops everything at one, and restart() is the next request finding a new
// instance. `during` runs once, whole, ahead of the call it names: a wallet
// object finishes one call before the next, so calls are where two requests
// can meet.
function server() {
  const storages = new Map<string, ReturnType<typeof memoryStorage>>()
  const kv = memoryKv()
  let vaults = new Map<string, WalletVault>()
  let step = 0
  let call = 0
  let kill: Kill | null = null
  let during: { at: number; run: () => Promise<void> } | null = null
  let dead = false

  const stepped = <T extends object>(target: T): T =>
    new Proxy(target, {
      get(of, name) {
        const value: unknown = Reflect.get(of, name)
        if (typeof value !== 'function') return value
        return async (...args: unknown[]) => {
          if (dead) throw new Error('killed')
          const at = step++
          if (kill?.at === at && kill.when === 'before') dead = true
          if (dead) throw new Error('killed')
          const done: unknown = await (
            value as (...a: unknown[]) => unknown
          ).apply(of, args)
          if (kill?.at === at) dead = true
          if (dead) throw new Error('killed')
          return done
        }
      },
    })

  const meeting = <T extends object>(target: T): T =>
    new Proxy(target, {
      get(of, name) {
        const value: unknown = Reflect.get(of, name)
        if (typeof value !== 'function') return value
        return async (...args: unknown[]) => {
          if (during?.at === call++) {
            const { run } = during
            during = null
            await run()
          }
          return (value as (...a: unknown[]) => unknown).apply(of, args)
        }
      },
    })

  const build = () =>
    makeWorker<Env>(
      { catalog, version: '0.0.0-test', build: BUILD },
      (_env, walletId) => {
        let storage = storages.get(walletId)
        if (!storage) storages.set(walletId, (storage = memoryStorage()))
        let vault = vaults.get(walletId)
        if (!vault) {
          vault = meeting(
            new WalletVault(stepped<VaultStorage>(storage), catalog),
          )
          vaults.set(walletId, vault)
        }
        return vault
      },
      () => TODAY,
    )
  let worker = build()
  const env: Env = { OAUTH_KV: meeting(stepped(kv)) }
  const fetch = (
    input: string | Request,
    init?: RequestInit,
    extra: Partial<Env> = {},
  ) =>
    worker.fetch(
      typeof input === 'string'
        ? new Request(`${ORIGIN}${input}`, init)
        : input,
      { ...env, ...extra },
      { waitUntil: () => undefined },
    )
  return {
    env,
    fetch,
    storages,
    get worker() {
      return worker
    },
    // Starts counting steps, with a kill at one of them.
    arm(next: Kill | null = null) {
      step = 0
      kill = next
    },
    interrupt(at: number, run: () => Promise<void>) {
      call = 0
      during = { at, run }
    },
    died: () => dead,
    interrupted: () => during === null,
    restart() {
      dead = false
      kill = null
      during = null
      vaults = new Map()
      worker = build()
    },
  }
}
type Server = ReturnType<typeof server>

const wait = (ms: number) => {
  vi.setSystemTime(Date.now() + ms)
}

async function cardsOf(d: Server, token: string): Promise<string[] | number> {
  const res = await d.fetch('/wallet', {
    headers: { authorization: `Bearer ${token}` },
  })
  if (res.status !== 200) return res.status
  const { wallet } = (await res.json()) as {
    wallet: { cards: { id: string }[] } | null
  }
  return wallet?.cards.map((c) => c.id) ?? []
}

const save = (d: Server, token: string, cardId: string) =>
  d.fetch('/wallet/changes', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ tool: 'add_card', input: { cardId } }),
  })

// Types a code on the sign-in page, as an app's user would. `armed` runs just
// before the code is sent.
async function type(
  d: Server,
  code: string,
  armed: () => void = () => undefined,
): Promise<{ token: string } | { status: number }> {
  let status = 0
  try {
    return {
      token: await signIn(d as never, async (_page, post) => {
        armed()
        const res = await post({ choice: 'recover', code })
        status = res.status
        if (status !== 302) throw new Error('refused')
        return res.headers.get('location') ?? ''
      }),
    }
  } catch (e) {
    if (status === 0 || status === 302) throw e
    return { status }
  }
}

const opens = async (d: Server, code: string) => {
  const typed = await type(d, code)
  return 'token' in typed ? cardsOf(d, typed.token) : null
}

const change = async (d: Server, code: string) => {
  const res = await changeCode(d as never, code)
  return { status: res.status, code: shownCode(await res.text()) }
}

async function wallet(d: Server) {
  const first = await startWallet(d as never)
  expect((await save(d, first.token, 'amex-gold')).status).toBe(200)
  return first
}

// Wallets an app could use now: there, and not waiting on an older one that
// could still come back.
function live(d: Server): string[] {
  const at = (id: string, key: string) => d.storages.get(id)?.values.get(key)
  return [...d.storages.keys()].filter((id) => {
    const meta = at(id, 'meta') as
      { from?: { walletId: string; claimed?: true } } | undefined
    return meta && (!meta.from || meta.from.claimed)
  })
}

// Every place a server can die in `run`, from a fresh start each time.
async function everyKill(
  prepare: (d: Server) => Promise<(armed: () => void) => Promise<unknown>>,
  check: (d: Server, killed: boolean) => Promise<void>,
): Promise<number> {
  for (let at = 0; ; at++)
    for (const when of ['before', 'after'] as const) {
      vi.setSystemTime(Date.UTC(2026, 11, 13))
      const d = server()
      const run = await prepare(d)
      await run(() => {
        d.arm({ at, when })
      }).catch(() => undefined)
      const died = d.died()
      expect(live(d).length, `step ${String(at)} ${when}`).toBeLessThan(2)
      d.restart()
      await check(d, died)
      if (!died) return at
    }
}

describe('a server that dies while a recovery code changes', () => {
  test('the code the person has always opens the wallet, and only one does', async () => {
    let first = { token: '', code: '' }
    let shown: string | null = null
    const steps = await everyKill(
      async (d) => {
        first = await wallet(d)
        shown = null
        return async (armed) => {
          armed()
          shown = (await change(d, first.code)).code
        }
      },
      async (d) => {
        wait(MINUTE)
        if (shown) {
          expect(await opens(d, shown)).toEqual(['amex-gold'])
          expect(await opens(d, first.code)).toBeNull()
          expect(await cardsOf(d, first.token)).toBe(401)
        } else {
          expect(await opens(d, first.code)).toEqual(['amex-gold'])
        }
        expect(live(d)).toHaveLength(1)
      },
    )
    expect(steps).toBeGreaterThan(15)
  })

  test('trying again gives a code that works, and ends the old one', async () => {
    let first = { token: '', code: '' }
    await everyKill(
      async (d) => {
        first = await wallet(d)
        return async (armed) => {
          armed()
          await change(d, first.code)
        }
      },
      async (d) => {
        wait(MINUTE)
        const again = await change(d, first.code)
        expect(again.status).toBe(200)
        expect(await opens(d, again.code ?? '')).toEqual(['amex-gold'])
        expect(await opens(d, first.code)).toBeNull()
        expect(await cardsOf(d, first.token)).toBe(401)
        expect(live(d)).toHaveLength(1)
      },
    )
  })

  test('dying as the new code is first used loses nothing', async () => {
    let first = { token: '', code: '' }
    let next = ''
    await everyKill(
      async (d) => {
        first = await wallet(d)
        next = (await change(d, first.code)).code ?? ''
        wait(MINUTE)
        return (armed) => type(d, next, armed)
      },
      async (d) => {
        expect(await opens(d, next)).toEqual(['amex-gold'])
        expect(await opens(d, first.code)).toBeNull()
        const oldId = (await keysFromCode(first.code)).walletId
        expect(d.storages.get(oldId)?.values.size).toBe(0)
        expect(live(d)).toHaveLength(1)
      },
    )
  })

  test('dying as the old code takes an unseen change back loses nothing', async () => {
    let first = { token: '', code: '' }
    let next = ''
    await everyKill(
      async (d) => {
        first = await wallet(d)
        next = (await change(d, first.code)).code ?? ''
        wait(MINUTE)
        return (armed) => type(d, first.code, armed)
      },
      async (d) => {
        expect(await opens(d, first.code)).toEqual(['amex-gold'])
        expect(await opens(d, next)).toBeNull()
        expect(await cardsOf(d, first.token)).toBe(401)
        expect(live(d)).toHaveLength(1)
      },
    )
  })
})

describe('a change nobody finished', () => {
  test('an abandoned page: the old code still opens the wallet, days later', async () => {
    const d = server()
    const first = await wallet(d)
    const lost = await change(d, first.code)
    wait(60 * DAY)
    expect(await opens(d, first.code)).toEqual(['amex-gold'])
    expect(await opens(d, lost.code ?? '')).toBeNull()
    expect((await change(d, lost.code ?? '')).status).toBe(400)
  })

  test('taking the change back signs nobody back in, even if revoking failed', async () => {
    const d = server()
    const first = await wallet(d)
    const failing = await changeCode(d as never, first.code, {
      OAUTH_KV: {
        ...memoryKv(),
        list: () => Promise.reject(new Error('KV is down')),
      },
    })
    expect(failing.status).toBe(200)
    expect(await cardsOf(d, first.token)).toBe(401)
    wait(MINUTE)
    const back = await type(d, first.code)
    expect(await cardsOf(d, first.token)).toBe(401)
    if (!('token' in back)) throw new Error('refused')
    expect(await cardsOf(d, back.token)).toEqual(['amex-gold'])

    const again = await change(d, first.code)
    expect(await cardsOf(d, back.token)).toBe(401)
    expect(await opens(d, again.code ?? '')).toEqual(['amex-gold'])
  })

  test('the old wallet is still deleted on time, and an empty one after its week', async () => {
    for (const [cards, days] of [
      [true, 396],
      [false, 7],
    ] as const) {
      const d = server()
      const first = cards ? await wallet(d) : await startWallet(d as never)
      await change(d, first.code)
      const old = d.storages.get((await keysFromCode(first.code)).walletId)
      expect(old?.alarm).toBe(Date.now() + days * DAY)
    }
  })

  test('the parked wallet stays encrypted and names no code', async () => {
    const d = server()
    const first = await wallet(d)
    const next = (await change(d, first.code)).code ?? ''
    const stored = JSON.stringify(
      [...d.storages.values()].map((s) => [...s.values]),
    )
    expect(stored).not.toContain('amex-gold')
    expect(stored).not.toContain(first.code)
    expect(stored).not.toContain(next)
  })
})

describe('codes typed at the same time', () => {
  test('two changes at once: one gives a code, the other is refused', async () => {
    const d = server()
    const first = await wallet(d)
    const both = await Promise.all([
      change(d, first.code),
      change(d, first.code),
    ])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    const next = both.find((r) => r.code)?.code ?? ''
    expect(await opens(d, next)).toEqual(['amex-gold'])
    expect(await opens(d, first.code)).toBeNull()
  })

  test('a second change at any step of the first never leaves two wallets or none', async () => {
    for (let at = 0; ; at++) {
      const d = server()
      const first = await wallet(d)
      await change(d, first.code)
      wait(MINUTE)
      let second: string | null = null
      d.interrupt(at, async () => {
        second = (await change(d, first.code)).code
      })
      const mine = (await change(d, first.code)).code
      const ran = d.interrupted()
      if (!ran) d.restart()
      expect(live(d).length).toBeLessThan(2)
      expect([mine, second].filter(Boolean)).toHaveLength(1)
      expect(await opens(d, mine ?? second ?? '')).toEqual(['amex-gold'])
      expect(await opens(d, first.code)).toBeNull()
      expect(live(d)).toHaveLength(1)
      if (!ran) break
    }
  })

  test('the old code typed at any step of the new one: exactly one opens the wallet', async () => {
    for (let at = 0; ; at++) {
      const d = server()
      const first = await wallet(d)
      const next = (await change(d, first.code)).code ?? ''
      wait(MINUTE)
      await type(d, next, () => {
        d.interrupt(at, async () => {
          await type(d, first.code)
        })
      })
      const ran = d.interrupted()
      if (!ran) d.restart()
      const cards = [await opens(d, first.code), await opens(d, next)]
      expect(cards.filter(Boolean)).toEqual([['amex-gold']])
      expect(live(d)).toHaveLength(1)
      if (!ran) break
    }
  })
})

describe('across a deploy and a rollback', () => {
  test('a parked wallet looks deleted to a server that knows nothing of parking', async () => {
    const d = server()
    const first = await wallet(d)
    await change(d, first.code)
    const id = (await keysFromCode(first.code)).walletId
    const old = d.storages.get(id)
    expect(old?.values.has('meta')).toBe(false)
    expect(old?.values.has('moving')).toBe(false)
  })

  test("the old code can't undo a new one that was used while rolled back", async () => {
    const d = server()
    const first = await wallet(d)
    const next = (await change(d, first.code)).code ?? ''
    const id = (await keysFromCode(next)).walletId
    const vault = new WalletVault(d.storages.get(id) as VaultStorage, catalog)
    await vault.checkIn(true, null)
    wait(MINUTE)
    expect(await opens(d, first.code)).toBeNull()
    expect(await opens(d, next)).toEqual(['amex-gold'])
  })

  test('an older server finishing a move deletes the wallet, as before', async () => {
    const storage = memoryStorage()
    const vault = new WalletVault(storage, catalog)
    await vault.create('id', newRecoveryCode())
    const moving = await vault.moveOut('')
    if (moving === null || moving === 'moving') throw new Error('no move')
    expect(await vault.finishMove(moving.token)).toBe('finished')
    expect(storage.values.size).toBe(0)
    expect(storage.alarm).toBeNull()
  })

  test('sign-ins from before still work', async () => {
    const vault = new WalletVault(memoryStorage(), catalog)
    await vault.create('id', newRecoveryCode())
    expect(await vault.checkIn(false, null)).not.toBe('refused')
    wait(CONNECTION_IDLE_DAYS * DAY)
    expect(await vault.checkIn(false, null, undefined)).not.toBe('refused')
  })
})
