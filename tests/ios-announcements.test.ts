import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const SWIFT = path.join(ROOT, 'ios/earnrate/earnrate')
const swift = (file: string) => readFile(path.join(SWIFT, file), 'utf8')

// From `start` to the end of its function (four-space indented closing brace).
const body = (source: string, start: string) => {
  const from = source.indexOf(start)
  expect(from).toBeGreaterThan(-1)
  return source.slice(from, source.indexOf('\n    }\n', from))
}

const withoutDebug = (source: string) =>
  source.replace(/#if DEBUG[\s\S]*?#endif/g, '')

describe('the announcements switch', () => {
  test('is off until the person turns it on', async () => {
    const source = await swift('Announcements.swift')
    expect(body(source, 'static var on: Bool')).toMatch(
      /UserDefaults\.standard\.object\(forKey: onKey\) as\? Bool \?\? false/,
    )
    const model = await swift('AppModel.swift')
    expect(model).toContain(
      'private(set) var announcementsOn = Announcements.on',
    )
  })

  test('is turned on only in Settings or by Tell me after Remind me, never during onboarding', async () => {
    const files = [
      'AddCardsFlow.swift',
      'WalletTab.swift',
      'StoreTab.swift',
      'NextCardTab.swift',
      'CardsTab.swift',
      'EarnrateApp.swift',
    ]
    for (const file of files)
      expect(await swift(file)).not.toContain('setAnnouncements')
    expect(await swift('WalletSettingsSheet.swift')).toMatch(
      /isOn: Binding\(get: \{ model\.announcementsOn && model\.notificationsAllowed \}, set: \{ on in\s*Task \{ await model\.setAnnouncements\(on\) \}\s*\}\)\) \{\s*NotifyLabel\(title: settings\.announcements\.label/,
    )
    const model = withoutDebug(await swift('AppModel.swift'))
    expect(model.match(/setAnnouncements\(/g)).toHaveLength(2)
    expect(body(model, 'func answerNewsOffer(')).toContain(
      'if yes { Task { await setAnnouncements(true) } }',
    )
    expect(model.match(/answerNewsOffer\(/g)).toHaveLength(1)
    expect(withoutDebug(await swift('WalletTab.swift'))).toMatch(
      /model\.answerNewsOffer\(true\)[\s\S]*model\.answerNewsOffer\(false\)/,
    )
  })

  test('is offered once, only right after Remind me was allowed, while news is off', async () => {
    const model = await swift('AppModel.swift')
    const shows = withoutDebug(body(model, 'var showsNewsOffer: Bool'))
    expect(shows).toContain(
      'return newsOfferPending && !newsOfferAnswered && remindersOn && notificationsAllowed && !announcementsOn',
    )
    expect(model).toContain('private(set) var newsOfferPending = false\n')
    const accept = body(model, 'func acceptReminderOffer()')
    expect(accept).toMatch(
      /let on = await switchReminders\(true\)\s*newsOfferPending = remindersOn && !announcementsOn && !newsOfferAnswered\s*if on \{ await scheduleReminders\(\) \}/,
    )
    expect(accept).not.toContain('ReminderSchedule.allow')
    const answer = body(model, 'func answerNewsOffer(')
    expect(
      answer.indexOf(
        'UserDefaults.standard.set(true, forKey: Self.newsOfferKey)',
      ),
    ).toBeLessThan(answer.indexOf('setAnnouncements'))
    expect(model).toContain(
      'newsOfferAnswered = UserDefaults.standard.bool(forKey: Self.newsOfferKey)',
    )
    const wallet = withoutDebug(await swift('WalletTab.swift'))
    expect(wallet).toMatch(
      /if model\.showsReminderOffer, let offer = home\.reminderOffer \{\s*ReminderOfferRow\(offer: offer\)\s*\} else if model\.showsNewsOffer, let offer = home\.reminderOffer \{\s*NewsOfferRow\(offer: offer\)/,
    )
    expect(wallet).toContain('Task { await model.acceptReminderOffer() }')
    expect(wallet).not.toContain('model.setReminders(true)')
  })

  test('shares the Notify me footnote, its own footer behind the (i) with the other two', async () => {
    expect(await swift('WalletSettingsSheet.swift')).toContain(
      'SettingFooter(privacy: settings.notify.privacy, more: [settings.reminders.footer, settings.cardChanges.footer, settings.announcements.footer])',
    )
    expect(await swift('Models.swift')).toMatch(
      /struct AnnouncementsSetting: Decodable \{[^}]*let footer: String\n/,
    )
  })

  test('asks to allow notifications when turned on, and goes back off when refused', async () => {
    const set = body(
      await swift('AppModel.swift'),
      'func setAnnouncements(_ on: Bool)',
    )
    const allow = set.indexOf('let allowed = await ReminderSchedule.allow()')
    expect(allow).toBeGreaterThan(-1)
    const after = set.slice(allow)
    expect(after).toContain('noteNotifications(allowed)')
    expect(after).toContain('announcementsOn = allowed')
    expect(after).toContain('await Announcements.setOn(allowed)')
  })

  test('turned off, takes back every announcement still to arrive', async () => {
    const source = await swift('Announcements.swift')
    expect(body(source, 'static func setOn(')).toContain(
      'if !on { await removePending() }',
    )
    expect(body(source, 'private static func removePending()')).toContain(
      '.filter { $0.hasPrefix(prefix) }',
    )
    expect(source).toContain('static let prefix = "news."')
    const off = body(
      await swift('AppModel.swift'),
      'func setAnnouncements(_ on: Bool)',
    )
    expect(off).toMatch(
      /guard on else \{[^}]*await Announcements\.setOn\(false\)\s*await Announcements\.plan\(\)/,
    )
  })

  test('keeps the background refresh scheduled while on', async () => {
    expect(
      body(await swift('OfferWatch.swift'), 'static func scheduleRefresh()'),
    ).toContain('|| Announcements.on else {')
  })
})

describe('planning announcements', () => {
  test('never runs before the first unlock, when its records read as missing', async () => {
    const plan = body(await swift('Announcements.swift'), 'static func plan(')
    expect(plan.match(/case \.locked: return/g)).toHaveLength(2)
    expect(plan).toMatch(
      /case \.none:[^]*?guard UIApplication\.shared\.isProtectedDataAvailable else \{ return nil \}/,
    )
    const stored = body(
      await swift('CardData.swift'),
      'static func stored(_ url: URL)',
    )
    expect(stored).toContain(
      'guard let data = try? Data(contentsOf: url) else { return .locked }',
    )
    expect(await swift('CardData.swift')).toContain(
      '.completeFileProtectionUntilFirstUserAuthentication',
    )
  })

  test('is on only with the switch on and notifications allowed', async () => {
    const plan = body(await swift('Announcements.swift'), 'static func plan(')
    expect(plan).toContain('let allowed = await CardChanges.allowed()')
    expect(plan).toContain('"on": on && allowed,')
  })

  test('sets the notifications before keeping the state, and the log last, in the notice line', async () => {
    const source = await swift('Announcements.swift')
    const plan = body(source, 'static func plan(')
    const set = plan.indexOf('await replace(with: planned.mornings')
    const kept = plan.indexOf('CardData.keep(stateData, at: stateFile)')
    expect(set).toBeGreaterThan(-1)
    expect(kept).toBeGreaterThan(set)
    expect(plan).toContain(
      'await Notices.logged("newsMornings", engine: engine, fields: {',
    )
    expect(source).not.toContain('noticeLog')
    const notices = await swift('Notices.swift')
    const logged = body(notices, 'static func logged(')
    expect(logged).toContain('await serially {')
    const call = body(notices, 'private static func call(')
    expect(
      call.indexOf('if let use, !(await use(data)) { return data }'),
    ).toBeLessThan(call.indexOf('defaults.set('))
  })

  test('each morning at 9, never one already past', async () => {
    const replace = body(
      await swift('Announcements.swift'),
      'private static func replace(',
    )
    expect(replace).toMatch(/async \{\s*await removePending\(\)/)
    expect(replace).toContain('when.hour = hour')
    expect(replace).toContain(
      'guard let fires = calendar.date(from: when), fires > now else { continue }',
    )
    expect(await swift('Announcements.swift')).toContain(
      'private static let hour = 9',
    )
  })

  test('runs after every look for card data, a 304 included, and after the reminders are set', async () => {
    const model = await swift('AppModel.swift')
    const check = body(model, 'func checkForData() async')
    expect(check).toMatch(
      /downloadNewer\(engine\) else \{\s*guard !Task\.isCancelled else \{ return \}\s*await useChecks\(\)\s*if !Task\.isCancelled \{ await Announcements\.plan\(engine: engine\) \}\s*return/,
    )
    expect(check.trimEnd()).toMatch(
      /await finishDataRefresh\(fresh, after: before, version: version\.version\)$/,
    )
    const background = body(model, 'func refreshInBackground() async')
    expect(background).toMatch(
      /downloadNewer\(engine\) else \{\s*if !Task\.isCancelled \{ await Announcements\.plan\(engine: engine\) \}\s*return/,
    )
    expect(background.trimEnd()).toMatch(
      /await finishDataRefresh\(fresh, after: before, version: version\.version\)$/,
    )
    expect(body(model, 'private func finishDataRefresh(').trimEnd()).toMatch(
      /guard !Task\.isCancelled else \{ return \}\s*await Announcements\.plan\(engine: engine\)$/,
    )
    const reminders = body(model, 'private func scheduleReminders() async')
    expect(reminders).toMatch(
      /await ReminderSchedule\.replace\(with: list\.mornings\)\s*await Announcements\.plan\(\)/,
    )
    const download = body(model, 'private static func downloadNewer(')
    expect(download).toMatch(
      /CardData\.saveChecks\(checks\)\s*CardData\.saveNews\(news\)/,
    )
  })

  test('catalog refresh cancels detached validation before adopting or recording a check', async () => {
    const download = body(
      await swift('AppModel.swift'),
      'private static func downloadNewer(',
    )
    const validation = download.indexOf('let validation = Task.detached')
    const cancellation = download.indexOf('validation.cancel()')
    const save = download.indexOf('try CardData.save(')
    expect(validation).toBeGreaterThan(-1)
    expect(cancellation).toBeGreaterThan(validation)
    expect(save).toBeGreaterThan(cancellation)
    expect(download.slice(cancellation, save)).toContain(
      'try Task.checkCancellation()',
    )
  })

  test('throttles failed catalog requests but leaves canceled attempts retryable', async () => {
    const download = body(
      await swift('AppModel.swift'),
      'private static func downloadNewer(',
    )
    const failure = download.slice(download.lastIndexOf('} catch {'))
    expect(failure).toMatch(
      /guard !Task\.isCancelled, !\(error is CancellationError\), \(error as\? URLError\)\?\.code != \.cancelled else \{ return nil \}\s*defaults\.set\(Date\.now, forKey: attemptKey\)/,
    )
    expect(failure).not.toContain('CardData.etagKey')
  })

  test('a committed catalog refreshes the app views even if the task expires', async () => {
    const model = await swift('AppModel.swift')
    const check = body(model, 'func checkForData() async')
    const committed = check.indexOf('dataVersion = version.version')
    expect(committed).toBeGreaterThan(-1)
    const refresh = check.slice(committed)
    expect(refresh).toMatch(
      /await useChecks\(fresh: true\)[\s\S]*await refreshWallet\(\)[\s\S]*await finishDataRefresh\(/,
    )
    expect(refresh).not.toContain('Task.isCancelled')
    expect(body(model, 'private func finishDataRefresh(')).toMatch(
      /guard !Task\.isCancelled else \{ return \}\s*await OfferWatch\.check\(engine\)/,
    )
  })

  test('checks card changes before cancellation can skip a committed release', async () => {
    const finish = body(
      await swift('AppModel.swift'),
      'private func finishDataRefresh(',
    )
    expect(finish).toMatch(
      /async \{\s*await CardChanges\.check\(engine, after: before, version: version\)\s*guard !Task\.isCancelled/,
    )
  })

  test('reads its records inside the notice line, so each plan starts from the last', async () => {
    const plan = body(await swift('Announcements.swift'), 'static func plan(')
    const logged = plan.indexOf('await Notices.logged(')
    expect(logged).toBeGreaterThan(-1)
    for (const read of [
      'CardData.stored(CardData.storedNews)',
      'CardData.stored(stateFile)',
      'await CardChanges.allowed()',
    ])
      expect(plan.indexOf(read)).toBeGreaterThan(logged)
    expect(body(await swift('Notices.swift'), 'static func logged(')).toMatch(
      /await serially \{\s*guard let fields = await fields\(\) else \{ return \}\s*_ = await call\(name, fields/,
    )
  })
})

describe('keeping the news', () => {
  test('sends no saved ETag until the news has been kept, so an update from 1.5.1 gets the file whole', async () => {
    const data = await swift('CardData.swift')
    expect(body(data, 'static func saveNews(')).toContain(
      'UserDefaults.standard.set(keep(news, at: storedNews), forKey: newsSavedKey)',
    )
    const keep = body(data, 'static func keep(')
    expect(keep).toContain(
      'return (try? data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])) != nil',
    )
    expect(keep).toContain(
      'guard FileManager.default.fileExists(atPath: url.path) else { return true }',
    )
    const download = body(
      await swift('AppModel.swift'),
      'private static func downloadNewer(',
    )
    expect(download).toContain(
      'let hasMetadata = defaults.bool(forKey: CardData.newsSavedKey) && defaults.stringArray(forKey: CardData.featureOffKey) != nil',
    )
    expect(download).toContain('fetcher.latest(etag: sent)')
    expect(download.match(/fetcher\.latest\(/g)).toHaveLength(1)
  })
})

describe('the preview', () => {
  test('takes back the announcement it booked before putting the phone back', async () => {
    const script = await readFile(path.join(ROOT, 'scripts/ios-sim.ts'), 'utf8')
    expect(script).toMatch(
      /\} finally \{\s*await clearNews\(udid, base\)\s*server\.close\(\)\s*await restore\(udid, saved\)/,
    )
    expect(script).toContain("await open(udid, 'news-clear'")
    const clear = body(await swift('AppModel.swift'), 'case "news-clear":')
    expect(clear).toMatch(
      /await setAnnouncements\(false\)[^}]*removePendingNotificationRequests\(withIdentifiers: \[Announcements\.soon\]\)[^}]*removeDeliveredNotifications\(withIdentifiers: \[Announcements\.soon\]\)\s*try\? Data\(\)\.write\(to: URL\.cachesDirectory\.appending\(path: "news-cleared"\)\)/,
    )
  })
})

describe('a tapped announcement', () => {
  test('opens its card, its page on the site when the phone lacks the card, or its path', async () => {
    const tap = await swift('Reminders.swift')
    expect(tap).toContain('let news = info["news"] as? [String: String]')
    expect(tap).toContain('Announcements.open(news)')
    const open = body(await swift('Announcements.swift'), 'static func open(')
    expect(open).toContain('AppModel.shared.go(.newsCard(card, url))')
    expect(open).toContain('AppModel.shared.go(.web(url))')
    const web = body(await swift('AppModel.swift'), 'private func openWeb(')
    expect(web).toContain(
      'guard let route = found, card == nil || (route.kind == "card" && route.id == card) else {',
    )
  })
})
