import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import {
  searchNames,
  storeSearchPills,
  suggestionsFor,
} from '../site/app/suggest.ts'

const catalog = await loadCatalog()
const names = searchNames(catalog)

describe('search suggestions', () => {
  test('names starting with the text come before names with a word that does', () => {
    const got = suggestionsFor('rent', names, 20)
    expect(got.slice(0, 5)).toEqual([
      'Rent and mortgage',
      'rent payment',
      'Rent-A-Wreck',
      'rental cars',
      'renters insurance',
    ])
    expect(got).toContain('Advantage Rent a Car')
    expect(got.indexOf('Advantage Rent a Car')).toBeGreaterThan(4)
  })

  test("the typed name itself isn't suggested back, in any case", () => {
    expect(suggestionsFor('Rent', names, 20)).not.toContain('rent')
    expect(suggestionsFor('verizon', names, 20)).not.toContain('Verizon')
  })

  test('a match inside a word is not a suggestion', () => {
    for (const name of suggestionsFor('ent', names, 50))
      expect(name.toLowerCase()).toMatch(/(^|[^a-z0-9])ent/)
  })

  test('at most six by default, none for an empty box', () => {
    expect(suggestionsFor('c', names)).toHaveLength(6)
    expect(suggestionsFor('   ', names)).toEqual([])
  })

  test('names that differ only in case show once', () => {
    const got = suggestionsFor('car', names, 50).map((n) => n.toLowerCase())
    expect(new Set(got).size).toBe(got.length)
  })

  test('unmatched store searches have no pills and clearing restores the defaults', () => {
    const known = new Set(names.map((name) => name.toLowerCase()))
    expect(storeSearchPills(catalog, 'zorblax', '', names, known)).toEqual([])
    expect(storeSearchPills(catalog, 'zorblax', 'zorblax', names, known)).toEqual(
      [],
    )
    expect(storeSearchPills(catalog, '', 'zorblax', names, known)).toBeNull()
    expect(
      storeSearchPills(catalog, 'Costco', 'Costco', names, known),
    ).toBeNull()
  })

  test.each(['Costco 80', '$50 at Costco'])(
    '%s is a recognized purchase',
    (text) => {
      const known = new Set(names.map((name) => name.toLowerCase()))
      expect(storeSearchPills(catalog, text, '', names, known)).toBeNull()
    },
  )

  test('Everywhere links to the store and category directory', () => {
    const source = readFileSync('site/app/BestFor.tsx', 'utf8')
    expect(source).toMatch(/href="\/best\/">\s*Everywhere\s*<\/a>/)
  })

  test('no search box uses a native datalist', () => {
    for (const file of readdirSync('site/app').filter((f) =>
      f.endsWith('.tsx'),
    )) {
      const source = readFileSync(`site/app/${file}`, 'utf8')
      expect(source, file).not.toMatch(/<datalist|\slist=/)
    }
  })
})
