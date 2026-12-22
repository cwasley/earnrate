import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { SCREENS } from '../scripts/ios-sim.ts'
import { ROOT } from './helpers.ts'

const APP = path.join(ROOT, 'ios/earnrate/earnrate')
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

describe('Watch purchases on the phone', () => {
  test('shows while Watch purchases are on', async () => {
    const booking = await source('WatchBooking.swift')
    expect(booking).toContain('static var shown: Bool { enabled }')
    const settings = await source('WalletSettingsSheet.swift')
    expect(settings).toMatch(
      /if WatchBooking\.shown \{\s*Section \{\s*NavigationLink\(value: Page\.watchPurchases\)/,
    )
    const view = await source('WatchPurchasesView.swift')
    for (const head of [
      'func watchReview(',
      'func confirmWatch(',
      'func discardWatch(',
    ])
      expect(body(view, head)).toContain('guard WatchBooking.shown')
  })

  test('Disconnect ends the pairing through the Watch link', async () => {
    const view = await source('WatchPurchasesView.swift')
    expect(view).toContain('if !fixture { WatchSender.shared.disconnect() }')
    const sender = await source('WatchSender.swift')
    expect(body(sender, 'func disconnect(')).toContain(
      'AppModel.shared.retireWatch(pairing)',
    )
  })

  test('a retired pairing keeps each unfinished purchase’s route before its tokens go', async () => {
    const retire = body(await source('WatchBooking.swift'), 'func retire(')
    expect(retire.indexOf('Self.hold(entry')).toBeGreaterThan(0)
    expect(retire.indexOf('Self.hold(entry')).toBeLessThan(
      retire.indexOf('kept.tokens.removeAll'),
    )
  })

  test('a retire the locked phone couldn’t write runs at the next unlock, with or without a pairing', async () => {
    const left = body(await source('WatchBooking.swift'), 'func retireLeft(')
    expect(left).toMatch(
      /for pairing in retired where tokens\.contains\(where: \{ \$0\["pairing"\] as\? String == pairing \}\) \{\s*try retire\(pairing, inbox: inbox, now: now\)/,
    )
    const book = body(await source('AppModel.swift'), 'func bookWatch(')
    expect(book).toMatch(
      /guard let self, UIApplication\.shared\.isProtectedDataAvailable else \{ return \}[\s\S]*?let retired = WatchSender\.shared\.retired\(\)\s*if !retired\.isEmpty \{\s*try\? await self\.purchases\.access \{ _ in try WatchBooking\.shared\.retireLeft\(retired, inbox: WatchInbox\.shared\(\)\) \}\s*\}\s*guard let pairing = WatchSender\.shared\.pairing\(\)/,
    )
    // bookWatch runs at every unlock.
    expect(await source('WatchSender.swift')).toMatch(
      /protectedDataDidBecomeAvailableNotification[\s\S]{0,200}AppModel\.shared\.bookWatch\(\)/,
    )
  })

  test('a purchase held for review is counted only past the engine’s checks', async () => {
    const booking = await source('WatchBooking.swift')
    const count = body(booking, 'func count(')
    expect(count).toContain('log().bookWatch(id, engine: engine)')
    expect(count).toContain('Self.route(for: entry')
    expect(count).toContain('self.call(engine, "watchCount"')
    expect(count).not.toContain('kept.pending.first')
    expect(count).toContain('try? inbox.release(event)')
    expect(count).toMatch(
      /catch NotBooked\.review\(let reason\) where reason != "amount" \{\s*Self\.heldAgain\(event, reason: reason/,
    )
    expect(booking).toContain(
      'static let countable: Set<String> = ["stale", "retired", "late", "wallet", "no-ticket", "ticket", "capacity"]',
    )
    // Count itself refuses a reason confirming can't settle.
    expect(count).toMatch(
      /entry\.state == \.review \|\| entry\.state == \.pending,\s*Self\.countable\.contains\(entry\.review \?\? \(entry\.state == \.pending \? "retired" : "stale"\)\),/,
    )
    for (const held of [
      'period',
      'day',
      'route',
      'conditions',
      'refused',
      'used',
    ])
      expect(booking).not.toMatch(
        new RegExp(`static let countable[^\\n]*"${held}"`),
      )
  })

  test('an estimate the engine won’t settle is held with its reason, and counted in the same tap only past the count’s checks', async () => {
    const confirm = body(
      await source('WatchPurchasesView.swift'),
      'func confirmWatch(',
    )
    expect(confirm).toMatch(
      /if item\.kind == \.estimate \{\s*do \{\s*_ = try await booking\.confirm\([^\n]*\n\s*return\s*\} catch WatchBooking\.NotBooked\.review\(let reason\) where WatchBooking\.countable\.contains\(reason\) \{\}\s*\}\s*_ = try await booking\.count\(/,
    )
    expect(confirm).toContain('defer { WatchSender.shared.sendOwed() }')
    const settle = body(await source('WatchBooking.swift'), 'func confirm(')
    expect(settle).toMatch(
      /catch NotBooked\.review\(let reason\) where reason != "amount" \{\s*Self\.heldAgain\(event, reason: reason, inbox: inbox\)\s*throw NotBooked\.review\(reason\)/,
    )
  })

  test('a purchase on a card no longer in My wallet says so and offers only Discard, until the card is back', async () => {
    const removed = body(
      await source('WatchBooking.swift'),
      'func cardRemoved(',
    )
    expect(removed).toContain(
      'guard let held, let cardId, !held.contains(cardId) else { return false }',
    )
    expect(removed).toMatch(
      /case \.estimate: true\s*case \.held\(let reason\): WatchBooking\.countable\.contains\(reason\)\s*case \.match, \.expired: false/,
    )
    const view = await source('WatchPurchasesView.swift')
    expect(view).toContain(
      'static let cardRemoved = "This card isn\'t in My wallet anymore"',
    )
    expect(body(view, 'private func details(')).toContain(
      'if let reason = removed(item) ? Self.cardRemoved : Self.reason(item.kind) {',
    )
    const actions = body(view, 'private func actions(')
    const confirms = body(actions, 'if item.countable, !removed(item)')
    expect(confirms).toContain('Button("Confirm')
    expect(confirms).toContain('Button("Edit amount")')
    expect(confirms).toContain('Button("Try again")')
    expect(actions.replace(confirms, '').match(/Button\("[^"]+"\)/g)).toEqual([
      'Button("Discard")',
    ])
  })

  test('a card reads as removed only from a wallet that has loaded with no problem', async () => {
    const view = await source('WatchPurchasesView.swift')
    expect(body(view, 'private var held: Set<String>?')).toMatch(
      /guard model\.walletLoaded, model\.walletProblems\.isEmpty else \{ return nil \}\s*return Set\(model\.walletCards\.map\(\\\.id\)\)/,
    )
  })

  test('a refusal’s title fits what was tried, and other screens keep the shared one', async () => {
    const view = await source('WatchPurchasesView.swift')
    expect(view).toContain('.refusalAlert($refusal, title: refusalTitle)')
    expect(view).toContain(
      'static let countFailed = "Couldn\'t count this purchase"',
    )
    expect(body(view, 'private func confirm(')).toContain(
      'run(Self.countFailed)',
    )
    expect(body(view, 'private func discard(')).toContain(
      'run("Couldn\'t discard this purchase")',
    )
    expect(body(view, 'private func undo(')).toContain(
      'run("Couldn\'t undo this purchase", undo: true)',
    )
    expect(body(view, 'private func run(')).toMatch(
      /catch WatchBooking\.NotBooked\.review\("stale"\) \{[^}]*refusal = "\\\(Self\.cardRemoved\)\."/,
    )
    expect(await source('Components.swift')).toContain(
      'content.alert(title ?? model.home?.failed.change ?? ""',
    )
  })

  test('another wallet change still reads as changed cards', async () => {
    expect(
      body(await source('WatchPurchasesView.swift'), 'static func reason('),
    ).toContain('case "stale": "Your cards changed"')
  })

  test('the debug screen shows a purchase on a removed card', async () => {
    const view = await source('WatchPurchasesView.swift')
    const fixtures = view.slice(view.indexOf('enum WatchReviewFixtures'))
    const held = /static let held: Set<String> = \[([^\]]+)\]/.exec(fixtures)
    const row =
      /event: "fixture-removed", kind: \.held\("stale"\)[\s\S]*?cardId: "([^"]+)"/.exec(
        fixtures,
      )
    expect(row?.[1]).toBeDefined()
    expect(held?.[1]).not.toContain(row?.[1])
  })

  test('every settled Watch row moves its inbox entry on, and the Watch hears', async () => {
    const app = await source('AppModel.swift')
    expect(app).toMatch(
      /ApplePayLog\.shared\.publish\(saved\)\s*(\/\/[^\n]*\s*)?if let inbox = WatchInbox\.shared\(\), WatchBooking\.follow\(saved, inbox: inbox\) \{\s*WatchSender\.shared\.sendOwed\(\)/,
    )
    const followed = body(
      await source('WatchBooking.swift'),
      'static func followed(',
    )
    expect(followed).toContain(
      'return row.active && !row.needsTap ? .recorded : .review',
    )
    expect(followed).toContain(
      'return [.undone, .notMine, .failed].contains(row.state) ? .canceled : nil',
    )
  })

  test('an undone Watch purchase is never counted again from the purchase log, but one with nothing to track can go on another card', async () => {
    const log = await source('ApplePayLog.swift')
    const count = body(log, 'func count(_ entry: PurchaseEntry')
    expect(count).toMatch(
      /guard Self\.countable\(entry\), \[\.nothing, \.undone, \.notMine, \.failed\]\.contains\(entry\.state\),/,
    )
    expect(body(log, 'static func countable(')).toMatch(
      /entry\.watch == nil \|\| entry\.state == \.nothing\s*\}$/,
    )
    const menu = body(
      await source('ApplePayViews.swift'),
      'private func countMenu(',
    )
    expect(menu).toMatch(/if ApplePayLog\.countable\(entry\),/)
  })

  test('a reason only Discard settles reads as final', async () => {
    const reason = body(
      await source('WatchPurchasesView.swift'),
      'static func reason(',
    )
    expect(reason).toContain('case "day": "Wrong date"')
    expect(reason).toContain('case "route": "Store changed"')
    expect(reason).toContain('case "used": "Already handled on iPhone"')
    expect(reason).not.toMatch(/Check the date|Store needs a look/)
  })

  test('an edited amount past what the log takes asks for the amount, never traps', async () => {
    const view = await source('WatchPurchasesView.swift')
    expect(view).not.toMatch(/Int\(\(value \* 100\)\.rounded\(\)\)/)
    const cents = body(view, 'static func cents(')
    expect(cents).toContain(
      'guard cents >= 1, cents <= 9_007_199_254_740_991 else { return nil }',
    )
    expect(cents.indexOf('guard cents >= 1')).toBeLessThan(
      cents.indexOf('Int(cents)'),
    )
    expect(view).toMatch(
      /guard let cents = Self\.cents\(typed\) else \{\s*Task \{ refusal = "Enter the amount you paid\." \}/,
    )
  })

  test('a review that can’t be read says so, never “Nothing to review”', async () => {
    const view = await source('WatchPurchasesView.swift')
    const load = body(view, 'private func load(')
    expect(load).not.toContain('try? await model.watchReview()')
    expect(load).toMatch(/\} catch \{\s*queue = \[\]\s*unread = true\s*\}/)
    expect(view).toMatch(
      /if loaded && unread \{\s*Label\("Couldn't load Watch purchases"[^\n]*\n[^\n]*\n\s*\} else if loaded && queue\.isEmpty && used\.isEmpty \{\s*Label\("Nothing to review"/,
    )
  })

  test('Discard asks first, except on an estimate', async () => {
    const view = await source('WatchPurchasesView.swift')
    const actions = body(view, 'private func actions(')
    expect(actions).toMatch(
      /Button\("Discard"\) \{\s*if item\.kind == \.estimate \{\s*Task \{ await discard\(item\) \}\s*\} else \{\s*discarding = item\s*\}/,
    )
    expect(view).toMatch(
      /\.confirmationDialog\("Discard this purchase\?"[\s\S]*?presenting: discarding\) \{ item in\s*Button\("Discard", role: \.destructive\) \{ Task \{ await discard\(item\) \} \}/,
    )
  })

  test('pending estimates and kept routes expire with the inbox’s 30 days, a disconnected Watch’s 90', async () => {
    const booking = await source('WatchBooking.swift')
    const tidy = body(booking, 'func tidy(')
    expect(tidy).toContain('let window = WatchInbox.kept * 1000')
    expect(tidy).toContain(
      'let limit = entry.retired == true ? WatchInbox.retiredKept * 1000 : window',
    )
    expect(body(booking, 'func book(')).toContain('self.tidy(inbox: inbox')
    expect(body(booking, 'func reset(')).toContain('kept.held = []')
  })

  test('the plural Watch review notice ends with a period', async () => {
    const notices = await source('Notices.swift')
    expect(body(notices, 'static func watchPurchasesBody(')).toContain(
      'purchases from your Watch need a look."',
    )
  })

  test('the review checks run only in Debug builds', async () => {
    const checks = await source('WatchReviewChecks.swift')
    expect(checks.trim()).toMatch(/^#if DEBUG\b[\s\S]+#endif$/)
    expect(await source('AppModel.swift')).toMatch(
      /"EarnrateWatchReviewChecks"\) \{\s*do \{\s*try await WatchReviewChecks\.run\(engine\)/,
    )
    const view = await source('WatchPurchasesView.swift')
    const fixtures = view.slice(view.indexOf('enum WatchReviewFixtures'))
    expect(view.slice(0, view.indexOf('enum WatchReviewFixtures'))).toMatch(
      /#if DEBUG\s*\/\/[^\n]*\n(\/\/[^\n]*\n)*$/,
    )
    expect(fixtures.trim()).toMatch(/#endif$/)
  })

  test('the smoke run opens the review with Watch booking on', () => {
    for (const open of [
      'settings:watch-purchases',
      'settings:watch-purchases-end',
    ]) {
      const screen = SCREENS.find((s) => s.open === open)
      expect(screen?.args).toEqual(['-EarnrateWatchBooking', 'YES'])
    }
  })

  test('the reasons are plain words, never a code or a minus sign', async () => {
    const reasons = body(
      await source('WatchPurchasesView.swift'),
      'static func reason(',
    )
    const shown = [...reasons.matchAll(/: "([^"]+)"/g)].map((m) => m[1] ?? '')
    expect(shown.length).toBeGreaterThan(10)
    for (const code of ['route', 'period', 'day', 'conditions'])
      expect(reasons).toContain(`case "${code}": "`)
    for (const line of shown) {
      expect(line).toMatch(/^[A-Z]/)
      expect(line).not.toMatch(/[-_]/)
      expect(line.length).toBeLessThanOrEqual(32)
    }
  })
})
