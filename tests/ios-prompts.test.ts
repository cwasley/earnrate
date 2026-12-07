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
