import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const body = (source: string, start: string) => {
  const from = source.indexOf(start)
  expect(from).toBeGreaterThan(-1)
  return source.slice(from, source.indexOf('\n    }\n', from))
}

test('waking on a new day refreshes My wallet and its slow answers, then the widgets once', async () => {
  const source = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/AppModel.swift'),
    'utf8',
  )
  const newDay = body(source, 'func refreshElsewhereIfNewDay()')
  const marked = newDay.indexOf('elsewhereDay = Day.text(.now)')
  const refresh = newDay.indexOf('try await refreshWallet()')
  expect(marked).toBeGreaterThan(-1)
  expect(refresh).toBeGreaterThan(marked)
  expect(newDay.slice(0, refresh)).not.toContain('updateElsewhere()')
  expect(newDay.slice(refresh)).toMatch(
    /catch\s*\{\s*if !walletRefreshOwed \{ updateElsewhere\(\) \}/,
  )

  const wallet = body(source, 'private func refreshWallet()')
  for (const step of [
    'walletHome = ',
    'revision += 1',
    'forgetAnswers(current)',
    'updateElsewhere()',
  ]) {
    expect(wallet).toContain(step)
  }
  expect(wallet.slice(wallet.indexOf('updateElsewhere()'))).not.toMatch(
    /\btry\b/,
  )
})

test('launch refreshes the wallet once: the day is marked before the engine is ready', async () => {
  const source = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/AppModel.swift'),
    'utf8',
  )
  const start = body(source, 'func start() async')
  const marked = start.indexOf('elsewhereDay = Day.text(.now)')
  expect(marked).toBeGreaterThan(-1)
  expect(marked).toBeLessThan(start.indexOf('phase = .ready(engine)'))
  expect(start.match(/refreshWallet\(\)/g)).toHaveLength(1)
})
