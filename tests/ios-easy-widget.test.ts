import { describe, expect, test } from 'vitest'
import { easyWidget as rowsFor } from '../ios/engine/easy-widget.ts'
import { easyWidget, useCatalog, widgets } from '../ios/engine/entry.ts'
import { loadCatalog } from '../src/data/load.ts'
import { EVERYDAY_PURCHASES } from '../src/engine/cheat-sheet.ts'

const catalog = await loadCatalog()
const today = '2026-12-17'
const gold = 'amex-gold'
const doubleCash = 'citi-double-cash'
const wallet = { version: 1, cards: [{ id: gold }, { id: doubleCash }] }
const labels = [...EVERYDAY_PURCHASES.map((p) => p.label), 'Abroad']
const dining = {
  defaultId: doubleCash,
  exception: { cardId: gold, keys: ['category:dining'] },
}
const withFlights = {
  defaultId: doubleCash,
  exception: {
    cardId: gold,
    keys: ['category:dining', 'category:travel.flights'],
  },
}
const ids = (id: string) => ({ name: id, short: id, art: null })

describe('Easy mode beside a widget sheet', () => {
  useCatalog(catalog)

  test('puts each purchase on its rule’s card and nothing else', () => {
    const shown = rowsFor(catalog, dining, labels, '2026-12-31', ids)
    const card = new Map(shown.rows.map((r) => [r.label, r.name]))
    expect(card.get('Dining')).toBe(gold)
    expect(card.get('Groceries')).toBe(doubleCash)
    expect(card.get('Everything else')).toBe(doubleCash)
    expect(card.get('Flights & travel')).toBe(doubleCash)
    expect(card.has('Abroad')).toBe(false)
    expect(card.has('Costco')).toBe(false)
    expect(shown).toMatchObject({ version: 1, until: '2026-12-31' })
  })

  test('prompts on flights and travel when the rules split them', () => {
    const shown = rowsFor(catalog, withFlights, labels, '2026-12-31', ids)
    const card = new Map(shown.rows.map((r) => [r.label, r.name]))
    expect(card.has('Flights & travel')).toBe(false)
    expect(card.get('Hotels')).toBe(doubleCash)
  })

  test('prompts everywhere for rules the cards can’t follow', () => {
    for (const mapping of [
      { defaultId: 'not-a-card' },
      {
        defaultId: doubleCash,
        exception: { cardId: doubleCash, keys: ['category:dining'] },
      },
      {
        defaultId: doubleCash,
        exception: { cardId: gold, keys: ['merchant:costco'] },
      },
    ])
      expect(rowsFor(catalog, mapping, labels, today, ids).rows).toEqual([])
  })

  test('refuses requests it can’t read', () => {
    for (const request of [
      {},
      { accepted: dining, labels, until: 'soon' },
      { accepted: { defaultId: '' }, labels, until: today },
      { accepted: dining, labels: 'Dining', until: today },
    ])
      expect(easyWidget(request)).toBeNull()
  })

  test('carries names and labels only, never ids, rates or spending', () => {
    const field = easyWidget({ accepted: dining, labels, until: today })
    const text = JSON.stringify(field)
    expect(text).not.toContain(gold)
    expect(text).not.toContain(doubleCash)
    expect(text).not.toMatch(/\d%|\dx\b|\$/)
    expect(Object.keys(field?.rows[0] ?? {}).sort()).toEqual([
      'art',
      'label',
      'name',
      'short',
    ])
  })

  test('leaves the widgets’ own sheets as they were', () => {
    const { sheets } = widgets({ wallet, today })
    expect(sheets).toHaveLength(2)
    for (const sheet of sheets) expect(sheet).not.toHaveProperty('easy')
  })
})
