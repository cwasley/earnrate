import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

const source = (name: string) => readFileSync(`site/${name}.tsx`, 'utf8')

test('both ends show the audience before sharing, copying or folding link syntax', () => {
  expect(source('app/CheatSheetParts')).toContain(
    'Anyone with the link can see the cards, picks, activations and any memberships or point values included. No card numbers or spending.',
  )
  expect(source('app/MyWallet')).toMatch(
    /<SheetNotice[^]*send.button[^]*send.status/,
  )
  expect(source('sheet/Sheet')).toMatch(
    /<SheetNotice[^]*<details class="small sheet-holds"/,
  )
})

test('both sheets keep the scope, rate exclusions and row evidence separate from the image', () => {
  for (const page of ['app/MyWallet', 'sheet/Sheet']) {
    expect(source(page)).toContain('<SheetDetails')
    expect(source(page)).toContain('SheetSaveImage sheet={sheet}')
    expect(source(page)).not.toContain('the card to use for each purchase')
  }
})
