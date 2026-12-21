import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const body = (source: string, start: string) => {
  const from = source.indexOf(start)
  expect(from).toBeGreaterThan(-1)
  return source.slice(from, source.indexOf('\n    }\n', from))
}

test('Store alerts stop on notification denial before asking for location', async () => {
  const source = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/StoreNudges.swift'),
    'utf8',
  )
  const turnOn = body(source, 'func turnOn(')
  expect(turnOn).toMatch(
    /guard await ReminderSchedule.allow\(\) else \{[\s\S]*setupIssue = \.notifications\s*return false\s*\}[\s\S]*await locationAsk.setup\(\)/,
  )
})

test('Store alerts prevent duplicate requests before the first suspension', async () => {
  const source = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/StoreNudges.swift'),
    'utf8',
  )
  const turnOn = body(source, 'func turnOn(')
  expect(turnOn).toMatch(
    /guard !setupPending else \{ return false \}\s*setupPending = true\s*defer \{ setupPending = false \}/,
  )
  expect(turnOn.indexOf('setupPending = true')).toBeLessThan(
    turnOn.indexOf('await'),
  )
})

test('Store alerts skip preauthorized prompts and enable only with both permissions', async () => {
  const source = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/StoreNudges.swift'),
    'utf8',
  )
  const setup = body(source, 'func setup() async')
  expect(setup).toMatch(
    /if manager.authorizationStatus == \.notDetermined[\s\S]*requestWhenInUseAuthorization\(\)[\s\S]*if manager.authorizationStatus == \.authorizedWhenInUse[\s\S]*requestAlwaysAuthorization\(\)/,
  )
  const turnOn = body(source, 'func turnOn(')
  expect(turnOn).toMatch(
    /guard await ReminderSchedule.storeAlertsAllowed\(\) else[\s\S]*guard access == \.always else[\s\S]*preference.save\(on: true\)/,
  )
})

test('the Store alerts location wait rechecks foreground and authorization with a timeout', async () => {
  const source = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/StoreNudges.swift'),
    'utf8',
  )
  const wait = body(source, 'func waitForSetupPrompt(')
  expect(wait).toContain('UIApplication.shared.applicationState == .active')
  expect(wait).toContain('manager.authorizationStatus != prior')
  expect(wait).toContain('await Task.sleep')
  expect(wait).toMatch(/while clock.now < deadline[\s\S]*return false/)
  expect(body(source, 'func turnOn(')).toContain('setupIssue = .permissions')
})

test('Start shopping asks While Using before Always and returns without waiting', async () => {
  const source = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/StoreNudges.swift'),
    'utf8',
  )
  expect(body(source, 'func askLocation()')).toContain(
    'await locationAsk.always()',
  )
  const always = body(source, 'func always() async')
  const whileUsing = always.indexOf('requestWhenInUseAuthorization()')
  const upgrade = always.indexOf('requestAlwaysAuthorization()')
  expect(whileUsing).toBeGreaterThan(-1)
  expect(upgrade).toBeGreaterThan(whileUsing)
  expect(always.slice(upgrade)).not.toMatch(/await|sleep/)
})

test('Start shopping asks for location without a notification prompt', async () => {
  const source = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/StoreNudges.swift'),
    'utf8',
  )
  const start = body(source, 'func startTrip(')
  expect(start.indexOf('await askLocation()')).toBeLessThan(
    start.indexOf('ShoppingSession.shared.start('),
  )
  expect(start).not.toMatch(/ReminderSchedule|turnOn\(/)
  expect(body(source, 'func askLocation()')).not.toMatch(
    /ReminderSchedule|turnOn\(/,
  )
  const session = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/ShoppingSession.swift'),
    'utf8',
  )
  expect(session).not.toMatch(/requestAuthorization|ReminderSchedule/)
})

test('a first shopping tap waits through the upgrade and foreground before starting', async () => {
  const source = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/StoreNudges.swift'),
    'utf8',
  )
  const start = body(source, 'func startTrip(')
  expect(start).toMatch(
    /let firstAsk = access == \.unasked[\s\S]*await askLocation\(\)[\s\S]*if firstAsk[\s\S]*await locationAsk\.waitForUpgrade\(\)\s*await refreshAccess\(\)[\s\S]*Self\.blocker/,
  )
  const wait = body(source, 'func waitForUpgrade()')
  expect(wait).toContain('manager.authorizationStatus != .authorizedWhenInUse')
  expect(wait).toContain('UIApplication.shared.applicationState == .active')
  expect(wait).toContain('await Task.sleep')
})

test('an Always request with no prompt stops waiting after three seconds', async () => {
  const source = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/StoreNudges.swift'),
    'utf8',
  )
  const wait = body(source, 'func waitForUpgrade()')
  expect(wait).toMatch(
    /for poll in 0\.\.<1200[\s\S]*if inactive \{[\s\S]*\} else if poll == 30 \{\s*return\s*\}[\s\S]*Task\.sleep\(for: \.milliseconds\(100\)\)/,
  )
})

test('with banners off and no shopping hour, nothing watches, looks or searches', async () => {
  const source = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/StoreNudges.swift'),
    'utf8',
  )
  expect(source).toContain(
    'var monitoring: Bool { on || ShoppingSession.shared.running }',
  )
  expect(source).toMatch(
    /private var lookingAllowed: Bool \{ monitoring && mode == \.auto/,
  )
  expect(source).toMatch(
    /let wanted = monitoring \? places\.filter \{ !\$0\.muted \} : \[\]/,
  )
  expect(body(source, 'func look(near')).toMatch(/guard accepting\(\),/)
  expect(body(source, 'func stopped(at')).toMatch(/guard accepting\(\),/)
  expect(body(source, 'private func arrived(_ event')).toMatch(
    /\.satisfied, accepting\(\),/,
  )
  expect(body(source, 'private func arrived(_ event')).toMatch(
    /if event\.state == \.unsatisfied \{\n\s+guard exited, accepting\(\) else \{ return \}/,
  )
  expect(body(source, 'private func left(')).toMatch(
    /async \{\n\s+pruneDepartures\(\)\n\s+guard accepting\(\) else \{ return \}/,
  )
  const decide = body(source, 'private func decide(')
  const recheck = decide.indexOf('epoch == begun, on,')
  expect(recheck).toBeGreaterThan(decide.indexOf('AppModel.shared.raw('))
  expect(
    decide.indexOf('Notices.ask(.nudge, still: still, submit:'),
  ).toBeGreaterThan(decide.lastIndexOf('epoch == begun'))
})

test('an arrival keeps the settings and trip it was received in', async () => {
  const source = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/StoreNudges.swift'),
    'utf8',
  )
  const stopped = body(source, 'func stopped(at')
  const begun = stopped.indexOf('let begun = epoch')
  expect(begun).toBeGreaterThan(-1)
  expect(begun).toBeLessThan(stopped.indexOf('await'))
  expect(stopped).toMatch(
    /guard time\.active, self\.epoch == begun else \{ return \}/,
  )
  expect(stopped).toMatch(
    /arrived\(at: near\.map \{ \(\$0, arrived\) \}, .*epoch: begun, time: time\)/,
  )

  const enter = body(source, 'private func enter(')
  expect(enter.indexOf('let begun = epoch')).toBeLessThan(
    enter.indexOf('Task {'),
  )
  expect(enter).toMatch(/gather\.take\(epoch: begun\)/)

  const live = body(source, 'private func live(')
  const kept = live.indexOf('let current = batch.filter')
  expect(kept).toBeGreaterThan(-1)
  expect(
    live.indexOf('session.arriving(current.map { ($0.place.id, $0.date) })'),
  ).toBeGreaterThan(kept)
  expect(enter).toMatch(/epoch: begun, time: time\)/)
})

test('visit looks bypass the shopping throttle', async () => {
  const source = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/StoreNudges.swift'),
    'utf8',
  )
  expect(body(source, 'private func look(near')).toContain(
    'if !stop, !now || shopping, let last = state.looked',
  )
})

test('circle changes are applied one at a time, the newest last', async () => {
  const source = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/StoreNudges.swift'),
    'utf8',
  )
  expect(body(source, 'private func sync() async')).toMatch(
    /^private func sync\(\) async \{\n\s+await syncing\.run \{ await self\.applyCircles\(\) \}$/,
  )
  expect(source.match(/applyCircles\(\)/g)).toHaveLength(2)
})

test('an automatic look checks the trip before each Maps search', async () => {
  const source = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/StoreNudges.swift'),
    'utf8',
  )
  const look = body(source, 'private func look(near')
  expect(look.match(/Self\.find\(/g)).toHaveLength(2)
  expect(look.match(/names: names, while: current\)/g)).toHaveLength(2)
  expect(look).toContain(
    'session.tableGeneration == generation && Self.tableBasis() == basis',
  )
  expect(look).toContain('self.state.targets == json')
  expect(look).toMatch(
    /let rows = try\? JSONDecoder\(\)\.decode[\s\S]*?current\(\)[\s\S]*?await replaceNearby\(/,
  )
  const search = body(source, 'static func search<')
  expect(search.indexOf('guard going(), !Task.isCancelled else')).toBeLessThan(
    search.indexOf('await run('),
  )
})

test('a banner is checked again and posted inside the notice limit', async () => {
  const source = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/StoreNudges.swift'),
    'utf8',
  )
  const decide = body(source, 'private func decide(')
  const ask = decide.indexOf(
    'await Notices.ask(.nudge, still: still, submit: {',
  )
  expect(ask).toBeGreaterThan(-1)
  expect(decide.lastIndexOf('keepLog()')).toBeGreaterThan(ask)
  expect(decide.indexOf('await self.post(')).toBeGreaterThan(ask)
  expect(decide).toMatch(
    /let still: @MainActor \(\) -> Bool = \{\s*time\.active && self\.places\.contains \{ \$0\.id == id && !\$0\.muted \} && self\.epoch == begun && self\.on\s*\}/,
  )
})

test('a visit left during its Maps search is never shown', async () => {
  const source = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/StoreNudges.swift'),
    'utf8',
  )
  const left = body(source, 'private func left(')
  const record = left.indexOf('departures.record(location, on: date)')
  expect(record).toBeGreaterThan(-1)
  expect(record).toBeLessThan(left.indexOf('guard !near.isEmpty'))
  expect(record).toBeLessThan(left.indexOf('await'))

  const stopped = body(source, 'func stopped(at')
  expect(stopped).toContain(
    '!self.gather.left($0.id, since: arrived, epoch: begun, departed: self.departures.last(near: $0.location, within: reach))',
  )
  expect(stopped).toMatch(
    /await self\.look\([^\n]+\)\s*\}\s*let near = foundDuringWait\.isEmpty \? nearby\(\) : foundDuringWait\s*await self\.arrived\(at: near/,
  )
})

test("only leaving a circle read inside is an exit, never a new circle's first reading", async () => {
  const source = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/StoreNudges.swift'),
    'utf8',
  )
  const arrived = body(source, 'private func arrived(_ event: CLMonitor.Event)')
  const read = arrived.indexOf(
    'let exited = readings.read(event.identifier, event.state)',
  )
  expect(read).toBeGreaterThan(-1)
  expect(read).toBeLessThan(arrived.indexOf('guard let place'))
  const exit = arrived.indexOf('guard exited, accepting() else { return }')
  expect(exit).toBeGreaterThan(
    arrived.indexOf('if event.state == .unsatisfied'),
  )
  expect(exit).toBeLessThan(arrived.indexOf('gather.leave('))
  expect(exit).toBeLessThan(arrived.indexOf('ShoppingSession.shared.left('))

  const circles = body(source, 'private func applyCircles()')
  expect(circles).toContain('readings.added(place.id, assuming: state)')
  expect(circles.indexOf('readings.added(')).toBeLessThan(
    circles.indexOf('await monitor.add('),
  )
  expect(circles).toContain('readings.removed(id)')

  const readings = body(source, 'mutating func read(_ id: String')
  expect(readings).toContain(
    'return state == .unsatisfied && (before == nil || before == .satisfied)',
  )
})

test('Settings recovery resumes location setup and skips an attempted Always upgrade', async () => {
  const source = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/StoreNudges.swift'),
    'utf8',
  )
  const turnOn = body(source, 'func turnOn(')
  expect(turnOn).toMatch(
    /if !recovering \{\s*guard await ReminderSchedule.allow/,
  )
  expect(turnOn).toMatch(
    /return false\s*\}\s*let locationAnswered = await locationAsk.setup\(\)/,
  )
  const setup = body(source, 'func setup() async')
  expect(setup).toMatch(
    /manager.accuracyAuthorization == \.fullAccuracy, !alwaysAsked \{[\s\S]*waitForSetupPrompt\(from: \.authorizedWhenInUse\) \{\s*alwaysAsked = true\s*manager.requestAlwaysAuthorization\(\)/,
  )
  expect(body(source, 'func always() async')).toMatch(
    /alwaysAsked = true\s*manager.requestAlwaysAuthorization\(\)/,
  )
})

test('While Using needs Always even after an unconfirmed prompt', async () => {
  const source = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/StoreNudges.swift'),
    'utf8',
  )
  expect(body(source, 'func turnOn(')).toMatch(
    /else if locationAnswered \|\| access == \.whileUsing \{\s*setupIssue = \.always\s*\} else \{\s*setupIssue = \.permissions/,
  )
})
