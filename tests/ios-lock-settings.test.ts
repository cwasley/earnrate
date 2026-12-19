import { execFile, spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { SCREENS } from '../scripts/ios-sim.ts'
import { ROOT } from './helpers.ts'

const SWIFT = path.join(ROOT, 'ios/earnrate/earnrate')
const swift = (file: string) => readFile(path.join(SWIFT, file), 'utf8')

const declaration = (source: string, head: string) => {
  const start = source.indexOf(head)
  if (start < 0) throw new Error(`${head} not found`)
  let depth = 0
  for (let i = source.indexOf('{', start); i < source.length; i++) {
    if (source[i] === '{') depth++
    else if (source[i] === '}' && --depth === 0)
      return source.slice(start, i + 1)
  }
  throw new Error(`${head} has no end`)
}

const copy = async () => {
  const words = declaration(
    await swift('ShoppingSession.swift'),
    'enum ShoppingCopy',
  )
  const read = (name: string) => {
    const found = new RegExp(`static let ${name} = "([^"]*)"`).exec(words)
    if (found?.[1] === undefined) throw new Error(`${name} not found`)
    return found[1]
  }
  return read
}

describe('Lock Screen stays out of Release until its gates pass', () => {
  test('only a Debug build offers the choice', async () => {
    const preference = declaration(
      await swift('ShoppingSession.swift'),
      'struct NudgePreference',
    )
    expect(preference).toMatch(
      /#if DEBUG\s*static let offered = true\s*#else\s*static let offered = false\s*#endif/,
    )
  })

  test('every new control is behind the choice being offered', async () => {
    const views = await swift('NudgeViews.swift')
    const explainer = declaration(views, 'struct NudgeExplainer')
    expect(explainer).toMatch(
      /if NudgePreference\.offered \{\s*DeliveryChoice\(delivery: \$delivery\)/,
    )
    expect(explainer).toContain(
      'let lock = NudgePreference.offered && delivery == .lockScreen',
    )
    const section = declaration(views, 'struct StoreNudgesSection')
    expect(section).toContain(
      'NudgePreference.offered && StoreNudges.shared.delivery == .lockScreen',
    )
    expect(section).toMatch(/if offered \{\s*DeliveryChoice\(/)
    const here = await swift('Here.swift')
    expect(here).toContain(
      'NudgePreference.offered && StoreNudges.shared.on && StoreNudges.shared.delivery == .lockScreen',
    )
  })
})

describe('the choice is made before iOS asks for anything', () => {
  test('the first-use sheet saves the choice only by turning on', async () => {
    const explainer = declaration(
      await swift('NudgeViews.swift'),
      'struct NudgeExplainer',
    )
    expect(explainer).toContain(
      '@State private var delivery = StoreNudges.shared.delivery ?? .notification',
    )
    expect(explainer).toContain(
      'await StoreNudges.shared.turnOn(mode: mode, delivery: NudgePreference.offered ? delivery : nil)',
    )
    // Not now closes and changes nothing.
    expect(explainer).toMatch(
      /Button \{\s*dismiss\(\)\s*\} label: \{\s*Text\(explainer\.later\)/,
    )
  })

  test('Lock Screen says what a trip needs and who can see it', async () => {
    const explainer = declaration(
      await swift('NudgeViews.swift'),
      'struct NudgeExplainer',
    )
    const lock = explainer.slice(
      explainer.indexOf('if lock {'),
      explainer.indexOf('} else {', explainer.indexOf('if lock {')),
    )
    expect(lock).toContain('ShoppingCopy.lockHow')
    expect(lock).toContain('ShoppingCopy.lockVisible')
    expect(lock).toContain(
      'picked ? explainer.pickedPrivacy : explainer.privacy',
    )
    expect(lock).toContain('ShoppingCopy.lockNeeds')
  })

  test('Settings switches delivery through the one owner', async () => {
    const section = declaration(
      await swift('NudgeViews.swift'),
      'struct StoreNudgesSection',
    )
    expect(section).toMatch(
      /DeliveryChoice\(delivery: Binding\(get: \{ nudges\.delivery \?\? \.notification \}, set: \{ next in\s*Task \{ await nudges\.setDelivery\(next\) \}/,
    )
    // Lock Screen needs no notifications: its blockers are location and
    // Live Activities, shown by the trip's controls.
    expect(section).toContain(
      'nudges.access != .always || (lock ? nudges.activitiesOff : nudges.notificationsDenied)',
    )
    expect(section).toMatch(
      /if lock \{\s*TripControls\(text: text, place: \.settings\)\s*\} else if nudges\.access == \.unasked \{/,
    )
  })

  test('with Lock Screen, Settings says what it watches only during a trip', async () => {
    const section = declaration(
      await swift('NudgeViews.swift'),
      'struct StoreNudgesSection',
    )
    expect(section).toContain('let watching = !lock || trip')
    expect(section).toContain(
      'if auto, !blocked, watching, let targets = nudges.targets {',
    )
    expect(section).toContain(
      'if auto, !blocked, watching, let targets = nudges.targets, !targets.empty {',
    )
    expect(section).not.toMatch(/if auto, !blocked, let targets/)
  })

  test('the accessibility sizes get rows with a check, not cut segments', async () => {
    const choice = declaration(
      await swift('NudgeViews.swift'),
      'struct DeliveryChoice',
    )
    expect(choice).toMatch(
      /if size\.isAccessibilitySize \{\s*VStack[^]*option\(\.notification[^]*option\(\.lockScreen[^]*\} else \{[^]*\.pickerStyle\(\.segmented\)/,
    )
    expect(choice).toContain('.frame(minHeight: 44)')
    expect(choice).toContain(
      '.accessibilityAddTraits(delivery == value ? .isSelected : [])',
    )
  })
})

describe('the trip controls', () => {
  test('start and end go through StoreNudges, and a failed start offers Try again', async () => {
    const controls = declaration(
      await swift('NudgeViews.swift'),
      'struct TripControls',
    )
    expect(controls).toMatch(
      /Button\(ShoppingCopy\.end\) \{ nudges\.endTrip\(\) \}/,
    )
    expect(controls).toContain(
      'failed = StoreNudges.shared.startTrip() == .failed',
    )
    expect(controls).toMatch(
      /if didFail \{\s*Text\(ShoppingCopy\.notStarted\)[^]*Text\(didFail \? ShoppingCopy\.tryAgain : ShoppingCopy\.start\)/,
    )
    // The hour ends on screen without a timer in the session.
    expect(controls).toMatch(
      /\.task\(id: until\) \{[^]*ShoppingSession\.shared\.reconcile\(\)/,
    )
  })

  test('the panel and a trip start count the same stores', async () => {
    const nudges = await swift('StoreNudges.swift')
    const start = declaration(nudges, 'func startTrip()')
    expect(start).toContain(
      'let watchable = places.contains(where: \\.lockReady)',
    )
    const views = await swift('NudgeViews.swift')
    const current = declaration(views, 'static func current(')
    expect(current).toContain(
      'watchable: nudges.places.contains(where: \\.lockReady)',
    )
    expect(current).toContain(
      'unchecked: nudges.places.contains(where: \\.readdable)',
    )
    // Adding an unchecked store again checks its name and moves its circle
    // to where Apple Maps has the store now.
    const add = declaration(nudges, 'func add(_ spot: Spot')
    expect(add).toMatch(
      /if let next = place\.rechecked\(name: spot\.name, latitude: spot\.latitude, longitude: spot\.longitude, exact: exact\),[^]*recentered\.insert\(place\.id\)[^]*places\[i\] = next\s*ShoppingSession\.shared\.forget\(places: \[place\.id\]\)\s*changed\(\)/,
    )
    const circles = declaration(nudges, 'private func applyCircles(')
    expect(circles).toMatch(
      /let moved = recentered\s*recentered = \[\]\s*for id in await monitor\.identifiers where !ids\.contains\(id\) \|\| moved\.contains\(id\) \{\s*await monitor\.remove\(id\)/,
    )
    expect(circles.indexOf('let moved = recentered')).toBeGreaterThan(
      circles.indexOf('guard let monitor else { return }'),
    )
    const row = declaration(views, 'private struct StoreRow')
    expect(row).toContain(
      'let mark = WatchedPlace.mark(place, exact: row.exact, kind: row.kind, lock: lock)',
    )
    expect(row).toContain('let offered = watched || mark == .add')
    expect(row).toContain('} else if mark != .none {')
    const picker = declaration(views, 'struct AddStoresView')
    expect(picker).toContain(
      'let footer = grayed(stores, found) ? ShoppingCopy.grayed : near.footer',
    )
    expect(picker).not.toContain('Text(near.footer)')
    expect(declaration(picker, 'private func grayed(')).toMatch(
      /guard nudges\.delivery == \.lockScreen else \{ return false \}[\s\S]*mark == \.unavailable \|\| mark == \.none/,
    )
    expect(row).toContain('guard let spot, !watched, offered else { return }')
    expect(row).toMatch(/\.buttonStyle\(\.plain\)\s*\.disabled\(!offered\)/)
  })

  test('Settings keeps Add stores at the limit while a pick waits to be added again, and says what a trip sends', async () => {
    const section = declaration(
      await swift('NudgeViews.swift'),
      'struct StoreNudgesSection',
    )
    expect(section).toMatch(
      /if nudges\.picked\.count >= text\.max \{\s*Text\(text\.full\)[^}]*\}\s*(?:\/\/[^\n]*\n\s*)*if nudges\.picked\.count < text\.max \|\| \(lock && nudges\.picked\.contains\(where: \\\.readdable\)\) \{\s*NavigationLink \{\s*AddStoresView\(text: text\)/,
    )
    expect(section).toContain(
      'more: lock ? ShoppingCopy.addMaps : (auto ? text.autoFooter : text.footer)',
    )
  })

  test('with no cards or no store, Card for here offers the way to fix it', async () => {
    const controls = declaration(
      await swift('NudgeViews.swift'),
      'struct TripControls',
    )
    expect(controls).toMatch(
      /case \.needsCards:\s*Text\(ShoppingCopy\.needsCards\)[^]*if place == \.here \{\s*Button\(ShoppingCopy\.addCards\) \{ model\.addingCards = true \}/,
    )
    expect(controls).toMatch(
      /case \.needsStores\(let again\):\s*Text\(again \? ShoppingCopy\.readdStores : ShoppingCopy\.needsStores\)[^]*if place == \.here \{\s*NavigationLink\(ShoppingCopy\.addStores\) \{ AddStoresView\(text: text\) \}/,
    )
    expect(controls).toContain('ShoppingCopy.activitiesOff')
  })

  test('the disclosures show before a trip starts and during one', async () => {
    const footer = declaration(
      await swift('NudgeViews.swift'),
      'struct TripFooter',
    )
    expect(footer).toMatch(
      /if !running \{\s*Text\(place == \.settings \? ShoppingCopy\.lockDetail : ShoppingCopy\.between\)\s*\}\s*Text\(ShoppingCopy\.lockVisible\)\s*Text\(auto \? ShoppingCopy\.autoMaps : ShoppingCopy\.pickedMaps\)/,
    )
    const section = declaration(
      await swift('NudgeViews.swift'),
      'struct StoreNudgesSection',
    )
    expect(section).toContain(
      'TripFooter(place: .settings, running: trip, auto: auto)',
    )
    expect(section).toContain('let trip = TripPanel.current(model).onTrip')
    const views = await swift('NudgeViews.swift')
    expect(declaration(views, 'struct TripControls')).toMatch(
      /private var panel: TripPanel \{\s*TripPanel\.current\(model, failed: failed\)\s*\}/,
    )
    expect(declaration(views, 'static func current(_ model: AppModel')).toMatch(
      /#if DEBUG\s*current\(hasCards: model\.hasCards, failed: failed, detail: model\.screenshotDetail\)/,
    )
  })

  test('Card for here puts the trip first, while finding, empty or failed too', async () => {
    const here = await swift('Here.swift')
    const content = here.slice(
      here.indexOf('private func content(_ here: Here)'),
      here.indexOf('private func openSettings()'),
    )
    const trip = content.indexOf('TripControls(text: nudges, place: .here)')
    const states = content.indexOf('switch state {')
    expect(trip).toBeGreaterThan(0)
    expect(states).toBeGreaterThan(trip)
    const after = content.slice(states)
    for (const state of [
      'case .finding:',
      'case .denied:',
      'case .failed:',
      'case .rows(let rows, _) where rows.isEmpty:',
      'case .rows(let rows, let found):',
    ])
      expect(after).toContain(state)
    expect(content).toContain(
      'TripFooter(place: .here, running: TripPanel.current(model).onTrip, auto: StoreNudges.shared.mode == .auto)',
    )
  })

  test("the spike's Debug test sheet is gone", async () => {
    const here = await swift('Here.swift')
    for (const probe of [
      'Simulate arrival',
      'ShoppingControls',
      'showProbe',
      'Mark checkout',
      '"Test"',
    ])
      expect(here).not.toContain(probe)
  })
})

describe('the words', () => {
  test('are the reviewed ones, short and plain', async () => {
    const read = await copy()
    expect(read('title')).toBe('Store alerts')
    expect(read('watchStores')).toBe('Watch stores')
    expect(read('start')).toBe('Start shopping for 1 hour')
    expect(read('end')).toBe('End shopping')
    expect(read('lockVisible')).toBe(
      'Anyone who sees your Lock Screen or linked displays may see the store, card and rewards.',
    )
    expect(read('between')).toBe('No store alerts between trips.')
    for (const name of [
      'notificationDetail',
      'lockDetail',
      'lockHow',
      'autoMaps',
      'pickedMaps',
      'lockNeeds',
      'notStarted',
      'activitiesOff',
      'needsCards',
      'needsStores',
      'readdStores',
      'addMaps',
      'grayed',
    ]) {
      const line = read(name)
      expect(line.length).toBeLessThanOrEqual(140)
      expect(line).not.toMatch(/[-–—]|\b(seamless|effortless|simply)\b/i)
    }
    expect(read('autoMaps')).toContain('Apple Maps')
    expect(read('autoMaps')).toContain('earnrate never gets your location')
    expect(read('pickedMaps')).toContain('no searches in the background')
    expect(read('addMaps')).toBe(
      'Adding stores sends your location to Apple Maps.',
    )
    // Said in place of the picker's footer, so no longer than it.
    const engine = await readFile(
      path.join(ROOT, 'ios/engine/entry.ts'),
      'utf8',
    )
    const footer = /'(Your location goes only to Apple Maps[^']*)'/.exec(
      engine,
    )?.[1]
    expect(footer).toBeDefined()
    expect(read('grayed').length).toBeLessThanOrEqual(footer?.length ?? 0)
    expect(read('grayed')).toContain('Apple Maps')
    // The (i) under the picks says only what the trip's footer above doesn't.
    expect(read('addMaps').length).toBeLessThan(read('autoMaps').length)
    expect(read('addMaps').length).toBeLessThan(read('pickedMaps').length)
  })
})

describe('the screenshot sweep reaches the trip controls', () => {
  test('Settings and Card for here open with Lock Screen chosen', () => {
    const lock = SCREENS.filter((s) =>
      ['settings-lock', 'settings-lock-trip', 'here-lock-trip'].includes(
        s.name,
      ),
    )
    expect(lock.map((s) => s.open)).toEqual([
      'settings:lock',
      'settings:lock-trip',
      'here:lock-trip',
    ])
    for (const screen of lock)
      expect(screen.args).toEqual([
        '-storeNudgesOn',
        'NO',
        '-storeNudgesDelivery',
        'lock',
        '-storeNudgesLockOn',
        'YES',
      ])
  })

  test('Settings scrolls to Store alerts for them', async () => {
    const sheet = await swift('WalletSettingsSheet.swift')
    expect(sheet).toContain('detail == "icloud" || detail.hasPrefix("lock")')
    expect(sheet).toContain(
      'proxy.scrollTo(StoreNudgesSection.anchor, anchor: .top)',
    )
  })
})

const swiftc =
  process.platform === 'darwin' &&
  spawnSync('xcrun', ['--find', 'swiftc']).status === 0

const STUB = `import Foundation
import CoreLocation

enum StoreNudges {
    enum Access: Equatable { case unasked, always, whileUsing, denied }
}
`

const HARNESS = `import Foundation

let deadline = Date(timeIntervalSince1970: 1_800_000_000)

func panel(
    offered: Bool = true, on: Bool = true, delivery: StoreDelivery? = .lockScreen, deadline: Date? = nil,
    waiting: Bool = true, hasCards: Bool = true, picked: Bool = false, watchable: Bool = false,
    unchecked: Bool = false, access: StoreNudges.Access = .always, activitiesOff: Bool = false, failed: Bool = false
) -> TripPanel {
    TripPanel.of(
        offered: offered, on: on, delivery: delivery, deadline: deadline, waiting: waiting, hasCards: hasCards,
        picked: picked, watchable: watchable, unchecked: unchecked, access: access, activitiesOff: activitiesOff,
        failed: failed
    )
}

func place(exact: Bool?, muted: Bool = false, auto: Bool? = nil) -> WatchedPlace {
    WatchedPlace(
        id: "a", name: "Target", query: "Target", kind: nil, latitude: 0, longitude: 0, muted: muted, auto: auto,
        exact: exact
    )
}

func store(_ label: String, _ place: WatchedPlace) { print("\\(label) \\(place.lockReady) \\(place.unchecked)") }

func say(_ label: String, _ value: TripPanel?) { print("\\(label) \\(value.map { "\\($0)" } ?? "nil")") }

say("not offered", panel(offered: false))
say("off", panel(on: false))
say("notification", panel(delivery: .notification))
say("unknown", panel(delivery: nil))
say("ready", panel())
say("failed", panel(failed: true))
say("running", panel(deadline: deadline))
say("running shows a store", panel(deadline: deadline, waiting: false))
say("running without cards or access", panel(deadline: deadline, hasCards: false, access: .denied, activitiesOff: true))
say("off ends the controls", panel(on: false, deadline: deadline))
say("no cards", panel(hasCards: false, picked: true, access: .unasked, activitiesOff: true))
say("picked none", panel(picked: true, watchable: false, access: .denied))
say("picked some", panel(picked: true, watchable: true))
say("picked unchecked", panel(picked: true, watchable: false, unchecked: true))
say("picked unchecked and ready", panel(picked: true, watchable: true, unchecked: true))
store("store exact", place(exact: true))
store("store part", place(exact: false))
store("store unchecked", place(exact: nil))
store("store muted", place(exact: true, muted: true))
store("store muted unchecked", place(exact: nil, muted: true))
store("store automatic", place(exact: true, auto: true))
store("store automatic unchecked", place(exact: nil, auto: true))
let kindUnchecked = WatchedPlace(id: "k", name: "Gas station", query: "Gas station", kind: "gas", latitude: 0, longitude: 0, muted: false, exact: nil)
print("readdable \\(place(exact: nil).readdable) \\(kindUnchecked.readdable) \\(place(exact: false).readdable)")
func moved(_ label: String, _ place: WatchedPlace, exact: Bool?) {
    let next = place.rechecked(name: "Target Downtown", latitude: 1, longitude: 2, exact: exact)
    print("\\(label) \\(next.map { "\\($0.id) \\($0.name) \\($0.latitude),\\($0.longitude) \\($0.exact.map(String.init) ?? "nil") \\($0.muted) \\($0.lockReady)" } ?? "nil")")
}
moved("recheck unchecked", place(exact: nil), exact: true)
moved("recheck unchecked part", place(exact: nil), exact: false)
moved("recheck part now exact", place(exact: false), exact: true)
moved("recheck same", place(exact: true), exact: true)
moved("recheck no answer", place(exact: nil), exact: nil)
moved("recheck muted", place(exact: nil, muted: true), exact: true)
moved("recheck automatic", place(exact: nil, auto: true), exact: true)
func shown(_ label: String, _ place: WatchedPlace?) {
    print("\\(label) \\(WatchedPlace.added(place, lock: false)) \\(WatchedPlace.added(place, lock: true))")
}
func kindOnly() -> WatchedPlace {
    WatchedPlace(id: "k", name: "Gas station", query: "Gas station", kind: "gas", latitude: 0, longitude: 0, muted: false, exact: false)
}
shown("added exact", place(exact: true))
shown("added part", place(exact: false))
shown("added unchecked", place(exact: nil))
shown("added muted exact", place(exact: true, muted: true))
shown("added kind only", kindOnly())
shown("added none", nil)
func marked(_ label: String, _ place: WatchedPlace?, exact: Bool?, kind: String? = nil) {
    print("\\(label) \\(WatchedPlace.mark(place, exact: exact, kind: kind, lock: false)) \\(WatchedPlace.mark(place, exact: exact, kind: kind, lock: true))")
}
marked("mark new exact", nil, exact: true)
marked("mark new part", nil, exact: false)
marked("mark kind picked", kindOnly(), exact: false, kind: "gas")
marked("mark part picked, still a part", place(exact: false), exact: false)
marked("mark unchecked, now exact", place(exact: nil), exact: true)
marked("mark exact picked", place(exact: true), exact: true)
print("lockable \\(WatchedPlace.lockable(exact: true, kind: nil)) \\(WatchedPlace.lockable(exact: false, kind: nil)) \\(WatchedPlace.lockable(exact: nil, kind: nil)) \\(WatchedPlace.lockable(exact: true, kind: "gas"))")
say("automatic", panel(picked: false, watchable: false))
say("unasked", panel(access: .unasked, activitiesOff: true))
say("while using", panel(access: .whileUsing))
say("denied", panel(access: .denied))
say("activities off", panel(activitiesOff: true))
say("shot lock", TripPanel.screenshot("lock", now: deadline))
say("shot trip", TripPanel.screenshot("lock-trip", now: deadline.addingTimeInterval(-3600)))
say("shot other", TripPanel.screenshot("icloud"))
print("on trip \\(panel(deadline: deadline).onTrip) \\(TripPanel.screenshot("lock-trip")?.onTrip == true)")
print("between trips \\(panel().onTrip) \\(panel(picked: true).onTrip) \\(panel(on: false, deadline: deadline).onTrip)")
`

describe.skipIf(!swiftc)('what the trip controls show', () => {
  let dir = ''
  let lines: string[] = []

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'lock-settings-'))
    const session = await swift('ShoppingSession.swift')
    const views = await swift('NudgeViews.swift')
    const files: Record<string, string> = {
      'Stub.swift': STUB,
      'Delivery.swift': `import Foundation\n\n${declaration(session, 'enum StoreDelivery')}\n`,
      'Panel.swift': `import Foundation\n\n${declaration(views, 'enum TripPanel')}\n`,
      'Place.swift': `import Foundation\nimport CoreLocation\n\n${declaration(await swift('StoreNudges.swift'), 'struct WatchedPlace')}\n`,
      'main.swift': HARNESS,
    }
    for (const [name, text] of Object.entries(files))
      await writeFile(path.join(dir, name), text)
    const run = promisify(execFile)
    await run(
      'xcrun',
      [
        'swiftc',
        '-swift-version',
        '5',
        '-D',
        'DEBUG',
        '-o',
        path.join(dir, 'panel'),
        ...Object.keys(files).map((name) => path.join(dir, name)),
      ],
      { timeout: 180_000 },
    )
    lines = (await run(path.join(dir, 'panel'))).stdout.trim().split('\n')
  }, 200_000)

  afterAll(async () => {
    if (dir !== '') await rm(dir, { recursive: true, force: true })
  })

  const said = (label: string) => {
    const found = lines.find((l) => l.startsWith(`${label} `))
    if (found === undefined) throw new Error(`${label} not printed`)
    return found.slice(label.length + 1)
  }

  test('nothing unless Lock Screen is offered, chosen and on', () => {
    expect(said('not offered')).toBe('hidden')
    expect(said('off')).toBe('hidden')
    expect(said('notification')).toBe('hidden')
    expect(said('unknown')).toBe('hidden')
    expect(said('off ends the controls')).toBe('hidden')
  })

  test('a running trip can always be ended', () => {
    expect(said('running')).toBe(
      'running(until: 2027-01-15 08:00:00 +0000, waiting: true)',
    )
    expect(said('running shows a store')).toBe(
      'running(until: 2027-01-15 08:00:00 +0000, waiting: false)',
    )
    expect(said('running without cards or access')).toBe(
      'running(until: 2027-01-15 08:00:00 +0000, waiting: true)',
    )
  })

  test('cards first, then a store to watch, then access, then Live Activities', () => {
    expect(said('no cards')).toBe('needsCards')
    expect(said('picked none')).toBe('needsStores(again: false)')
    expect(said('picked some')).toBe('ready(failed: false)')
    expect(said('automatic')).toBe('ready(failed: false)')
    expect(said('unasked')).toBe('askLocation')
    expect(said('while using')).toBe('needsAlways')
    expect(said('denied')).toBe('needsAlways')
    expect(said('activities off')).toBe('needsActivities')
  })

  test('only a picked store named exactly lets a trip start; one picked before names were checked asks to be added again', () => {
    expect(said('store exact')).toBe('true false')
    expect(said('store part')).toBe('false false')
    expect(said('store unchecked')).toBe('false true')
    expect(said('store muted')).toBe('false false')
    expect(said('store muted unchecked')).toBe('false false')
    expect(said('store automatic')).toBe('false false')
    expect(said('store automatic unchecked')).toBe('false false')
    expect(said('picked unchecked')).toBe('needsStores(again: true)')
    expect(said('picked unchecked and ready')).toBe('ready(failed: false)')
  })

  test('a kind picked before names were checked never waits to be added again', () => {
    expect(said('readdable')).toBe('true false false')
  })

  test('a picked store added again takes the store’s name, place and check as Apple Maps has them now', () => {
    expect(said('recheck unchecked')).toBe(
      'a Target Downtown 1.0,2.0 true false true',
    )
    expect(said('recheck unchecked part')).toBe(
      'a Target Downtown 1.0,2.0 false false false',
    )
    expect(said('recheck part now exact')).toBe(
      'a Target Downtown 1.0,2.0 true false true',
    )
    expect(said('recheck same')).toBe('nil')
    expect(said('recheck no answer')).toBe('nil')
    expect(said('recheck muted')).toBe(
      'a Target Downtown 1.0,2.0 true true false',
    )
    expect(said('recheck automatic')).toBe('nil')
  })

  test('with Lock Screen, the picker shows as added only a store it can show', () => {
    expect(said('added exact')).toBe('true true')
    expect(said('added part')).toBe('true false')
    expect(said('added unchecked')).toBe('true false')
    expect(said('added muted exact')).toBe('true true')
    expect(said('added kind only')).toBe('true false')
    expect(said('added none')).toBe('false false')
    expect(said('lockable')).toBe('true false false false')
  })

  test('with Lock Screen, a watched place it can’t show has no mark, and a store it can’t take a gray plus', () => {
    expect(said('mark new exact')).toBe('add add')
    expect(said('mark new part')).toBe('add unavailable')
    expect(said('mark kind picked')).toBe('added none')
    expect(said('mark part picked, still a part')).toBe('added none')
    expect(said('mark unchecked, now exact')).toBe('added add')
    expect(said('mark exact picked')).toBe('added added')
  })

  test('a start that failed stays on Lock Screen with Try again', () => {
    expect(said('ready')).toBe('ready(failed: false)')
    expect(said('failed')).toBe('ready(failed: true)')
  })

  test('a trip is on only while the controls show it running, a screenshot trip included', () => {
    expect(said('on trip')).toBe('true true')
    expect(said('between trips')).toBe('false false false')
  })

  test('the screenshot states', () => {
    expect(said('shot lock')).toBe('ready(failed: false)')
    expect(said('shot trip')).toBe(
      'running(until: 2027-01-15 08:00:00 +0000, waiting: true)',
    )
    expect(said('shot other')).toBe('nil')
  })
})
