import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const body = (source: string, start: string) => {
  const from = source.indexOf(start)
  expect(from).toBeGreaterThan(-1)
  return source.slice(from, source.indexOf('\n    }\n', from))
}

test('turning on store nudges asks one thing at a time, the Always prompt last', async () => {
  const source = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/StoreNudges.swift'),
    'utf8',
  )
  const turnOn = body(source, 'func turnOn(')
  const notifications = turnOn.indexOf('ReminderSchedule.allow()')
  const location = turnOn.indexOf('locationAsk.always()')
  expect(notifications).toBeGreaterThan(-1)
  expect(location).toBeGreaterThan(notifications)

  const always = body(source, 'func always() async')
  const whileUsing = always.indexOf('requestWhenInUseAuthorization()')
  const upgrade = always.indexOf('requestAlwaysAuthorization()')
  expect(whileUsing).toBeGreaterThan(-1)
  expect(upgrade).toBeGreaterThan(whileUsing)
  expect(always.slice(upgrade)).not.toMatch(/await|sleep/)
})

test('Lock Screen asks only for location, and switching back asks for notifications only when never asked', async () => {
  const read = (file: string) =>
    readFile(path.join(ROOT, 'ios/earnrate/earnrate', file), 'utf8')
  const source = await read('StoreNudges.swift')
  const turnOn = body(source, 'func turnOn(')
  const gate = turnOn.indexOf('if delivery == .notification {')
  const notifications = turnOn.indexOf('ReminderSchedule.allow()')
  expect(gate).toBeGreaterThan(-1)
  expect(notifications).toBeGreaterThan(gate)
  expect(turnOn.indexOf('ReminderSchedule.allow()', notifications + 1)).toBe(-1)

  const setDelivery = body(source, 'func setDelivery(')
  const end = setDelivery.indexOf('ShoppingSession.shared.end()')
  const save = setDelivery.indexOf('preference.save(')
  const back = setDelivery.indexOf('if next == .notification {')
  expect(end).toBeGreaterThan(-1)
  expect(save).toBeGreaterThan(end)
  expect(setDelivery.indexOf('ReminderSchedule.allow()')).toBeGreaterThan(back)
  expect(setDelivery).not.toMatch(/locationAsk|startTrip|\.start\(foreground/)

  const allow = body(
    await read('Reminders.swift'),
    'static func allow() async -> Bool',
  )
  const asked = allow.indexOf('requestAuthorization(')
  expect(allow.lastIndexOf('case ', asked)).toBe(
    allow.indexOf('case .notDetermined:'),
  )
})

test('a Lock Screen choice writes the banner switch off before anything an older app could misread', async () => {
  const source = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/ShoppingSession.swift'),
    'utf8',
  )
  const save = body(source, 'func save(on: Bool, delivery: StoreDelivery?)')
  const lock = save.slice(save.indexOf('case .lockScreen:'))
  const off = lock.indexOf('defaults.set(false, forKey: Self.onKey)')
  expect(off).toBeGreaterThan(-1)
  expect(lock.indexOf('Self.deliveryKey')).toBeGreaterThan(off)
  expect(lock.indexOf('Self.lockOnKey')).toBeGreaterThan(off)
  expect(source).toContain('static let onKey = "storeNudgesOn"')
})

test('between Lock Screen trips nothing watches, looks or searches for stores', async () => {
  const source = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/StoreNudges.swift'),
    'utf8',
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
    /async \{\n\s+guard accepting\(\) else \{ return \}/,
  )
  const decide = body(source, 'private func decide(')
  const recheck = decide.indexOf(
    'epoch == begun, on, delivery == .notification',
  )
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
    /guard epoch == begun else \{ return \}\n\s+await look\(/,
  )
  expect(stopped).toMatch(
    /arrived\(at: near\.map \{ \(\$0, arrived\) \}, .*epoch: begun\)/,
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
  expect(enter).toMatch(/epoch: begun\)/)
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
  const look = body(source, 'func look(near')
  expect(look.match(/Self\.find\(/g)).toHaveLength(2)
  expect(look.match(/names: names, while: current\)/g)).toHaveLength(2)
  const search = body(source, 'static func search<')
  expect(search.indexOf('guard going() else')).toBeLessThan(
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
    /let still: @MainActor \(\) -> Bool = \{ self\.places\.contains \{ \$0\.id == id && !\$0\.muted \} && self\.epoch == begun && self\.on && self\.delivery == \.notification \}/,
  )
})

test('a visit left during its Maps search is never shown', async () => {
  const source = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/StoreNudges.swift'),
    'utf8',
  )
  const left = body(source, 'private func left(')
  const record = left.indexOf('departed = max(departed ?? date, date)')
  expect(record).toBeGreaterThan(-1)
  expect(record).toBeLessThan(left.indexOf('guard !near.isEmpty'))
  expect(record).toBeLessThan(left.indexOf('await'))

  const stopped = body(source, 'func stopped(at')
  const check = stopped.indexOf('!Self.left(departed, since: arrived)')
  expect(check).toBeGreaterThan(stopped.lastIndexOf('await look('))
  expect(check).toBeLessThan(stopped.indexOf('await self.arrived('))
  expect(
    stopped.slice(check, stopped.indexOf('await self.arrived(')),
  ).not.toMatch(/await/)

  const exited = stopped.indexOf(
    '!gather.left($0.id, since: arrived, epoch: begun)',
  )
  expect(exited).toBeGreaterThan(stopped.lastIndexOf('await look('))
  expect(
    stopped.slice(exited, stopped.indexOf('await self.arrived(')),
  ).not.toMatch(/await/)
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
