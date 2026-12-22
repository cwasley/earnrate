import { execFile, spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const SWIFT = path.join(ROOT, 'ios/earnrate/earnrate')
const swift = (file: string) => readFile(path.join(SWIFT, file), 'utf8')

const body = (source: string, head: string) => {
  const start = source.indexOf(head)
  if (start < 0) throw new Error(`${head} not found`)
  return source.slice(start, source.indexOf('\n    }\n', start))
}

const swiftc =
  process.platform === 'darwin' &&
  spawnSync('xcrun', ['--find', 'swiftc']).status === 0

const MAIN = `
func say(_ name: String, _ choice: AnswerChoice?) {
    print(name, choice.map { "\\($0)" } ?? "default")
}

var memory = AnswerChoiceMemory()
say("fresh", memory.start(outside: false, partner: true, cards: true))

memory.tap(.every)
say("next", memory.start(outside: false, partner: true, cards: true))
say("again", memory.start(outside: false, partner: false, cards: true))
say("outside", memory.start(outside: true, partner: true, cards: true))
say("after-outside", memory.start(outside: false, partner: true, cards: true))

memory.tap(.yours)
say("latest", memory.start(outside: false, partner: true, cards: true))
say("yours-without-cards", memory.start(outside: false, partner: true, cards: false))
say("yours-with-cards-again", memory.start(outside: false, partner: true, cards: true))

memory.tap(.both)
say("both", memory.start(outside: false, partner: true, cards: true))
say("both-without-partner", memory.start(outside: false, partner: false, cards: true))
say("both-with-partner-again", memory.start(outside: false, partner: true, cards: false))

memory.forget()
say("other-tab", memory.start(outside: false, partner: true, cards: true))
`

describe.skipIf(!swiftc)('whose cards an answer starts on', () => {
  let dir = ''
  const said: Record<string, string> = {}
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'earnrate-choice-'))
    const main = path.join(dir, 'main.swift')
    const bin = path.join(dir, 'choice')
    await writeFile(main, MAIN)
    const run = promisify(execFile)
    await run('xcrun', [
      'swiftc',
      '-swift-version',
      '6',
      path.join(SWIFT, 'AnswerChoice.swift'),
      main,
      '-o',
      bin,
    ])
    for (const line of (await run(bin)).stdout.trim().split('\n')) {
      const [name = '', choice = ''] = line.split(' ')
      said[name] = choice
    }
  }, 120_000)
  afterAll(() => rm(dir, { recursive: true, force: true }))

  test('a tapped choice carries to the next answers, the latest tap winning', () => {
    expect(said).toMatchObject({
      fresh: 'default',
      next: 'every',
      again: 'every',
      latest: 'yours',
      both: 'both',
    })
  })

  test('another tab goes back to the default', () => {
    expect(said['other-tab']).toBe('default')
  })

  test('an answer without the choice shows its default and keeps it for the next', () => {
    expect(said).toMatchObject({
      'yours-without-cards': 'default',
      'yours-with-cards-again': 'yours',
      'both-without-partner': 'default',
      'both-with-partner-again': 'both',
    })
  })

  test('an answer opened from outside ignores the choice without dropping it', () => {
    expect(said).toMatchObject({ outside: 'default', 'after-outside': 'every' })
  })
})

describe('the remembered choice in the app', () => {
  test('only the picker on an answer sets it', async () => {
    const screen = await swift('AnswerScreen.swift')
    expect(screen.match(/answerChoices\.tap\(/g)).toHaveLength(2)
    expect(body(screen, 'private var bothBinding')).toContain(
      'answerChoices.tap(.both)',
    )
    expect(body(screen, 'private func scopeBinding')).toContain(
      'answerChoices.tap($0 == .yours ? .yours : .every)',
    )
    for (const file of ['AppModel.swift', 'EarnrateApp.swift', 'Here.swift'])
      expect(await swift(file), file).not.toContain('answerChoices.tap(')
  })

  test('it stays in memory and goes when the tab changes', async () => {
    const model = await swift('AppModel.swift')
    expect(model).toContain(
      '@ObservationIgnored var answerChoices = AnswerChoiceMemory()',
    )
    expect(body(model, 'var tab: AppTab = .store {')).toMatch(
      /if tab != oldValue \{ answerChoices\.forget\(\) \}/,
    )
    expect(await swift('AnswerChoice.swift')).not.toMatch(
      /UserDefaults|AppStorage|Codable/,
    )
  })

  test('every answer opened from outside the app says so', async () => {
    const model = await swift('AppModel.swift')
    const go = body(model, 'func go(_ destination: Destination)')
    expect(go.match(/\.answer\(query, outside: true\)\]/g)).toHaveLength(2)
    expect(go).not.toContain('[.answer(query)]')
    expect(body(model, 'private func openWeb(')).toContain(
      'storePath = [.answer(query, outside: true)]',
    )
    for (const head of ['private func openPlace(', 'private func openUsed('])
      expect(body(model, head), head).toMatch(
        /Route\.place\([^]*?outside: true\)/,
      )
  })

  test('answers opened in the app carry no outside mark', async () => {
    for (const file of [
      'StoreTab.swift',
      'WalletTab.swift',
      'EasySheetView.swift',
      'Here.swift',
      'SituationViews.swift',
      'TripViews.swift',
    ]) {
      const source = await swift(file)
      expect(source, file).toMatch(/\.(answer|place)\(/)
      expect(source, file).not.toContain('outside:')
    }
  })
})
