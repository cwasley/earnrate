import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const SWIFT = path.join(ROOT, 'ios/earnrate/earnrate')

const swift = (file: string) => readFile(path.join(SWIFT, file), 'utf8')

test('the score picture reads no spending, point values, credit answers or amounts', async () => {
  const share = await swift('ScoreShare.swift')
  expect(share).not.toMatch(/spending|valuations?|credits?\b|amounts?\b/i)
  const read = new Set(
    [...share.matchAll(/(?<![\w-])score\.(\w+)/g)].map((m) => m[1] ?? ''),
  )
  expect([...read].sort()).toEqual(['outOf', 'rank', 'score', 'share'])
})

test('both switches exist and start on', async () => {
  const share = await swift('ScoreShare.swift')
  expect(share).toContain('@State private var showCards = true')
  expect(share).toContain('@State private var showScore = true')
  expect(share).toContain('Toggle(score.share.cardsSwitch, isOn: $showCards)')
  expect(share).toContain('Toggle(score.share.scoreSwitch, isOn: $showScore)')
})

test('with the score switched off, the shared link carries no score', async () => {
  const share = await swift('ScoreShare.swift')
  expect(share).toContain(
    'shown ? score.share.url : String(score.share.url.prefix { $0 != "#" })',
  )
})

test('the share button and picture keep the signatures other screens call', async () => {
  const share = await swift('ScoreShare.swift')
  expect(share).toContain('struct ScoreShareButton: View')
  expect(share).toContain('init(score: WalletScore) {')
  expect(share).toContain('struct ScorePicture: View')
  expect(share).toContain(
    'init(score: WalletScore, showCards: Bool, showScore: Bool) {',
  )
})

test('the score and the cheat sheet share through the same system sheet', async () => {
  const share = await swift('ScoreShare.swift')
  const sheet = await swift('SheetPicture.swift')
  expect(share).toContain('PictureShare.present(')
  expect(sheet).toContain(
    'PictureShare.present(picture, title: sheet.share.title) { sharing = false }',
  )
  expect(sheet.match(/UIActivityViewController\(/g)).toHaveLength(1)
})
