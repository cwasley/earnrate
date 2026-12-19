import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, test } from 'vitest'
import { ROOT } from './helpers.ts'
import { swiftc } from './ios-watch-swift.ts'

const SWIFT = path.join(ROOT, 'ios/earnrate')
const run = promisify(execFile)
const source = (file: string) => readFileSync(path.join(SWIFT, file), 'utf8')

const GATE = `import Foundation

let defaults = UserDefaults(suiteName: "earnrate-preview-\\(ProcessInfo.processInfo.processIdentifier)")!
defaults.removePersistentDomain(forName: "earnrate-preview-\\(ProcessInfo.processInfo.processIdentifier)")
func line(_ parts: [Any]) { print(parts.map { "\\($0)" }.joined(separator: "|")) }

let sources: [PreviewFeatures.Source?] = [nil, .production, .sandbox, .xcode]
line(sources.map { PreviewFeatures.on(debug: false, source: $0) })
line(sources.map { PreviewFeatures.on(debug: true, source: $0) })
line([PreviewFeatures.source(.production)!.rawValue, PreviewFeatures.source(.sandbox)!.rawValue,
      PreviewFeatures.source(.xcode)!.rawValue])

var saved: [String] = []
saved.append(PreviewFeatures.saved(defaults, build: "80")?.rawValue ?? "none")
PreviewFeatures.save(.sandbox, defaults, build: "80")
saved.append(PreviewFeatures.saved(defaults, build: "80")?.rawValue ?? "none")
saved.append(PreviewFeatures.saved(defaults, build: "81")?.rawValue ?? "none")
PreviewFeatures.save(.production, defaults, build: "80")
saved.append(PreviewFeatures.saved(defaults, build: "80")?.rawValue ?? "none")
defaults.set("80 testflight", forKey: PreviewFeatures.key)
saved.append(PreviewFeatures.saved(defaults, build: "80")?.rawValue ?? "none")
defaults.set("garbage", forKey: PreviewFeatures.key)
saved.append(PreviewFeatures.saved(defaults, build: "80")?.rawValue ?? "none")
line(saved)
`

const WATCH = `import Foundation

let nine = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
let now = Date(timeIntervalSince1970: Double(CommandLine.arguments[2])! / 1000)
let zone = TimeZone(identifier: "America/Los_Angeles")!
func line(_ parts: [Any]) { print(parts.map { "\\($0)" }.joined(separator: "|")) }

var link = WatchLink()
_ = link.hear(WatchRequest(pairing: "pair-1"))
var out: [String] = []
for recording in [false, true] {
    guard let (data, digest) = link.snapshot(nine, catalog: "fixture", generation: link.generation, now: now, zone: zone,
                                             recording: recording) else { fatalError("no snapshot") }
    link.delivered(digest)
    let json = try JSONSerialization.jsonObject(with: data) as! [String: Any]
    let snapshot = try WatchSnapshot.decode(data)
    let screen = WatchScreen(snapshot, now: now, zone: zone)
    out.append("\\(json["recording"].map { "\\($0)" } ?? "absent"):\\(screen.recording):\\(WatchRecording.enabled(screen, launched: false))")
}
out.append(link.snapshot(nine, catalog: "fixture", generation: link.generation, now: now, zone: zone, recording: true) == nil
           ? "unchanged" : "sent again")
line(out)
line([WatchRecording.enabled(nil, launched: false), WatchRecording.enabled(nil, launched: true)])
`

describe.skipIf(!swiftc)('the preview gate', () => {
  test('is on in Debug builds and TestFlight installs, off from the App Store or when unknown, saved per build', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-preview-'))
    try {
      await writeFile(path.join(dir, 'main.swift'), GATE)
      await run(
        'xcrun',
        [
          'swiftc',
          '-swift-version',
          '5',
          '-o',
          path.join(dir, 'gate'),
          path.join(SWIFT, 'earnrate/PreviewFeatures.swift'),
          path.join(dir, 'main.swift'),
        ],
        { timeout: 180_000 },
      )
      const lines = (await run(path.join(dir, 'gate'))).stdout
        .trim()
        .split('\n')
      expect(lines).toEqual([
        'false|false|true|true',
        'true|true|true|true',
        'production|sandbox|xcode',
        'none|sandbox|none|production|none|none',
      ])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 240_000)

  test('reaches the Watch in its snapshot, which an older Watch ignores', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-preview-watch-'))
    try {
      await writeFile(path.join(dir, 'main.swift'), WATCH)
      await run(
        'xcrun',
        [
          'swiftc',
          '-swift-version',
          '5',
          '-o',
          path.join(dir, 'watch'),
          path.join(SWIFT, 'WatchShared/Snapshot.swift'),
          path.join(SWIFT, 'WatchShared/PurchaseMessage.swift'),
          path.join(SWIFT, 'WatchShared/NudgeUse.swift'),
          path.join(SWIFT, 'earnrate/WatchLink.swift'),
          path.join(SWIFT, 'Watch/WatchScreen.swift'),
          path.join(SWIFT, 'Watch/WatchRecording.swift'),
          path.join(dir, 'main.swift'),
        ],
        { timeout: 180_000 },
      )
      const lines = (
        await run(path.join(dir, 'watch'), [
          path.join(ROOT, 'tests/fixtures/watch/nine.json'),
          String(Date.parse('2026-12-06T18:00:00Z')),
        ])
      ).stdout
        .trim()
        .split('\n')
      expect(lines).toEqual([
        'absent:false:false|1:true:true|unchanged',
        'false|true',
      ])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 240_000)
})

describe('what the preview gate turns on', () => {
  test('the Lock Screen pick, Here on a Watch and Watch purchases read it', () => {
    expect(source('earnrate/ShoppingSession.swift')).toContain(
      'static var offered: Bool { PreviewFeatures.on }',
    )
    expect(source('earnrate/WatchArrival.swift')).toContain(
      'static var offered: Bool { PreviewFeatures.on }',
    )
    expect(source('earnrate/WatchBooking.swift')).toMatch(
      /#if DEBUG\s*static var enabled: Bool \{ UserDefaults\.standard\.bool\(forKey: "EarnrateWatchBooking"\) \}\s*#else\s*static var enabled: Bool \{ PreviewFeatures\.on \}\s*#endif/,
    )
    expect(source('earnrate/WatchBooking.swift')).toContain(
      'static var shown: Bool { enabled && WatchArrival.offered }',
    )
  })

  test('is asked at launch without holding it up, and the Watch hears a change', () => {
    expect(source('earnrate/EarnrateApp.swift')).toContain(
      '.task { if await PreviewFeatures.resolve() { model.updateWatch() } }',
    )
    const model = source('earnrate/AppModel.swift')
    expect(
      model.match(/sender\.send\([^\n]+recording: WatchBooking\.enabled\)/g),
    ).toHaveLength(2)
  })

  test('the Lock Screen trip is registered in every build', () => {
    const widgets = source('earnrateWidgets/EarnrateWidgets.swift')
    expect(widgets).toMatch(
      /BonusWidget\(\)\s*ShoppingActivity\(\)\s*CardForHereControl\(\)/,
    )
    expect(source('earnrateWidgets/ShoppingActivity.swift')).not.toContain(
      '#if DEBUG',
    )
  })
})
