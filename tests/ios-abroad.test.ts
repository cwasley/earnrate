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

test('abroad mode set by hand holds through a lookup in the U.S.; on for a trip, it yields', async () => {
  const source = await read('Abroad.swift')
  const saw = body(source, 'func saw(region code: String)')
  const us = saw.indexOf('if code == "US" {')
  const held = saw.indexOf('if on, until != nil, byTrip == nil {')
  expect(us).toBeGreaterThan(-1)
  expect(held).toBeGreaterThan(us)
  expect(saw.slice(held, saw.indexOf('}', held))).toContain('return false')
  expect(saw.indexOf('stored = false')).toBeGreaterThan(held)
  expect(saw.indexOf('byTrip = nil')).toBeGreaterThan(held)
})

test('a background Apple Pay tap follows the saved trip before capturing abroad mode', async () => {
  const receive = body(await read('ApplePayLog.swift'), 'func receive(')
  expect(receive).toMatch(
    /AbroadMode\.shared\.followTrip\(\)\s+let tap = Tap\([\s\S]*?abroad: AbroadMode\.shared\.on/,
  )
})

test('a trip turned off by hand stays off for the rest of it', async () => {
  const source = await read('Abroad.swift')
  const set = body(source, 'func set(_ next: Bool)')
  expect(set).toContain('tripDeclined = key')
  const follow = body(source, 'func followTrip(')
  expect(follow).toContain('tripDeclined != trip.key')
  expect(follow).toContain('!located')
})

test('a trip edited while under way stays the same trip for abroad mode', async () => {
  const follow = body(await read('Abroad.swift'), 'func followTrip(')
  const same = follow.indexOf('was.country == trip.country, was.now(')
  expect(same).toBeGreaterThan(-1)
  expect(follow.indexOf('byTrip = trip.key')).toBeGreaterThan(same)
  expect(follow).toContain('tripDeclined = trip.key')
  expect(
    follow.indexOf('if let key = byTrip, trip?.key != key'),
  ).toBeGreaterThan(same)
  const save = body(
    await read('TripDates.swift'),
    'func save(_ next: SavedTrip?)',
  )
  expect(save).toContain('followTrip(was: was)')
})

test("the saved trip's store forgets an ended trip without reaching abroad mode while it's being made", async () => {
  const made = body(await read('TripDates.swift'), 'private init() {')
  expect(made).toContain('removeObject(forKey: Self.key)')
  for (const reach of ['save(', 'dropIfOver(', 'AbroadMode', '.shared'])
    expect(made).not.toContain(reach)
})

test('a trip can turn on abroad mode only if both dates round-trip as calendar days', async () => {
  const now = body(await read('TripDates.swift'), 'func now(')
  expect(now).toContain('Day.date(from).map(Day.text) == from')
  expect(now).toContain('Day.date(to).map(Day.text) == to')
})
