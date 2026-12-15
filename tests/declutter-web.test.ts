import { sheetWording } from '../src/engine/cheat-sheet.ts'
import { readFileSync } from 'node:fs'
import { assert, expect, test } from 'vitest'

import { loadCatalog } from '../src/data/load.ts'
import { recommend } from '../src/engine/recommend.ts'
import { resolvePlace } from '../src/merchants/resolve.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import {
  underHeading,
  foldedAssumptions,
  billExplanation,
  walletRows,
  sheetConditions,
  sheetNotes,
} from '../site/app/answer-page.ts'

const source = (name: string) => readFileSync(`site/${name}.tsx`, 'utf8')

test('both ends show the audience before sharing, copying or folding link syntax', () => {
  expect(source('app/CheatSheetParts')).toContain(
    'Anyone with the link can see the cards, picks, activations and any memberships or point values included. No card numbers or spending.',
  )
  expect(source('app/CheatSheetParts').replace(/\s+/g, ' ')).toContain(
    'No sheet details sent to us.',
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

test('an online condition stays by the heading while ordinary scope moves once', async () => {
  const catalog = await loadCatalog()
  const merchant = 'gas'
  const rec = recommend(
    catalog,
    WalletSchema.parse({ cards: [{ id: 'citi-double-cash' }] }),
    {
      merchant,
      amount: null,
      channel: null,
      date: '2026-12-15',
      country: 'US',
    },
    resolvePlace(catalog, merchant, null),
  )
  rec.assumptions.push('Assumes an online purchase.')
  expect(underHeading(catalog, rec)).toEqual(['Assumes an online purchase.'])
  expect(foldedAssumptions(catalog, rec).join(' ')).toMatch(/Ranks /)
  expect(foldedAssumptions(catalog, rec)).not.toContain(
    'Assumes an online purchase.',
  )
})

test('confidence alone opens Why and a guess is visible', () => {
  expect(billExplanation([], 'This is a sure answer.', false)).toEqual({
    visible: [],
    why: ['This is a sure answer.'],
  })
  expect(billExplanation([], 'This is a guess.', true).visible).toContain(
    'This is a guess.',
  )
})

test('the decision keeps its evidence when a bonus picks a lower regular rate', async () => {
  const catalog = await loadCatalog()
  const merchant = 'Home Depot'
  const rec = recommend(
    catalog,
    WalletSchema.parse({
      cards: [
        { id: 'citi-double-cash' },
        {
          id: 'capital-one-savor',
          bonus: {
            opened: '2026-10-15',
            spent: 50,
            spend: 500,
            by: '2027-01-15',
          },
        },
      ],
    }),
    {
      merchant,
      amount: null,
      channel: null,
      date: '2026-12-15',
      country: 'US',
    },
    resolvePlace(catalog, merchant, null),
  )
  const { top, alternatives, view } = walletRows(catalog, {
    ...rec,
    assumptions: [],
  })
  expect(top?.cardId).toBe('capital-one-savor')
  expect(alternatives.map((r) => r.cardId)).toEqual(['citi-double-cash'])
  expect(view.details.rule).toEqual(top?.reasoning)
  expect(view.details.confidence).toBeTruthy()
  expect(view.details.evidence?.url).toMatch(/^https:/)
  expect(view.compact.join(' ')).toMatch(/450.*Jan 15.*Double Cash/)
})

test('a sheet rate keeps its cap and booking route without a warning note', async () => {
  const catalog = await loadCatalog()
  const { rows } = sheetWording(
    catalog,
    WalletSchema.parse({
      cards: [{ id: 'amex-gold' }, { id: 'citi-double-cash' }],
    }),
    '2026-12-15',
  )
  for (const [label, text] of [
    ['Groceries', /calendar year/],
    ['Flights & travel', /Booked direct/],
  ] as const) {
    const row = rows.find((r) => r.label === label)
    expect(row?.note).toBeNull()
    expect(row && sheetConditions(row)).toMatch(text)
  }
  for (const page of ['app/MyWallet', 'sheet/Sheet']) {
    expect(source(page)).toContain('view.rows')
    expect(source(page)).toContain(
      '<SheetConditions text={conditions[index]} />',
    )
  }
})

test('sheet rows show booking and limits once, with full terms in the rule', async () => {
  const catalog = await loadCatalog()
  const { rows } = sheetWording(
    catalog,
    WalletSchema.parse({
      cards: [{ id: 'amex-gold' }, { id: 'citi-double-cash' }],
    }),
    '2026-12-15',
  )
  const hotels = rows.find((row) => row.label === 'Hotels')
  assert(hotels)
  expect(sheetConditions(hotels)).toBe(hotels.note)
  const groceries = rows.find((row) => row.label === 'Groceries')
  assert(groceries)
  expect(sheetConditions(groceries)).toMatch(/calendar year/)
  expect(sheetConditions(groceries)).not.toContain('Superstores')
  expect(groceries.rule.join(' ')).toContain('Superstores')
})

test('a wallet pick keeps activation, cap and deadline without repeating bank rules', async () => {
  const catalog = await loadCatalog()
  const merchant = 'Whole Foods'
  const rec = recommend(
    catalog,
    WalletSchema.parse({
      cards: [
        { id: 'chase-freedom-flex', activated: ['q4-2026-dining'] },
        { id: 'amex-gold' },
      ],
    }),
    {
      merchant,
      amount: null,
      channel: null,
      date: '2026-12-15',
      country: 'US',
    },
    resolvePlace(catalog, merchant, null),
  )
  const { view, notes } = walletRows(catalog, rec)
  expect(view.conditions.join(' ')).toMatch(/Activated.*1,500.*Dec 31/)
  expect([...notes, ...view.conditions].join(' ')).not.toContain(
    'warehouse clubs',
  )
  expect(view.details.rule.join(' ')).toContain('warehouse clubs')
})

test('one activation covers both rows sharing a rotating cap', async () => {
  const catalog = await loadCatalog()
  const { rows } = sheetWording(
    catalog,
    WalletSchema.parse({
      cards: [{ id: 'chase-freedom-flex', activated: ['q4-2026-dining'] }],
    }),
    '2026-12-15',
  )
  const notes = sheetNotes(catalog, rows.slice(0, 2))
  expect(notes[0]).toBe('')
  expect(notes[1]).toMatch(/Groceries.*Dining.*1,500.*Dec 31/)
  expect(notes.join(' ')).not.toContain('Requires activation')
  expect(sheetNotes(catalog, rows.slice(0, 1))[0]).toContain('1,500')
})
