import { Script } from 'node:vm'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { trustedName } from '../remote/src/auth.ts'
import { CODE_NOTICE_DAYS } from '../remote/src/policy.ts'
import { PAGE_SCRIPT } from '../remote/src/pages.ts'
import { PASS_COOKIE } from '../remote/src/tickets.ts'
import { keysFromCode } from '../remote/src/vault-crypto.ts'
import {
  changeCode,
  cookiesOf,
  finishSignIn,
  memoryKv,
  shownCode,
  signIn,
  startWallet,
} from './remote-helpers.ts'
import { browser, PAGE, SITE } from './site-browser.ts'

const SECOND = 1000
const DAY = 24 * 60 * 60 * SECOND
const START = Date.UTC(2026, 11, 25, 18)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: START })
})
afterEach(() => {
  vi.useRealTimers()
})

const wait = (ms: number) => {
  vi.setSystemTime(Date.now() + ms)
}

type Browser = ReturnType<typeof browser>
type Listed = {
  wallet: { cards: { id: string }[] }
  summary: { codeChanged?: string }
}

const read = async (b: Browser) => {
  const res = await b.wallet()
  return res.status === 200 ? ((await res.json()) as Listed) : res.status
}
const cards = async (b: Browser) => {
  const found = await read(b)
  return typeof found === 'number' ? found : found.wallet.cards.map((c) => c.id)
}

// Synced, with a card, and the code lost.
async function synced() {
  const b = browser()
  const { code } = await b.syncOn()
  expect((await b.change('add_card', { cardId: 'amex-gold' })).status).toBe(200)
  return { b, code }
}

const claude = (b: Browser, code: string) =>
  signIn(b.d, async (_page, post) => {
    const res = await post({ choice: 'recover', code })
    if (res.status !== 303) throw new Error('refused')
    return finishSignIn(b.d, res)
  })

const claudeReads = (b: Browser, token: string) =>
  b.d
    .fetch('/wallet', { headers: { authorization: `Bearer ${token}` } })
    .then((r) => r.status)

async function newCode(b: Browser) {
  const { location } = await b.askNewCode()
  const page = await b.signInPage(location)
  const tapped = await page.choose('new-code')
  const res = await b.follow(tapped)
  const html = await res.text()
  const seen = /name="seen" value="([^"]+)"/.exec(html)?.[1] ?? ''
  // What the page does as soon as it has loaded.
  const arrives = () => b.hosted('/change-code/seen', { seen })
  return { location, page, tapped, res, html, code: shownCode(html), arrives }
}

describe('a new recovery code from a synced browser', () => {
  test('replaces the code, signs everything else out and keeps this browser synced', async () => {
    const { b, code } = await synced()
    const app = await claude(b, code)
    expect(await claudeReads(b, app)).toBe(200)

    const made = await newCode(b)
    expect(made.page.page).toContain('<h1>Get a new recovery code?</h1>')
    expect(made.html).toContain('<h1>Save your new code</h1>')
    expect(made.html).toContain('>Back to earnrate.dev</a>')
    expect(made.code).not.toBeNull()
    expect(await claudeReads(b, app)).toBe(401)
    expect((await made.arrives()).status).toBe(204)

    const back = await b.goOn(made.html)
    expect(back.headers.get('location')).toBe(`${SITE}/#wallet&sync=on`)
    expect(await cards(b)).toEqual(['amex-gold'])

    await expect(claude(b, code)).rejects.toThrow('refused')
    wait(61 * SECOND)
    await expect(claude(b, code)).rejects.toThrow('refused')
    const again = await claude(b, made.code ?? '')
    expect(await claudeReads(b, again)).toBe(200)
  })

  test('the code never reaches earnrate.dev, an address, a cookie or a count', async () => {
    const { b } = await synced()
    const points: unknown[] = []
    Object.assign(b.d.env, {
      USAGE: { writeDataPoint: (p: unknown) => points.push(p) },
    })
    const made = await newCode(b)
    await b.goOn(made.html)
    await b.wallet()
    const code = made.code ?? ''
    const forms = [code, code.replaceAll('-', ''), encodeURIComponent(code)]
    const site = JSON.stringify([
      b.pageSaw,
      b.setCookies,
      [...b.jar],
      b.forwarded.map((r) => [r.url, [...r.headers]]),
      await Promise.all(b.forwarded.map((r) => r.clone().text())),
    ])
    const hosted = JSON.stringify([
      made.location,
      cookiesOf(made.tapped),
      cookiesOf(made.res),
      [...b.hostedJar],
      [...b.shared],
      points,
      [...b.d.storages.values()].map((s) => [...s.values]),
    ])
    for (const form of forms) {
      expect(site).not.toContain(form)
      expect(hosted).not.toContain(form)
    }
  })

  test('nothing changes until the tap on the sign-in page', async () => {
    const { b, code } = await synced()
    const { location } = await b.askNewCode()
    const { page, choose } = await b.signInPage(location)
    expect(shownCode(page)).toBeNull()
    expect(await cards(b)).toEqual(['amex-gold'])
    const canceled = await choose('deny')
    const back = await b.comeBack(canceled.headers.get('location') ?? '')
    expect(back.headers.get('location')).toBe('/#wallet&sync=canceled')
    expect(await cards(b)).toEqual(['amex-gold'])
    expect(await claudeReads(b, await claude(b, code))).toBe(200)
  })

  test('a page closed as soon as it opens: this browser stays synced, is told, and can get another', async () => {
    const { b, code } = await synced()
    const made = await newCode(b)
    await made.arrives()
    const after = (await read(b)) as Listed
    expect(after.wallet.cards.map((c) => c.id)).toEqual(['amex-gold'])
    expect(after.summary.codeChanged).toBeDefined()
    wait(61 * SECOND)
    await expect(claude(b, code)).rejects.toThrow('refused')
    const oldId = (await keysFromCode(code)).walletId
    expect(b.d.storages.get(oldId)?.values.size).toBe(0)
    const theirs = await claude(b, made.code ?? '')
    expect(await claudeReads(b, theirs)).toBe(200)

    const undone = await newCode(b)
    expect(undone.code).not.toBeNull()
    expect(await claudeReads(b, theirs)).toBe(401)
    await expect(claude(b, made.code ?? '')).rejects.toThrow('refused')
    expect(await cards(b)).toEqual(['amex-gold'])
  })

  test('the code is never shown before this browser is synced again', async () => {
    const { b } = await synced()
    const { location } = await b.askNewCode()
    const { choose } = await b.signInPage(location)
    const tapped = await choose('new-code')
    expect(tapped.status).toBe(303)
    expect(shownCode(await tapped.clone().text())).toBeNull()
    const stopped = await b.follow(tapped, (to) => to.origin === SITE)
    expect(shownCode(await stopped.clone().text())).toBeNull()

    // Straight to the code's address, without the step that was stopped.
    for (const path of ['/new-code', '/new-code?done']) {
      const skipped = await b.hosted(path)
      expect(skipped.headers.get('location')).toContain(`${SITE}/api/callback`)
      expect(shownCode(await skipped.text())).toBeNull()
    }
    const resumed = await (await b.follow(await b.hosted('/new-code'))).text()
    expect(shownCode(resumed)).not.toBeNull()
    expect(await cards(b)).toEqual(['amex-gold'])
  })

  test('a sign-in that fails on the way says so, and trying again shows the code', async () => {
    const { b } = await synced()
    const { location } = await b.askNewCode()
    const { choose } = await b.signInPage(location)
    const up = { ...b.env }
    b.env.MCP = { fetch: () => Promise.reject(new Error('down')) }
    const failed = await b.follow(await choose('new-code'))
    expect(failed.status).toBe(503)
    const page = await failed.text()
    expect(shownCode(page)).toBeNull()
    expect(page).toContain('<h1>Your new code is almost ready</h1>')
    Object.assign(b.env, up)
    const again = /class="button" href="([^"]+)"/.exec(page)?.[1] ?? ''
    const shown = await (await b.follow(await b.hosted(again))).text()
    expect(shownCode(shown)).not.toBeNull()
    expect(await cards(b)).toEqual(['amex-gold'])
  })

  test('a reload shows the code again, until the person leaves or ten minutes pass', async () => {
    const { b } = await synced()
    const made = await newCode(b)
    const reload = async () =>
      shownCode(await (await b.hosted('/new-code')).text())
    expect(await reload()).toBe(made.code)
    const cookie = b.hostedJar.get('__Host-earnrate-new-code') ?? ''
    expect((await b.goOn(made.html)).headers.get('location')).toBe(
      `${SITE}/#wallet&sync=on`,
    )
    expect(await reload()).toBeNull()
    b.hostedJar.set('__Host-earnrate-new-code', cookie)
    expect(await reload()).toBeNull()

    const later = await newCode(b)
    expect(await reload()).toBe(later.code)
    wait(10 * 60 * SECOND + 1)
    expect(await reload()).toBeNull()
  })

  test('going back to earnrate.dev never fails: late, or tapped twice', async () => {
    const { b } = await synced()
    const home = `${SITE}/#wallet&sync=on`
    const back = async () =>
      (await b.hosted('/new-code?done')).headers.get('location')
    await newCode(b)
    const jar = new Map(b.hostedJar)
    expect(await back()).toBe(home)
    expect(await back()).toBe(home)
    for (const [name, value] of jar) b.hostedJar.set(name, value)
    expect(await back()).toBe(home)

    await newCode(b)
    wait(10 * 60 * SECOND + 1)
    expect(await back()).toBe(home)
    b.hostedJar.clear()
    b.shared.clear()
    expect(await back()).toBe(home)
    expect(await cards(b)).toEqual(['amex-gold'])
  })

  test.each(['server', 'browser'])(
    'stopping sync ends the page with the code, in the %s alone too',
    async (where) => {
      const { b } = await synced()
      const made = await newCode(b)
      await made.arrives()
      const shared = new Map(b.shared)
      if (where === 'browser')
        b.env.MCP = { fetch: () => Promise.reject(new Error('down')) }
      const up = { fetch: (r: Request) => b.d.fetch(r) }
      const res = await b.fetch('/api/disconnect', {
        method: 'POST',
        headers: PAGE,
      })
      expect(res.status).toBe(204)
      b.env.MCP = up
      if (where === 'server')
        for (const [name, value] of shared) b.shared.set(name, value)
      const again = await b.follow(await b.hosted('/new-code'))
      expect(shownCode(await again.text())).toBeNull()
      expect(await cards(b)).toBe(401)
      expect(await claudeReads(b, await claude(b, made.code ?? ''))).toBe(200)
    },
  )

  test('stopping sync between the tap and the page: no code is shown', async () => {
    const { b, code } = await synced()
    const { location } = await b.askNewCode()
    const { choose } = await b.signInPage(location)
    const tapped = await choose('new-code')
    await b.fetch('/api/disconnect', { method: 'POST', headers: PAGE })
    const page = await b.follow(tapped)
    expect(shownCode(await page.text())).toBeNull()
    expect(await cards(b)).toBe(401)
    b.hostedJar.clear()
    wait(61 * SECOND)
    expect(await claudeReads(b, await claude(b, code))).toBe(200)
  })

  test('a tap whose answer is lost changes nothing', async () => {
    const { b, code } = await synced()
    const app = await claude(b, code)
    const { location } = await b.askNewCode()
    const { choose } = await b.signInPage(location)
    const before = new Map(b.hostedJar)
    await choose('new-code')
    b.hostedJar.clear()
    for (const [name, value] of before) b.hostedJar.set(name, value)

    expect(await cards(b)).toEqual(['amex-gold'])
    expect(await claudeReads(b, app)).toBe(200)
    wait(61 * SECOND)
    expect(
      (await b.change('add_card', { cardId: 'chase-freedom-flex' })).status,
    ).toBe(200)
    expect(await claudeReads(b, await claude(b, code))).toBe(200)
    expect((await newCode(b)).code).not.toBeNull()
    expect(await cards(b)).toEqual(['amex-gold', 'chase-freedom-flex'])
  })

  test('the answer to its page lost: loading it again shows the code', async () => {
    const { b } = await synced()
    const { location } = await b.askNewCode()
    const { choose } = await b.signInPage(location)
    await choose('new-code')
    await b.hosted('/new-code')
    const again = await (await b.follow(await b.hosted('/new-code'))).text()
    expect(shownCode(again)).not.toBeNull()
    expect(await cards(b)).toEqual(['amex-gold'])
  })

  test('a page opened over a minute after the tap changes nothing', async () => {
    const { b, code } = await synced()
    const { location } = await b.askNewCode()
    const { choose } = await b.signInPage(location)
    await choose('new-code')
    wait(61 * SECOND)
    expect(
      (await b.change('add_card', { cardId: 'chase-freedom-flex' })).status,
    ).toBe(200)
    const late = await b.hosted('/new-code')
    expect(late.status).toBe(500)
    const page = await late.text()
    expect(shownCode(page)).toBeNull()
    expect(page).toContain('Your current code still works.')
    expect(await cards(b)).toEqual(['amex-gold', 'chase-freedom-flex'])
    expect(await claudeReads(b, await claude(b, code))).toBe(200)
    const kept = [...b.d.storages.values()].filter((s) => s.values.size > 0)
    expect(kept).toHaveLength(1)
  })

  test('a wallet deleted between the tap and the page stays deleted', async () => {
    const { b, code } = await synced()
    const app = await claude(b, code)
    const { location } = await b.askNewCode()
    const { choose } = await b.signInPage(location)
    await choose('new-code')
    await b.d.fetch('/', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${app}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'delete_wallet',
          arguments: { confirm: true, cards: 1 },
        },
      }),
    })
    const gone = await b.hosted('/new-code')
    expect(gone.status).toBe(410)
    expect(shownCode(await gone.text())).toBeNull()
    expect([...b.d.storages.values()].every((s) => s.values.size === 0)).toBe(
      true,
    )
  })

  test('its page never undoes a new code already in use', async () => {
    const { b } = await synced()
    const made = await newCode(b)
    await made.arrives()
    const theirs = await claude(b, made.code ?? '')
    b.shared.clear()
    await b.hosted('/new-code')
    expect(await claudeReads(b, theirs)).toBe(200)
    expect(await cards(b)).toEqual(['amex-gold'])
  })

  test('only the browser it was made in can open it', async () => {
    const { b } = await synced()
    await newCode(b)
    const [walletId, id] = (
      b.hostedJar.get('__Host-earnrate-new-code') ?? ''
    ).split('.')
    const forged = `__Host-earnrate-new-code=${String(walletId)}.${String(id)}.${'A'.repeat(43)}`
    for (const cookie of ['', forged]) {
      const res = await b.d.fetch('/new-code', { headers: { cookie } })
      expect(res.status).toBe(400)
      expect(shownCode(await res.text())).toBeNull()
    }
  })

  test('a page that never arrived: the old code still opens the wallet, and no app stays signed in', async () => {
    const { b, code } = await synced()
    const app = await claude(b, code)
    const lost = await newCode(b)
    await expect(claude(b, code)).rejects.toThrow('refused')
    wait(61 * SECOND)
    expect(await claudeReads(b, await claude(b, code))).toBe(200)
    expect(await claudeReads(b, app)).toBe(401)
    expect(await cards(b)).toBe(401)
    await expect(claude(b, lost.code ?? '')).rejects.toThrow('refused')
    expect((await lost.arrives()).status).toBe(410)
  })

  test('the page says the old code ended only once it has, or that going on ends it', async () => {
    const { b } = await synced()
    const { html, res } = await newCode(b)
    expect(html).toContain(
      '<span class="ended" hidden>Your old code no longer works.</span>',
    )
    expect(html).toContain(
      '<noscript>Your old code stops working when you go back to earnrate.dev.</noscript>',
    )
    expect(res.headers.get('content-security-policy')).toMatch(
      /; connect-src 'self'$/,
    )
  })

  test('the owner can undo a stranger’s code with another one', async () => {
    const { b } = await synced()
    const stranger = await newCode(b)
    await b.goOn(stranger.html)
    const theirs = await claude(b, stranger.code ?? '')
    const mine = await newCode(b)
    await b.goOn(mine.html)
    expect(await claudeReads(b, theirs)).toBe(401)
    await expect(claude(b, stranger.code ?? '')).rejects.toThrow('refused')
    expect(await cards(b)).toEqual(['amex-gold'])
  })
})

describe('the one-time pass', () => {
  test('goes in a cookie scripts can’t read, for the sign-in page alone', async () => {
    const { b } = await synced()
    const before = b.setCookies.length
    const { res, location } = await b.askNewCode()
    const set = b.setCookies.slice(before).filter((c) => c.includes('new-code'))
    expect(set).toHaveLength(1)
    expect(set[0]).toMatch(
      /^__Secure-earnrate-new-code=[\w.-]+; Domain=earnrate\.dev; Path=\/authorize; HttpOnly; Secure; SameSite=Strict; Max-Age=120$/,
    )
    const pass = b.shared.get(PASS_COOKIE)?.value ?? ''
    const secret = pass.split('.')[2] ?? ''
    expect(secret).toHaveLength(43)
    expect(await res.text()).not.toContain(secret)
    expect(location).not.toContain(secret)
    expect(location).not.toContain(pass.split('.')[0])
    expect(
      JSON.stringify([...b.d.storages.values()].map((s) => [...s.values])),
    ).not.toContain(secret)
  })

  test('works once: a replay is refused and changes nothing', async () => {
    const { b } = await synced()
    const { location } = await b.askNewCode()
    const pass = b.shared.get(PASS_COOKIE)
    if (!pass) throw new Error('no pass')
    const first = await b.signInPage(location)
    const second = await b.signInPage(location)
    const made = await first.choose('new-code')
    const html = await (await b.follow(made)).text()
    expect(shownCode(html)).not.toBeNull()
    expect(b.shared.has(PASS_COOKIE)).toBe(false)

    b.shared.set(PASS_COOKIE, pass)
    const replay = await second.choose('new-code')
    expect(replay.status).toBe(400)
    expect(shownCode(await replay.text())).toBeNull()
    await b.goOn(html)
    expect(await cards(b)).toEqual(['amex-gold'])
  })

  test('two at the same moment: one new code', async () => {
    const { b } = await synced()
    const { location } = await b.askNewCode()
    const pages = [await b.signInPage(location), await b.signInPage(location)]
    const made = await Promise.all(
      pages.map(async (p) => (await p.choose('new-code')).status),
    )
    expect(made.sort()).toEqual([303, 400])
    const shown = await (await b.follow(await b.hosted('/new-code'))).text()
    expect(shownCode(shown)).not.toBeNull()
  })

  test('runs out after two minutes', async () => {
    const { b, code } = await synced()
    const { location } = await b.askNewCode()
    const { choose } = await b.signInPage(location)
    wait(121 * SECOND)
    const late = await choose('new-code')
    expect(late.status).toBe(400)
    expect(await late.text()).toContain('That took too long.')
    expect(await cards(b)).toEqual(['amex-gold'])
    expect(await claudeReads(b, await claude(b, code))).toBe(200)
  })

  test('stolen, it opens nothing in a sign-in it wasn’t made for', async () => {
    const { b } = await synced()
    await b.askNewCode()
    const pass = b.shared.get(PASS_COOKIE)
    if (!pass) throw new Error('no pass')

    const thief = browser()
    Object.assign(thief.env, b.env)
    thief.shared.set(PASS_COOKIE, pass)
    const start = await thief.fetch('/api/connect')
    const own = `${start.headers.get('location') ?? ''}&start=new-code`
    const { page, choose } = await b.signInPage(own)
    expect(page).toContain('Get a new recovery code?')
    const refused = await choose('new-code')
    expect(refused.status).toBe(400)
    expect(shownCode(await refused.text())).toBeNull()
    expect(await cards(b)).toEqual(['amex-gold'])
  })

  test('without one, the page asks to start again', async () => {
    const b = browser()
    const start = await b.fetch('/api/connect')
    const res = await b.hosted(
      `${start.headers.get('location') ?? ''}&start=new-code`,
    )
    expect(res.status).toBe(400)
    expect(await res.text()).toContain('tap Get a new code again')
  })

  test('stopping sync ends a pass still waiting', async () => {
    const { b } = await synced()
    const { location } = await b.askNewCode()
    const { choose } = await b.signInPage(location)
    await b.fetch('/api/disconnect', { method: 'POST', headers: PAGE })
    expect((await choose('new-code')).status).toBe(400)
  })

  test('only earnrate.dev’s own sign-in can ask for one', async () => {
    const { b, code } = await synced()
    const ask = (token: string) =>
      b.d.fetch('/wallet/new-code', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify({ challenge: 'x'.repeat(43) }),
      })
    const refused = await ask(await claude(b, code))
    expect(refused.status).toBe(403)
    expect(await refused.text()).not.toContain('pass')
    expect((await ask(b.tokens()?.access ?? '')).status).toBe(200)
    const none = await b.d.fetch('/wallet/new-code', { method: 'POST' })
    expect(none.status).toBe(401)
  })

  test('another app’s sign-in page can’t use one', async () => {
    const { b } = await synced()
    await b.askNewCode()
    const pass = b.shared.get(PASS_COOKIE)?.value ?? ''
    let status = 0
    await expect(
      signIn(b.d, async (page, post) => {
        expect(page).toContain('Where are your cards now?')
        const res = await post({ choice: 'new-code' }, `${PASS_COOKIE}=${pass}`)
        status = res.status
        expect(shownCode(await res.text())).toBeNull()
        throw new Error('stop')
      }),
    ).rejects.toThrow('stop')
    expect(status).toBe(400)
    expect(await cards(b)).toEqual(['amex-gold'])
  })

  test('another site can’t ask, or press the button', async () => {
    const { b } = await synced()
    const tries: RequestInit[] = [
      { method: 'POST' },
      { method: 'POST', headers: { ...PAGE, 'sec-fetch-site': 'same-site' } },
      {
        method: 'POST',
        headers: { ...PAGE, origin: 'https://pass.earnrate.dev' },
      },
    ]
    for (const init of tries)
      expect((await b.fetch('/api/new-code', init)).status).toBe(403)
    expect((await b.fetch('/api/new-code', { headers: PAGE })).status).toBe(405)
    expect(b.shared.has(PASS_COOKIE)).toBe(false)

    // The pass alone, posted with no page of its own.
    const { location } = await b.askNewCode()
    const forged = await b.hosted(location, {
      handle: 'made-up',
      choice: 'new-code',
    })
    expect(forged.status).toBe(400)
    expect(shownCode(await forged.text())).toBeNull()
    expect(await cards(b)).toEqual(['amex-gold'])
  })

  test('counts against the sign-in limit, per address', async () => {
    const { b } = await synced()
    const keys: string[] = []
    Object.assign(b.d.env, {
      SIGN_IN_LIMITER: {
        limit: ({ key }: { key: string }) => {
          keys.push(key)
          return Promise.resolve({ success: false })
        },
      },
    })
    const { res } = await b.askNewCode()
    expect(res.status).toBe(429)
    expect(keys).toEqual(['198.51.100.4'])
    expect(b.shared.has(PASS_COOKIE)).toBe(false)
  })

  test('counts against the wallet’s own limit too', async () => {
    const { b } = await synced()
    const keys: string[] = []
    Object.assign(b.d.env, {
      LIMITER: {
        limit: ({ key }: { key: string }) => {
          keys.push(key)
          return Promise.resolve({ success: false })
        },
      },
    })
    const { res } = await b.askNewCode()
    expect(res.status).toBe(429)
    expect(keys.length).toBeGreaterThan(0)
    expect(keys).not.toContain('198.51.100.4')
    expect(b.shared.has(PASS_COOKIE)).toBe(false)
  })

  test('has no daily cap, so the owner can always undo a change', async () => {
    const { b } = await synced()
    for (let n = 0; n < 12; n++) {
      const made = await newCode(b)
      expect(made.code, String(n)).not.toBeNull()
      await made.arrives()
      await b.goOn(made.html)
      wait(61 * SECOND)
    }
    expect(await cards(b)).toEqual(['amex-gold'])
  })
})

describe('at the same moment as /change-code', () => {
  test('one wins and the other is refused', async () => {
    const { b, code } = await synced()
    const { location } = await b.askNewCode()
    const { choose } = await b.signInPage(location)
    const [mine, theirs] = await Promise.all([
      choose('new-code')
        .then((r) => b.follow(r))
        .then((r) => r.text()),
      changeCode(b.d, code).then((r) => r.text()),
    ])
    const made = [mine, theirs].map(shownCode).filter((c) => c !== null)
    expect(made).toHaveLength(1)
    wait(61 * SECOND)
    expect(await claudeReads(b, await claude(b, made[0] ?? ''))).toBe(200)
    await expect(claude(b, code)).rejects.toThrow('refused')
  })

  test.each(['change-code first', 'new code first'])('%s', async (order) => {
    const { b, code } = await synced()
    const { location } = await b.askNewCode()
    const { choose } = await b.signInPage(location)
    if (order === 'change-code first') {
      const changed = shownCode(await (await changeCode(b.d, code)).text())
      const late = await choose('new-code')
      expect(shownCode(await late.text())).toBeNull()
      expect(await claudeReads(b, await claude(b, changed ?? ''))).toBe(200)
    } else {
      const made = shownCode(
        await (await b.follow(await choose('new-code'))).text(),
      )
      const late = await changeCode(b.d, code)
      expect(shownCode(await late.text())).toBeNull()
      expect(await claudeReads(b, await claude(b, made ?? ''))).toBe(200)
    }
  })
})

describe('"Recovery code changed"', () => {
  test('is said for 30 days, by the site and list_wallet, then stops', async () => {
    const { b } = await synced()
    const before = await read(b)
    expect(before).toMatchObject({ summary: {} })
    expect((before as Listed).summary.codeChanged).toBeUndefined()
    const made = await newCode(b)
    await b.goOn(made.html)
    const app = await claude(b, made.code ?? '')
    const listed = async () => {
      const res = await b.d.fetch('/', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: `Bearer ${app}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'list_wallet', arguments: {} },
        }),
      })
      return res.text()
    }
    expect(((await read(b)) as Listed).summary.codeChanged).toBe(
      new Date(START).toISOString(),
    )
    expect(await listed()).toContain('recovery code changed on Dec 25')

    const [storage] = [...b.d.storages.values()].filter((s) =>
      s.values.has('meta'),
    )
    const meta = storage?.values.get('meta') as { codeChanged: number }
    const ago = (days: number) =>
      storage?.values.set('meta', {
        ...meta,
        codeChanged: START - days * DAY,
      })
    ago(CODE_NOTICE_DAYS - 1)
    expect(((await read(b)) as Listed).summary.codeChanged).toBeDefined()
    expect(await listed()).toContain('recovery code changed')
    ago(CODE_NOTICE_DAYS)
    expect(((await read(b)) as Listed).summary.codeChanged).toBeUndefined()
    expect(await listed()).not.toContain('recovery code changed')
  })

  test('is said after /change-code too', async () => {
    const b = browser()
    const first = await startWallet(b.d)
    const next = shownCode(await (await changeCode(b.d, first.code)).text())
    await b.syncOn(next)
    expect(((await read(b)) as Listed).summary.codeChanged).toBeDefined()
  })
})

describe('the end of a sign-in', () => {
  type Redeem = (code: string | null) => Promise<Response>
  // What a browser does with the page that says Connected.
  async function connected(d: Browser['d'], code: string | null = null) {
    const steps: { res: Response; redeem: Redeem }[] = []
    await expect(
      signIn(d, async (_page, post, app) => {
        const res = await post(
          code === null ? { choice: 'new' } : { choice: 'recover', code },
        )
        steps.push({ res, redeem: app })
        throw new Error('stop')
      }),
    ).rejects.toThrow('stop')
    const [step] = steps
    if (!step) throw new Error('no step')
    const { res, redeem } = step
    const html = await res.clone().text()
    const to =
      res.headers.get('location') ??
      /class="button" href="([^"]+)"/.exec(html)?.[1] ??
      ''
    const cookie = cookiesOf(res)
    return {
      to,
      html,
      cookie,
      set: res.headers.getSetCookie(),
      redeem,
      get: (headers: Record<string, string> = {}, more = '') =>
        d.fetch(to + more, { headers: { cookie, ...headers } }),
    }
  }
  const sentTo = (html: string) =>
    /class="return" href="([^"]+)"/.exec(html)?.[1]

  const codeIn = (page: string) =>
    new URL((sentTo(page) ?? '').replaceAll('&#38;', '&')).searchParams.get(
      'code',
    )

  test('a new wallet and a typed code both end there, and stop once the app has it', async () => {
    const { d } = browser()
    const { code } = await startWallet(d)
    for (const typed of [null, code]) {
      const end = await connected(d, typed)
      expect(end.to).toMatch(/^\/connected\?t=[\w-]+$/)
      expect(end.html).not.toContain('claude.ai/api')
      const res = await end.get()
      expect(res.status).toBe(200)
      expect(res.headers.get('cache-control')).toContain('no-store')
      expect(res.headers.get('referrer-policy')).toBe('no-referrer')
      const page = await res.text()
      const to = sentTo(page) ?? ''
      expect(to).toContain('https://claude.ai/api/mcp/auth_callback?')
      expect(page).toContain(
        `<noscript><meta http-equiv="refresh" content="2;url=${to}"></noscript>`,
      )
      expect(page.match(/Connected/g)).toHaveLength(1)

      expect((await end.redeem(codeIn(page))).status).toBe(200)
      const again = await (await end.get()).text()
      expect(again).toContain('<h1>Connected</h1>')
      expect(sentTo(again)).toBeUndefined()
      expect(again).not.toContain('http-equiv="refresh"')
      expect(again).not.toContain('claude.ai')
    }
  })

  test('loaded again before the app has it: it finishes, never with the same sign-in', async () => {
    const { d } = browser()
    const end = await connected(d)
    const pages = [
      await (await end.get()).text(),
      await (await end.get()).text(),
    ]
    const codes = pages.map(codeIn)
    expect(new Set(codes).size).toBe(2)
    const on = await end.get({}, '&now')
    expect(on.status).toBe(303)
    expect(on.headers.get('location')).toContain('https://claude.ai/api/')
    for (const code of codes) {
      const res = await end.redeem(code)
      expect(res.status).toBe(200)
      const { access_token: token } = (await res.json()) as {
        access_token: string
      }
      const read = await d.fetch('/wallet', {
        headers: { authorization: `Bearer ${token}` },
      })
      expect(read.status).toBe(200)
    }
    for (const more of ['', '&now']) {
      const over = await end.get({}, more)
      expect(over.status).toBe(200)
      expect(sentTo(await over.text())).toBeUndefined()
    }
  })

  test('its cookie comes along when someone comes back from the app', async () => {
    const { d } = browser()
    const [set] = (await connected(d)).set.filter((c) =>
      c.startsWith('__Host-earnrate-sign-in-'),
    )
    expect(set).toMatch(/; Path=\/; HttpOnly; Secure; SameSite=Lax; /)
  })

  test('the steps before it never use up its limit', async () => {
    const { b, code } = await synced()
    const used = new Map<string, number>()
    Object.assign(b.d.env, {
      SIGN_IN_LIMITER: {
        limit: ({ key }: { key: string }) => {
          used.set(key, (used.get(key) ?? 0) + 1)
          return Promise.resolve({ success: (used.get(key) ?? 0) <= 10 })
        },
      },
    })
    const { location } = await b.askNewCode()
    const { choose } = await b.signInPage(location)
    const tapped = await choose('new-code')
    while ((await b.hosted('/authorize')).status !== 429);
    const shown = await (await b.follow(tapped)).text()
    expect(shownCode(shown)).not.toBeNull()
    expect(code).not.toBe(shownCode(shown))
    expect((await b.hosted('/connected')).status).toBe(400)
    for (let n = 0; n < 10; n++) await b.hosted('/connected')
    expect((await b.hosted('/connected')).status).toBe(429)
  })

  test('needs the browser that signed in, within ten minutes', async () => {
    const { d } = browser()
    const end = await connected(d)
    expect((await d.fetch(end.to)).status).toBe(400)
    expect((await d.fetch('/connected')).status).toBe(400)
    const [name = '', value = ''] =
      end.cookie
        .split('; ')
        .find((c) => c.startsWith('__Host-earnrate-sign-in'))
        ?.split('=') ?? []
    const [walletId, id] = value.split('.')
    const forged = `${name}=${String(walletId)}.${String(id)}.${'A'.repeat(43)}`
    expect(
      (await d.fetch(end.to, { headers: { cookie: forged } })).status,
    ).toBe(400)
    expect((await end.get({ 'sec-purpose': 'prefetch' })).status).toBe(503)
    wait(10 * 60 * SECOND + 1)
    const late = await end.get()
    expect(late.status).toBe(400)
    expect(await late.text()).toContain('That took too long.')
  })

  test('the app has ten minutes to use what it is sent, not two seconds', async () => {
    const { d } = browser()
    const end = await connected(d)
    wait(9 * 60 * SECOND)
    const page = await (await end.get()).text()
    const code = codeIn(page)
    wait(9 * 60 * SECOND)
    const [user = '', grant = ''] = (code ?? '').split(':')
    const stored = await (d.env.OAUTH_KV as ReturnType<typeof memoryKv>).get(
      `grant:${user}:${grant}`,
    )
    expect(stored).not.toBeNull()
  })

  test('two apps at once each go back to their own', async () => {
    const { d } = browser()
    const [one, two] = [await connected(d), await connected(d)]
    const cookie = `${one.cookie}; ${two.cookie}`
    const pages = await Promise.all(
      [one, two].map(async (e) =>
        (await d.fetch(e.to, { headers: { cookie } })).text(),
      ),
    )
    expect(new Set(pages.map(sentTo)).size).toBe(2)
  })

  test('a failure as it ends can be tried again', async () => {
    const { d } = browser()
    const end = await connected(d)
    const failed = await d.fetch(
      end.to,
      { headers: { cookie: end.cookie } },
      {
        OAUTH_KV: {
          ...(d.env.OAUTH_KV as ReturnType<typeof memoryKv>),
          put: () => Promise.reject(new Error('KV is down')),
        },
      },
    )
    expect(failed.status).toBe(503)
    expect(sentTo(await (await end.get()).text())).toBeDefined()
  })

  test('the page sends once, two seconds in or at a tap, and not when brought back', () => {
    const run = (href = 'https://claude.ai/x') => {
      const sent: string[] = []
      const timers = new Map<number, () => void>()
      const on: Record<string, (e: { persisted?: boolean }) => void> = {}
      const taps: ((e: { preventDefault: () => void }) => void)[] = []
      let reloads = 0
      let now = 0
      const link = {
        href,
        addEventListener: (_: string, f: (typeof taps)[number]) => taps.push(f),
      }
      const document = {
        querySelectorAll: () => [],
        querySelector: (q: string) => (q === 'a.return' ? link : null),
        forms: [],
      }
      const delays: number[] = []
      new Script(PAGE_SCRIPT).runInNewContext({
        document,
        Date: { now: () => now },
        location: {
          href: '/connected?t=1',
          replace: (to: string) => sent.push(to),
          assign: (to: string) => sent.push(to),
          reload: () => reloads++,
        },
        setTimeout: (f: () => void, ms: number) => {
          delays.push(ms)
          timers.set(delays.length, f)
          return delays.length
        },
        clearTimeout: (id: number) => timers.delete(id),
        addEventListener: (
          name: string,
          f: (e: { persisted?: boolean }) => void,
        ) => {
          const before = on[name]
          on[name] = (e) => {
            before?.(e)
            f(e)
          }
        },
      })
      return {
        sent,
        delays,
        // The link itself, unless the page stops it.
        tap: () => {
          const stops: true[] = []
          for (const f of taps) f({ preventDefault: () => stops.push(true) })
          if (stops.length === 0) sent.push(href)
        },
        time: () => {
          for (const f of timers.values()) f()
        },
        show: (persisted: boolean) => on.pageshow?.({ persisted }),
        later: (ms: number) => (now += ms),
        reloads: () => reloads,
      }
    }
    const waited = run()
    expect(waited.delays).toEqual([2000])
    waited.time()
    expect(waited.sent).toEqual(['https://claude.ai/x'])
    waited.tap()
    expect(waited.sent).toEqual(['https://claude.ai/x'])
    waited.show(false)
    expect(waited.reloads()).toBe(0)
    waited.show(true)
    expect(waited.reloads()).toBe(1)

    const tapped = run()
    tapped.tap()
    tapped.tap()
    tapped.time()
    expect(tapped.sent).toEqual(['https://claude.ai/x'])
    tapped.show(true)
    expect(tapped.reloads()).toBe(1)

    // Stopped on the way: a later tap asks for another, once.
    const stopped = run()
    stopped.tap()
    stopped.later(5001)
    stopped.tap()
    stopped.tap()
    expect(stopped.sent).toEqual(['https://claude.ai/x', '/connected?t=1&now'])

    const native = run('cursor://x')
    native.time()
    native.tap()
    expect(native.sent).toEqual(['cursor://x', '/connected?t=1&now'])
  })
})

describe('the name on the way back', () => {
  test('is Claude or ChatGPT only when their own domain publishes and receives', () => {
    const name = (clientDomain: string | undefined, redirectHost: string) =>
      trustedName({ clientDomain, redirectHost })
    expect(name('claude.ai', 'claude.ai')).toBe('Claude')
    expect(name('chatgpt.com', 'chatgpt.com')).toBe('ChatGPT')
    expect(name(undefined, 'claude.ai')).toBeNull()
    expect(name('evil.example', 'claude.ai')).toBeNull()
    expect(name('claude.ai', 'evil.example')).toBeNull()
    expect(name('claude.ai', '127.0.0.1')).toBeNull()
    expect(name('notclaude.ai', 'notclaude.ai')).toBeNull()
    expect(name('claude.ai.evil.example', 'claude.ai')).toBeNull()
  })

  test('an app that registered itself gets the warning, no motion and "Continue"', async () => {
    const { d } = browser()
    let first = ''
    let codes = ''
    await signIn(d, async (page, post) => {
      first = page
      const res = await post({ choice: 'new' })
      codes = await res.clone().text()
      return finishSignIn(d, res)
    })
    expect(first).toContain('Welcome to earnrate')
    expect(first).toContain('class="warn"')
    expect(first).not.toContain('class="mark settle"')
    expect(codes).toContain('>Continue</a>')
    expect(codes).not.toContain('Welcome')
  })
})
