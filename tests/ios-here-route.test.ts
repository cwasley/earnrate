import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

test('Card for here closes an open Settings or Add cards sheet, a turn after picking its tab', async () => {
  const source = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/AppModel.swift'),
    'utf8',
  )
  const go = source.slice(source.indexOf('func go(_ destination: Destination)'))
  const here = go.slice(go.indexOf('case .here:'), go.indexOf('case .keep('))
  const tab = here.indexOf('tab = .store')
  const later = here.indexOf('Task {')
  expect(tab).toBeGreaterThan(-1)
  expect(later).toBeGreaterThan(tab)
  expect(here.slice(later)).toContain('showingSettings = false')
  expect(here.slice(later)).toContain('addingCards = false')
})
