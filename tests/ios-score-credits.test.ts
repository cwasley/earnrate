import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const SWIFT = path.join(ROOT, 'ios/earnrate/earnrate')

const swift = (file: string) => readFile(path.join(SWIFT, file), 'utf8')

// The body of the first `func <name>` or `struct <name>`, braces balanced.
function block(source: string, head: string): string {
  const start = source.indexOf(head)
  if (start < 0) throw new Error(`No ${head}`)
  const open = source.indexOf('{', start)
  let depth = 0
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++
    if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1)
  }
  throw new Error(`${head} never closes`)
}

test('the credits step saves only through model.edit with the credit and credits keys, as card settings does', async () => {
  const view = await swift('ScoreCreditsView.swift')
  const calls = [...view.matchAll(/model\.(\w+)/g)].map((m) => m[1])
  expect(new Set(calls)).toEqual(
    new Set([
      'edit',
      'cardSettings',
      'walletCards',
      'revision',
      'screenshotDetail',
      'scoreStale',
      'cachedScore',
      'walletScore',
    ]),
  )
  expect(view.match(/model\.edit\(/g)).toHaveLength(1)
  const save = block(view, 'private func save(')
  expect(save).toContain('model.edit(id, edit)')
  const saves = [...view.matchAll(/\bsave\(card\.id, (.+)\)$/gm)].map(
    (m) => m[1],
  )
  expect(saves.sort()).toEqual([
    '["credits": "all"]',
    '["credits": "none"]',
    '["credits": "rest"], ifUnanswered: true',
    'taps[card.id, default: CreditMarkTaps()].tap(tile)',
  ])
  const keys = [...view.matchAll(/\["(\w+)":/g)].map((m) => m[1])
  expect(new Set(keys)).toEqual(new Set(['credits']))
  const taps = block(
    await swift('CardSettingsView.swift'),
    'struct CreditMarkTaps',
  )
  expect(taps).toContain(
    'return ["credit": ["tap": tile.id, "before": orNull(was)]]',
  )
})

test("the credits step reuses card settings' tiles and the card page's grid", async () => {
  const view = await swift('ScoreCreditsView.swift')
  expect(view).toContain('CreditGrid(items: credits.tiles')
  expect(view).toContain('CreditMarkTile(tile: tile')
  expect(view).toContain('CreditMarkTaps()')
  expect(view).toMatch(/\.disabled\(finishing\)/)
  expect(view).not.toMatch(/\.disabled\(unanswered/)
  expect(view).toContain('.task(id: model.revision)')
  expect(view).not.toMatch(/TextField|DollarField/)
})

// Every sample read sits in a debug build, behind a debug detail.
function samplesOnlyBehindDetail(source: string): void {
  const reads = [
    ...source.matchAll(/\.sample\b|debugSample|creditsSample|sampleJSON/g),
  ]
  for (const read of reads) {
    const before = source.slice(0, read.index)
    expect(before.lastIndexOf('#if DEBUG')).toBeGreaterThan(
      before.lastIndexOf('#endif'),
    )
    expect(source.slice(read.index - 12, read.index + 50)).toContain(
      'WalletScore.debugSample(model.screenshotDetail)',
    )
  }
}

test('the score hand-off reads the real score, and a sample only behind a debug detail', async () => {
  const credits = await swift('ScoreCreditsView.swift')
  expect(
    block(credits, 'private func scoreCredits() async -> WalletScore.Credits?'),
  ).toMatch(/model\.cachedScore[\s\S]*model\.walletScore\(\)/)
  samplesOnlyBehindDetail(credits)
  const flow = await swift('AddCardsFlow.swift')
  expect(block(flow, 'private func scoreOpen() -> String?')).toContain(
    'model.walletHome.score?.open',
  )
  const toAnswer = block(flow, 'private func cardsToAnswer() -> [String]?')
  expect(toAnswer).toContain('model.cachedScore')
  expect(toAnswer).toContain('unanswered.ids')
  expect(block(flow, 'private func creditsToAnswer(')).toContain(
    'model.cardSettings(id)',
  )
  samplesOnlyBehindDetail(flow)
})

test('adding cards ends on the credits step or the score', async () => {
  const flow = await swift('AddCardsFlow.swift')
  const landing = block(flow, 'private var landing: Route?')
  expect(landing).toContain('.scoreCredits')
  expect(landing).toContain('.score')
  expect(block(flow, 'private func done()')).toContain(
    'model.walletPath = [landing]',
  )
  expect(flow).toContain('SetupView(ids: added, finish: finishLabel)')
})
