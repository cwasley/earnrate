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
