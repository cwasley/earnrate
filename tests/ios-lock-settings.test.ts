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

test('Settings and Card for here gate shopping on the remote switch', async () => {
  const views = await swift('NudgeViews.swift')
  const settings = declaration(views, 'struct StoreNudgesSection')
  const here = declaration(await swift('Here.swift'), 'private func content(')
  expect(settings).toMatch(
    /if PreviewFeatures\.on\(\.lockScreen\) \{\s*ShoppingSection\(text: text, inSettings: true\)/,
  )
  expect(here).toMatch(/List \{\s*ShoppingSection\(text: nudges\)/)
  expect(views).not.toContain('DeliveryChoice')
  expect(views).not.toContain('notificationDetail')
  expect(declaration(views, 'struct ShoppingSection')).toContain(
    'ShoppingCopy.lockVisible',
  )
})

test('store selection stays available with banners off', async () => {
  const settings = declaration(
    await swift('NudgeViews.swift'),
    'struct StoreNudgesSection',
  )
  expect(settings).toContain('Picker(text.modes.title')
  expect(settings.indexOf('Picker(text.modes.title')).toBeLessThan(
    settings.indexOf('if nudges.on {'),
  )
})

test('shopping privacy follows the store selection mode below the Lock Screen footer', async () => {
  const section = declaration(
    await swift('NudgeViews.swift'),
    'struct ShoppingSection',
  )
  expect(section).toContain('let picked = StoreNudges.shared.mode == .picked')
  expect(section).toMatch(
    /ShoppingCopy\.lockVisible[\s\S]*Text\(picked \? text\.explainer\.pickedPrivacy : text\.explainer\.privacy\)/,
  )
})

test('the wallet Store alerts offer keeps its filled square', async () => {
  const offer = declaration(
    await swift('NotificationOffers.swift'),
    'struct NotificationOfferRow',
  )
  expect(offer).toContain(': "bell.badge.fill")')
  expect(offer).toContain('.frame(width: 40, height: 40)')
  expect(offer).toContain(
    '.background(Color("AccentColor"), in: RoundedRectangle(',
  )
})

test('the store watch button uses a bell label inside its capsule', async () => {
  const button = declaration(
    await swift('NudgeViews.swift'),
    'struct NudgeButton',
  )
  expect(button).toContain('Label(text.watch, systemImage: "bell.badge")')
})

test('the Store alerts sheet explains the permissions and starts setup', async () => {
  const explainer = declaration(
    await swift('NudgeViews.swift'),
    'struct NudgeExplainer',
  )
  expect(explainer).toContain('Image(systemName: "bell.badge.fill")')
  expect(explainer).toContain('.frame(width: 92, height: 92)')
  expect(explainer).toContain('.background(Color("AccentColor"), in: Circle())')
  expect(explainer).toContain(
    'await nudges.turnOn(mode: mode, recovering: recovering)',
  )
  const copy = declaration(
    await swift('ShoppingSession.swift'),
    'enum ShoppingCopy',
  )
  expect(explainer).toContain('Text(ShoppingCopy.alertBenefit)')
  expect(explainer).toContain('point(ShoppingCopy.alertPermissions,')
  expect(explainer).toContain('point(ShoppingCopy.alertPrivacy,')
  expect(copy).toContain('Uses notifications and Always location.')
  expect(copy).toContain('Location goes only to Apple Maps.')
  expect(explainer).not.toContain('ShoppingCopy.lockVisible')
})

test('setup shows pending and recovery and rechecks on return from Settings', async () => {
  const views = await swift('NudgeViews.swift')
  const status = declaration(views, 'struct NudgeSetupStatus')
  expect(status).toMatch(
    /if nudges.setupPending[\s\S]*ProgressView\(ShoppingCopy.settingUpAlerts\)[\s\S]*else if let issue = nudges.setupIssue/,
  )
  const copy = declaration(
    await swift('ShoppingSession.swift'),
    'enum ShoppingCopy',
  )
  expect(copy).toContain('Setting up Store alerts…')
  expect(copy).toContain('case .always: "Store alerts need Always location."')
  expect(status).toContain('ShoppingCopy.setupMessage(issue)')
  expect(status).toContain('UIApplication.openSettingsURLString')
  expect(status).toMatch(
    /onChange\(of: scenePhase\)[\s\S]*guard phase == \.active else[\s\S]*if openingSettings[\s\S]*retry\(\)/,
  )
  expect(status).toMatch(
    /onChange\(of: nudges.access\)[\s\S]*guard access == \.always, let issue = nudges.setupIssue, issue != \.notifications else[\s\S]*retry\(\)/,
  )
})

test('both empty Shopping states explain the Lock Screen benefit before Add my cards', async () => {
  const views = await swift('NudgeViews.swift')
  const controls = declaration(views, 'struct ShoppingControls')
  expect(controls).toMatch(
    /case \.needsCards:\s*Text\(ShoppingCopy.emptyBenefit\)\s*\.foregroundStyle\(Color\.inkSecondary\)\s*Button\(ShoppingCopy\.addCards\) \{\s*if inSettings \{ model.showingSettings = false \}/,
  )
  expect(await swift('ShoppingSession.swift')).toContain(
    'See your best card on the Lock Screen.',
  )
})

test('the Start shopping tap requests location directly', async () => {
  const nudges = declaration(
    await swift('StoreNudges.swift'),
    'func startTrip(',
  )
  expect(nudges).toMatch(
    /if firstAsk \|\| access == \.whileUsing \{ await askLocation\(\) \}/,
  )
  expect(nudges.indexOf('await askLocation()')).toBeLessThan(
    nudges.indexOf('ShoppingSession.shared.start('),
  )
  const controls = declaration(
    await swift('NudgeViews.swift'),
    'struct ShoppingControls',
  )
  expect(controls).toContain('await nudges.startTrip(length: selected)')
  expect(controls).toContain('ShoppingCopy.addCards')
  expect(controls).toContain('ShoppingCopy.activitiesOff')
})

test('shopping stacks at larger sizes and keeps separate button styles in the list row', async () => {
  const controls = declaration(
    await swift('NudgeViews.swift'),
    'struct ShoppingControls',
  )
  expect(controls).toMatch(/size >= \.xLarge\s*\? AnyLayout\(VStackLayout/)
  expect(controls).not.toMatch(/Feature(Badge|ActionStyle)/)
  expect(controls).toMatch(
    /ShoppingCopy\.start[\s\S]*\.buttonStyle\(AccentButtonStyle\(\)\)\s*Menu \{[\s\S]*\.buttonStyle\(PlateButtonStyle\(\)\)/,
  )
})

test('while shopping, the lines share one edge beside the lock and the divider starts with End shopping', async () => {
  const controls = declaration(
    await swift('NudgeViews.swift'),
    'struct ShoppingControls',
  )
  const running = controls.slice(
    controls.indexOf('case .running('),
    controls.indexOf('Button(ShoppingCopy.end)'),
  )
  expect(running).toMatch(
    /Label \{\s*VStack\(alignment: \.leading, spacing: 2\) \{\s*Text\(ShoppingCopy\.until\(until\)\)[\s\S]*Text\(ShoppingCopy\.waiting\)[\s\S]*\} icon: \{\s*Image\(systemName: "lock"\)/,
  )
  expect(running).toContain(
    '.alignmentGuide(.listRowSeparatorLeading) { $0[.leading] }',
  )
})

test('reduced accuracy blocks starting and is checked again on return', async () => {
  const nudges = await swift('StoreNudges.swift')
  expect(declaration(nudges, 'static func access(')).toContain(
    'manager.accuracyAuthorization == .reducedAccuracy',
  )
  for (const method of ['func startTrip(', 'func refreshAccess()'])
    expect(declaration(nudges, method)).toContain(
      'access = Self.access(CLLocationManager())',
    )
  expect(declaration(nudges, 'static func blocker(')).toContain(
    'if access == .reduced { return .needsPrecise }',
  )
  const views = await swift('NudgeViews.swift')
  expect(declaration(views, 'struct ShoppingControls')).toMatch(
    /case \.needsPrecise:\s*PreciseLocationProblem\(/,
  )
  expect(await swift('ShoppingSession.swift')).toContain(
    'Turn on Precise Location to find stores.',
  )
})

test('the Precise Location problem keeps the notifications warning below it', async () => {
  const views = await swift('NudgeViews.swift')
  const settings = declaration(views, 'struct StoreNudgesSection')
  const shopping = declaration(views, 'struct ShoppingControls')
  expect(settings).toMatch(
    /if nudges\.access == \.reduced[\s\S]*PreciseLocationProblem/,
  )
  expect(shopping).toContain(
    'showNotifications: inSettings && nudges.on && nudges.notificationsDenied',
  )
  const precise = declaration(views, 'struct PreciseLocationProblem')
  expect(precise).toMatch(
    /Text\(ShoppingCopy\.precise\)[\s\S]*if showNotifications \{\s*Text\(text\.denied\.notificationsOff\)/,
  )
})

test('the Precise Location button leads both lines when it wraps', async () => {
  const views = await swift('NudgeViews.swift')
  const precise = declaration(views, 'struct PreciseLocationProblem')
  expect(precise).toMatch(
    /label: \{\s*Text\(text\.denied\.open\)\s*\.multilineTextAlignment\(\.leading\)/,
  )
  expect(precise).toContain('.buttonStyle(.plain)')
})

test('the screenshot sweep reaches both states of Store alerts and a running hour', () => {
  expect(
    SCREENS.filter((s) => s.name.startsWith('settings-store-alerts')).map(
      (s) => s.open,
    ),
  ).toEqual([
    'settings:store-alerts-off',
    'settings:store-alerts-on',
    'settings:store-alerts-active',
  ])
  expect(SCREENS.find((s) => s.name === 'store-alerts-intro')?.open).toBe(
    'wallet:nudge-intro',
  )
  expect(SCREENS.find((s) => s.name === 'here-shopping')?.open).toBe(
    'here:store-alerts-active',
  )
})

const swiftc =
  process.platform === 'darwin' &&
  spawnSync('xcrun', ['--find', 'swiftc']).status === 0

const HARNESS = `import Foundation
let defaults = UserDefaults(suiteName: "earnrate.shopping-tests.\\(UUID())")!
let preference = NudgePreference(defaults: defaults)
for delivery in ["fresh", "notification", "lock"] {
    defaults.set(delivery != "fresh", forKey: "storeNudgesOn")
    defaults.set(delivery, forKey: "storeNudgesDelivery")
    defaults.set(delivery == "lock", forKey: "storeNudgesLockOn")
    preference.migrate()
    print("\\(delivery) \\(preference.on)")
}
preference.save(on: true)
preference.migrate()
print("enabled \\(preference.on)")

func panel(reduced: Bool = false, cards: Bool = true, picked: Bool = false, watchable: Bool = false, unchecked: Bool = false, activitiesOff: Bool = false) -> ShoppingPanel {
    ShoppingPanel.of(deadline: nil, waiting: true, hasCards: cards, picked: picked, watchable: watchable, unchecked: unchecked, activitiesOff: activitiesOff, reduced: reduced)
}
print(panel())
print(panel(cards: false))
print(panel(picked: true, watchable: true))
print(panel(picked: true, unchecked: true))
print(panel(activitiesOff: true))
print(panel(reduced: true))

let unchecked = WatchedPlace(id: "a", name: "Target", query: "Target", kind: nil, latitude: 0, longitude: 0, muted: false, exact: nil)
let rechecked = unchecked.rechecked(name: "Target Downtown", latitude: 1, longitude: 2, exact: true)!
print("rechecked \\(unchecked.readdable) \\(rechecked.id) \\(rechecked.latitude) \\(rechecked.lockReady)")
let kind = WatchedPlace(id: "b", name: "Gas", query: "Gas", kind: "gas", latitude: 0, longitude: 0, muted: false, exact: nil)
print("kind \\(kind.readdable) \\(kind.lockReady)")
`

describe.skipIf(!swiftc)('shopping preferences and controls', () => {
  let dir = ''
  let lines: string[] = []

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'shopping-settings-'))
    const session = await swift('ShoppingSession.swift')
    const views = await swift('NudgeViews.swift')
    const places = await swift('StoreNudges.swift')
    const panel = declaration(views, 'enum ShoppingPanel').replace(
      /^ {4}@MainActor[\s\S]*$/m,
      '}',
    )
    const files = {
      'Preference.swift': `import Foundation\n\n${declaration(session, 'struct NudgePreference')}`,
      'Panel.swift': `import Foundation\n\n${panel}`,
      'Place.swift': `import Foundation
import CoreLocation

${declaration(places, 'struct WatchedPlace')}`,
      'main.swift': HARNESS,
    }
    await Promise.all(
      Object.entries(files).map(([name, source]) =>
        writeFile(path.join(dir, name), source),
      ),
    )
    await promisify(execFile)(
      'xcrun',
      ['swiftc', ...Object.keys(files), '-o', 'harness'],
      { cwd: dir },
    )
    const { stdout } = await promisify(execFile)(path.join(dir, 'harness'))
    lines = stdout.trim().split('\n')
  }, 30_000)

  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true })
  })

  test('migration preserves banners and never enables them for Lock Screen', () => {
    expect(lines.slice(0, 4)).toEqual([
      'fresh false',
      'notification true',
      'lock false',
      'enabled true',
    ])
  })

  test('start shows with a usable wallet or explains the prerequisite', () => {
    expect(lines.slice(4, 10)).toEqual([
      'ready',
      'needsCards',
      'ready',
      'needsStores(again: true)',
      'needsActivities',
      'needsPrecise',
    ])
  })

  test('a rechecked store keeps its id and can start a shopping hour', () => {
    expect(lines.slice(10)).toEqual([
      'rechecked true a 1.0 true',
      'kind false false',
    ])
  })
})

test('enabled alerts with unasked location offer Ask through shared setup before Settings', async () => {
  const settings = declaration(
    await swift('NudgeViews.swift'),
    'struct StoreNudgesSection',
  )
  expect(settings).toMatch(
    /if nudges.on,[\s\S]*if nudges.access == \.unasked \{\s*Problem\(text: text.denied.unasked, button: text.denied.ask\) \{\s*settingUp = true\s*Task \{ await nudges.turnOn\(\) \}[\s\S]*else if let off = offText/,
  )
})

test('Alert me here rechecks notification permission on foreground', async () => {
  const root = declaration(await swift('EarnrateApp.swift'), 'struct RootView')
  expect(root).toMatch(
    /if scenePhase == \.active \{[^}]*await StoreNudges.shared.refreshNotifications\(\)/,
  )
  const nudges = await swift('StoreNudges.swift')
  expect(declaration(nudges, 'func refreshNotifications()')).toContain(
    'notificationsAllowed = await ReminderSchedule.storeAlertsAllowed()',
  )
  const button = declaration(
    await swift('NudgeViews.swift'),
    'struct NudgeButton',
  )
  expect(button).toMatch(/nudges.notificationsAllowed \{\s*add\(text\)/)
})
