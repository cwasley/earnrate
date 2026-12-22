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

MainActor.assumeIsolated {
    // Amex's part of Deals is off in the app itself.
    @MainActor func off() -> [PreviewFeatures.Feature] {
        PreviewFeatures.Feature.allCases.filter { $0 != .dealsAmex && !PreviewFeatures.on($0) }
    }
    print(PreviewFeatures.on(.dealsAmex))
    let name = "earnrate-preview-\\(ProcessInfo.processInfo.processIdentifier)"
    let defaults = UserDefaults(suiteName: name)!
    defaults.set("80 sandbox", forKey: PreviewFeatures.retiredKey)
    PreviewFeatures.forgetRetired(defaults)
    print("\\(PreviewFeatures.on)|\\(defaults.object(forKey: PreviewFeatures.retiredKey) == nil)")
    defaults.removePersistentDomain(forName: name)
    for feature in PreviewFeatures.Feature.allCases {
        PreviewFeatures.use([feature.rawValue, "future"])
        print(off().map(\\.rawValue).joined(separator: ","))
    }
    PreviewFeatures.use(["future"])
    print(off().isEmpty)
    PreviewFeatures.use(["nudgeUsed"])
    PreviewFeatures.use([])
    print(off().isEmpty)
}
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

var compact = try JSONSerialization.jsonObject(with: nine) as! [String: Any]
compact["nudgeUsedOff"] = true
let changed = try JSONSerialization.data(withJSONObject: compact)
guard let (data, digest) = link.snapshot(changed, catalog: "fixture", generation: link.generation, now: now, zone: zone,
                                         recording: true) else { fatalError("the Watch needs a new snapshot") }
link.delivered(digest)
let paused = WatchScreen(try WatchSnapshot.decode(data), now: now, zone: zone)
guard let (resumed, _) = link.snapshot(nine, catalog: "fixture", generation: link.generation, now: now, zone: zone,
                                      recording: true) else { fatalError("the Watch needs a new snapshot") }
let restored = WatchScreen(try WatchSnapshot.decode(resumed), now: now, zone: zone)
line([paused.recording, paused.nudgeUsedOff, restored.recording, restored.nudgeUsedOff])
`

describe.skipIf(!swiftc)('the preview gate', () => {
  test('ships on in Release, Debug and preview, with one off switch per feature', async () => {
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
      ).toEqual(
        Array<string>(3).fill(
          [
            'false',
            'true|true',
            'lockScreen',
            'watchHere',
            'watchPurchases',
            'nudgeUsed',
            'deals',
            'dealsChase',
            'dealsUSBank',
            '',
            'true',
            'true',
          ].join('\n'),
        ),
      )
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
        'true|true|true|false',
      ])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 240_000)
})

describe('what the preview gate turns on', () => {
  test('each of the four features reads its own switch', () => {
    expect(source('earnrate/Here.swift')).toContain(
      'PreviewFeatures.on(.lockScreen)',
    )
    expect(source('earnrate/WatchArrival.swift')).toContain(
      'static var offered: Bool { PreviewFeatures.on(.watchHere) }',
    )
    expect(source('earnrate/WatchBooking.swift')).toContain(
      'static var enabled: Bool { PreviewFeatures.on(.watchPurchases) }',
    )
    expect(source('earnrate/StoreNudges.swift')).toContain(
      'static var offersUse: Bool { PreviewFeatures.on(.nudgeUsed) }',
    )
  })

  test('loads the last list before nudges start and leaves Release without the preview label', () => {
    expect(source('earnrate/Reminders.swift')).toMatch(
      /PreviewFeatures\.use\(CardData\.featureOff\(\)\)[\s\S]*?StoreNudges\.shared\.launch\(\)/,
    )
    expect(source('earnrate.xcodeproj/project.xcproj')).not.toContain(
      'EARNRATE_PREVIEW',
    )
    const model = source('earnrate/AppModel.swift')
    expect(
      model.match(/sender\.send\([^\n]+recording: WatchBooking\.enabled\)/g),
    ).toHaveLength(2)
  })

  test('switching Lock Screen off ends the active shopping trip', () => {
    const model = source('earnrate/AppModel.swift')
    expect(model).toContain(
      'let hadLockScreen = PreviewFeatures.on(.lockScreen)',
    )
    expect(model).toMatch(
      /guard PreviewFeatures\.use\(off\) else \{ return \}[\s\S]+?StoreNudges\.shared\.featureOffChanged\(lockChanged: hadLockScreen != PreviewFeatures\.on\(\.lockScreen\)\)/,
    )
    expect(source('earnrate/StoreNudges.swift')).toMatch(
      /func featureOffChanged\(lockChanged: Bool\) \{\s*registerCategory\(\)\s*if lockChanged, !PreviewFeatures\.on\(\.lockScreen\) \{\s*resumeShopping\(\)\s*ShoppingSession\.shared\.end\(\)/,
    )
  })

  test('ignores pre-switch checks and ETags until the off list has been saved', () => {
    const model = source('earnrate/AppModel.swift')
    expect(model).toMatch(
      /var attemptKey: String \{\s*defaults\.stringArray\(forKey: CardData\.featureOffKey\) == nil \? "cardDataFirstAttempt" : dataCheckedKey\s*\}\s*if base == CardDataFetcher\.site,\s*let last = defaults\.object\(forKey: attemptKey\) as\? Date,\s*Date\.now\.timeIntervalSince\(last\) < 24 \* 60 \* 60 \{\s*return nil/,
    )
    expect(model).toMatch(
      /let hasMetadata = defaults\.bool\(forKey: CardData\.newsSavedKey\) && defaults\.stringArray\(forKey: CardData\.featureOffKey\) != nil\s*let sent = hasMetadata \? defaults\.string\(forKey: CardData\.etagKey\) : nil\s*let latest = try await fetcher\.latest\(etag: sent\)/,
    )
  })

  test('restoring Watch purchases rebuilds tables prepared with no tokens', () => {
    const model = source('earnrate/AppModel.swift')
    expect(model).toMatch(
      /let hadWatchPurchases = WatchBooking\.enabled\s*guard PreviewFeatures\.use\(off\) else \{ return \}\s*if !hadWatchPurchases && WatchBooking\.enabled \{ WatchHereTable\.shared\.invalidate\(\) \}/,
    )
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
