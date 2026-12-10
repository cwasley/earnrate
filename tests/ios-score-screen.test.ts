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

test("My wallet keeps the year's dollars, with the rank badge beside them and never the score", async () => {
  const wallet = await swift('WalletTab.swift')
  const tile = block(wallet, 'struct WorthTile')
  expect(tile).toContain('Text(worth.value)')
  expect(tile).toContain('ScoreBadge(rank: rank.id, size: .small)')
  for (const shown of [
    'score.score',
    'score.label',
    'score.outOf',
    'score.sentence',
  ])
    expect(tile).not.toContain(shown)
  expect(tile).toMatch(/: \.score\b/)
  expect(tile).toContain('.scoreCredits')
  expect(tile).toContain('credits.button')
  expect(wallet).toMatch(
    /if let worth, !home\.cards\.isEmpty \{[\s\S]*?WorthTile\(/,
  )
})

test("the score screen's badge is read as the rank's spoken words", async () => {
  const view = await swift('ScoreView.swift')
  expect(view).toMatch(
    /ScoreBadge\(rank: rank\.id[^)]*\)\s*\.accessibilityLabel\(rank\.spoken\)/,
  )
  expect(view).toContain('.accessibilityLabel(score.label)')
  expect(view).toContain('.accessibilityLabel(row.label)')
})

test('a summary row with nothing to open has no tap and no chevron', async () => {
  const view = await swift('ScoreView.swift')
  expect(view).toMatch(
    /if let opens = row\.opens \{\s*Button \{ open\(opens\) \} label: \{ ScoreRowLabel\(row: row\) \}[\s\S]*?\} else \{\s*ScoreRowLabel\(row: row\)\s*\}/,
  )
  expect(block(view, 'private struct ScoreRowLabel')).toContain(
    'if row.opens != nil { RowChevron() }',
  )
})

test('the score screen keeps the stamps and share calls other files own', async () => {
  const view = await swift('ScoreView.swift')
  expect(view).toContain('ScoreStampsView(score: score)')
  expect(view).toContain('ScoreShareButton(score: score)')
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

test('each screen shows the real score, and a sample only behind a debug detail', async () => {
  for (const file of ['ScoreView.swift', 'WalletTab.swift']) {
    const source = await swift(file)
    const fn = block(source, 'private func currentScore() -> WalletScore?')
    expect(fn).toContain('return model.cachedScore')
    expect(fn).toMatch(
      /#if DEBUG\s*if let sample = WalletScore\.debugSample\(model\.screenshotDetail\) \{ return sample \}\s*#endif/,
    )
    samplesOnlyBehindDetail(source)
  }
})

test("a score and its from-scratch best are cached under their own keys, so one asked between a wallet save and its revision isn't the old wallet's", async () => {
  const model = await swift('AppModel.swift')
  const score = block(model, 'func walletScore() async throws -> WalletScore?')
  expect(score).toMatch(/let key = scoreKey\(\)/)
  expect(score).toContain('slow("score|\\(key)", "walletScore"')
  const scratch = block(model, 'private func scoreScratch()')
  expect(scratch).toMatch(/let key = scratchKey\(\)/)
  expect(scratch).toContain('slow("score-scratch|\\(key)", "scoreScratch"')
  expect(model).not.toMatch(/slow\("score(-scratch)?",/)
})

test('the score screen and the wallet tile refresh the score for the wallet as it is', async () => {
  const view = await swift('ScoreView.swift')
  expect(view).toMatch(
    /\.task\(id: model\.revision\) \{\s*if model\.scoreStale \{ try\? await model\.walletScore\(\) \}/,
  )
  expect(view).toMatch(
    /if ScoreHistory\.shared\.fellWithNewData\(score\) \{\s*Text\(score\.dataChanged\)/,
  )
  const wallet = await swift('WalletTab.swift')
  expect(wallet).toMatch(
    /\.task\(id: model\.revision\) \{[^}]*model\.walletWorth\(\)\s*if model\.scoreStale \{ try\? await model\.walletScore\(\) \}/,
  )
})
