import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { type Env, makeWorker } from '../remote/src/app.ts'
import { CONNECTION_IDLE_DAYS } from '../remote/src/policy.ts'
import {
  keysFromCode,
  newRecoveryCode,
  newWalletKey,
  unwrapWalletKey,
  wrapWalletKey,
} from '../remote/src/vault-crypto.ts'
import { WalletVault, type VaultStorage } from '../remote/src/vault.ts'
import { TODAY } from './golden/fixtures.ts'
import {
  BUILD,
  catalog,
  changeCode,
  cookiesOf,
  finishSignIn,
  memoryKv,
  memoryStorage,
  ORIGIN,
  shownCode,
  signIn,
  startWallet,
} from './remote-helpers.ts'
import { browser } from './site-browser.ts'

const MINUTE = 61 * 1000
const DAY = 24 * 60 * 60 * 1000

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 13) })
})
afterEach(() => {
  vi.useRealTimers()
})

type Kill = { at: number; when: 'before' | 'after' }

// A wallet object on the version before: Workers RPC refuses a method it
// doesn't have, and it ignores arguments it doesn't know.
const beforeParking = (vault: WalletVault): WalletVault =>
  new Proxy(vault, {
    get(of, name) {
      if (
        [
          'parked',
          'giveUp',
          'takeBack',
          'forget',
          'claim',
          'claimed',
          'putTicket',
          'takeTicket',
          'endTicket',
          'codeChanged',
        ].includes(String(name))
      )
        return () =>
          Promise.reject(
            new TypeError(
              `The RPC receiver does not implement the method "${String(name)}".`,
            ),
          )
      if (name === 'finishMove') return (token: string) => of.finishMove(token)
      if (name === 'create')
        return (...a: Parameters<WalletVault['create']>) =>
          of.create(a[0], a[1])
      return (Reflect.get(of, name) as () => unknown).bind(of)
    },
  })

// A server whose storage outlives it. Every storage call is a step: a kill
// stops everything at one, and restart() is the next request finding a new
// instance. `during` runs once, whole, ahead of the call it names: a wallet
// object finishes one call before the next, so calls are where two requests
// can meet.
// `older` gives wallet objects from the version before parking.
function server({
  older = () => false,
}: { older?: (id: string) => boolean } = {}) {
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
          if (older(walletId)) vault = beforeParking(vault)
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
      token: await signIn(d, async (_page, post) => {
        armed()
        const res = await post({ choice: 'recover', code })
        status = res.status
        if (status !== 303) throw new Error('refused')
        return finishSignIn(d, res)
      }),
    }
  } catch (e) {
    if (status === 0 || status === 303) throw e
    return { status }
  }
}

const opens = async (d: Server, code: string) => {
  const typed = await type(d, code)
  return 'token' in typed ? cardsOf(d, typed.token) : null
}

// Changes a code; `arrives` answers whether the page said it loaded, which
// its script does as soon as it has.
const change = async (d: Server, code: string) => {
  const res = await changeCode(d, code)
  const page = await res.text()
  const proof = /name="seen" value="([^"]+)"/.exec(page)?.[1] ?? ''
  return {
    status: res.status,
    code: shownCode(page),
    page,
    proof,
    cookie: cookiesOf(res),
    arrives: async () => (await seen(d, proof)).status === 204,
  }
}

const post = (
  d: Server,
  fields: Record<string, string>,
  headers: Record<string, string> = {},
  path = '/change-code',
) =>
  d.fetch(path, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      ...headers,
    },
    body: new URLSearchParams(fields).toString(),
  })
const seen = (d: Server, proof: string, headers?: Record<string, string>) =>
  post(d, { seen: proof }, headers, '/change-code/seen')

async function wallet(d: Server) {
  const first = await startWallet(d)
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

describe('a server that dies while a synced browser gets a new code', () => {
  // As far as the page that asks, then the tap and what the page does next.
  async function asked(d: Server) {
    const b = browser(undefined, undefined, d)
    const { code } = await b.syncOn()
    await b.change('add_card', { cardId: 'amex-gold' })
    const { location } = await b.askNewCode()
    const { choose } = await b.signInPage(location)
    const tap = async () => {
      const html = await (await b.follow(await choose('new-code'))).text()
      const proof = /name="seen" value="([^"]+)"/.exec(html)?.[1] ?? ''
      return { html, code: shownCode(html), proof }
    }
    return { b, code, tap }
  }

  test('at the tap: whichever code the person has opens the wallet', async () => {
    let old = ''
    let shown: string | null = null
    const steps = await everyKill(
      async (d) => {
        const { code, tap } = await asked(d)
        old = code
        shown = null
        return async (armed) => {
          armed()
          shown = (await tap()).code
        }
      },
      async (d) => {
        wait(MINUTE)
        expect(await opens(d, shown ?? old)).toEqual(['amex-gold'])
        if (shown) expect(await opens(d, old)).toBeNull()
        expect(live(d)).toHaveLength(1)
      },
    )
    expect(steps).toBeGreaterThan(15)
  })

  // The person waits a little and loads the page they were left on again.
  test('at the tap, then loaded again: a shown code always leaves this browser synced', async () => {
    let old = ''
    let b: ReturnType<typeof browser> | null = null
    let tapped: Response | null = null
    let resumed = 0
    await everyKill(
      async (d) => {
        const made = await asked(d)
        b = made.b
        old = made.code
        tapped = null
        const { location } = await b.askNewCode()
        const { choose } = await b.signInPage(location)
        return async (armed) => {
          armed()
          tapped = await choose('new-code')
          await b?.follow(tapped)
        }
      },
      async (d) => {
        if (!b || tapped?.status !== 303) return
        const html = await (await b.follow(await b.hosted('/new-code'))).text()
        const code = shownCode(html)
        expect(code).not.toBeNull()
        resumed++
        const res = await b.wallet()
        expect(res.status).toBe(200)
        expect(await res.text()).toContain('codeChanged')
        wait(MINUTE)
        expect(await opens(d, code ?? '')).toEqual(['amex-gold'])
        expect(await opens(d, old)).toBeNull()
      },
    )
    expect(resumed).toBeGreaterThan(10)
  })

  test('as the page says it loaded: the page repeats it, and only the new code works', async () => {
    let old = ''
    let made = { code: null as string | null, proof: '' }
    await everyKill(
      async (d) => {
        const { code, tap } = await asked(d)
        old = code
        made = await tap()
        return (armed) => {
          armed()
          return seen(d, made.proof)
        }
      },
      async (d) => {
        expect((await seen(d, made.proof)).status).toBe(204)
        wait(MINUTE)
        expect(await opens(d, old)).toBeNull()
        expect(await opens(d, made.code ?? '')).toEqual(['amex-gold'])
      },
    )
  })

  test('on the way back to earnrate.dev: the new code works', async () => {
    let old = ''
    let next: string | null = null
    await everyKill(
      async (d) => {
        const { b, code, tap } = await asked(d)
        old = code
        const made = await tap()
        next = made.code
        return async (armed) => {
          await seen(d, made.proof)
          armed()
          await b.goOn(made.html)
        }
      },
      async (d) => {
        wait(MINUTE)
        expect(await opens(d, old)).toBeNull()
        expect(await opens(d, next ?? '')).toEqual(['amex-gold'])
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
    const failing = await changeCode(d, first.code, {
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
      const first = cards ? await wallet(d) : await startWallet(d)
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

describe('once the page with the new code has loaded', () => {
  test('the old code is refused for good, and the new one works', async () => {
    for (const later of [0, MINUTE, 30 * DAY, 390 * DAY]) {
      vi.setSystemTime(Date.UTC(2026, 11, 13))
      const d = server()
      const first = await wallet(d)
      const next = await change(d, first.code)
      expect(await next.arrives()).toBe(true)
      wait(later)
      expect(await opens(d, first.code)).toBeNull()
      expect((await change(d, first.code)).status).toBe(400)
      const old = (await keysFromCode(first.code)).walletId
      expect(d.storages.get(old)?.values.size).toBe(0)
      expect(await opens(d, next.code ?? '')).toEqual(['amex-gold'])
      expect(live(d)).toHaveLength(1)
    }
  })

  test('a server that dies as it says so: said again, only the new code works', async () => {
    let first = { token: '', code: '' }
    let next: Awaited<ReturnType<typeof change>> | null = null
    const steps = await everyKill(
      async (d) => {
        first = await wallet(d)
        next = await change(d, first.code)
        return (armed) => {
          armed()
          return next?.arrives() ?? Promise.resolve()
        }
      },
      async (d) => {
        expect(await next?.arrives()).toBe(true)
        wait(MINUTE)
        expect(await opens(d, first.code)).toBeNull()
        expect(await opens(d, next?.code ?? '')).toEqual(['amex-gold'])
        expect(live(d)).toHaveLength(1)
      },
    )
    expect(steps).toBeGreaterThan(3)
  })

  test('a server that dies as it says so, and the page closed: one code works', async () => {
    let first = { token: '', code: '' }
    let next = ''
    await everyKill(
      async (d) => {
        first = await wallet(d)
        const changed = await change(d, first.code)
        next = changed.code ?? ''
        return (armed) => {
          armed()
          return changed.arrives()
        }
      },
      async (d) => {
        wait(MINUTE)
        const cards = [await opens(d, first.code), await opens(d, next)]
        expect(cards.filter(Boolean)).toEqual([['amex-gold']])
        expect(live(d)).toHaveLength(1)
      },
    )
  })

  test('the old code typed at any step of it never wins once it was heard', async () => {
    for (let at = 0; ; at++) {
      const d = server()
      const first = await wallet(d)
      const next = await change(d, first.code)
      wait(MINUTE)
      d.interrupt(at, async () => {
        await type(d, first.code)
      })
      const heard = await next.arrives()
      const ran = d.interrupted()
      if (!ran) d.restart()
      const old = await opens(d, first.code)
      const now = await opens(d, next.code ?? '')
      expect(heard ? now : old).toEqual(['amex-gold'])
      expect(heard ? old : now).toBeNull()
      expect(live(d)).toHaveLength(1)
      if (!ran) break
    }
  })

  test('it can be said twice, and after the new code was used', async () => {
    const d = server()
    const first = await wallet(d)
    const next = await change(d, first.code)
    expect(await next.arrives()).toBe(true)
    expect(await next.arrives()).toBe(true)
    const app = await type(d, next.code ?? '')
    expect(await next.arrives()).toBe(true)
    if (!('token' in app)) throw new Error('refused')
    expect(await cardsOf(d, app.token)).toEqual(['amex-gold'])
  })

  test('only that page can say it, and saying it opens nothing', async () => {
    const d = server()
    const first = await wallet(d)
    const next = await change(d, first.code)
    const [id = '', token = ''] = next.proof.split('.')
    expect(next.proof).not.toContain(next.code)
    for (const wrong of [
      '',
      id,
      `${id}.${'0'.repeat(36)}`,
      `${'0'.repeat(64)}.${token}`,
    ])
      expect((await seen(d, wrong, { cookie: next.cookie })).status).toBe(410)
    expect((await d.fetch(`/change-code/seen?seen=${next.proof}`)).status).toBe(
      405,
    )
    wait(MINUTE)
    expect(await opens(d, first.code)).toEqual(['amex-gold'])

    const again = await change(d, first.code)
    const said = await seen(d, again.proof)
    expect(await said.text()).toBe('')
    expect(said.headers.get('location')).toBeNull()
  })

  test('scripts off, its button does the same, and nothing says so before', async () => {
    const d = server()
    const first = await wallet(d)
    const next = await change(d, first.code)
    expect(next.page).toContain('It may still work until you do.')
    expect(next.page).toContain(
      '<span class="ended" hidden>Your old code no longer works.</span>',
    )
    expect(next.page).toContain('action="/change-code/seen"')
    const pressed = await seen(d, next.proof, { accept: 'text/html,*/*' })
    expect(pressed.status).toBe(200)
    expect(await pressed.text()).toContain('Your old code no longer works')
    wait(MINUTE)
    expect(await opens(d, first.code)).toBeNull()
  })
})

describe('the page with the new code, loaded again', () => {
  test('before the server heard of it: the code shown stays', async () => {
    const d = server()
    const first = await wallet(d)
    const next = await change(d, first.code)
    for (const later of [0, MINUTE, DAY / 2]) {
      wait(later)
      const reloaded = await post(
        d,
        { code: first.code },
        { cookie: next.cookie },
      )
      expect(reloaded.status).toBe(409)
      expect(shownCode(await reloaded.text())).toBeNull()
    }
    expect(await opens(d, next.code ?? '')).toEqual(['amex-gold'])
    expect(await opens(d, first.code)).toBeNull()
  })

  test('after the code was changed again: it sends nobody to a dead code', async () => {
    const d = server()
    const first = await wallet(d)
    const second = await change(d, first.code)
    await second.arrives()
    const third = await change(d, second.code ?? '')
    await third.arrives()
    const old = await seen(d, second.proof, { accept: 'text/html' })
    expect(old.status).toBe(410)
    expect(await old.text()).toContain(
      'If you changed it again, use the newer one. If not, your old one still works.',
    )
    expect(await opens(d, third.code ?? '')).toEqual(['amex-gold'])
  })

  test('the browser remembers the change for a day, by an id and not the code', async () => {
    const d = server()
    const first = await wallet(d)
    const res = await changeCode(d, first.code)
    const [cookie = ''] = res.headers.getSetCookie()
    expect(cookie).toMatch(
      /^__Host-earnrate-code-sent=[\w.-]+; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=86400$/,
    )
    expect(cookie).not.toContain(first.code)
    expect(cookie).not.toContain(shownCode(await res.text()) ?? 'none')
  })

  test('sign-ins at the same address never use up its limit', async () => {
    const d = server()
    const first = await wallet(d)
    const next = await change(d, first.code)
    const full = {
      limit: () => Promise.resolve({ success: false }),
    }
    const keys: string[] = []
    const said = await d.fetch(
      '/change-code/seen',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'cf-connecting-ip': '198.51.100.4',
        },
        body: new URLSearchParams({ seen: next.proof }).toString(),
      },
      {
        LIMITER: full,
        SIGN_IN_LIMITER: full,
        SEEN_LIMITER: {
          limit: ({ key }) => {
            keys.push(key)
            return Promise.resolve({ success: true })
          },
        },
      },
    )
    expect(said.status).toBe(204)
    expect(keys).toEqual(['198.51.100.4'])
  })

  test('a page that never arrived: typing the old code again gives another', async () => {
    const d = server()
    const first = await wallet(d)
    const lost = await change(d, first.code)
    wait(MINUTE)
    const cookie = lost.cookie
    const asked = await (await post(d, { code: first.code }, { cookie })).text()
    const again = /name="again" value="([^"]+)"/.exec(asked)?.[1] ?? ''
    const given = await post(d, { code: first.code, again }, { cookie })
    expect(given.status).toBe(200)
    const next = shownCode(await given.text()) ?? ''

    wait(MINUTE)
    const resent = await post(
      d,
      { code: first.code, again },
      { cookie: cookiesOf(given) },
    )
    expect(resent.status).toBe(409)
    expect(await opens(d, next)).toEqual(['amex-gold'])
    expect(await opens(d, lost.code ?? '')).toBeNull()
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

  test('a new code used then, and its wallet deleted: the old code stays dead', async () => {
    const d = server()
    const first = await wallet(d)
    const next = await change(d, first.code)
    const id = (await keysFromCode(next.code ?? '')).walletId
    const vault = new WalletVault(d.storages.get(id) as VaultStorage, catalog)
    await vault.checkIn(true, null)
    await vault.destroy()
    wait(MINUTE)
    expect(await opens(d, first.code)).toBeNull()
    expect(live(d)).toHaveLength(0)
  })

  test('a new code changed again then: only the newest works', async () => {
    const d = server()
    const first = await wallet(d)
    const second = await change(d, first.code)
    const keys = await keysFromCode(second.code ?? '')
    const from = new WalletVault(
      d.storages.get(keys.walletId) as VaultStorage,
      catalog,
    )
    const walletKey = await unwrapWalletKey(
      (await from.wrappedKey()) ?? '',
      keys,
    )
    const moving = await from.moveOut(walletKey ?? '')
    if (moving === null || moving === 'moving') throw new Error('no move')
    const code = newRecoveryCode()
    const to = await keysFromCode(code)
    const storage = memoryStorage()
    d.storages.set(to.walletId, storage)
    const key = newWalletKey()
    const newest = new WalletVault(storage, catalog)
    await newest.create(to.walletId, await wrapWalletKey(key, to))
    if (moving.wallet) await newest.replace(key, moving.wallet)
    await from.finishMove(moving.token)
    wait(MINUTE)
    expect(await opens(d, first.code)).toBeNull()
    expect(await opens(d, second.code ?? '')).toBeNull()
    expect(await opens(d, code)).toEqual(['amex-gold'])
    expect(live(d)).toHaveLength(1)
  })

  test('a sign-in made then that deletes the wallet ends the old code too', async () => {
    const d = server()
    const first = await wallet(d)
    const next = await change(d, first.code)
    const old = d.storages.get((await keysFromCode(first.code)).walletId)
    const now = d.storages.get((await keysFromCode(next.code ?? '')).walletId)
    const parked = old?.values.get('parked')
    const { from } = now?.values.get('meta') as { from: object }
    const app = await type(d, next.code ?? '')
    if (!('token' in app)) throw new Error('refused')
    // An older server signs the app in without settling the change.
    old?.values.set('parked', parked)
    now?.values.set('meta', { ...(now.values.get('meta') as object), from })
    await d.fetch('/', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${app.token}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'delete_wallet',
          arguments: { confirm: true, cards: 1, saved: 0 },
        },
      }),
    })
    wait(MINUTE)
    expect(await opens(d, first.code)).toBeNull()
    expect([...d.storages.values()].every((v) => v.values.size === 0)).toBe(
      true,
    )
  })

  test('wallets still on the version before sign in and change codes as they did', async () => {
    const d = server({ older: () => true })
    const first = await wallet(d)
    expect(await opens(d, first.code)).toEqual(['amex-gold'])
    const next = await change(d, first.code)
    expect(next.status).toBe(200)
    expect(await next.arrives()).toBe(true)
    expect(await opens(d, first.code)).toBeNull()
    expect(await opens(d, next.code ?? '')).toEqual(['amex-gold'])
  })

  test('a new wallet still on the version before: the old one is deleted, not kept', async () => {
    let old = ''
    const d = server({ older: (id) => old !== '' && id !== old })
    const first = await wallet(d)
    old = (await keysFromCode(first.code)).walletId
    const next = await change(d, first.code)
    expect(next.status).toBe(200)
    expect(d.storages.get(old)?.values.size).toBe(0)
    expect(await next.arrives()).toBe(true)
    wait(MINUTE)
    expect(await opens(d, first.code)).toBeNull()
    expect(await opens(d, next.code ?? '')).toEqual(['amex-gold'])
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
