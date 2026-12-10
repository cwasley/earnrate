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
      'walletPath',
      'walletPathSets',
      'walletRefusal',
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

test('Back on the credits step marks the rest not used, as Done does', async () => {
  const view = await swift('ScoreCreditsView.swift')
  const leave = block(view, '.onDisappear {')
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
  const landing = block(flow, 'private var landing: [Route]?')
  expect(landing).toContain(
    'return toAnswer.isEmpty ? [.score] : [.score, .scoreCredits]',
  )
  expect(landing).toContain(
    'if !before.isEmpty, added.contains(where: toAnswer.contains) { return [.score, .scoreCredits] }',
  )
  expect(block(flow, 'private func done()')).toContain(
    'model.walletPath = landing',
  )
  expect(flow).toContain('SetupView(ids: added, finish: finishLabel)')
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
  expect(links.match(/model\.showWallet\(\)/g)).toHaveLength(2)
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
