import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { beforeAll, describe, expect, test } from 'vitest'
import { loadApplePoi, loadCatalog, loadPlaceWords } from '../src/data/load.ts'
import {
  arrival,
  notice,
  nudgeStop,
  useApplePoi,
  useCatalog,
  usePlaceWords,
  type NoticeLog,
} from '../ios/engine/entry.ts'
import { ROOT } from './helpers.ts'

const SWIFT = path.join(ROOT, 'ios/earnrate/earnrate')
const swift = (file: string) => readFile(path.join(SWIFT, file), 'utf8')

beforeAll(async () => {
  const catalog = await loadCatalog()
  useCatalog(catalog)
  useApplePoi(await loadApplePoi(undefined, catalog))
  usePlaceWords(await loadPlaceWords(undefined, catalog))
})

describe('a notification the daily limit drops leaves no trace', () => {
  const day = '2026-12-08'
  const full = (): NoticeLog => {
    let log: NoticeLog | undefined
    for (let i = 0; i < 4; i++)
      log = notice({ log, today: day, kind: 'nudge' }).log
    return log as NoticeLog
  }

  test('a dropped nudge or note leaves the notice log as it was', () => {
    const log = full()
    for (const kind of ['nudge', 'note'] as const) {
      const dropped = notice({ log, today: day, kind })
      expect(dropped.send).toBe('drop')
      expect(dropped.log).toEqual(log)
    }
  })

  test('a store whose nudge was dropped nudges at the next arrival', () => {
    const now = Date.UTC(2026, 11, 8, 18)
    const wallet = { cards: [{ id: 'amex-gold' }, { id: 'citi-double-cash' }] }
    const places = [
      {
        id: 'wf',
        query: 'Whole Foods Market',
        nudge: arrival({
          query: 'Whole Foods Market',
          kind: null,
          wallet,
          today: day,
        }),
      },
    ]
    const shown = nudgeStop({ places, now, day })
    expect(shown.show).toBe(true)
    // Dropped by the limit, the app keeps the log from before this stop.
    const hourLater = now + 60 * 60 * 1000
    const kept = nudgeStop({ places, now: hourLater, day, log: null })
    expect(kept.show).toBe(true)
    // Had it been saved, the store would have stayed quiet.
    const saved = nudgeStop({ places, now: hourLater, day, log: shown.log })
    expect(saved.quiet).toBe('recent')
  })

  test('the app saves a store nudge log only once the limit lets it post', async () => {
    const source = await swift('StoreNudges.swift')
    const decide = source.slice(source.indexOf('private func decide('))
    const ask = decide.indexOf(
      'await Notices.ask(.nudge, still: still, submit: {',
    )
    expect(ask).toBeGreaterThan(0)
    const submit = decide.slice(ask, decide.indexOf('\n        })', ask))
    expect(submit).toMatch(
      /guard await self\.post\([^)]*\) else \{ return false \}\s*keepLog\(\)\s*return true/,
    )
    expect(decide.slice(0, ask).match(/keepLog\(\)/g)).toHaveLength(1)
    expect(decide.slice(0, ask)).toMatch(/else \{\s*keepLog\(\)\s*return/)
    expect(decide.slice(0, ask)).not.toMatch(/await post\(/)
  })

  test('a store nudge canceled while the limit decides is never counted or posted', async () => {
    const notices = await swift('Notices.swift')
    const ask = notices.slice(
      notices.indexOf('static func ask('),
      notices.indexOf('static func book('),
    )
    expect(ask).toMatch(/if let still, !still\(\) \{ return \.drop \}/)
    expect(ask).toMatch(
      /let send = await settle\(decision\(data\), still: still, submit: submit\)\s*settled = send\s*return send != \.drop/,
    )
    expect(ask).toMatch(/call\("notice", fields, engine: engine, use: use\)/)
    const settle = notices.slice(
      notices.indexOf('static func settle('),
      notices.indexOf('static func book('),
    )
    expect(settle).toMatch(
      /if let still, !still\(\) \{ return \.drop \}\s*guard send == \.now, let submit else \{ return send \}\s*return await submit\(\) \? \.now : \.drop/,
    )
    const call = notices.slice(notices.indexOf('private static func call('))
    expect(call.indexOf('!(await use(data))')).toBeLessThan(
      call.indexOf('defaults.set('),
    )
  })

  test('the app marks a store noted only once its better-card note posts', async () => {
    const source = await swift('ApplePayLog.swift')
    const note = source.slice(source.indexOf('private func noteBetter('))
    const body = note.slice(0, note.indexOf('\n    }\n'))
    expect(body).toMatch(
      /guard await post\([^)]*quiet: true\) else \{ return \}\s*saved\.noted\[key\] = \.now/,
    )
  })
})

describe('a store nudge for a card whose bonus categories are picked', () => {
  const today = '2026-12-08'
  const nudge = (query: string, picks: Record<string, string[]>) =>
    arrival({
      query,
      kind: null,
      wallet: {
        cards: [
          { id: 'usbank-cash-plus', chosen: { period: '2026-Q4', picks } },
          { id: 'citi-double-cash' },
        ],
      },
      today,
    })?.body

  test('names the pick that covers the store', () => {
    const picks = {
      'five-percent': ['department-stores', 'select-clothing-stores'],
      'two-percent': ['grocery-stores'],
    }
    expect(nudge("Macy's", picks)).toBe(
      'Use Cash+: 5% back on department stores, one of your 2 picks this quarter.',
    )
    expect(nudge('Old Navy', picks)).toBe(
      'Use Cash+: 5% back on select clothing stores, one of your 2 picks this quarter.',
    )
    expect(
      nudge('Uber', {
        'five-percent': ['electronics-stores', 'ground-transportation'],
      }),
    ).toBe(
      'Use Cash+: 5% back on ground transportation, one of your 2 picks this quarter.',
    )
  })
})

describe('where a notification tap lands', () => {
  test('an offer watch opens the card page at its welcome offer', async () => {
    const tap = await swift('Reminders.swift')
    expect(tap).toContain('AppModel.shared.go(.offer(offer))')
    const page = await swift('CardPageView.swift')
    expect(page).toMatch(
      /SectionTitle\("Public welcome offer"\)\s*\.id\(Self\.offerAnchor\)/,
    )
    expect(page).toMatch(
      /SectionTitle\("Offer history"\)\s*\.id\(Self\.offerAnchor\)/,
    )
  })

  test('a digest scrolls My wallet to the To do heading, not its first row', async () => {
    const wallet = await swift('WalletTab.swift')
    expect(wallet).toMatch(/Text\(home\.todoTitle\)[^}]*\.id\(Self\.todoId\)/)
    expect(wallet).not.toContain('Self.todoId : item.id')
    const scroll = /proxy\.scrollTo\(Self\.todoId, anchor: ([^)]*\))/.exec(
      wallet,
    )
    expect(scroll?.[1]).not.toBe('.top)')
  })

  test('the card page scrolls to the welcome offer or the fee section again once the sections above have loaded, its heading a quarter of the way down', async () => {
    const page = await swift('CardPageView.swift')
    expect(page).toMatch(
      /for pause in \[350, 1500\] \{\s*try\? await Task\.sleep\(for: \.milliseconds\(pause\)\)\s*withAnimation \{ proxy\.scrollTo\(anchor, anchor: Self\.headingAt\) \}/,
    )
    expect(page).toContain(
      'private static let headingAt = UnitPoint(x: 0.5, y: 0.25)',
    )
  })
})

describe('the Notify me switches', () => {
  test('all show off while notifications are off, keeping the choices', async () => {
    const sheet = await swift('WalletSettingsSheet.swift')
    const getters = [
      ...sheet.matchAll(
        /SwiftUI\.Toggle\(isOn: Binding\(get: \{ ([^}]*) \}, set: \{ on in\s*Task \{ await model\.(set\w+)\(on\) \}/g,
      ),
    ].map((m) => [m[1], m[2]])
    expect(getters).toEqual([
      ['model.remindersOn && model.notificationsAllowed', 'setReminders'],
      ['model.cardChangesOn && model.notificationsAllowed', 'setCardChanges'],
      [
        'model.announcementsOn && model.notificationsAllowed',
        'setAnnouncements',
      ],
    ])
    const changes = await swift('CardChanges.swift')
    expect(changes).toMatch(/forKey: onKey\) as\? Bool \?\? true/)
  })

  test('card changes stay on by default, and other switches never write them', async () => {
    const reminders = await swift('Reminders.swift')
    const allow = reminders.slice(
      reminders.indexOf('static func allow() async -> Bool'),
      reminders.indexOf('\n    }\n', reminders.indexOf('static func allow()')),
    )
    expect(allow).toContain('case .notDetermined:')
    expect(allow).not.toContain('CardChanges')
    const changes = await swift('CardChanges.swift')
    expect(changes).toMatch(/forKey: onKey\) as\? Bool \?\? true/)
    expect(
      changes.match(/UserDefaults\.standard\.set\([^)]*forKey: onKey/g),
    ).toHaveLength(1)
    const model = await swift('AppModel.swift')
    const fn = (start: string) => {
      const from = model.indexOf(start)
      expect(from).toBeGreaterThan(-1)
      return model.slice(from, model.indexOf('\n    }\n', from))
    }
    const setCardChanges = fn('func setCardChanges(')
    expect(setCardChanges.indexOf('CardChanges.setOn(on)')).toBeLessThan(
      setCardChanges.indexOf('ReminderSchedule.allow()'),
    )
    expect(fn('private func noteNotifications(')).toContain(
      'cardChangesOn = CardChanges.on',
    )
    expect(fn('func checkNotifications(')).toContain(
      'cardChangesOn = CardChanges.on',
    )
    expect(fn('func setReminders(')).toContain(
      'if await switchReminders(on) { await scheduleReminders() }',
    )
    for (const start of [
      'private func switchReminders(',
      'func setAnnouncements(',
      'func watchOffer(',
    ]) {
      const body = fn(start)
      expect(body).toContain('ReminderSchedule.allow()')
      expect(body).toContain('noteNotifications(')
      expect(body).not.toContain('CardChanges.setOn')
    }
  })

  test('with notifications off, a kept choice survives: the switches show off and cannot be tapped', async () => {
    const sheet = await swift('WalletSettingsSheet.swift')
    for (const [kept, set] of [
      ['remindersOn', 'setReminders'],
      ['cardChangesOn', 'setCardChanges'],
      ['announcementsOn', 'setAnnouncements'],
    ] as const)
      expect(sheet).toMatch(
        new RegExp(
          `SwiftUI\\.Toggle\\(isOn: Binding\\(get: \\{ model\\.${kept} && model\\.notificationsAllowed \\}, set: \\{ on in\\s*Task \\{ await model\\.${set}\\(on\\) \\}\\s*\\}\\)\\) \\{[^}]*\\}\\s*\\.disabled\\(model\\.notificationsDenied\\)`,
        ),
      )
    const model = await swift('AppModel.swift')
    const check = model.slice(
      model.indexOf('func checkNotifications('),
      model.indexOf('\n    }\n', model.indexOf('func checkNotifications(')),
    )
    expect(check).not.toMatch(/setOn|remindersKey|UserDefaults/)
  })

  test('the notifications-off line shows once, under the three switches', async () => {
    const sheet = await swift('WalletSettingsSheet.swift')
    expect(sheet.match(/Text\(settings\.reminders\.denied\)/g)).toHaveLength(1)
    expect(
      sheet.match(/Button\(settings\.reminders\.openSettings\)/g),
    ).toHaveLength(1)
    const group = sheet.slice(
      sheet.indexOf('settings.announcements.label'),
      sheet.indexOf('settings.notify.title'),
    )
    expect(group).toMatch(
      /if model\.notificationsDenied \{\s*Text\(settings\.reminders\.denied\)/,
    )
  })

  test('the sheet reads whether notifications are allowed before drawing the switches, and again on coming back to the app', async () => {
    const sheet = await swift('WalletSettingsSheet.swift')
    expect(sheet).toMatch(
      /\.task\(id: "\\\(model\.revision\)\|\\\(attempt\)"\) \{\s*await model\.checkNotifications\(\)\s*do \{\s*settings = try await model\.walletSettings\(\)/,
    )
    expect(sheet).toMatch(
      /\.onChange\(of: scenePhase\) \{ _, phase in\s*guard phase == \.active else \{ return \}\s*Task \{\s*await model\.checkNotifications\(\)\s*await StoreNudges\.shared\.refreshAccess\(\)\s*\}/,
    )
  })
})

test('a card page drops a result worked out for an older wallet', async () => {
  const page = await swift('CardPageView.swift')
  for (const call of ['model.cardPage(id)', 'model.feeCheck(id)']) {
    const after = page.slice(page.indexOf(call))
    expect(after.slice(0, 120), call).toMatch(
      /\n\s*guard revision == model\.revision else \{ return \}/,
    )
  }
})
