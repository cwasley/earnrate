import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const APP = path.join(ROOT, 'ios/earnrate')
const source = (file: string) => readFile(path.join(APP, file), 'utf8')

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

describe('the phone sends the Watch only picks from the wallet it read', () => {
  test('a wallet that turns unreadable before the send owes the update', async () => {
    const send = body(
      await source('earnrate/AppModel.swift'),
      'private func sendWatch(',
    )
    expect(send).toContain(
      'sender.unchanged(since: saved, read: { try wallet.read() }),',
    )
    expect(send).not.toContain('(try? wallet.read()) == saved')
  })
})

test('-EarnrateWatchReceiptChecks runs the inbox checks beside the partner checks', async () => {
  const app = await source('earnrate/AppModel.swift')
  expect(app).toMatch(
    /if UserDefaults\.standard\.bool\(forKey: "EarnratePartnerChecks"\) \{[\s\S]+?return\s*\}\s*if UserDefaults\.standard\.bool\(forKey: "EarnrateWatchReceiptChecks"\) \{\s*do \{\s*try await WatchReceiptChecks\.run\(engine\)/,
  )
  const checks = app.slice(
    app.lastIndexOf('#if DEBUG', app.indexOf('WatchReceiptChecks.run')),
    app.indexOf('WatchReceiptChecks.run'),
  )
  expect(checks).not.toContain('#endif')
})

test('after a Lock Screen stop is decided, the Watch hears whether the live pick still shows', async () => {
  const nudges = await source('earnrate/StoreNudges.swift')
  expect(body(nudges, 'private func arrived(at batch:')).toMatch(
    /case \.lockScreen:\s*await self\.live\(batch, epoch: begun\)\s*(\/\/[^\n]*\s*)?self\.hereChanged\(false\)/,
  )
  expect(body(nudges, 'private func hereChanged(')).toMatch(
    /guard changed \|\| live != liveSent else \{ return \}/,
  )
})
