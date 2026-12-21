import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import {
  recordPurchase,
  useCatalog,
  watch,
  watchPurchase,
  watchSaved,
  watchSettle,
} from '../ios/engine/entry.ts'
import type { WatchToken } from '../ios/engine/watch-purchase.ts'
import { loadCatalog } from '../src/data/load.ts'
import { ROOT } from './helpers.ts'

const APP = path.join(ROOT, 'ios/earnrate')
const source = (file: string) => readFile(path.join(APP, file), 'utf8')

// A declaration's body, from its head to its closing brace.
const body = (text: string, head: string) => {
  const start = text.indexOf(head)
  if (start < 0) throw new Error(`${head} not found`)
  let depth = 0
  for (let i = text.indexOf('{', start); i < text.length; i++) {
    if (text[i] === '{') depth++
    else if (text[i] === '}' && --depth === 0) return text.slice(start, i + 1)
  }
  throw new Error(`${head} has no end`)
}

describe('the phone sends the Watch only picks from the wallet it read', () => {
  test('a wallet that turns unreadable before the send owes the update', async () => {
    const send = body(
      await source('earnrate/AppModel.swift'),
      'private func sendWatch(',
    )
    expect(send).toContain(
      'sender.unchanged(since: saved, read: { try wallet.read() }),',
    )
    expect(send).not.toContain('(try? wallet.read()) == saved')
  })
})

test('-EarnrateWatchReceiptChecks runs the inbox checks beside the partner checks', async () => {
  const app = await source('earnrate/AppModel.swift')
  expect(app).toMatch(
    /if UserDefaults\.standard\.bool\(forKey: "EarnratePartnerChecks"\) \{[\s\S]+?return\s*\}\s*if UserDefaults\.standard\.bool\(forKey: "EarnrateWatchReceiptChecks"\) \{\s*do \{\s*try await WatchReceiptChecks\.run\(engine\)/,
  )
  const checks = app.slice(
    app.lastIndexOf('#if DEBUG', app.indexOf('WatchReceiptChecks.run')),
    app.indexOf('WatchReceiptChecks.run'),
  )
  expect(checks).not.toContain('#endif')
})

test('after a Lock Screen stop is decided, the Watch hears whether the live pick still shows', async () => {
  const nudges = await source('earnrate/StoreNudges.swift')
  expect(body(nudges, 'private func arrived(at batch:')).toMatch(
    /if ShoppingSession\.shared\.running \{\s*let fallback = await self\.live\(batch, near: here, epoch: begun, time: time\)\s*(\/\/[^\n]*\s*)?self\.hereChanged\(false\)/,
  )
  expect(body(nudges, 'private func hereChanged(')).toMatch(
    /guard changed \|\| live != liveSent else \{ return \}/,
  )
})

const catalog = await loadCatalog()
useCatalog(catalog)
const TODAY = '2026-12-06'
const NOW = Date.parse('2026-12-06T18:00:00Z')
const PAIRING = 'pair-1'
const ROW = 'category:grocery.supermarket'
const flat = { cards: [{ id: 'wells-fargo-active-cash', added: '2026-11-01' }] }

type Kept = ReturnType<typeof watchSaved>

// The phone's steps, as WatchBooking.swift takes them: watchSaved on the
// wallet, then tokens stamped with its generation, then the check with that
// generation as the session's.
const saved = (wallet: unknown, kept: Kept | null, replaced = false): Kept =>
  watchSaved({
    wallet,
    state: kept?.state ?? null,
    tokens: kept?.tokens ?? [],
    pending: kept?.pending ?? [],
    replaced,
  })

const issue = (wallet: unknown, kept: Kept): Kept => {
  const routes = watch({ wallet, today: TODAY, now: NOW }).routes
  const tokens: WatchToken[] = routes.map((route) => ({
    ...route,
    token: `tok-${route.rowId}-${String(kept.state.generation)}`,
    pairing: PAIRING,
    generation: kept.state.generation,
    expires: NOW + 60 * 60 * 1000,
  }))
  return { ...kept, tokens: [...kept.tokens, ...tokens] }
}

const event = (
  token: string,
  generation: number,
  extra: Record<string, unknown> = {},
) => ({
  format: 1,
  pairing: PAIRING,
  generation,
  event: 'e1',
  delivery: null,
  token,
  cardId: 'wells-fargo-active-cash',
  instant: NOW,
  day: TODAY,
  zone: 'America/Los_Angeles',
  cents: 1234,
  amount: 'exact',
  ...extra,
})

const check = (wallet: unknown, kept: Kept, e: ReturnType<typeof event>) =>
  watchPurchase({
    event: e,
    token: kept.tokens.find((t) => t.token === e.token) ?? null,
    session: { pairing: PAIRING, generation: kept.state.generation },
    wallet,
    today: TODAY,
    now: NOW,
    seen: [],
  })

describe('one booking path', () => {
  test('an exact Watch purchase is the manual request phone purchases book, with no wallet delta here', () => {
    const kept = issue(flat, saved(flat, null))
    const token = `tok-${ROW}-${String(kept.state.generation)}`
    const result = check(flat, kept, event(token, kept.state.generation))
    if (result.outcome !== 'exact') throw new Error(result.outcome)
    const booked = recordPurchase({ ...result.request, wallet: flat })
    expect(booked).toMatchObject({ ok: true, recorded: false })
    expect(booked.ok && booked.tally).toBeTruthy()
  })

  test('an estimate books only once confirmed, through the same request', () => {
    const kept = issue(flat, saved(flat, null))
    const token = kept.tokens.find((t) => t.rowId === ROW)
    if (!token?.ticket) throw new Error('no ticket')
    const result = check(
      flat,
      kept,
      event(token.token, kept.state.generation, {
        amount: 'estimate',
        cents: token.ticket,
      }),
    )
    if (result.outcome !== 'estimate') throw new Error(result.outcome)
    const settled = watchSettle({
      pending: result.pending,
      settle: { by: 'confirmed', cents: 5432 },
      generation: kept.state.generation,
      wallet: flat,
      today: TODAY,
    })
    expect(settled).toMatchObject({ ok: true, cents: 5432 })
    expect(settled.ok && settled.request.amount).toBe(54.32)
  })

  test('an older row still books after an unrelated card is added', () => {
    const before = issue(flat, saved(flat, null))
    const token = before.tokens.find((t) => t.rowId === ROW)
    if (!token) throw new Error('no token')
    const wallet = { cards: [...flat.cards, { id: 'apple-card' }] }
    const after = saved(wallet, before)
    expect(after.state.generation).toBe(before.state.generation + 1)
    expect(
      check(wallet, after, event(token.token, token.generation)).outcome,
    ).toBe('exact')
  })

  test('a replacing save moves the generation on: its tokens go and a purchase on one is reviewed', () => {
    const before = issue(flat, saved(flat, null))
    const token = `tok-${ROW}-${String(before.state.generation)}`
    const after = saved(flat, before, true)
    expect(after.state.generation).toBe(before.state.generation + 1)
    expect(after.tokens).toEqual([])
    expect(
      check(flat, after, event(token, before.state.generation)),
    ).toMatchObject({ outcome: 'review', reason: 'stale' })
  })

  test('a purchase echoing another generation than its token’s, such as the Watch link’s, is reviewed', () => {
    const other = { cards: [{ id: 'apple-card', added: '2026-11-01' }] }
    const kept = issue(flat, saved(flat, saved(other, null)))
    expect(kept.state.generation).toBe(2)
    const token = `tok-${ROW}-2`
    expect(check(flat, kept, event(token, 1))).toMatchObject({
      outcome: 'review',
      reason: 'stale',
    })
    expect(check(flat, kept, event(token, 2)).outcome).toBe('exact')
  })

  test('a reset keeps the generation, so a token from before never matches again', () => {
    const first = issue(flat, saved(flat, null))
    const gone = saved(flat, first, true)
    const token = first.tokens.find((t) => t.rowId === ROW)
    if (!token) throw new Error('no token')
    const reset = { ...gone, tokens: [], pending: [] }
    expect(
      check(flat, reset, event(token.token, token.generation)),
    ).toMatchObject({ outcome: 'review', reason: 'stale' })
  })
})

describe('the phone books Watch purchases through Spending’s one writer', () => {
  test('watchSaved runs after every wallet save and when a replacing move or restore commits', async () => {
    const commit = await source('earnrate/PurchaseCommit.swift')
    expect(body(commit, 'func access<T>(')).toMatch(
      /let result = try await body\(current\)\s*let after: Data\?\s*do \{ after = try wallet\.read\(\) \} catch \{ return result \}\s*await saved\(after, after != current\)\s*return result/,
    )
    const app = await source('earnrate/AppModel.swift')
    expect(app).toMatch(
      /try\? WatchBooking\.shared\.replaced\(\)\s*WatchSender\.shared\.walletReplaced\(\)/,
    )
    expect(app).toMatch(
      /saved: \{ \[unowned self\] wallet, changed in\s*guard changed \|\| WatchBooking\.shared\.replacing,[\s\S]+?WatchBooking\.shared\.saved\(wallet, engine: engine\)/,
    )
    const booking = await source('earnrate/WatchBooking.swift')
    const save = body(booking, 'func saved(')
    expect(save).toContain('"state": kept.state ?? NSNull()')
    expect(save).toContain('"replaced": kept.replaced')
    expect(save).toMatch(
      /kept\.state = state[\s\S]+kept\.replaced = false\s*try write\(kept\)/,
    )
    expect(body(booking, 'func reset(')).not.toContain('state')
  })

  test('tokens carry the generation the saved wallet has, and the check passes it as the session’s', async () => {
    const booking = await source('earnrate/WatchBooking.swift')
    const issue = body(booking, 'func issue(')
    expect(issue).toMatch(
      /guard current == wallet else \{ throw SpendFailure\.conflict \}\s*let generation = try await saved\(current, engine: engine\)/,
    )
    expect(issue).toContain('token["generation"] = generation')
    const check = body(booking, 'private func check(')
    expect(check).toMatch(
      /let generation = try await saved\(draft\.wallet, engine: engine\)/,
    )
    expect(check).toContain(
      '"session": ["pairing": pairing, "generation": generation]',
    )
    const send = body(
      await source('earnrate/AppModel.swift'),
      'private func sendWatch(',
    )
    expect(send).toMatch(
      /WatchBooking\.shared\.issue\(routes, wallet: saved, pairing: pairing,[\s\S]+compact = WatchBooking\.stamped\(compact, tokens\)/,
    )
  })

  test('each row the Watch is sent carries its token’s own generation, and the checks echo that, not the booking file’s', async () => {
    const booking = await source('earnrate/WatchBooking.swift')
    const stamped = body(booking, 'static func stamped(')
    expect(stamped).toContain('row["token"] = issued.token')
    expect(stamped).toContain('row["tokenGeneration"] = issued.generation')
    const checks = body(
      await source('earnrate/WatchReceiptFixtures.swift'),
      'enum WatchBookingChecks',
    )
    const purchase = checks.slice(0, checks.indexOf('func purchase('))
    expect(purchase).toContain('WatchBooking.stamped(')
    expect(purchase).toContain('sentRow["tokenGeneration"]')
    expect(purchase).not.toMatch(/state\?\["generation"\]|tokens\.allSatisfy/)
  })

  test('each outcome resolves the inbox, and the engine sees every other event as seen', async () => {
    const booking = await source('earnrate/WatchBooking.swift')
    expect(body(booking, 'private func check(')).toContain(
      'let seen = try inbox.entries().filter { $0.event != entry.event }.flatMap { [$0.event] + ($0.delivery.map { [$0] } ?? []) }',
    )
    const book = body(booking, 'func book(')
    for (const outcome of [
      'to: Self.state(of: row)',
      'to: .review)',
      'to: .review, reason: reason)',
      'to: .rejected)',
    ])
      expect(book).toContain(`inbox.resolve(entry.event, ${outcome}`)
    expect(book).toContain('try? inbox.release(entry.event)')
    const inbox = await source('earnrate/WatchInbox.swift')
    expect(body(inbox, 'func cancel(')).toContain(
      'entries[at].claimedBy != launch',
    )
  })

  test('a refusal trying again wouldn’t change goes to review, and a background booking never flags a full log', async () => {
    const booking = await source('earnrate/WatchBooking.swift')
    const book = body(booking, 'func book(')
    expect(book).toMatch(
      /catch let refusal as ApplePayLog\.Refusal \{[^}]*inbox\.resolve\(entry\.event, to: \.review, reason: Self\.reason\(refusal\)\)/,
    )
    expect(book.slice(book.lastIndexOf('} catch {'))).toContain(
      'try? inbox.release(entry.event)',
    )
    const reasons = body(booking, 'static func reason(')
    for (const reason of ['refused', 'capacity', 'cleared'])
      expect(reasons).toContain(`"${reason}"`)
    const log = await source('earnrate/ApplePayLog.swift')
    expect(body(log, 'func bookWatch(')).toContain(
      'try await manual(id, engine: engine, showsCapacity: false)',
    )
    expect(body(log, 'private func manual(_ id:')).toContain(
      'if showsCapacity { atCapacity = true }',
    )
    const enter = body(log, 'private func enter(')
    expect(enter).toContain(
      'guard let generation = draft.saved.generation else { throw Refusal.cleared }',
    )
    expect(enter).toMatch(/<= Double\(boundary\) \{ throw Refusal\.cleared \}/)
  })

  test('a claim is this launch’s, and confirming lets it go when the cleanup fails', async () => {
    const inbox = await source('earnrate/WatchInbox.swift')
    expect(inbox).toContain('static let launch = UUID().uuidString')
    expect(body(inbox, 'func claim(')).toContain(
      'entries[at].claimedBy = launch',
    )
    expect(body(inbox, 'func prune(')).toContain(
      'entries[at].claimedBy != launch',
    )
    const confirm = body(
      await source('earnrate/WatchBooking.swift'),
      'func confirm(',
    )
    expect(confirm).toMatch(
      /kept\.pending\.removeAll[\s\S]+return try inbox\.resolve\(event, to: Self\.state\(of: row\)\)\s*\} catch \{\s*try\? inbox\.release\(event\)\s*throw error/,
    )
  })

  test('a purchase with a row in Spending’s log never expires', async () => {
    const sender = await source('earnrate/WatchSender.swift')
    expect(body(sender, 'private func prune(')).toContain(
      'logged: AppModel.shared.watchLogged()',
    )
    expect(
      body(await source('earnrate/WatchBooking.swift'), 'static func logged('),
    ).toContain('entries.compactMap(\\.watch)')
  })

  test('a disconnected Watch’s purchases the phone has wait for review, never booked', async () => {
    const sender = await source('earnrate/WatchSender.swift')
    expect(body(sender, 'func disconnect(')).toMatch(
      /AppModel\.shared\.retireWatch\(pairing\)[\s\S]+prune\(session, for: link\)/,
    )
    const booking = await source('earnrate/WatchBooking.swift')
    expect(body(booking, 'func book(')).toContain('$0.retired != true')
  })

  test('a booking writes only through ApplePayLog’s manual path, and invalidates the trip’s table first', async () => {
    const booking = await source('earnrate/WatchBooking.swift')
    expect(booking).not.toMatch(
      /WalletFile|wallet\.save|files\.replace|\.change\(engine|recordPurchase|logPurchase/,
    )
    expect(body(booking, 'func book(')).toContain('log().bookWatch(')
    const log = await source('earnrate/ApplePayLog.swift')
    const watch = body(log, 'func bookWatch(')
    expect(watch).toMatch(
      /let purchase = try await check\(draft\)[\s\S]+ShoppingSession\.shared\.invalidateTable\(\)\s*WatchHereTable\.shared\.invalidate\(\)\s*return purchase/,
    )
    expect(body(log, 'func manual(id:')).toContain(
      'try await manual(id, engine:',
    )
    expect(body(log, 'private func manual(_ id:')).toContain(
      'try await enter(try await purchase(draft), draft: draft)',
    )
    expect(body(log, 'private func pair(')).toContain(
      'joined.watch = manual.watch',
    )
  })

  test('a log saved before Watch purchases still reads', async () => {
    const log = await source('earnrate/ApplePayLog.swift')
    const entry = body(log, 'struct PurchaseEntry:')
    expect(entry).toContain('var watch: String?')
    expect(entry).not.toContain('CodingKeys')
  })

  test('reset and retire clear what the phone and the Watch keep for a pairing', async () => {
    const booking = await source('earnrate/WatchBooking.swift')
    expect(body(booking, 'func reset(')).toContain('try inbox.clear()')
    const sender = await source('earnrate/WatchSender.swift')
    expect(body(sender, 'func disconnect(')).toContain(
      'AppModel.shared.retireWatch(pairing)',
    )
    expect(
      body(await source('earnrate/AppModel.swift'), 'func retireWatch('),
    ).toContain(
      'WatchBooking.shared.retire(pairing, inbox: WatchInbox.shared())',
    )
    const receiver = await source('Watch/WatchReceiver.swift')
    expect(body(receiver, 'nonisolated private func save(')).toMatch(
      /if received == \.cleared, let ended \{\s*_ = try\? outbox\?\.retire\(ended\)/,
    )
  })

  test('issuing picks can be paused while sent purchases settle, and checks stay Debug-gated', async () => {
    const booking = await source('earnrate/WatchBooking.swift')
    expect(booking).toContain(
      'static var enabled: Bool { PreviewFeatures.on(.watchPurchases) }',
    )
    const model = await source('earnrate/AppModel.swift')
    expect(body(model, 'func bookWatch(')).toContain(
      'WatchBooking.shared.book(',
    )
    expect(body(model, 'func bookWatch(')).not.toContain('WatchBooking.enabled')
    expect(body(model, 'private func sendWatch(')).toContain(
      'recording: WatchBooking.enabled',
    )
    const fixtures = await source('earnrate/WatchReceiptFixtures.swift')
    expect(fixtures.trim()).toMatch(/^#if DEBUG\b[\s\S]+#endif$/)
    expect(fixtures).toContain('enum WatchBookingChecks')
    expect(await source('earnrate/AppModel.swift')).toMatch(
      /"EarnrateWatchBookingChecks"\) \{\s*do \{\s*try await WatchBookingChecks\.run\(engine\)/,
    )
  })
})
