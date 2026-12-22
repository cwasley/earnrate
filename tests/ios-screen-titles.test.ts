import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { beforeAll, expect, test } from 'vitest'
import {
  bigPurchase,
  bills,
  dayOneScreen,
  home,
  mySpending,
  protection,
  travel,
  useCatalog,
  whatChanged,
  whoPaysScreen,
} from '../ios/engine/entry.ts'
import { loadCatalog } from '../src/data/load.ts'
import { ROOT } from './helpers.ts'

const wallet = { version: 1, cards: [{ id: 'amex-gold' }] }

beforeAll(async () => {
  useCatalog(await loadCatalog())
})

test('the title shown while a screen loads is the one its content brings', () => {
  const { titles } = home()
  expect(titles).toEqual({
    travel: travel({ wallet }).title,
    phone: protection({ id: 'phone', wallet }).title,
    rental: protection({ id: 'rental', wallet }).title,
    whoPays: whoPaysScreen().title,
    bills: bills({ wallet }).title,
    bigPurchase: bigPurchase({ wallet }).title,
    changes: whatChanged({ wallet }).title,
    spending: mySpending({}).title,
    dayOne: dayOneScreen({ id: 'amex-gold', wallet }).title,
    dayOnePreview: dayOneScreen({ id: 'amex-gold', wallet, preview: true })
      .title,
  })
})

test('no marked title waits for the screen’s content', async () => {
  for (const file of [
    'BigPurchaseView',
    'BillsView',
    'DayOneView',
    'MySpendingView',
    'SituationViews',
    'WhatChangedView',
    'WhoPaysView',
  ]) {
    const source = await readFile(
      path.join(ROOT, `ios/earnrate/earnrate/${file}.swift`),
      'utf8',
    )
    const titles = source.match(/\.featureTitle\(.*/g) ?? []
    expect(titles.length, file).toBeGreaterThan(0)
    for (const title of titles)
      expect(title, file).toMatch(/title \?\? .*model\.home\?\.titles\./)
  }
})
