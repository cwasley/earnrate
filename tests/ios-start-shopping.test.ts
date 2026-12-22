import { execFile, spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const swift = (file: string) =>
  readFile(path.join(ROOT, 'ios/earnrate/earnrate', file), 'utf8')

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

const inOrder = (source: string, ...parts: string[]) => {
  let from = 0
  for (const part of parts) {
    const at = source.indexOf(part, from)
    expect(at, part).toBeGreaterThanOrEqual(from)
    from = at + part.length
  }
}

test('Start and End shopping open the app and say what happened', async () => {
  const intents = await swift('Intents.swift')
  for (const [name, call] of [
    ['StartShoppingIntent', 'start'],
    ['EndShoppingIntent', 'end'],
  ] as const) {
    const intent = declaration(intents, `struct ${name}: AppIntent`)
    expect(intent).toContain(
      'static let supportedModes: IntentModes = .foreground',
    )
    expect(intent).toContain(`ShoppingShortcut.${call}()`)
    expect(intent).toContain('ProvidesDialog')
  }
})

test('the phrases are few, short and name the app', async () => {
  const provider = declaration(
    await swift('Intents.swift'),
    'struct EarnrateShortcuts',
  )
  const shortcuts = provider.split('AppShortcut(').slice(1)
  expect(shortcuts.length).toBeLessThanOrEqual(10)
  const phrases = (intent: string) =>
    [
      ...(shortcuts.find((s) => s.includes(`intent: ${intent}()`)) ?? '')
        .replace(/\],[\s\S]*$/, '')
        .matchAll(/"((?:[^"\\]|\\.)*)"/g),
    ].map((m) => m[1])
  expect(phrases('StartShoppingIntent')).toEqual([
    'Start shopping in \\(.applicationName)',
    'Start shopping with \\(.applicationName)',
  ])
  expect(phrases('EndShoppingIntent')).toEqual([
    'End shopping in \\(.applicationName)',
    'Stop shopping in \\(.applicationName)',
  ])
})

test('the shortcut lands on Card for here, then checks what the button checks before starting', async () => {
  const start = declaration(
    await swift('ShoppingShortcut.swift'),
    'static func start(',
  )
  inOrder(
    start,
    'go(.here)',
    'await model.opened()',
    'PreviewFeatures.on(.lockScreen)',
    'await nudges.refreshAccess()',
    'ShoppingPanel.current(model)',
    'startFromShortcut(length: .saved)',
  )
})

test("a location question never waits on Siri, and Siri giving up doesn't stop the start", async () => {
  const start = declaration(
    await swift('ShoppingShortcut.swift'),
    'static func start(',
  )
  inOrder(
    start,
    'let starting = Task {',
    'guard nudges.access == .always else { return ShoppingReply.needsAlways }',
    'await starting.value',
  )
})

test('the shortcut starts through the button’s own function', async () => {
  const nudges = await swift('StoreNudges.swift')
  expect(declaration(nudges, 'func startFromShortcut(')).toContain(
    'await startTrip(length: length, fromShortcut: true)',
  )
  expect(nudges.match(/ShoppingSession\.shared\.start\(/g)).toHaveLength(1)
  const trip = declaration(nudges, 'func startTrip(')
  expect(trip).toMatch(/^func startTrip\([^)]*fromShortcut: Bool = false\)/)
  expect(trip).toContain(
    'state == .active || (fromShortcut && state == .inactive)',
  )
  expect(
    declaration(await swift('NudgeViews.swift'), 'struct ShoppingControls'),
  ).toContain('await nudges.startTrip(length: selected)')
})

test('what stopped the shortcut shows on the screen it lands on, until the next start or leaving', async () => {
  const controls = declaration(
    await swift('NudgeViews.swift'),
    'struct ShoppingControls',
  )
  expect(controls).toContain('nudges.shortcutStart == .needsAlways')
  expect(controls).toContain('nudges.shortcutStart == .failed')
  expect(await swift('ShoppingShortcut.swift')).toMatch(
    /guard await model\.opened\(\) else \{\s*nudges\.shortcutFailed\(\)/,
  )
  const nudges = await swift('StoreNudges.swift')
  expect(declaration(nudges, 'func startTrip(')).toMatch(
    /\{\s*shortcutStart = nil/,
  )
  expect(declaration(await swift('Here.swift'), 'struct HereScreen')).toContain(
    '.onDisappear { StoreNudges.shared.forgetShortcutStart() }',
  )
})

test('the button and the shortcut read one saved length', async () => {
  const length = declaration(
    await swift('ShoppingSession.swift'),
    'enum ShoppingLength',
  )
  expect(length).toMatch(
    /static var saved: ShoppingLength \{\s*ShoppingLength\(rawValue: UserDefaults\.standard\.integer\(forKey: key\)\) \?\? \.hour\s*\}/,
  )
  expect(await swift('NudgeViews.swift')).toContain(
    '@AppStorage(ShoppingLength.key) private var length: ShoppingLength = .hour',
  )
})

const swiftc =
  process.platform === 'darwin' &&
  spawnSync('xcrun', ['--find', 'swiftc']).status === 0

const HARNESS = `import Foundation
let deadline = Date(timeIntervalSince1970: 1_790_000_000)
let time = deadline.formatted(date: .omitted, time: .shortened)
func say(_ text: String?) { print((text ?? "nil").replacingOccurrences(of: time, with: "TIME")) }
say(ShoppingReply.before(.ready))
say(ShoppingReply.before(.running(until: deadline, waiting: true)))
say(ShoppingReply.before(.needsCards))
say(ShoppingReply.before(.needsStores(again: false)))
say(ShoppingReply.before(.needsStores(again: true)))
say(ShoppingReply.before(.needsPrecise))
say(ShoppingReply.before(.needsActivities))
say(ShoppingReply.after(.started, until: deadline))
say(ShoppingReply.after(.started, until: nil))
say(ShoppingReply.after(.needsAlways, until: nil))
say(ShoppingReply.after(.needsPrecise, until: nil))
say(ShoppingReply.after(.needsActivities, until: nil))
say(ShoppingReply.after(.needsCards, until: nil))
say(ShoppingReply.after(.needsStores, until: nil))
say(ShoppingReply.after(.failed, until: nil))
`

describe.skipIf(!swiftc)('what Siri says', () => {
  let dir = ''
  let lines: string[] = []

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'start-shopping-'))
    const session = await swift('ShoppingSession.swift')
    const files = {
      'Reply.swift': `import Foundation\n\n${declaration(await swift('ShoppingShortcut.swift'), 'enum ShoppingReply')}`,
      'Panel.swift': `import Foundation\n\n${declaration(
        await swift('NudgeViews.swift'),
        'enum ShoppingPanel',
      ).replace(/^ {4}@MainActor[\s\S]*$/m, '}')}`,
      'Copy.swift': `import Foundation

${declaration(session, 'enum ShoppingCopy').replace(/\n {4}static func setupMessage[\s\S]*?\n {4}\}\n/, '\n')}

${declaration(await readFile(path.join(ROOT, 'ios/earnrate/Shared/ShoppingViews.swift'), 'utf8'), 'enum ShoppingWords')}

enum StoreNudges {
    ${declaration(await swift('StoreNudges.swift'), 'enum TripStart')}
}`,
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
  }, 60_000)

  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true })
  })

  test('a trip already running or something missing is said before anything starts', () => {
    expect(lines.slice(0, 7)).toEqual([
      'nil',
      'Already shopping until TIME.',
      'Add your cards to start shopping.',
      'Pick a store to watch first.',
      'Add your stores again for the Lock Screen.',
      'Turn on Precise Location to find stores.',
      'Turn on Live Activities to start shopping.',
    ])
  })

  test('only a trip that is running is said to have started', () => {
    expect(lines.slice(7)).toEqual([
      'Shopping until TIME.',
      'Shopping didn’t start.',
      'Shopping needs Always location.',
      'Turn on Precise Location to find stores.',
      'Turn on Live Activities to start shopping.',
      'Add your cards to start shopping.',
      'Pick a store to watch first.',
      'Shopping didn’t start.',
    ])
  })

  test('no reply says apple', () => {
    expect(lines.filter((l) => /apple/i.test(l))).toEqual([])
  })
})
