import { readFile } from 'node:fs/promises'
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
  expect(moving).toContain('guard history.highestRank != nil else {')
  expect(moving).toContain('guard history.movesUp(to: rank.id) else { return }')
  const history = await swift('ScoreHistory.swift')
  expect(history).toMatch(
    /func movesUp\(to rank: ScoreRank\) -> Bool \{\s*guard let highest = saved\.highestRank else \{ return false \}\s*return rank\.place > highest\.place/,
  )
  expect(moving).toContain('ScoreHistory.shared.reached(rank)')
  expect(moving).toContain('ScoreBadge(rank: rank.id')
  expect(moving).toContain('ScoreShareButton(score: score)')
})

test('every quarterly stamp has an accessibility label, and the row hides with nothing to stamp', async () => {
  const stamps = await swift('ScoreStampsView.swift')
  expect(stamps).toContain('ForEach(1...4, id: \\.self)')
  expect(stamps).toContain('.accessibilityLabel(label(number))')
  expect(stamps).toContain(
    'if score.state == .ready, score.quarter != nil || !stamped.isEmpty {',
  )
  expect(stamps).toContain('return ScoreHistory.shared.stamps')
})
