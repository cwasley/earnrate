import { execFile, spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const swift = (file: string) => path.join(ROOT, 'ios/earnrate/earnrate', file)
const run = promisify(execFile)
const swiftc =
  process.platform === 'darwin' &&
  spawnSync('xcrun', ['--find', 'swiftc']).status === 0

test('keeps the iPhone privacy promise of no analytics', async () => {
  const privacy = await readFile(path.join(ROOT, 'site/privacy.html'), 'utf8')
  expect(privacy.split('id="iphone"')[1]).toContain(
    "There's no account and no analytics.",
  )
})

test('only Debug and preview builds subscribe and offer a report', async () => {
  const [source, delegate, settings] = await Promise.all(
    [
      'LocalPerformance.swift',
      'Reminders.swift',
      'WalletSettingsSheet.swift',
    ].map(async (file) => readFile(swift(file), 'utf8')),
  )
  expect(source).toMatch(/#if DEBUG \|\| EARNRATE_PREVIEW\s+import Foundation/)
  expect(source).not.toMatch(
    /MXDiagnosticPayload|jsonRepresentation|URLSession/,
  )
  expect(delegate).toMatch(
    /#if DEBUG \|\| EARNRATE_PREVIEW\s+LocalPerformance\.shared\.start\(\)\s+#endif/,
  )
  expect(settings).toMatch(
    /#if DEBUG \|\| EARNRATE_PREVIEW\s+Section \{\s+NavigationLink\("Performance report"/,
  )
})

describe.skipIf(!swiftc)('local performance storage', () => {
  test('keeps only selected, recent, size-capped metrics', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-performance-'))
    try {
      const harness = path.join(dir, 'main.swift')
      const executable = path.join(dir, 'performance')
      await writeFile(harness, HARNESS)
      await run('xcrun', [
        'swiftc',
        '-D',
        'DEBUG',
        swift('LocalPerformance.swift'),
        harness,
        '-o',
        executable,
      ])
      expect((await run(executable)).stdout.trim()).toBe('OK')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 30_000)
})

const HARNESS = `import Foundation

let now = Date(timeIntervalSince1970: 200_000 * 86_400)
let day = PerformanceReport.day(now)
let cpu = PerformanceSummary(day: day, cpuSeconds: 5)
let exits = PerformanceSummary(day: day, exits: .init(memoryPressure: 2, assertionTimeout: 1, suspendedWithLockedFile: 0))
let old = (1...8).map { PerformanceSummary(day: day - $0, cpuSeconds: 3) }
let future = PerformanceSummary(day: day + 1, cpuSeconds: 1)
let rows = PerformanceReport.recent(old + [cpu, exits, future, cpu], now: now)
precondition(rows.map(\\.day) == (0...6).map { day - $0 })
precondition(rows[0].cpuSeconds == 5 && rows[0].exits == exits.exits)
let encoded = PerformanceReport.encode(rows)!
precondition(PerformanceReport.decode(encoded) == rows)
precondition(PerformanceReport.decode(Data(repeating: 65, count: PerformanceReport.maxBytes + 1)) == nil)
let raw = Data("""
[{"day": \\(day), "cpuSeconds": 9, "deviceID": "ignored", "location": "ignored"}]
""".utf8)
let selected = String(decoding: PerformanceReport.encode(PerformanceReport.decode(raw)!)!, as: UTF8.self)
precondition(selected.contains("cpuSeconds") && !selected.contains("ignored"))
let text = PerformanceReport.text(rows)
precondition(text.contains("Assertion timeout") && text.contains("CPU") && !text.contains("ignored"))
print("OK")
`
