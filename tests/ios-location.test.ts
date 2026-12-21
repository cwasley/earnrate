import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const read = (file: string) =>
  readFile(path.join(ROOT, 'ios/earnrate/earnrate', file), 'utf8')

const body = (source: string, start: string) => {
  const from = source.indexOf(start)
  expect(from).toBeGreaterThan(-1)
  return source.slice(from, source.indexOf('\n    }\n', from))
}

test('every move looks for stores, and only a recent, close enough fix changes abroad mode', async () => {
  const source = await read('StoreNudges.swift')
  const moved = body(source, 'private func moved(to location: CLLocation)')
  expect(moved).not.toContain('guard Self.usable')
  expect(moved).toContain(
    'await look(near: location, fresh: Self.usable(location))',
  )

  expect(body(source, 'func look(near location: CLLocation')).toContain(
    'fresh: Bool = true',
  )
  const look = body(source, 'private func look(near location: CLLocation')
  expect(look).toContain('if fresh, AbroadMode.shared.saw(searched) {')
  expect(look.match(/AbroadMode\.shared\.saw\(/g)).toHaveLength(1)

  const usable = body(source, 'static func usable(_ location: CLLocation')
  expect(usable).toContain('location.horizontalAccuracy >= 0')
  expect(usable).toContain('location.horizontalAccuracy <= roughest')
  expect(usable).toContain('now.timeIntervalSince(location.timestamp) < late')
})

test('Card for here waits past a fix more than 2 minutes old', async () => {
  const source = await read('Here.swift')
  expect(source).toContain('private static let oldest: TimeInterval = 2 * 60')
  const locate = body(source, 'private static func locate()')
  const age = locate.indexOf(
    'Date.now.timeIntervalSince(location.timestamp) <= oldest,',
  )
  expect(age).toBeGreaterThan(-1)
  expect(locate.indexOf('best = location')).toBeGreaterThan(age)
})

test('the Always location prompt covers every nudge that uses it', async () => {
  const project = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate.xcodeproj/project.xcproj'),
    'utf8',
  )
  const always = [
    ...project.matchAll(
      /"INFOPLIST_KEY_NSLocationAlwaysAndWhenInUseUsageDescription": "([^"]*)"/g,
    ),
  ].map((m) => m[1] ?? '')
  expect(always.length).toBeGreaterThan(0)
  for (const text of always) {
    expect(text).not.toMatch(/^[^.]*:/)
    expect(text).toContain('store')
    expect(text).toContain('rental car counter')
    expect(text).toContain('credit')
    expect(text).toMatch(
      / Your location goes only to Apple Maps, never to earnrate\.$/,
    )
  }
})
