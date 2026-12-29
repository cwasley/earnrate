import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { server } from './code-server.ts'
import {
  catalog,
  changeCode,
  finishSignIn,
  shownCode,
  signIn,
} from './remote-helpers.ts'
import { browser, PAGE } from './site-browser.ts'

// Every order of what a person, their apps and a rollback can do around a tap
// on "Get a new recovery code": once it settles there's one live wallet, with
// every card that was saved, and something the person still has opens it.

const START = Date.UTC(2026, 11, 13)
const MINUTE = 61 * 1000
const SAVED = catalog.cards.map((c) => c.id).filter((id) => id !== 'amex-gold')

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: START })
})
afterEach(() => {
  vi.useRealTimers()
})

const wait = (ms: number) => {
  vi.setSystemTime(Date.now() + ms)
}

type Listed = { wallet: { cards: { id: string }[] } | null }

async function world() {
  let rolledBack = false
  const d = server({ older: () => rolledBack })
  const b = browser(undefined, undefined, d)
  const { code } = await b.syncOn()
  const codes = [code]
  const saved = new Set<string>()
  let proof = ''
  let deleted = false

  const post = (path: string, headers: Record<string, string>, body: string) =>
    d.fetch(path, { method: 'POST', headers, body })
  const asApp = (path: string, body: unknown) =>
    post(
      path,
      {
        authorization: `Bearer ${app}`,
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
      },
      JSON.stringify(body),
    )
  const connect = async (typed: string): Promise<string | null> => {
    let status = 0
    try {
      return await signIn(d, async (_page, answer) => {
        const res = await answer({ choice: 'recover', code: typed })
        status = res.status
        if (status !== 303) throw new Error('refused')
        return finishSignIn(d, res)
      })
    } catch (e) {
      if (status === 0 || status === 303) throw e
      return null
    }
  }
  const listed = async (res: Response) =>
    res.status === 200
      ? (((await res.json()) as Listed).wallet?.cards.map((c) => c.id) ?? [])
      : null
  const appCards = async (token: string) =>
    listed(
      await d.fetch('/wallet', {
        headers: { authorization: `Bearer ${token}` },
      }),
    )
  const browserCards = async () => listed(await b.wallet())
  const shown = async (res: Response) => {
    const html = await res.text()
    const made = shownCode(html)
    if (made === null) return
    if (!codes.includes(made)) codes.push(made)
    proof = /name="seen" value="([^"]+)"/.exec(html)?.[1] ?? proof
  }
  const tap = async () => {
    const { location } = await b.askNewCode()
    if (location) await (await b.signInPage(location)).choose('new-code')
  }
  const load = async () => {
    await shown(await b.follow(await b.hosted('/new-code')))
  }
  const nextCard = () => SAVED[saved.size] ?? ''

  await b.change('add_card', { cardId: 'amex-gold' })
  saved.add('amex-gold')
  let app = (await connect(code)) ?? ''

  const steps = {
    tap,
    lostTap: async () => {
      const before = new Map(b.hostedJar)
      await tap()
      b.hostedJar.clear()
      for (const [name, value] of before) b.hostedJar.set(name, value)
    },
    load,
    stoppedLoad: async () => {
      await b.hosted('/new-code')
    },
    wait: () => {
      wait(MINUTE)
      return Promise.resolve()
    },
    save: async () => {
      const cardId = nextCard()
      const res = await b.change('add_card', { cardId })
      if (res.status === 200) saved.add(cardId)
    },
    saveInApp: async () => {
      const cardId = nextCard()
      const change = { tool: 'add_card', input: { cardId } }
      const res = await asApp('/wallet/changes', change)
      if (res.status === 200) saved.add(cardId)
    },
    changeCode: async () => {
      await shown(await changeCode(d, codes.at(-1) ?? ''))
    },
    changeOldCode: async () => {
      await shown(await changeCode(d, code))
    },
    connectWithOldCode: async () => {
      app = (await connect(code)) ?? app
    },
    seen: async () => {
      await b.hosted('/change-code/seen', { seen: proof })
    },
    stop: async () => {
      await b.fetch('/api/disconnect', { method: 'POST', headers: PAGE })
    },
    delete: async () => {
      const res = await asApp('/', {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'delete_wallet',
          arguments: { confirm: true, cards: saved.size },
        },
      })
      if (res.status === 200 && !(await res.text()).includes('"isError":true'))
        deleted = true
    },
    rollBack: () => {
      rolledBack = !rolledBack
      d.restart()
      return Promise.resolve()
    },
  }

  // What's wrong once everything has settled, or null. `lost`: the person
  // never kept the first code. `codesFirst`: codes are typed before the
  // browser is used again.
  async function wrong({ lost = false, codesFirst = false } = {}) {
    if (rolledBack) await steps.rollBack()
    wait(MINUTE)
    const inBrowser = async () => {
      const found = await browserCards()
      if (found || !lost) return found
      await load()
      return browserCards()
    }
    let there = codesFirst ? null : await inBrowser()
    const opened: string[][] = []
    for (const typed of [...codes].reverse()) {
      if (lost && typed === code) continue
      const token = await connect(typed)
      const found = token && (await appCards(token))
      if (found) opened.push(found)
    }
    if (codesFirst) there = await inBrowser()
    const live = [...d.storages.values()].filter((s) => s.values.has('meta'))
    const all = [...saved].sort().join()
    const views = there ? [...opened, there] : opened
    if (deleted) return views.length + live.length > 0 ? 'came back' : null
    if (live.length !== 1) return `${String(live.length)} live wallets`
    if (opened.length > 1) return 'two codes open it'
    if (views.length === 0 || (opened.length === 0 && !lost))
      return 'no code opens it'
    return views.every((v) => v.sort().join() === all) ? null : 'cards differ'
  }

  return { b, d, steps, wrong }
}

type Step = keyof Awaited<ReturnType<typeof world>>['steps']

const { steps } = await world()
const STEPS = Object.keys(steps) as Step[]
// Someone without the first code can't type it, and one who stops syncing
// before saving a new one has only the copy in the browser.
const NEEDS_CODE: Step[] = [
  'changeCode',
  'changeOldCode',
  'connectWithOldCode',
  'stop',
  'lostTap',
]

type Person = { codesFirst?: true; lost?: true }
const people: [string, Step[], Person][] = [
  ['someone with their code', ['tap', 'lostTap'], {}],
  [
    'someone with their code, typed before the browser is used',
    ['tap', 'lostTap'],
    { codesFirst: true },
  ],
  ['someone who lost it', ['tap'], { lost: true }],
]
const usableBy = ({ lost }: Person) =>
  lost ? STEPS.filter((s) => !NEEDS_CODE.includes(s)) : STEPS

// A test for each two first steps, since all the orders in one can pass the
// time limit on a busy machine.
describe.each(people)(
  'every order leaves one wallet that opens: %s',
  (_, firsts, person) => {
    const usable = usableBy(person)
    const starts = firsts.flatMap((first) => [
      [first],
      ...usable.map((second) => [first, second]),
    ])
    test.each(starts.map((start) => ({ start, name: start.join(', ') })))(
      '$name',
      async ({ start }) => {
        const orders =
          start.length === 1
            ? [start]
            : [start, ...usable.map((third) => [...start, third])]
        const failed: string[] = []
        for (const order of orders) {
          vi.setSystemTime(START)
          const w = await world()
          for (const step of order) await w.steps[step]()
          const why = await w.wrong(person)
          if (why) failed.push(`${order.join(', ')}: ${why}`)
        }
        expect(failed).toEqual([])
      },
    )
  },
)

test('a second tab asking at any point of a tap never costs the code', async () => {
  for (const other of ['ask', 'tap'] as const)
    for (let at = 0; ; at++) {
      vi.setSystemTime(START)
      const w = await world()
      const { location } = await w.b.askNewCode()
      const page = await w.b.signInPage(location)
      w.d.interrupt(at, async () => {
        await (other === 'ask' ? w.b.askNewCode() : w.steps.tap())
      })
      await page.choose('new-code')
      const met = w.d.interrupted()
      w.d.restart()
      await w.steps.load()
      const why = await w.wrong({ lost: true })
      expect(why, `${other} at ${String(at)}`).toBeNull()
      if (!met) break
    }
})
