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

test('a move looks for stores only from a recent, close enough fix', async () => {
  const source = await read('StoreNudges.swift')
  const moved = body(source, 'private func moved(to location: CLLocation)')
  const guard = moved.indexOf('guard Self.usable(location) else { return }')
  expect(guard).toBeGreaterThan(-1)
  expect(moved.indexOf('await look(near: location)')).toBeGreaterThan(guard)

  const usable = body(source, 'static func usable(_ location: CLLocation')
  expect(usable).toContain('location.horizontalAccuracy >= 0')
  expect(usable).toContain('location.horizontalAccuracy <= roughest')
  expect(usable).toContain('now.timeIntervalSince(location.timestamp) < late')
})
