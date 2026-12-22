import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const SWIFT = path.join(ROOT, 'ios/earnrate/earnrate')

test('a tap from outside the app closes the open sheets a turn later, before routing', async () => {
  const source = await readFile(path.join(SWIFT, 'AppModel.swift'), 'utf8')
  const go = source.slice(source.indexOf('func go(_ destination: Destination)'))
  expect(go.slice(0, go.indexOf('switch destination'))).toContain(
    'closeSheets()',
  )
  const close = source.slice(source.indexOf('private func closeSheets()'))
  const later = close.slice(close.indexOf('Task {'), close.indexOf('\n    }\n'))
  for (const sheet of [
    'showingWelcome = false',
    'showingSettings = false',
    'addingCards = false',
    'incoming = nil',
    'webPage = nil',
    'sheetCloses += 1',
  ])
    expect(later).toContain(sheet)
})

test("every screen's own sheet closes on a tap from outside the app", async () => {
  const files = (await readdir(SWIFT)).filter((f) => f.endsWith('.swift'))
  const open: string[] = []
  for (const file of files) {
    const lines = (await readFile(path.join(SWIFT, file), 'utf8')).split('\n')
    lines.forEach((line, i) => {
      if (!line.trim().startsWith('.sheet(') || line.includes('$model.')) return
      if (!(lines[i - 1] ?? '').includes('.closedFromOutside('))
        open.push(`${file}:${String(i + 1)}`)
    })
  }
  expect(open).toEqual([])
})

test("an earnrate.dev answer link opens on At a store; a widget's answer still opens beside My wallet's sheet", async () => {
  const source = await readFile(path.join(SWIFT, 'AppModel.swift'), 'utf8')
  const web = source.slice(source.indexOf('private func openWeb('))
  const answer = web.slice(
    web.indexOf('case "answer":'),
    web.indexOf('case "card":'),
  )
  expect(answer).toContain('tab = .store')
  expect(answer).toContain('storePath = [.answer(query, outside: true)]')
  expect(answer).not.toContain('go(')
  const go = source.slice(source.indexOf('func go(_ destination: Destination)'))
  const link = go.slice(
    go.indexOf('case .link(.answer(let query)):'),
    go.indexOf('case .link(.sheet):'),
  )
  expect(link).toContain('setWalletPath([.answer(query, outside: true)])')
  expect(go).toContain('case .here, .link(.here):\n            openHere()')
  const here = go.slice(go.indexOf('private func openHere()'))
  expect(here.slice(0, here.indexOf('\n    }\n'))).toContain(
    'storePath = [.here]',
  )
})

test('removing a card from its page or its settings returns to My wallet', async () => {
  for (const file of ['CardPageView.swift', 'CardSettingsView.swift']) {
    const source = await readFile(path.join(SWIFT, file), 'utf8')
    const remove = source.slice(
      source.indexOf('private func remove(keep: Bool)'),
    )
    expect(remove.slice(0, remove.indexOf('\n    }\n')), file).toContain(
      'if refusal == nil { model.showWalletAfterRemoving() }',
    )
  }
  const model = await readFile(path.join(SWIFT, 'AppModel.swift'), 'utf8')
  const after = model.slice(model.indexOf('func showWalletAfterRemoving()'))
  expect(after.slice(0, after.indexOf('\n    }\n'))).toContain('showWallet()')
  const show = model.slice(model.indexOf('func showWallet()'))
  expect(show.slice(0, show.indexOf('\n    }\n'))).toMatch(
    /tab = \.wallet\s+walletPath = \[\]/,
  )
})

test('the wallet consumes each widget or reminder scroll once and honors cancellation', async () => {
  const model = await readFile(path.join(SWIFT, 'AppModel.swift'), 'utf8')
  const wallet = await readFile(path.join(SWIFT, 'WalletTab.swift'), 'utf8')
  expect(model).toContain('walletScroll = .sheet')
  expect(model).toContain('walletScroll = .todo')
  expect(model).toMatch(
    /guard route == routes else \{ return nil \}\s+defer \{ walletScroll = nil \}\s+return walletScroll/,
  )
  expect(wallet).toContain('.task(id: model.routes) { [route = model.routes]')
  expect(wallet).toContain('model.takeWalletScroll(for: route)')
  expect(wallet).toMatch(
    /guard !Task.isCancelled, route == model.routes else \{ return \}[^]*?withAnimation \{ proxy.scrollTo\(target,/,
  )
})

test('My wallet cheat sheet opens Your cards while store searches still default to Both', async () => {
  const wallet = await readFile(path.join(SWIFT, 'WalletTab.swift'), 'utf8')
  const app = await readFile(path.join(SWIFT, 'EarnrateApp.swift'), 'utf8')
  expect(wallet).toMatch(/PocketCard\(sheet:.*\.answer\(\$0, personal: true\)/)
  expect(app).toContain(
    'case answer(String, personal: Bool = false, outside: Bool = false)',
  )
  expect(app).toContain(
    'AnswerScreen(query: asked, personal: personal, outside: outside).id(route)',
  )
})
