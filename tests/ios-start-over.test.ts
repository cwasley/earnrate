import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import { SCREENS } from '../scripts/ios-sim.ts'
import { ROOT } from './helpers.ts'

const SWIFT = path.join(ROOT, 'ios/earnrate/earnrate')

const swift = (file: string) => readFile(path.join(SWIFT, file), 'utf8')

const withoutDebug = (source: string) =>
  source.replace(/#if DEBUG[\s\S]*?#endif/g, '')

test("Start my score over is a hidden 10-second hold on the score's badge, in every build", async () => {
  const view = withoutDebug(await swift('ScoreView.swift'))
  const hero = view.slice(view.indexOf('private struct ScoreHero'))
  expect(hero).toMatch(
    /ScoreBadge\(rank: shown, size: \.large, reveal: reveal, from: from, minted: minted, held: covered\)\s*\.accessibilityLabel\(rank\.spoken\)\s*(\/\/.*\s*)*\.simultaneousGesture\(LongPressGesture\(minimumDuration: 10\)\.onEnded \{ _ in held\(\) \}\)/,
  )
  expect(view.match(/LongPressGesture|onLongPressGesture/g)).toHaveLength(1)
  expect(view).toContain('held: { if !working { startingOver = true } }')
  expect(view).toMatch(
    /\.alert\("Start your score over\?", isPresented: \$startingOver\) \{\s*Button\("Cancel", role: \.cancel\) \{\}\s*Button\("Start over", role: \.destructive\) \{ model\.startScoreOver\(\) \}/,
  )
  expect(hero.slice(0, hero.indexOf('\n}\n'))).not.toContain(
    'accessibilityHint',
  )
  expect(view).not.toMatch(
    /Text\("Start my score over|Label\("Start my score over/,
  )
})

test('nothing gates Start over to a kind of build, and only the score screen starts over', async () => {
  const files = (await readdir(SWIFT)).filter((file) => file.endsWith('.swift'))
  expect(files).not.toContain('TestBuild.swift')
  const callers: string[] = []
  for (const file of files) {
    const source = await swift(file)
    // The one build check is the preview gate, which Start over never reads.
    if (file !== 'PreviewFeatures.swift')
      expect(source).not.toMatch(/TestBuild|AppTransaction/)
    if (source.includes('func startScoreOver()')) {
      const start = source.indexOf('func startScoreOver()')
      const body = source.slice(start, source.indexOf('\n    }\n', start))
      expect(body).not.toMatch(/PreviewFeatures|WatchBooking\.enabled/)
    }
    if (
      source.includes('startScoreOver()') &&
      !source.includes('func startScoreOver()')
    )
      callers.push(file)
  }
  expect(callers).toEqual(['ScoreView.swift'])
  const sheet = await swift('WalletSettingsSheet.swift')
  expect(sheet).not.toMatch(
    /Start my score over|Start your score over|TestFlight/,
  )
})

test('the smoke list shows the ask, and the settings sheet has no start-over screen', () => {
  const names = SCREENS.map((s) => s.name)
  expect(names).not.toContain('settings-start-over')
  expect(SCREENS.find((s) => s.name === 'score-start-over')?.open).toBe(
    'debug:score-start-over',
  )
})
