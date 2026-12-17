import { readdir, readFile } from 'node:fs/promises'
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
      'creditWords',
      'walletPath',
      'walletPathSets',
      'walletRefusal',
      'savingCredits',
    ]),
  )
  expect(view.match(/model\.edit\(/g)).toHaveLength(2)
  const save = block(view, 'private func save(')
  expect(save).toContain('model.edit(id, edit)')
  expect(block(view, 'private static func markRest(')).toContain(
    'model.edit(id, ["credits": "rest"])',
  )
  const saves = [...view.matchAll(/\bsave\(card\.id, (.+)\)$/gm)].map(
    (m) => m[1],
  )
  expect(saves.sort()).toEqual([
    '["credits": "all"], tapped: true',
    '["credits": "none"], tapped: true',
    '["credits": "rest"], ifUnanswered: true',
    'taps[card.id, default: CreditMarkTaps()].tap(tile), tapped: true',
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

test('Back on the credits step marks the rest not used, as Done does', async () => {
  const view = await swift('ScoreCreditsView.swift')
  expect(block(view, '.onDisappear {')).toContain('leave()')
  expect(view).toContain('.onChange(of: model.walletPath) { leave() }')
  const leave = block(view, 'private func leave()')
  expect(leave).toMatch(
    /guard !finished, Self\.wentBack\(from: entered, to: model\.walletPath\),\s*model\.walletPathSets == setsBefore else \{ return \}\s*finished = true/,
  )
  expect(leave).toContain('Self.markRest(model, ids, after: pending)')
  expect(block(view, '.onAppear {')).toMatch(
    /entered = model\.walletPath\s*setsBefore = model\.walletPathSets/,
  )
  const markRest = block(view, 'private static func markRest(')
  expect(markRest).toContain('await pending?.value')
  expect(markRest).toContain('tiles.contains(where: { $0.answer == nil })')
  expect(markRest).toMatch(
    /if let message = await model\.edit\(id, \["credits": "rest"\]\), model\.walletRefusal == nil \{\s*model\.walletRefusal = message/,
  )
  expect(await swift('WalletTab.swift')).toMatch(
    /\.refusalAlert\(\$model\.walletRefusal\)\s*\.movingUp\(\)/,
  )
  expect(block(view, 'private func finish()')).toMatch(
    /finished = true\s*onDone\(\)/,
  )
})

test("the credits step reuses card settings' tiles and the card page's grid", async () => {
  const view = await swift('ScoreCreditsView.swift')
  expect(view).toContain('let tiles = shownTiles(card)')
  expect(view).toContain('CreditGrid(items: tiles')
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
    block(
      credits,
      'private func scoreCredits() async -> (words: WalletScore.Credits?, asked: [String]?)',
    ),
  ).toMatch(/model\.cachedScore[\s\S]*model\.walletScore\(\)/)
  samplesOnlyBehindDetail(credits)
  const flow = await swift('AddCardsFlow.swift')
  expect(block(flow, 'private func scoreOpen() -> String?')).toContain(
    'model.walletHome.score?.open',
  )
  const toAnswer = block(flow, 'private func cardsToAnswer(')
  expect(toAnswer).toContain('model.cachedScore')
  expect(toAnswer).toContain('unanswered.ids')
  expect(block(flow, 'private func creditsToAnswer(')).toContain(
    'model.cardSettings(id)',
  )
  samplesOnlyBehindDetail(flow)
})

test('adding cards ends on the credits step or the score', async () => {
  const flow = await swift('AddCardsFlow.swift')
  const landing = block(flow, 'private func landing(')
  expect(landing).toContain(
    'return toAnswer.isEmpty ? [.score] : [.score, .scoreCredits]',
  )
  expect(landing).toContain(
    'if !before.isEmpty, added.contains(where: toAnswer.contains) { return [.score, .scoreCredits] }',
  )
  expect(block(flow, 'private func done(')).toMatch(
    /await land\(added, before, unanswered, credits: invitation == nil\)\s*dismiss\(\)/,
  )
  const land = block(flow, 'private func land(')
  expect(land).toContain('guard !model.addingCardsInPlace else { return }')
  expect(land).toMatch(
    /model\.tab = \.wallet\s*if let landing = landing\(added, before, unanswered, credits: credits\) \{ model\.walletPath = landing \}/,
  )
  expect(flow).toContain(
    'SetupView(ids: added, finish: finishLabel, working: closing || creditsChecking)',
  )
})

test('only the step just before the score says so; one with the credits step after it says Next', async () => {
  const flow = await swift('AddCardsFlow.swift')
  expect(flow).toContain(
    'private var finishLabel: String? { firstCards ? (creditsNext ? "Next" : scoreOpen()) : nil }',
  )
  const next = block(flow, 'private var creditsNext: Bool')
  expect(next).toContain(
    'guard firstCards, scoreOpen() != nil else { return false }',
  )
  expect(next).toContain(
    '(cardsToAnswer(added, unanswered) ?? []).contains(where: held.contains)',
  )
  expect(flow).toContain(
    'private var leadsOn: Bool { setup?.asksAnything == true || creditsNext }',
  )
  expect(flow).toContain('Button(leadsOn ? "Next" : "Done") { next() }')
  expect(flow).toContain(
    '.finishBar(added.isEmpty || leadsOn ? nil : finishLabel, working: closing || creditsChecking) { next() }',
  )
})

test("the last button stays busy until the first cards' credits are checked, so a quick tap can't skip the credits step's words", async () => {
  const flow = await swift('AddCardsFlow.swift')
  const checking = block(flow, 'private var creditsChecking: Bool')
  expect(checking).toContain(
    'firstCards && scoreOpen() != nil && cardsToAnswer(added, unanswered) == nil',
  )
  expect(flow).toContain('.allowsHitTesting(!working)')
})

test("the first cards' credits step opens with its words: the first score is worked out under the last step's busy button, not on a blank step", async () => {
  const flow = await swift('AddCardsFlow.swift')
  const done = block(flow, 'private func done(')
  expect(done).toContain('guard !closing else { return }')
  expect(done).toContain(
    'let wordsFirst = creditsNext && model.creditWords == nil',
  )
  expect(done).toMatch(
    /let closes = model\.sheetCloses\s*if wordsFirst \{ await firstScore\(\) \}\s*guard model\.sheetCloses == closes else \{ return \}[\s\S]*guard model\.sheetCloses == closes else \{ return \}\s*await land/,
  )
  const first = block(flow, 'private func firstScore()')
  expect(first).toMatch(
    /for _ in 0\.\.<100 where model\.savingCredits > 0 \{[\s\S]*\}\s*_ = try\? await model\.walletScore\(\)/,
  )
  const bar = block(flow, 'private struct FinishBar')
  expect(bar).toContain('.opacity(working ? 0 : 1)')
  expect(bar).toContain('if working { ProgressView().tint(.white) }')
  expect(bar).toContain('.allowsHitTesting(!working)')
  const setup = block(flow, 'struct SetupView')
  expect(setup).toContain('.disabled(working)')
  expect(setup).toContain('.finishBar(finish, working: working) { done() }')
  expect(flow).toMatch(
    /CardPicker\(added: \$added, before: before\)\s*\.disabled\(closing\)/,
  )
})

test('a swipe down with cards added ends where Close does, unless a tap from outside the app closed the sheet', async () => {
  const flow = await swift('AddCardsFlow.swift')
  expect(flow).toMatch(
    /\.onDisappear \{\s*swipedDown\(\)\s*model\.addingCardsInPlace = false/,
  )
  expect(flow).toMatch(
    /\.onAppear \{[^}]*closesAtOpen = model\.sheetCloses[^}]*\}/,
  )
  expect(flow).toContain(
    'Button("Close", systemImage: "xmark") {\n                            if added.isEmpty { dismiss() } else { done(invite: false) }',
  )
  expect(block(flow, 'private func done(')).toContain('closing = true')
  const swiped = block(flow, 'private func swipedDown()')
  expect(swiped).toMatch(
    /guard !closing, !added\.isEmpty \|\| model\.savingCredits > 0, !model\.addingCardsInPlace,\s*model\.sheetCloses == closesAtOpen else \{ return \}/,
  )
  expect(swiped).toContain('Task { await land(added, before, unanswered) }')
  expect(flow).not.toContain('interactiveDismissDisabled')
})

test('a card still being added when Add cards is swiped down lands as Done would, once its save ends', async () => {
  const swiped = block(
    await swift('AddCardsFlow.swift'),
    'private func swipedDown()',
  )
  expect(swiped).toMatch(
    /guard model\.savingCredits > 0 else \{\s*Task \{ await land\(added, before, unanswered\) \}\s*return\s*\}/,
  )
  expect(swiped).toMatch(
    /for _ in 0\.\.<100 where model\.savingCredits > 0 \{\s*try\? await Task\.sleep\(for: \.milliseconds\(50\)\)\s*\}\s*guard model\.tab == tab, model\.sheetCloses == closes else \{ return \}/,
  )
  expect(swiped).toContain(
    'let held = model.walletCards.map(\\.id).filter { !before.contains($0) }',
  )
  expect(swiped).toContain('await land(now, before, unanswered)')
})

test('only a real Back pop counts: a path replaced from outside the app or by a link marks nothing', async () => {
  const view = await swift('ScoreCreditsView.swift')
  expect(
    block(
      view,
      'static func wentBack(from entered: [Route], to now: [Route]) -> Bool',
    ),
  ).toContain(
    'entered.last == .scoreCredits && now == Array(entered.dropLast())',
  )
  const model = await swift('AppModel.swift')
  const go = block(model, 'func go(_ destination: Destination)')
  expect(go).not.toContain('walletPathSets')
  expect(go).not.toMatch(/\bwalletPath = /)
  expect(go).toContain('setWalletPath(')
  expect(block(model, 'private func setWalletPath(')).toMatch(
    /walletPathSets \+= 1\s*walletPath = path/,
  )
  expect(block(model, 'func showWallet()')).toMatch(
    /walletPathSets \+= 1\s*tab = \.wallet\s*walletPath = \[\]/,
  )
  expect(block(model, 'func startScoreOver()')).toMatch(
    /walletPathSets \+= 1\s*tab = \.wallet\s*walletPath = \[\.score\]/,
  )
  const links = await swift('LinkSheets.swift')
  expect(links).not.toContain('model.walletPath =')
  expect(links.match(/model\.showWallet\(\)/g)).toHaveLength(3)
  const sources = await Promise.all(
    (await readdir(SWIFT))
      .filter((file) => file.endsWith('.swift'))
      .map(async (file) => [file, await swift(file)] as const),
  )
  const setters = sources.flatMap(([file, source]) =>
    source
      .replace(/#if DEBUG[\s\S]*?#endif/g, '')
      .split('\n')
      .filter((line) => /\bwalletPath = \[/.test(line))
      .map(() => file),
  )
  expect(new Set(setters)).toEqual(new Set(['AppModel.swift']))
})

test('a credit tile changes the moment it is tapped, and a refused save puts it back', async () => {
  const settings = await swift('CardSettingsView.swift')
  const taps = block(settings, 'struct CreditMarkTaps')
  expect(taps).toContain(
    'ahead[tile.id] = tile.answer == "used" ? was : "used"',
  )
  expect(block(taps, 'mutating func saved(refused: Bool)')).toContain(
    'if refused { ahead = [:] }',
  )
  expect(block(taps, 'mutating func arrived()')).toContain(
    'if saving == 0 { ahead = [:] }',
  )
  const section = settings.slice(
    settings.indexOf('private struct CreditsSection'),
    settings.indexOf('struct CreditMarkTaps'),
  )
  expect(section).toContain('ForEach(taps.shown(credits.tiles))')
  expect(section).toContain('.onChange(of: credits.tiles) { taps.arrived() }')
  expect(section).toContain('taps.saved(refused: refused)')
  const fold = block(settings, 'struct CreditUseDisclosure')
  expect(fold).toContain('.onChange(of: marks.tiles) { taps.arrived() }')
  expect(fold).toContain('taps.saved(refused: message != nil)')
  const view = await swift('ScoreCreditsView.swift')
  expect(block(view, 'private func save(')).toContain(
    'if tapped { taps[id]?.saved(refused: message != nil || dropped) }',
  )
  expect(block(view, 'private func load(')).toContain(
    'for id in taps.keys { taps[id]?.arrived() }',
  )
})

test('what a credit was before the screen marked it changes only when its save lands, never for a refused or dropped tap', async () => {
  const taps = block(
    await swift('CardSettingsView.swift'),
    'struct CreditMarkTaps',
  )
  for (const head of [
    'mutating func tap(',
    'mutating func all(',
    'mutating func none(',
  ]) {
    const body = block(taps, head)
    expect(body).toContain('queued.append(')
    expect(body).not.toMatch(/\bbefore(\[|\s*=)/)
  }
  expect(block(taps, 'mutating func tap(')).toContain(
    'let was = next[tile.id] ?? nil',
  )
  expect(block(taps, 'mutating func saved(refused: Bool)')).toMatch(
    /let next = queued\.removeFirst\(\)\s*if refused \{\s*dropping = queued\.count\s*queued = \[\]\s*\} else \{\s*before = next\s*\}/,
  )
})

test("card settings' tiles hear a refusal in the same step as its count, so no tap lands on the refused answers", async () => {
  const settings = await swift('CardSettingsView.swift')
  const section = block(settings, 'private struct CreditsSection')
  expect(block(section, 'private func saving(')).toContain(
    'saveTiles(edit) { refused in taps.saved(refused: refused) }',
  )
  expect(section).not.toContain('await task.value')
})

test("a tile shown ahead of its save keeps VoiceOver's words for the answer, the engine's", async () => {
  const taps = block(
    await swift('CardSettingsView.swift'),
    'struct CreditMarkTaps',
  )
  expect(taps).toContain(
    'let state = tiles.first { $0.answer == answer }?.state ?? Self.stateWords[answer ?? ""] ?? ""',
  )
  const entry = await readFile(path.join(ROOT, 'ios/engine/entry.ts'), 'utf8')
  const words =
    /const STATE_WORDS = \{ used: '([^']+)', skipped: '([^']+)' \}/.exec(entry)
  const unanswered = /state: x\.answer === null \? '([^']+)'/.exec(entry)
  const [used, skipped, none] = [words?.[1], words?.[2], unanswered?.[1]]
  if (!used || !skipped || !none) throw new Error("No engine's state words")
  expect(taps).toContain(
    `static let stateWords = ["used": "${used}", "skipped": "${skipped}", "": "${none}"]`,
  )
})

test('a tap queued behind a refused save is dropped, so what is saved is what the tiles show', async () => {
  const settings = await swift('CardSettingsView.swift')
  expect(block(settings, 'private func saveCredits(')).toMatch(
    /let seen = tileRefusals[\s\S]*await before\?\.value\s*var refused = tileRefusals != seen[\s\S]*guard !refused else \{ return \}[\s\S]*if message != nil \{\s*refusal = message\s*tileRefusals \+= 1\s*refused = true\s*\}/,
  )
  const fold = block(settings, 'struct CreditUseDisclosure')
  expect(block(fold, 'private func save(')).toMatch(
    /let seen = refusals[\s\S]*await before\?\.value\s*guard refusals == seen else \{\s*taps\.saved\(refused: true\)\s*return\s*\}[\s\S]*refusals \+= 1/,
  )
  const save = block(
    await swift('ScoreCreditsView.swift'),
    'private func save(',
  )
  expect(save).toMatch(
    /let seen = refused\[id, default: 0\][\s\S]*await before\?\.value\s*var message: String\?\s*let dropped = tapped && refused\[id, default: 0\] != seen/,
  )
  expect(save).toContain(
    'guard !dropped, model.walletCards.contains(where: { $0.id == id }) else { return }',
  )
  expect(save).toContain('refused[id, default: 0] += 1')
})

test('the credits step lists its cards without waiting for a score, once any score has given it its words', async () => {
  const view = await swift('ScoreCreditsView.swift')
  const ask = block(
    view,
    'private func scoreCredits() async -> (words: WalletScore.Credits?, asked: [String]?)',
  )
  expect(ask).toMatch(
    /if !model\.scoreStale, let score = model\.cachedScore \{ return \(score\.credits, score\.credits\?\.cardIds\) \}\s*guard let unanswered = await unansweredCards\(\) else \{ return \(nil, nil\) \}\s*guard let words = model\.creditWords else \{/,
  )
  expect(ask).toContain('return (words, unanswered)')
  expect(ask.match(/model\.walletScore\(\)/g)).toHaveLength(1)
  const model = await swift('AppModel.swift')
  expect(model).toContain(
    'var creditWords: WalletScore.Credits? { cachedScore?.credits ?? scoreSaved.words }',
  )
  expect(model).toContain(
    'if let words = score?.credits { scoreSaved.words = words }',
  )
})

test('a comparison opened from a web link sets My wallet through setWalletPath, so the credits step tells it from Back', async () => {
  const model = await swift('AppModel.swift')
  const web = block(model, 'private func openWeb(')
  expect(web).toContain('setWalletPath([.compare(a, b)])')
  expect(web).not.toMatch(/\bwalletPath = /)
})

test('the score under the credits step asks once its answers are saved, Back included, not for each save', async () => {
  const view = await swift('ScoreCreditsView.swift')
  const leave = block(view, 'private func leave()')
  expect(leave).toMatch(
    /model\.savingCredits \+= 1\s*Task \{\s*await Self\.markRest\(model, ids, after: pending\)\s*model\.savingCredits -= 1/,
  )
  const save = block(view, 'private func save(')
  expect(save).toMatch(
    /let before = saving\s*let seen = refused\[id, default: 0\]\s*model\.savingCredits \+= 1/,
  )
  expect(save).toMatch(
    /defer \{\s*if tapped \{ taps\[id\]\?\.saved\(refused: message != nil \|\| dropped\) \}\s*model\.savingCredits -= 1\s*\}/,
  )
  const score = await swift('ScoreView.swift')
  expect(score).toContain(
    'private var asks: Bool { inSight && model.savingCredits == 0 }',
  )
})

test('the warm-up after a save works out a score only while the score is in sight, never under the credits step', async () => {
  const model = await swift('AppModel.swift')
  const sight = block(model, 'var scoreInSight: Bool')
  expect(sight).toContain(
    'tab == .wallet && MovingUpModifier.showsScore(walletPath) && savingCredits == 0',
  )
  expect(sight).toMatch(
    /!addingCards && !addCardsOnScreen && !showingSettings\s*&& !showingWelcome && incoming == nil && webPage == nil/,
  )
  const warm = block(model, 'private func warmUp(')
  expect(warm).toMatch(
    /if self\.scoreInSight && !self\.scoreFailed \{\s*_ = try\? await self\.walletScore\(\)\s*\}/,
  )
  expect(warm.match(/walletScore\(\)/g)).toHaveLength(1)
})

test('a score wanted soon goes first: Next card and Best setups wait for it to land, then run', async () => {
  const model = await swift('AppModel.swift')
  const soon = block(model, 'private var scoreSoon: Bool')
  expect(soon).toContain(
    'if addingCards && !addingCardsInPlace { return true }',
  )
  expect(soon).toMatch(
    /tab == \.wallet && \(MovingUpModifier\.showsScore\(walletPath\)\s*\|\| MovingUpModifier\.showsScore\(Array\(walletPath\.dropLast\(\)\)\)\)/,
  )
  const warm = block(model, 'private func warmUp(')
  expect(warm).toMatch(
    /\} else if self\.hasCards && self\.scoreSoon && !self\.scoreFailed && self\.scoreSaved\.key != self\.scoreKey\(\) \{\s*self\.warmingAfterScore = true\s*return\s*\}/,
  )
  expect(warm.indexOf('warmingAfterScore = true')).toBeLessThan(
    warm.indexOf('self.nextCard(all: false)'),
  )
  expect(block(model, 'private func scoreLanded()')).toContain(
    'if warmingAfterScore { warmUp(after: .zero) }',
  )
  const work = block(model, 'private func workOutScore(')
  expect(work).toMatch(/scoreStale = false\s*scoreLanded\(\)/)
  expect(work).toMatch(/scoreFailed = true\s*scoreLanded\(\)/)
  expect(model).toContain(
    'didSet { if tab != oldValue && warmingAfterScore { warmUp(after: .zero) } }',
  )
})

test("Add cards' setup answers and Settings' saves count as saving too, so the score they close onto asks once they're saved", async () => {
  const counted = (edit: string) =>
    new RegExp(
      `model\\.savingCredits \\+= 1\\s*Task \\{\\s*refusal = await model\\.${edit}\\s*model\\.savingCredits -= 1\\s*\\}`,
    )
  const add = await swift('AddCardsFlow.swift')
  const setup = block(add, 'struct SetupView')
  expect(block(setup, 'private func save(')).toMatch(
    counted('edit\\(id, edit\\)'),
  )
  const members = block(add, 'struct MembershipControls')
  expect(block(members, 'private func save(')).toMatch(
    counted('editSettings\\(edit\\)'),
  )
  const sheet = block(
    await swift('WalletSettingsSheet.swift'),
    'struct WalletSettingsSheet',
  )
  expect(block(sheet, 'private func save(')).toMatch(
    counted('editSettings\\(edit\\)'),
  )
  for (const view of [setup, members, sheet]) {
    expect(view).not.toMatch(/Task \{ refusal = await model\.edit/)
  }
})

test("the card page's Credits you use, Past cards and Add cards' taps count as saving too, from the tap until the save lands", async () => {
  const settings = await swift('CardSettingsView.swift')
  const fold = block(settings, 'struct CreditUseDisclosure')
  expect(block(fold, 'private func save(')).toMatch(
    /model\.savingCredits \+= 1\s*saving = Task \{\s*defer \{ model\.savingCredits -= 1 \}\s*await before\?\.value/,
  )
  const past = block(await swift('PastCardsView.swift'), 'struct PastCardsView')
  expect(block(past, 'private func save(')).toMatch(
    /model\.savingCredits \+= 1\s*Task \{\s*refusal = await model\.editPastCards\(edit\)\s*model\.savingCredits -= 1\s*\}/,
  )
  const picker = block(
    await swift('AddCardsFlow.swift'),
    'private struct CardPicker',
  )
  expect(block(picker, 'private func toggle(')).toMatch(
    /model\.savingCredits \+= 1\s*Task \{\s*defer \{ model\.savingCredits -= 1 \}\s*if held\.contains\(id\)/,
  )
})

test("card settings' saves count as saving too, so Back to the score after a pick or an activation asks once", async () => {
  const settings = await swift('CardSettingsView.swift')
  expect(block(settings, 'private func save(')).toMatch(
    /model\.savingCredits \+= 1\s*Task \{\s*refusal = await model\.edit\(id, edit\)\s*model\.savingCredits -= 1\s*\}/,
  )
  expect(block(settings, 'private func saveCredits(')).toMatch(
    /let before = savingCredits\s*let seen = tileRefusals\s*model\.savingCredits \+= 1\s*savingCredits = Task \{[\s\S]*defer \{\s*saved\(refused\)\s*model\.savingCredits -= 1\s*\}/,
  )
})
