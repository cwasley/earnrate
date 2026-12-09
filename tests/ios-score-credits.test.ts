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

test('the credits step saves only through model.edit with the credit and credits keys, as card settings does', async () => {
  const view = await swift('ScoreCreditsView.swift')
  const calls = [...view.matchAll(/model\.(\w+)/g)].map((m) => m[1])
  expect(new Set(calls)).toEqual(
    new Set(['edit', 'cardSettings', 'walletCards', 'revision']),
  )
  expect(view.match(/model\.edit\(/g)).toHaveLength(1)
  const save = block(view, 'private func save(')
  expect(save).toContain('model.edit(id, edit)')
  const saves = [...view.matchAll(/\bsave\(card\.id, (.+)\)$/gm)].map(
    (m) => m[1],
  )
  expect(saves.sort()).toEqual([
    '["credits": "all"]',
    '["credits": "none"]',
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

test("the credits step reuses card settings' tiles and the card page's grid", async () => {
  const view = await swift('ScoreCreditsView.swift')
  expect(view).toContain('CreditGrid(items: credits.tiles')
  expect(view).toContain('CreditMarkTile(tile: tile')
  expect(view).toContain('CreditMarkTaps()')
  expect(view).toMatch(/\.disabled\(unanswered > 0\)/)
  expect(view).toMatch(/\.task\(id: "\\\(model\.revision\)/)
  expect(view).not.toMatch(/TextField|DollarField/)
})

test('the score hand-off reads the debug score only in one private function each, with none in a release build', async () => {
  const cases: [string, string[]][] = [
    [
      'ScoreCreditsView.swift',
      ['private func scoreCredits() -> WalletScore.Credits?'],
    ],
    [
      'AddCardsFlow.swift',
      [
        'private func scoreOpen() -> String?',
        'private func cardsToAnswer() -> [String]?',
      ],
    ],
  ]
  for (const [file, heads] of cases) {
    let rest = await swift(file)
    for (const head of heads) {
      const fn = block(rest, head)
      expect(fn).toMatch(/#if DEBUG[\s\S]*#else\s*nil\s*#endif/)
      rest = rest.replace(fn, '')
    }
    expect(rest).not.toMatch(/\.sample\b|debugSample|creditsSample/)
  }
})

test('adding cards ends on the credits step or the score', async () => {
  const flow = await swift('AddCardsFlow.swift')
  const landing = block(flow, 'private var landing: Route?')
  expect(landing).toContain('.scoreCredits')
  expect(landing).toContain('.score')
  expect(block(flow, 'private func done()')).toContain(
    'model.walletPath = [landing]',
  )
  expect(flow).toContain('SetupView(ids: added, finish: finishLabel)')
})
