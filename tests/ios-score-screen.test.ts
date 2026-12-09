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

test('the score screen keeps the stamps and share calls other files own', async () => {
  const view = await swift('ScoreView.swift')
  expect(view).toContain('ScoreStampsView(score: score)')
  expect(view).toContain('ScoreShareButton(score: score)')
})

test('each screen reads the debug score in one private function that has none in a release build', async () => {
  for (const file of ['ScoreView.swift', 'WalletTab.swift']) {
    const source = await swift(file)
    const fn = block(source, 'private func currentScore() -> WalletScore?')
    expect(fn).toMatch(/#if DEBUG[\s\S]*#else\s*nil\s*#endif/)
    const rest = source.replace(fn, '')
    expect(rest).not.toMatch(/\.sample\b|debugSample|creditsSample/)
  }
})
