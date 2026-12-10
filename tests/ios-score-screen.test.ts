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
  expect(tile).toContain('score?.rank == nil ? nil : .score')
  expect(tile).not.toContain('.scoreCredits')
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

test('a summary row with nothing to open has no tap, and its chevron is kept invisible so the values line up', async () => {
  const view = await swift('ScoreView.swift')
  expect(view).toMatch(
    /if let opens = row\.opens \{\s*Button \{ open\(opens\) \} label: \{ ScoreRowLabel\(row: row\) \}[\s\S]*?\} else \{\s*ScoreRowLabel\(row: row\)\s*\}/,
  )
  expect(block(view, 'private struct ScoreRowLabel')).toMatch(
    /RowChevron\(\)\s*\.opacity\(row\.opens != nil \? 1 : 0\)/,
  )
})

test("a summary row's detail runs under its name and value, across the row", async () => {
  const label = block(
    await swift('ScoreView.swift'),
    'private struct ScoreRowLabel',
  )
  expect(label).toMatch(
    /VStack\(alignment: \.leading, spacing: 2\) \{\s*HStack\(alignment: \.firstTextBaseline, spacing: 8\) \{\s*Text\(row\.label\)[\s\S]*?if !size\.isAccessibilitySize \{ value\.fixedSize\(\) \}\s*\}\s*if size\.isAccessibilitySize \{ value \}\s*if !row\.detail\.isEmpty \{\s*Text\(row\.detail\)/,
  )
})

test('while a score is worked out the screen stands in for it, never a lone spinner', async () => {
  const view = await swift('ScoreView.swift')
  expect(view).not.toContain('ProgressView')
  expect(view).toMatch(
    /if updating \{\s*UpdatingLine\(\)\s*\} else \{\s*Text\(score\.sentence\)/,
  )
  expect(view).toMatch(/\} else if noScore \{\s*let stored = standIn/)
  expect(block(view, 'private var standIn: ScoreHistory.Month?')).toContain(
    'return waiting ? ScoreHistory.shared.standIn : nil',
  )
  const standIn = block(view, 'private struct StandInHero')
  expect(standIn).toContain('ScoreBadge(rank: stored.rank, size: .large)')
  expect(standIn).toMatch(
    /if working \{\s*ScoreBadgeMinting\(size: \.large\)\s*\} else \{\s*ScoreBadgeOutline\(size: \.large\)\s*\}/,
  )
  expect(standIn).toContain(
    'Text(working ? "Working out your score…" : "Couldn\'t work out your score.")',
  )
  expect(block(view, 'private struct ScoreHero')).toContain(
    'ScoreBadge(rank: rank.id, size: .large, reveal: reveal, minted: minted, held: covered)',
  )
})

test('the badge that lands on the blank one prints its color, then rolls; it fades under Reduce Motion or with no roll', async () => {
  const view = await swift('ScoreView.swift')
  expect(view).toMatch(
    /\.onChange\(of: waiting && standIn == nil, initial: true\) \{ _, now in\s*if now \{ minted = true \}/,
  )
  const badge = await swift('ScoreBadge.swift')
  expect(badge).toContain(
    '_prints = State(initialValue: minted && reveal && !still)',
  )
  const print = block(badge, 'private func printColor()')
  expect(print).toMatch(
    /guard prints && motion else \{\s*withAnimation\(\.easeOut\(duration: 0\.4\)\) \{ printed = 1 \}/,
  )
  expect(print).toMatch(
    /\} completion: \{\s*blank = false\s*roll\(delay: 0\)\s*\}/,
  )
  expect(badge).toContain('_blank = State(initialValue: minted && !still)')
  expect(badge).toContain('let printing = blank && prints && motion')
  expect(block(badge, 'struct ScoreBadgeMinting')).toContain(
    'if !reduceMotion && shine <= 1 {',
  )
})

test('"Updating…" and "Working out your score…" show only while a new score is on its way', async () => {
  const view = await swift('ScoreView.swift')
  expect(view).toMatch(
    /private var working: Bool \{\s*#if DEBUG\s*if debugMint \{ return debugHeld \}\s*#endif\s*return model\.scoreStale && !model\.scoreFailed\s*\}/,
  )
  expect(view).toContain('private var waiting: Bool { noScore && working }')
  expect(view).toMatch(/private var updating: Bool \{\s*working && /)
  expect(view).toContain('if let score, !noScore {')
  const model = await swift('AppModel.swift')
  const score = block(model, 'func walletScore() async throws -> WalletScore?')
  expect(score).toMatch(
    /scoreFailed = false\s*do \{[\s\S]*\} catch \{[^}]*if key == scoreKey\(\) \{ scoreFailed = true \}\s*throw error/,
  )
  const marks = [
    ...model.matchAll(/scoreStale = scoreSaved\.key != scoreKey\(\)\n\s*(.*)/g),
  ]
  expect(marks.length).toBeGreaterThan(1)
  for (const [, next] of marks) expect(next).toBe('scoreFailed = false')
})

test('only a first score over the outline rolls the badge up, never one replacing a stand-in or beside Moving up', async () => {
  const view = await swift('ScoreView.swift')
  expect(view).not.toContain('stoodIn')
  expect(view).toMatch(
    /reveal: reveals\(rank\.id\), minted: minted, covered: covered,\s*held: \{[^\n]*\}\s*\)\s*\.onAppear \{\s*minted = false\s*if !covered \{ firstScore = false \}\s*\}\s*\.onChange\(of: covered\) \{\s*if !covered \{ firstScore = false \}\s*\}/,
  )
  expect(
    block(view, 'private func reveals(_ rank: ScoreRank) -> Bool'),
  ).toMatch(
    /#endif\s*return firstScore && !ScoreHistory\.shared\.movesUp\(to: rank\)/,
  )
  expect(view).toMatch(
    /\.onChange\(of: waiting && ScoreHistory\.shared\.months\.isEmpty, initial: true\) \{ _, now in\s*if now \{ firstScore = true \}/,
  )
  expect(view.match(/firstScore = true/g)).toHaveLength(2)
  expect(view).toMatch(/guard debugMint else \{ return \}\s*firstScore = true/)
  expect(block(view, 'private struct StandInHero')).not.toContain('reveal')
})

test('the reveal waits until no sheet covers the score screen, Add cards until it has finished closing', async () => {
  const view = await swift('ScoreView.swift')
  expect(block(view, 'private var covered: Bool')).toMatch(
    /model\.addingCards \|\| model\.addCardsOnScreen \|\| model\.showingSettings\s*\|\| model\.showingWelcome \|\| model\.incoming != nil \|\| model\.webPage != nil/,
  )
  const flow = await swift('AddCardsFlow.swift')
  expect(flow).toMatch(/\.onAppear \{[^}]*model\.addCardsOnScreen = true\s*\}/)
  expect(flow).toMatch(
    /\.onDisappear \{[^}]*model\.addCardsOnScreen = false\s*\}/,
  )
  const badge = await swift('ScoreBadge.swift')
  expect(badge).toMatch(
    /\.onAppear \{\s*visible = true\s*if !held \{ begin\(\) \}\s*\}\s*\.onChange\(of: held\) \{\s*if !held && visible \{ begin\(\) \}\s*\}/,
  )
})

test("another wallet's last score never stands in: emptying or replacing the wallet marks it until the next score", async () => {
  const history = await swift('ScoreHistory.swift')
  expect(history).toContain('var otherWallet: Bool?')
  expect(history).toContain(
    'var standIn: Month? { saved.otherWallet == true ? nil : saved.months.last }',
  )
  expect(block(history, 'func record(')).toContain('next.otherWallet = nil')
  expect(block(history, 'func walletReplaced()')).toContain(
    'next.otherWallet = true',
  )
  const model = await swift('AppModel.swift')
  expect(block(model, 'private func forgetScore()')).toContain(
    'ScoreHistory.shared.walletReplaced()',
  )
  const move = block(model, 'func applyMove(')
  expect(move).toContain('if replace && refused == nil && scoreStale {')
  expect(move).toContain('cachedScore = nil')
  expect(move.indexOf('await change(')).toBeLessThan(
    move.indexOf('ScoreHistory.shared.walletReplaced()'),
  )
  const view = await swift('ScoreView.swift')
  expect(view).not.toContain('months.last')
})

test('the score screen keeps the share call another file owns', async () => {
  const view = await swift('ScoreView.swift')
  expect(view).toContain('ScoreShareButton(score: score)')
})

test("this quarter's to-dos show their tag under the title", async () => {
  const label = block(
    await swift('ScoreView.swift'),
    'private struct RaiseRowLabel',
  )
  expect(label).toMatch(/if let tag = row\.tag \{\s*QuarterTag\(text: tag\)/)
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
      /#if DEBUG\s*(?:if debugMint && debugHeld \{ return nil \}\s*)?if let sample = WalletScore\.debugSample\(model\.screenshotDetail\) \{ return sample \}\s*#endif/,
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
