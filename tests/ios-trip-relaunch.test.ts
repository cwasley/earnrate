import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const swift = (name: string) =>
  readFile(path.join(ROOT, 'ios/earnrate/earnrate', name), 'utf8')

const source = await swift('StoreNudges.swift')
const model = await swift('AppModel.swift')

const body = (head: string) => {
  const start = source.indexOf(head)
  if (start < 0) throw new Error(`${head} not found`)
  return source.slice(start, source.indexOf('\n    }\n', start))
}

describe('nothing keeps using location once alerts are off and no trip is running', () => {
  test('a launch or unlock that finds the trip over stops the services the last launch left on', () => {
    expect(body('func launch()')).toMatch(
      /if monitoring \|\| !places\.isEmpty \|\| !stateRead \{ start\(\) \}[\s\S]*stopLeftovers\(\)$/,
    )
    expect(body('private func resumeShopping()')).toMatch(
      /session\.restore\([\s\S]*if session\.running \{ start\(\) \} else \{ stopLeftovers\(\) \}$/,
    )
    expect(body('private func stopLeftovers()')).toMatch(
      /guard idle else \{ return \}\s*MoveWatcher\.stopLeftOn\(\)\s*forgetLook\(\)$/,
    )
    const stop = body('static func stopLeftOn()')
    expect(stop).toContain('.stopMonitoringSignificantLocationChanges()')
    expect(stop).toContain('.stopMonitoringVisits()')
  })

  test('it waits until the switch, the places and the trip have all been read', () => {
    expect(source).toMatch(
      /private var idle: Bool \{\s*defaultsRead && stateRead && !monitoring && !ShoppingSession\.shared\.awaitingRestore\s*\}/,
    )
  })

  test("a switch that reads as off only because settings couldn't be read stops nothing, even once they can be", () => {
    const read =
      'defaultsRead = UserDefaults.standard.string(forKey: AppModel.firstOpenedKey) != nil'
    expect(source.match(/defaultsRead = .*/g)).toEqual([read])
    const init = body('private init()')
    expect(init.indexOf(read)).toBeGreaterThan(0)
    expect(init.indexOf(read)).toBeLessThan(init.indexOf('on = preference.on'))
    expect(model.match(/\S+ forKey: Self\.firstOpenedKey\)/g)).toEqual([
      'defaults.set(today, forKey: Self.firstOpenedKey)',
    ])
  })

  test("the trip's automatic stores go only after their circles have", () => {
    const circles = body('private func applyCircles()')
    expect(circles).toMatch(/if idle \{ dropNearby\(\) \}$/)
    expect(circles.indexOf('await monitor.remove(id)')).toBeLessThan(
      circles.indexOf('if idle { dropNearby() }'),
    )
  })
})

test('turning alerts off or watching only picked stores forgets where the last look was', () => {
  expect(body('private func forgetLook()')).toMatch(
    /state\.looked = nil\s*state\.lookedAt = nil\s*looked = nil\s*save\(\)$/,
  )
  expect(body('func turnOff()')).toMatch(
    /guard !ShoppingSession\.shared\.running else \{ return \}[\s\S]*forgetLook\(\)\s*dropNearby\(\)/,
  )
  expect(body('func setMode(')).toMatch(
    /else \{\s*stopMoves\(\)\s*forgetLook\(\)\s*dropNearby\(\)/,
  )
})
