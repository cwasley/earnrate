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
    /ScoreBadge\(rank: shown[^)]*\)\s*\.accessibilityLabel\(rank\.spoken\)/,
  )
  expect(view).toContain('.accessibilityLabel(score.label)')
  expect(view).toContain('.accessibilityLabel(row.label)')
})

test('a summary row with nothing to open has no tap, and its chevron is kept invisible so the values line up', async () => {
  const view = await swift('ScoreView.swift')
  expect(view).toMatch(
    /if let opens = row\.opens \{\s*Button \{ open\(opens\) \} label: \{ ScoreRowLabel\(row: row\)\.dimmed\(dimmed\) \}[\s\S]*?\} else \{\s*ScoreRowLabel\(row: row\)\.dimmed\(dimmed\)\s*\}/,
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

test('while a score is worked out the screen mints in place of the number, never a lone spinner, and has no sentence', async () => {
  const view = await swift('ScoreView.swift')
  expect(view).not.toContain('ProgressView')
  expect(view.match(/score\.how/g)).toHaveLength(2)
  expect(view).toMatch(
    /if !model\.spending\.isEmpty && !model\.scoreStale \{\s*Section \{\s*FigureDetails\(title: score\.how\.title, lines: score\.how\.lines,\s*stale: model\.scoreStale, onlyYours: true\)/,
  )
  for (const gone of [
    'score.sentence',
    'HowItsWorkedOut',
    'UpdatingLine',
    'Updating…',
    'standIn',
  ])
    expect(view).not.toContain(gone)
  expect(view).toMatch(
    /\} else if noScore \{\s*Section \{\s*\} header: \{\s*StandInHero\(working: waiting/,
  )
  const standIn = block(view, 'private struct StandInHero')
  expect(standIn).toMatch(
    /if working \{\s*ScoreBadgeMinting\(size: \.large\)\s*WorkingWords\(value: 100, outOf: outOf, next: nil\)\s*\} else \{\s*ScoreBadgeOutline\(size: \.large\)/,
  )
  expect(standIn).toContain('Text("Couldn\'t work out your score.")')
  expect(block(view, 'private struct WorkingWords')).toMatch(
    /ZStack \{\s*VStack\(spacing: 14\) \{\s*ScoreFigure\(value: value, outOf: outOf\)\s*if let next \{ NextChip\(text: next\) \}\s*\}\s*\.hidden\(\)\s*Text\("Working out your score…"\)/,
  )
  expect(block(view, 'private struct MintingHero')).toMatch(
    /ScoreBadgeMinting\(size: \.large\)\s*WorkingWords\(value: score\.score \?\? 100, outOf: score\.outOf, next: score\.next\?\.text\)/,
  )
  expect(block(view, 'private struct ScoreHero')).toContain(
    'ScoreBadge(rank: shown, size: .large, reveal: reveal, from: from, minted: minted, held: covered)',
  )
})

test('a recalculation shows nothing for half a second, then mints for at least one shine with the rows dimmed, and lands from the old rank', async () => {
  const view = await swift('ScoreView.swift')
  expect(view).toContain(
    'private var recalculating: Bool { updating && !noScore }',
  )
  expect(view).toContain(
    'private static let quiet: Duration = .milliseconds(500)',
  )
  expect(view).toContain(
    'private static let shine: Duration = .milliseconds(1200)',
  )
  expect(view).toContain('.task(id: recalculating) { await recalculate() }')
  const run = block(view, 'private func recalculate() async')
  expect(run).toMatch(
    /before = score\s*try\? await Task\.sleep\(for: Self\.quiet\)\s*guard !Task\.isCancelled else \{ return \}\s*withAnimation\(\.easeInOut\(duration: 0\.3\)\) \{ mintingSince = \.now \}/,
  )
  expect(run).toMatch(
    /let left = Self\.shine - since\.duration\(to: \.now\)\s*if left > \.zero \{ try\? await Task\.sleep\(for: left\) \}/,
  )
  expect(run).toMatch(/\} else if old == new \{\s*before = nil\s*return\s*\}/)
  expect(run).toContain('let still = landsStill(new)')
  expect(run).toMatch(
    /guard since != nil else \{\s*landing = Landing\(id: landings, from: old, printed: false, still: still\)\s*return\s*\}\s*landings \+= 1\s*withAnimation\(\.easeInOut\(duration: 0\.3\)\) \{\s*landing = Landing\(id: landings, from: old, printed: true, still: still\)/,
  )
  expect(view).toContain(
    'ScoreHero(\n                                    score: score, rank: rank, shown: before?.rank?.id ?? rank.id, value: value,',
  )
  expect(
    block(view, 'private func landsStill(_ rank: ScoreRank) -> Bool'),
  ).toContain('return ScoreHistory.shared.movesUp(to: rank)')
  expect(view).toMatch(
    /if mintingSince != nil \{\s*MintingHero\(score: before \?\? score\)\s*} else {\s*(\/\/.*\s*)*ScoreHero\(/,
  )
  expect(view).toContain(
    'reveal: landing.map { !$0.still && $0.from != rank.id } ?? reveals(rank.id),',
  )
  expect(view).toContain('.id(landing?.id ?? 0)')
  expect(view).toContain('private var dimmed: Bool { mintingSince != nil }')
  expect(view).toContain(
    'private var drawn: WalletScore? { mintingSince != nil ? before ?? score : score }',
  )
  expect(view).toMatch(/List \{\s*if let score = drawn, !noScore \{/)
  expect(view).toMatch(/opacity\(on \? 0\.6 : 1\)/)
  expect(block(view, 'private struct ScoreFigure')).toContain(
    '.contentTransition(.numericText(value: Double(value)))',
  )
})

test('the badge that lands on the blank one prints its color, then rolls only if it reveals; it fades under Reduce Motion', async () => {
  const view = await swift('ScoreView.swift')
  expect(view).toMatch(
    /\.onChange\(of: waiting, initial: true\) \{ _, now in\s*guard now else \{ return \}\s*minted = true/,
  )
  const badge = await swift('ScoreBadge.swift')
  expect(badge).toContain('_prints = State(initialValue: minted && !still)')
  const print = block(badge, 'private func printColor()')
  expect(print).toMatch(
    /guard prints && motion else \{\s*withAnimation\(\.easeOut\(duration: 0\.4\)\) \{ printed = 1 \}/,
  )
  expect(print).toMatch(
    /\} completion: \{\s*blank = false\s*if rolled < 1 \{ roll\(delay: 0\) \}\s*\}/,
  )
  expect(badge).toContain('_blank = State(initialValue: minted && !still)')
  expect(badge).toContain('let printing = blank && prints && motion')
  expect(block(badge, 'struct ScoreBadgeMinting')).toContain(
    'if !reduceMotion && shine <= 1 {',
  )
  const face = block(badge, 'private struct BadgeFace')
  expect(face).toContain(
    'private var step: Double { Double(from.place - 1) + rolled * Double(rank.place - from.place) }',
  )
  expect(block(badge, 'private func roll(delay: Double = 0.35)')).toContain(
    'let ranks = abs(rank.place - (from?.place ?? 0))',
  )
})

test('"Working out your score…" shows only while a new score is on its way', async () => {
  const view = await swift('ScoreView.swift')
  expect(view).toMatch(
    /private var working: Bool \{\s*#if DEBUG\s*if debugMint \{ return debugHeld \}\s*if debugLanded != nil \{ return debugPhase == 1 \}\s*#endif\s*return model\.scoreStale && !model\.scoreFailed\s*\}/,
  )
  expect(view).toContain('private var waiting: Bool { noScore && working }')
  expect(view).toMatch(
    /private var updating: Bool \{\s*#if DEBUG\s*if debugLanded != nil \{ return working \}\s*#endif\s*return working && /,
  )
  expect(view).toContain('if let score, !noScore {')
  const model = await swift('AppModel.swift')
  const run = block(model, 'private func workOutScore(')
  expect(run).toMatch(
    /scoreFailed = false\s*do \{[\s\S]*\} catch \{[^}]*if key == scoreKey\(\) && !\(error is CancellationError\) \{\s*scoreFailed = true\s*scoreLanded\(\)\s*\}\s*throw error/,
  )
  const marks = [
    ...model.matchAll(
      /scoreStale = !scoreShown\(scoreKey\((?:current)?\)\)\n\s*(.*)/g,
    ),
  ]
  expect(marks.length).toBeGreaterThan(1)
  for (const [, next] of marks) expect(next).toBe('scoreFailed = false')
})

test('only a first score rolls the badge up from 1x, never one beside Moving up', async () => {
  const view = await swift('ScoreView.swift')
  expect(view).not.toContain('stoodIn')
  expect(view).toMatch(
    /minted: landing\?\.printed \?\? minted, covered: covered,\s*held: \{[^\n]*\}\s*\)\s*\.id\(landing\?\.id \?\? 0\)\s*\.onAppear \{\s*minted = false\s*if !covered \{ firstScore = false \}\s*\}\s*\.onChange\(of: covered\) \{\s*if !covered \{ firstScore = false \}\s*\}/,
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
  expect(view).toMatch(
    /\.onChange\(of: waiting, initial: true\) \{ _, now in\s*guard now else \{ return \}\s*minted = true\s*landing = nil\s*before = nil\s*mintingSince = nil\s*\}/,
  )
  expect(view).toMatch(/guard debugMint else \{ return \}\s*firstScore = true/)
  expect(block(view, 'private struct StandInHero')).not.toContain('reveal')
})

test('the reveal waits until no sheet covers the score screen, Add cards until it has finished closing, and while the app is away', async () => {
  const view = await swift('ScoreView.swift')
  expect(view).toContain(
    'private var covered: Bool { sheetOver || model.addCardsOnScreen }',
  )
  expect(block(view, 'private var sheetOver: Bool')).toMatch(
    /model\.addingCards \|\| model\.showingSettings\s*\|\| model\.showingWelcome \|\| model\.showingDealsUpdate \|\| model\.incoming != nil \|\| model\.webPage != nil/,
  )
  const flow = await swift('AddCardsFlow.swift')
  expect(flow).toMatch(/\.onAppear \{[^}]*model\.addCardsOnScreen = true\s*\}/)
  expect(flow).toMatch(
    /\.onDisappear \{[^}]*model\.addCardsOnScreen = false\s*\}/,
  )
  const badge = await swift('ScoreBadge.swift')
  expect(badge).toContain(
    'private var paused: Bool { held || scenePhase != .active }',
  )
  expect(badge).toMatch(
    /\.onAppear \{\s*visible = true\s*if !paused \{ begin\(\) \}\s*\}\s*(\/\/.*\s*)*\.onChange\(of: paused\) \{\s*if !paused && visible \{ begin\(delay: 0\) \}\s*\}/,
  )
  expect(badge).toMatch(
    /\.onChange\(of: rank\) \{\s*guard reveal else \{ return \}\s*rolled = 0\s*(\/\/.*\s*)*if !paused && visible \{ Task \{ roll\(\) \} \}/,
  )
})

test("another wallet's last score never stands in: emptying or replacing the wallet marks it until the next score", async () => {
  const history = await swift('ScoreHistory.swift')
  expect(history).toContain('var otherWallet: Bool?')
  expect(history).not.toContain('standIn')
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
  expect(move).toContain('show(nil, for: nil)')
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
      /#if DEBUG\s*(?:if debugMint && debugHeld \{ return nil \}\s*)?(?:if let landed = debugLanded, debugPhase == 2 \{ return landed \}\s*)?if let sample = WalletScore\.debugSample\(model\.screenshotDetail\) \{ return sample \}\s*#endif/,
    )
    samplesOnlyBehindDetail(source)
  }
})

test("a score and its from-scratch best are cached under their own keys, so one asked between a wallet save and its revision isn't the old wallet's", async () => {
  const model = await swift('AppModel.swift')
  const score = block(model, 'func walletScore() async throws -> WalletScore?')
  expect(score).toMatch(/let key = scoreKey\(\)/)
  expect(block(model, 'private func cardPart(')).toContain(
    'slow("score|\\(key)", "walletScore"',
  )
  expect(block(model, 'private func workOutScore(')).toContain(
    'slow("score-first|\\(key)", "walletScore"',
  )
  const scratch = block(model, 'private func scoreScratch(')
  expect(scratch).toMatch(
    /let sent = given \?\? sending\(\)\s*let key = scratchKey\(sent\)/,
  )
  expect(scratch).toContain('slow("score-scratch|\\(key)", "scoreScratch"')
  expect(model).not.toMatch(/slow\("score(-scratch)?",/)
})

test('every answer kept under a wallet key was worked out from that exact wallet, read once before any wait', async () => {
  const model = await swift('AppModel.swift')
  const slow = block(model, 'private func slow(')
  expect(slow).toMatch(
    /let at = revision\s*let sent = sent \?\? sending\(\)\s*let task = Task \{ try await raw\(name, fields, wallet: true, worker: true, sent: sent\) \}/,
  )
  const raw = block(model, 'private func raw(')
  expect(raw).toContain('let given = withWallet ? sent ?? sending() : nil')
  expect(raw).not.toContain('wallet.load()')
  const run = block(model, 'private func workOutScore(')
  expect(run).toMatch(
    /let sent = sending\(\)\s*guard key == scoreKey\(sent\) else \{ throw CancellationError\(\) \}/,
  )
  expect(run).toContain('"walletScore", fields, sent: sent)')
  expect(run).toContain('try await scoreScratch(sent)')
  expect(block(model, 'private func scoreScratch(')).toContain(
    '"scoreScratch", ["today": Day.text(.now)], sent: sent)',
  )
  for (const [ask, key] of [
    ['func nextCardData(', 'slow(nextKey(sent, filters), "nextCard"'],
    ['func bestSetups()', 'slow(setupsKey(sent), "bestSetups"'],
  ] as const) {
    const body = block(model, ask)
    expect(body).toContain('let sent = sending()')
    expect(body.split('sending()')).toHaveLength(2)
    expect(body).toContain(key)
    expect(body).toContain('sent: sent)')
  }
  for (const ask of ['func nextCard()', 'func warmNextCardChips()']) {
    const body = block(model, ask)
    expect(body).toContain('await nextCardData(')
    expect(body).not.toContain('sending()')
  }
  const keep = block(model, 'private func keep(')
  expect(keep).toMatch(
    /done\[key\] = data\s*guard key\.hasPrefix\("score"\) else \{ return \}\s*scoresUsed\.removeAll \{ \$0 == key \}\s*scoresUsed\.append\(key\)\s*while scoresUsed\.count > Self\.scoresKept \{ done\[scoresUsed\.removeFirst\(\)\] = nil \}/,
  )
  expect(model).toContain('private static let scoresKept = 8')
  expect(slow).toMatch(/if let ready = done\[key\] \{\s*keep\(key, ready\)/)
  expect(slow).toContain('if revision == at || own { keep(key, data) }')
  expect(model).not.toMatch(/done\[key\] = data\s*\n\s*return data/)
  for (const key of [
    'private func scoreKey(',
    'private func scratchKey(',
    'private func unmarkedKey(',
  ]) {
    const body = block(model, key)
    expect(body).toContain('let sent = sent ?? sending()')
    expect(body).not.toContain('wallet.load()')
  }
})

test('the score screen and the wallet tile refresh the score for the wallet as it is, only while on top', async () => {
  const view = await swift('ScoreView.swift')
  expect(view).toMatch(
    /\.task\(id: asks \? model\.revision : nil\) \{\s*(\/\/.*\s*)*try\? await Task\.sleep\(for: \.milliseconds\(50\)\)\s*if asks && model\.scoreStale \{ _ = try\? await model\.walletScore\(\) \}/,
  )
  expect(block(view, 'private var inSight: Bool')).toContain(
    'model.tab == .wallet && model.walletPath.last == .score && !sheetOver',
  )
  expect(view).toMatch(
    /if ScoreHistory\.shared\.fellWithNewData\(score\) \{\s*Section \{\s*Text\(score\.dataChanged\)/,
  )
  const wallet = await swift('WalletTab.swift')
  expect(wallet).toMatch(
    /\.task\(id: \[model\.revision, asks \? 1 : 0\]\) \{[^}]*model\.walletWorth\(\)\s*guard !Task\.isCancelled, at == model\.spendingRevision else \{ return \}\s*worth = result\s*worthRevision = at\s*if asks && model\.scoreStale \{ _ = try\? await model\.walletScore\(\) \}/,
  )
  expect(wallet).toContain(
    'private var asks: Bool { onTop && model.savingCredits == 0 }',
  )
  expect(block(wallet, 'private var onTop: Bool')).toContain(
    'model.tab == .wallet && model.walletPath.isEmpty && !model.addingCards',
  )
})

test('one score job at a time, the newest wins: a newer ask supersedes the waiting one, and a change never drops a score still running', async () => {
  const model = await swift('AppModel.swift')
  const score = block(model, 'func walletScore() async throws -> WalletScore?')
  expect(score).toContain(
    'if let job = scoreJob, job.key == key { return try await job.task.value }',
  )
  expect(score).toMatch(
    /let before = scoreJob\?\.task\s*before\?\.cancel\(\)\s*let task = Task \{[^\n]*\n\s*_ = try\? await before\?\.value\s*try Task\.checkCancellation\(\)\s*guard let self, key == self\.scoreKey\(\) else \{ throw CancellationError\(\) \}/,
  )
  expect(score).toContain(
    'defer { if scoreJob?.task == task { scoreJob = nil } }',
  )
  expect(score).not.toContain('scoreJob?.key == key {')
  const run = block(model, 'private func workOutScore(')
  expect(run.indexOf('try Task.checkCancellation()')).toBeGreaterThan(
    run.indexOf('scoreScratch(sent)'),
  )
  expect(run.indexOf('try Task.checkCancellation()')).toBeLessThan(
    run.indexOf('"walletScore"'),
  )
  const forget = block(model, 'private func forgetAnswers(')
  expect(forget).toContain('done = done.filter')
  expect(forget).toContain('working = working.filter')
  expect(block(model, 'private static func ownKey(')).toContain(
    '["score|", "score-first|", "score-scratch|", "next|", "setups|"].contains { key.hasPrefix($0) }',
  )
  expect(model).not.toMatch(/working = \[:\]/)
})

test("the score on screen is judged by the key it was worked out for, not the last whole score's, so another wallet's first part never passes as current", async () => {
  const model = await swift('AppModel.swift')
  expect(model).toContain(
    '@ObservationIgnored private var shownKey: String? = ScoreFile.load().key',
  )
  expect(block(model, 'private func scoreShown(')).toContain(
    'shownKey == key && (cachedScore?.cardPending != true || pendingKey == key || heldKey == key)',
  )
  expect(block(model, 'private func scoreShown(')).not.toContain('scoreSaved')
  expect(block(model, 'private func show(')).toMatch(
    /cachedScore = score\s*shownKey = key/,
  )
  expect(model.match(/cachedScore = /g)).toHaveLength(1)
  expect(model.match(/shownKey = /g)).toHaveLength(1)
  const run = block(model, 'private func workOutScore(')
  expect(run).toMatch(
    /guard key == scoreKey\(\) else \{ return score \}\s*show\(score, for: key\)\s*if holdsForPower \{[\s\S]*?\}\s*heldKey = nil\s*pendingKey = key/,
  )
  expect(run).toMatch(
    /defer \{\s*if pendingKey == key \{ pendingKey = nil \}\s*(\/\/.*\s*)*if hasCards \{ scoreStale = !scoreShown\(scoreKey\(\)\) \}\s*\}/,
  )
  expect(
    block(model, 'func walletScore() async throws -> WalletScore?'),
  ).toMatch(
    /if scoreSaved\.key == key \{\s*show\(scoreSaved\.score, for: key\)/,
  )
})

test("a card part that fails is tried once more, then the row shows without its points and nothing's left pending", async () => {
  const model = await swift('AppModel.swift')
  expect(block(model, 'private func workOutScore(')).toContain(
    'score = try await cardPart(key, fields, sent: sent, first: score)',
  )
  const part = block(model, 'private func cardPart(')
  expect(part).toMatch(
    /for again in \[false, true\] \{\s*if again \{\s*try await Task\.sleep\(for: \.seconds\(1\)\)\s*guard key == scoreKey\(\) else \{ throw CancellationError\(\) \}/,
  )
  expect(part).toContain(
    'slow("score|\\(key)", "walletScore", fields, sent: sent)',
  )
  expect(part).toMatch(
    /\} catch is CancellationError \{\s*throw CancellationError\(\)\s*\} catch \{\}/,
  )
  expect(part).toMatch(
    /var settled = first\s*settled\?\.cardPending = nil\s*return settled\s*\}$/,
  )
  expect(part).not.toContain('scoreFailed')
})

test("the card to add's chip keeps its room on the screen once it has had it, so a 0-point landing doesn't lose a line", async () => {
  const view = await swift('ScoreView.swift')
  expect(view).toContain(
    'RaiseRowLabel(row: row, pending: row.kind == .card && (score.cardPending == true || cardRoom))',
  )
  expect(view).toMatch(
    /\.onChange\(of: score\?\.cardPending == true, initial: true\) \{ _, now in\s*if now \{ cardRoom = true \}\s*\}/,
  )
  expect(view.match(/cardRoom = true/g)).toHaveLength(1)
  expect(view).toContain('@State private var cardRoom = false')
})

test("the card to add's chip lines up with the other rows' chips at every size", async () => {
  const view = await swift('ScoreView.swift')
  const row = block(view, 'private struct RaiseRowLabel: View')
  expect(row).toContain(
    'ZStack(alignment: size.isAccessibilitySize ? .leading : .trailing) {',
  )
  expect(row).toContain(
    'AnyLayout(VStackLayout(alignment: .leading, spacing: 6))',
  )
})

test("Low Power Mode holds the warm-up's Next card and Best setups and the score's card part until the score screen opens or it turns off, and changes nothing they work out", async () => {
  const model = await swift('AppModel.swift')
  expect(block(model, 'var holdsForPower: Bool')).toContain(
    'Self.lowPower && !(tab == .wallet && walletPath.last == .score)',
  )
  expect(block(model, 'private static var lowPower: Bool')).toContain(
    'return ProcessInfo.processInfo.isLowPowerModeEnabled',
  )
  const run = block(model, 'private func workOutScore(')
  expect(run).toMatch(
    /show\(score, for: key\)\s*if holdsForPower \{[\s\S]*?heldKey = key\s*scoreStale = false\s*scoreLanded\(\)\s*return score\s*\}\s*heldKey = nil\s*pendingKey = key/,
  )
  const held = run.slice(
    run.indexOf('if holdsForPower {'),
    run.indexOf('heldKey = nil'),
  )
  expect(held).not.toContain('scoreSaved')
  const warm = block(model, 'private func warmUp(')
  expect(warm).toMatch(
    /self\.powerSkipped = self\.holdsForPower\s*guard !self\.powerSkipped else \{ return \}\s*_ = try\? await self\.nextCard\(\)/,
  )
  expect(block(model, 'private func watchPower()')).toContain(
    'notifications(named: .NSProcessInfoPowerStateDidChange)',
  )
  expect(block(model, 'func powerChanged()')).toContain(
    'if !Self.lowPower { resumeHeld() }',
  )
  const app = await swift('EarnrateApp.swift')
  expect(app).toMatch(
    /if scenePhase == \.active \{[^}]*model\.powerChanged\(\)/,
  )
  const resume = block(model, 'private func resumeHeld()')
  expect(resume).toContain('let held = heldKey != nil && heldKey == scoreKey()')
  expect(resume).toContain('if held { Task { _ = try? await walletScore() } }')
  expect(resume).toContain('if powerSkipped { warmUp(after: .zero) }')
  const view = await swift('ScoreView.swift')
  expect(view).toMatch(
    /if asks && model\.scoreStale \{ _ = try\? await model\.walletScore\(\) \}\s*if asks \{ model\.scoreScreenOpened\(\) \}/,
  )
  for (const screen of ['NextCardTab.swift', 'BestSetupsView.swift'])
    expect(await swift(screen)).not.toContain('holdsForPower')
  for (const reset of ['private func forgetScore()', 'func startScoreOver()'])
    expect(block(model, reset)).toContain('heldKey = nil')
})
