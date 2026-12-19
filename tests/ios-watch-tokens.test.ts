import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { expect, test } from 'vitest'
import { ROOT } from './helpers.ts'
import { swiftc } from './ios-watch-swift.ts'

const NOW = Date.parse('2026-12-06T18:00:00Z')
const APP = path.join(ROOT, 'ios/earnrate')
const run = promisify(execFile)

// A declaration's body, from its head to its closing brace.
const body = (text: string, head: string) => {
  const start = text.indexOf(head)
  if (start < 0) throw new Error(`${head} not found`)
  let depth = 0
  for (let i = text.indexOf('{', start); i < text.length; i++) {
    if (text[i] === '{') depth++
    else if (text[i] === '}' && --depth === 0) return text.slice(start, i + 1)
  }
  throw new Error(`${head} has no end`)
}

const HARNESS = `import Foundation

let dir = URL(fileURLWithPath: CommandLine.arguments[1])
let now = Date(timeIntervalSince1970: Double(CommandLine.arguments[2])! / 1000)
let zone = TimeZone(identifier: "America/Los_Angeles")!
let nine = try JSONSerialization.jsonObject(with: Data(contentsOf: dir.appending(path: "nine.json"))) as! [String: Any]
let stamped = WatchBooking.stamped(nine, [
    "category:grocery.supermarket": .init(token: "t-everyday", generation: 7, ticket: 6000),
    "kind:dining": .init(token: "t-kind", generation: 7),
    "here": .init(token: "t-here", generation: 8),
])
var link = WatchLink()
_ = link.hear(WatchRequest(pairing: "pairing-1", generation: 1, revision: 0))
guard let (data, _) = link.snapshot(try JSONSerialization.data(withJSONObject: stamped), catalog: "fixture",
                                    generation: link.generation, now: now, zone: zone)
else { fatalError("no snapshot") }
print(String(decoding: data, as: UTF8.self))
let store = SnapshotStore(file: dir.appending(path: "w/snapshot.json"), face: dir.appending(path: "w/group/face.json"))
print(try store.accept(data, now: now, zone: zone))
guard case .snapshot(let kept) = store.read(), let t = kept.tables else { fatalError("not kept") }
let rows = t.everyday + t.kinds + (t.here.map { [$0] } ?? [])
print(rows.compactMap { row in row.purchaseToken.map { "\\(row.id)=\\($0.token)@\\($0.generation)" + (row.ticket.map { "$\\($0)" } ?? "") } }.joined(separator: ","))
`

type Row = {
  id: string
  token?: string
  tokenGeneration?: number
  ticket?: number
}

test.skipIf(!swiftc)(
  'a stamped row’s token and its generation survive the phone’s snapshot and the Watch’s cache',
  async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-watch-tokens-'))
    try {
      const booking = await readFile(
        path.join(APP, 'earnrate/WatchBooking.swift'),
        'utf8',
      )
      const stub = `import Foundation

enum WatchBooking {
    struct Issued: Equatable {
        let token: String
        let generation: Int
        var ticket: Int? = nil
    }

    ${body(booking, 'static func stamped(')}
}
`
      await Promise.all([
        writeFile(path.join(dir, 'main.swift'), HARNESS),
        writeFile(path.join(dir, 'booking.swift'), stub),
        writeFile(
          path.join(dir, 'nine.json'),
          await readFile(path.join(ROOT, 'tests/fixtures/watch/nine.json')),
        ),
      ])
      await run(
        'xcrun',
        [
          'swiftc',
          '-swift-version',
          '5',
          '-o',
          path.join(dir, 'tokens'),
          path.join(APP, 'WatchShared/Snapshot.swift'),
          path.join(APP, 'WatchShared/SnapshotStore.swift'),
          path.join(APP, 'earnrate/WatchLink.swift'),
          path.join(dir, 'booking.swift'),
          path.join(dir, 'main.swift'),
        ],
        { timeout: 180_000 },
      )
      const [sent, accepted, kept] = (
        await run(path.join(dir, 'tokens'), [dir, String(NOW)])
      ).stdout
        .trim()
        .split('\n')
      const { tables } = JSON.parse(sent ?? '') as {
        tables: { everyday: Row[]; kinds: Row[]; here: Row | null }
      }
      const rows = [
        ...tables.everyday,
        ...tables.kinds,
        ...(tables.here ? [tables.here] : []),
      ]
      expect(
        rows
          .filter((row) => row.token !== undefined)
          .map(({ id, token, tokenGeneration, ticket }) => ({
            id,
            token,
            tokenGeneration,
            ...(ticket === undefined ? {} : { ticket }),
          })),
      ).toEqual([
        {
          id: 'category:grocery.supermarket',
          token: 't-everyday',
          tokenGeneration: 7,
          ticket: 6000,
        },
        { id: 'kind:dining', token: 't-kind', tokenGeneration: 7 },
        { id: 'here', token: 't-here', tokenGeneration: 8 },
      ])
      expect(rows.some((row) => 'tokenGeneration' in row && !row.token)).toBe(
        false,
      )
      expect(accepted).toBe('saved')
      expect(kept).toBe(
        'category:grocery.supermarket=t-everyday@7$6000,kind:dining=t-kind@7,here=t-here@8',
      )
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  },
  200_000,
)
