import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const swiftc =
  process.platform === 'darwin' &&
  spawnSync('xcrun', ['--find', 'swiftc']).status === 0

const swift = (file: string) =>
  readFileSync(path.join(ROOT, 'ios/earnrate/earnrate', file), 'utf8')

test('a Settings grant completes the accepted notification offer', () => {
  expect(swift('NotificationOffers.swift')).toMatch(
    /model\.awaitNotificationSettings\(placement\.kind\)\s+openURL\(url\)/,
  )
  expect(swift('AppModel.swift')).toMatch(
    /func checkNotifications\(\)[^]*?takePendingSettings\(allowed: notificationsAllowed\)[^]*?await acceptNotificationOffer\(kind\)/,
  )
})

test('Store alerts takes priority over a wallet to-do before either anchor runs', () => {
  expect(swift('AppModel.swift')).toMatch(
    /func canShowNotificationOffer\([^]*?if case \.todo = placement, canShowNotificationOffer\(\.store\) \{ return false \}\s+return notificationOffers\.canShow/,
  )
})

test('only notification offer tracking runs on the initial scene phase', () => {
  const app = swift('EarnrateApp.swift')
  expect(app).toMatch(
    /\.onChange\(of: scenePhase, initial: true\) \{\s*if scenePhase == \.active \{\s*model\.noteNotificationForeground\(\)\s*\} else if scenePhase == \.background \{\s*model\.endNotificationForeground\(\)\s*\}\s*\}/,
  )
  expect(app).toMatch(
    /\.onChange\(of: scenePhase\) \{\s*CardLight\.shared\.setActive[^]*?model\.noteOpened\(\)/,
  )
})

test('denied offers open Settings on the first tap and Store alerts keeps its setup', () => {
  const row = swift('NotificationOffers.swift')
  expect(row).toContain(
    'Text(model.notificationsDenied && openStoreSetup == nil ? "Open Settings" : yes)',
  )
  expect(row).toMatch(
    /if let openStoreSetup \{\s*openStoreSetup\(\)\s*\} else if model\.notificationsDenied \{/,
  )
})

test('a background launch migrates card changes before scheduling or checking for data', () => {
  expect(swift('AppModel.swift')).toMatch(
    /func refreshInBackground\(\) async \{\s*guard !Task.isCancelled else \{ return \}\s*let opened = notificationOfferDefaults\.string\(forKey: Self\.firstOpenedKey\) != nil\s*NotificationOffers\.migrateCardChanges\(notificationOfferDefaults, opened: opened, allowed: await CardChanges\.allowed\(\)\)\s*OfferWatch\.scheduleRefresh\(\)/,
  )
})

const checks = `
import Foundation

@main
struct NotificationOfferChecks {
    static func main() async {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        let start = Date(timeIntervalSince1970: 1_800_000_000)
        var now = start
        func day(_ offset: Int) { now = calendar.date(byAdding: .day, value: offset, to: start)! }
        let store = NotificationOffers.Placement.store
        let changes = NotificationOffers.Placement.changes
        let news = NotificationOffers.Placement.news
        let todo = NotificationOffers.Placement.todo("credit-a")
        let setup = NotificationOffers.Placement.dayOne("card", "credit-a")

        var policy = NotificationOffers()
        func active(_ held: Bool = true) {
            policy.foreground(hasCards: held, now: now, calendar: calendar)
        }
        func eligible(_ placement: NotificationOffers.Placement, blocked: Set<NotificationOffers.Kind> = []) -> Bool {
            policy.canShow(placement, blocked: blocked, now: now, calendar: calendar)
        }
        func show(_ placement: NotificationOffers.Placement) {
            policy.show(placement, now: now, calendar: calendar)
        }

        for offset in 0..<5 {
            day(offset)
            active()
            if offset == 2 || offset == 4 {
                assert(!eligible(changes, blocked: [.store]))
                assert(!eligible(news))
            }
        }

        policy = NotificationOffers()
        day(0)
        active()
        for _ in 0..<4 {
            active()
            policy.openAnswer("Whole Foods")
            policy.openAnswer(" WHOLE FOODS ")
        }
        assert(policy.history.answers.count == 1)
        day(1)
        active()
        policy.openAnswer("Target")
        policy.openAnswer("Costco")
        assert(!eligible(changes))
        day(2)
        active()
        assert(eligible(changes, blocked: [.store]))
        day(3)
        active(false)
        assert(!eligible(news))
        day(4)
        active(false)
        assert(eligible(news))

        policy = NotificationOffers()
        day(0)
        active()
        assert(eligible(store))
        show(store)
        assert(eligible(store))
        assert(!eligible(todo))
        assert(!eligible(news))
        policy.retire(.store)
        assert(!eligible(store))
        assert(!eligible(setup))
        policy.background()
        active()
        assert(!eligible(todo))
        day(1)
        policy.background()
        active()
        show(todo)
        assert(!eligible(setup))
        assert(!eligible(.todo("different")))
        policy.completeValue()
        day(7)
        policy.background()
        active()
        assert(!eligible(changes))
        day(8)
        policy.background()
        active()
        assert(eligible(changes))
        assert(!eligible(store))
        show(changes)
        assert(!eligible(news))
        day(9)
        active()
        assert(!eligible(changes))
        policy.background()
        active()
        assert(eligible(changes))
        show(changes)
        assert(eligible(changes))
        assert(!eligible(news))
        let data = try! JSONEncoder().encode(policy.history)
        policy = NotificationOffers(history: try! JSONDecoder().decode(NotificationOffers.History.self, from: data))
        day(15)
        active()
        assert(eligible(changes))
        assert(!eligible(store))
        assert(eligible(news))
        var retired = policy
        retired.retire(.changes)
        day(16)
        policy.background()
        active()
        retired.background()
        retired.foreground(hasCards: true, now: now, calendar: calendar)
        assert(eligible(changes))
        assert(!retired.canShow(changes, blocked: [], now: now, calendar: calendar))

        var notificationsDenied = false
        func setReminders(_ on: Bool) async { notificationsDenied = true }
        func setCardChanges(_ on: Bool) async { notificationsDenied = true }
        func setAnnouncements(_ on: Bool) async { notificationsDenied = true }
        func retireNotificationOffer(_ kind: NotificationOffers.Kind) { policy.retire(kind) }
        ${swift('AppModel.swift').match(/func acceptNotificationOffer\([^]*?\n {4}\}/)?.[0] ?? ''}
        for placement in [todo, changes, news] {
            let original = policy
            assert(eligible(placement))
            show(placement)
            notificationsDenied = true
            await acceptNotificationOffer(placement.kind)
            assert(eligible(placement))
            notificationsDenied = false
            await acceptNotificationOffer(placement.kind)
            policy.background()
            day(17)
            active()
            assert(!eligible(placement))
            policy = original
            day(16)
        }

        let defaults = UserDefaults(suiteName: "notification-offers-checks")!
        defaults.removePersistentDomain(forName: "notification-offers-checks")
        func migrate(opened: Bool, allowed: Bool) {
            NotificationOffers.migrateCardChanges(defaults, opened: opened, allowed: allowed)
        }
        migrate(opened: false, allowed: true)
        migrate(opened: true, allowed: true)
        assert(defaults.object(forKey: "cardChangesOn") == nil)
        defaults.removePersistentDomain(forName: "notification-offers-checks")
        migrate(opened: true, allowed: false)
        migrate(opened: true, allowed: true)
        assert(defaults.object(forKey: "cardChangesOn") == nil)
        defaults.removePersistentDomain(forName: "notification-offers-checks")
        migrate(opened: true, allowed: true)
        assert(defaults.bool(forKey: "cardChangesOn"))
        defaults.removePersistentDomain(forName: "notification-offers-checks")
        defaults.set(false, forKey: "cardChangesOn")
        migrate(opened: true, allowed: true)
        assert(!defaults.bool(forKey: "cardChangesOn"))
        defaults.removePersistentDomain(forName: "notification-offers-checks")
        assert(NotificationOffers.priorChoices(defaults).isEmpty)
        defaults.set(true, forKey: "storeNudgesOfferDismissed")
        defaults.set(true, forKey: "reminderOfferAnswered")
        defaults.set(true, forKey: "newsOfferAnswered")
        defaults.set(false, forKey: "cardChangesOn")
        assert(NotificationOffers.priorChoices(defaults) == Set(NotificationOffers.Kind.allCases))
        defaults.removePersistentDomain(forName: "notification-offers-checks")
        defaults.set(false, forKey: "storeNudgesOn")
        defaults.set(false, forKey: "remindersOn")
        defaults.set(false, forKey: "announcementsOn")
        assert(NotificationOffers.priorChoices(defaults) == [.store, .deadlines, .news])
        defaults.removePersistentDomain(forName: "notification-offers-checks")

        policy = NotificationOffers()
        active()
        show(todo)
        policy.awaitSettings(.deadlines)
        policy.background()
        let saved = try! JSONEncoder().encode(policy.history)
        policy = NotificationOffers(history: try! JSONDecoder().decode(NotificationOffers.History.self, from: saved))
        active()
        let resumed = policy.takePendingSettings(allowed: true)
        assert(resumed == .deadlines)
        assert(policy.takePendingSettings(allowed: true) == nil)
        policy.awaitSettings(.news)
        assert(policy.takePendingSettings(allowed: false) == nil)
        assert(policy.takePendingSettings(allowed: true) == nil)

        var requests = 0
        func request() async -> Bool {
            requests += 1
            return true
        }
        let authorized = await NotificationOffers.Permission.allowed.resolve(request: request)
        let denied = await NotificationOffers.Permission.denied.resolve(request: request)
        assert(authorized && !denied && requests == 0)
        let undecided = await NotificationOffers.Permission.undecided.resolve(request: request)
        assert(undecided && requests == 1)
    }
}
`

test.skipIf(!swiftc)(
  'notification offer policy across foreground days and sessions',
  () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'notification-offers-'))
    try {
      const executable = path.join(dir, 'checks')
      const source = path.join(dir, 'NotificationOfferChecks.swift')
      writeFileSync(source, checks)
      execFileSync('xcrun', [
        'swiftc',
        path.join(ROOT, 'ios/earnrate/earnrate/NotificationOffers.swift'),
        source,
        '-o',
        executable,
      ])
      execFileSync(executable)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
  30_000,
)
