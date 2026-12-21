import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const source = await readFile(
  path.join(ROOT, 'ios/earnrate/earnrate/StoreNudges.swift'),
  'utf8',
)

const body = (head: string) => {
  const start = source.indexOf(head)
  if (start < 0) throw new Error(`${head} not found`)
  return source.slice(start, source.indexOf('\n    }\n', start))
}

describe('nothing keeps using location once alerts are off and no trip is running', () => {
  test('a launch or unlock that finds the trip over stops the services the last launch left on', () => {
    expect(body('func launch()')).toMatch(
      /defaultsRead = Self\.monitorReady\(\)[\s\S]*if monitoring \|\| !places\.isEmpty \|\| !stateRead \{ start\(\) \}[\s\S]*stopLeftovers\(\)$/,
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
