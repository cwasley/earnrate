import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const SWIFT = path.join(ROOT, 'ios/earnrate/earnrate')

const swift = (file: string) => readFile(path.join(SWIFT, file), 'utf8')

test('moving up never notifies', async () => {
  const moving = await swift('MovingUpView.swift')
  expect(moving).not.toMatch(/UNUserNotificationCenter|UserNotifications/)
})

test('moving up shows only above the highest rank reached, and the first score sets it quietly', async () => {
  const moving = await swift('MovingUpView.swift')
  expect(moving).toMatch(
    /let movesUp = history\.movesUp\(to: rank\.id\)\s*history\.record\(score\)\s*guard movesUp else \{ return \}\s*shown = score/,
  )
  const history = await swift('ScoreHistory.swift')
  expect(history).toMatch(
    /func movesUp\(to rank: ScoreRank\) -> Bool \{\s*guard let highest = saved\.highestRank else \{ return false \}\s*return rank\.place > highest\.place/,
  )
  expect(moving).toContain('ScoreHistory.shared.reached(rank)')
  expect(moving).toContain('ScoreBadge(rank: rank.id')
  expect(moving).toContain('ScoreShareButton(score: score)')
})

test("the quarter's stamps are gone from the screens, and older history still reads", async () => {
  const history = await swift('ScoreHistory.swift')
  expect(history).toContain('var stamps: [String] = []')
  for (const file of ['ScoreView.swift', 'ScoreModels.swift'])
    expect(await swift(file)).not.toMatch(/stamp|quarter:/i)
})

test('a score is recorded, and can bring up Moving up, only once it is seen on the score screen or My wallet', async () => {
  const sources = await Promise.all(
    (await readdir(SWIFT))
      .filter((file) => file.endsWith('.swift'))
      .map(async (file) => [file, await swift(file)] as const),
  )
  const recording = sources
    .filter(
      ([, source]) =>
        source.includes('ScoreHistory.shared') &&
        /\.record\(score\)/.test(source),
    )
    .map(([file]) => file)
  expect(recording).toEqual(['MovingUpView.swift'])
  const model = await swift('AppModel.swift')
  expect(model).not.toMatch(/ScoreHistory\.shared\.record\(/)
  const moving = await swift('MovingUpView.swift')
  expect(moving).toMatch(
    /static func showsScore\(_ path: \[Route\]\) -> Bool \{\s*path\.isEmpty \|\| path\.last == \.score\s*\}/,
  )
  expect(moving).toMatch(
    /inSight: model\.tab == \.wallet && Self\.showsScore\(model\.walletPath\)\s*&& !model\.addingCards && !model\.addCardsOnScreen && !model\.showingSettings\s*&& !model\.showingWelcome && !model\.showingDealsUpdate && model\.incoming == nil && model\.webPage == nil/,
  )
  const check = moving.slice(moving.indexOf('private func check('))
  expect(check).toMatch(
    /guard shown == nil, now\.fresh, now\.inSight, let score = now\.score, let rank = score\.rank else \{ return \}/,
  )
  expect(check.indexOf('now.inSight')).toBeLessThan(
    check.indexOf('history.record(score)'),
  )
  expect(moving).toContain('.onChange(of: moment, initial: true)')
})

test('before any score is seen, a stale one never stands in: the first score mints, then rolls', async () => {
  const view = await swift('ScoreView.swift')
  expect(view).toMatch(
    /private var noScore: Bool \{\s*guard model\.hasCards else \{ return false \}\s*guard let score else \{ return true \}\s*return working && score == model\.cachedScore && ScoreHistory\.shared\.months\.isEmpty\s*\}/,
  )
  expect(view).toMatch(
    /private var firstScore: Bool \{\s*get \{ ScoreHistory\.shared\.firstScorePending \}/,
  )
  const history = await swift('ScoreHistory.swift')
  expect(history).toMatch(
    /private init\(\) \{\s*saved = [^\n]*\n[^\n]*\n\s*firstScorePending = saved\.months\.isEmpty \|\| UserDefaults\.standard\.bool\(forKey: Self\.pendingKey\)\n\s*\}/,
  )
  expect(history).toMatch(
    /var firstScorePending = false \{\s*didSet \{ UserDefaults\.standard\.set\(firstScorePending, forKey: Self\.pendingKey\) \}/,
  )
  expect(history).toMatch(
    /func reached\(_ rank: ScoreRank\) \{\s*firstScorePending = false\s*guard rank\.place > /,
  )
  expect(history).toMatch(
    /func reset\(\) \{\s*save\(Saved\(\)\)\s*firstScorePending = true\s*\}/,
  )
})
