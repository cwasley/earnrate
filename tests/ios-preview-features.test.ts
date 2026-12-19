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

let name = "earnrate-preview-\\(ProcessInfo.processInfo.processIdentifier)"
let defaults = UserDefaults(suiteName: name)!
defaults.set("80 sandbox", forKey: PreviewFeatures.retiredKey)
PreviewFeatures.forgetRetired(defaults)
print("\\(PreviewFeatures.on)|\\(defaults.object(forKey: PreviewFeatures.retiredKey) == nil)")
defaults.removePersistentDomain(forName: name)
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
  test('is fixed when the app is built: on in Debug and preview archives, off in a plain Release', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-preview-'))
    try {
      await writeFile(path.join(dir, 'main.swift'), GATE)
      const built = async (name: string, conditions: string[]) => {
        await run(
          'xcrun',
          [
            'swiftc',
            '-swift-version',
            '5',
            ...conditions.flatMap((condition) => ['-D', condition]),
            '-o',
            path.join(dir, name),
            path.join(SWIFT, 'earnrate/PreviewFeatures.swift'),
            path.join(dir, 'main.swift'),
          ],
          { timeout: 180_000 },
        )
        return (await run(path.join(dir, name))).stdout.trim()
      }
      expect(
        await Promise.all([
          built('release', []),
          built('debug', ['DEBUG']),
          built('preview', ['EARNRATE_PREVIEW']),
        ]),
      ).toEqual(['false|true', 'true|true', 'true|true'])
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

  test('reads nothing at run time: no StoreKit, no saved answer, never in the Release configuration', () => {
    const gate = source('earnrate/PreviewFeatures.swift')
    expect(gate).not.toMatch(
      /StoreKit|AppTransaction|UserDefaults\.standard\.(set|string|bool)/,
    )
    expect(gate).toMatch(
      /#if DEBUG \|\| EARNRATE_PREVIEW\s*static let on = true\s*#else\s*static let on = false\s*#endif/,
    )
    expect(source('earnrate/EarnrateApp.swift')).not.toContain(
      'PreviewFeatures',
    )
    expect(source('earnrate/Reminders.swift')).toMatch(
      /didFinishLaunchingWithOptions[^\n]*\{\n[^}]*PreviewFeatures\.forgetRetired\(\)/,
    )
    expect(source('earnrate.xcodeproj/project.xcproj')).not.toContain(
      'EARNRATE_PREVIEW',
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
