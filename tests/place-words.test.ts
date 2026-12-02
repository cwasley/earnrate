import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { placeKinds } from '../site/app/place-kinds.ts'
import { catalogFile, loadCatalog, loadPlaceWords } from '../src/data/load.ts'

describe("Card for here's words for guessing a place from its name", () => {
  test('every target is a category the answer can pick as a kind of place', async () => {
    const catalog = await loadCatalog()
    const kinds = placeKinds(catalog)
    const keys = new Set([...kinds.quick, ...kinds.more].map((k) => k.key))
    const words = await loadPlaceWords(undefined, catalog)
    expect(Object.keys(words).length).toBeGreaterThan(0)
    for (const id of Object.values(words))
      if (id !== null) expect(keys).toContain(id)
  })

  test('generic words that name no one kind are left out', async () => {
    const words = await loadPlaceWords()
    for (const word of ['market', 'shop', 'store', 'mart', 'outlet'])
      expect(words).not.toHaveProperty(word)
  })

  test('a word naming no category, or not written as plain words, is refused', async () => {
    const catalog = await loadCatalog()
    const dir = await mkdtemp(path.join(tmpdir(), 'place-words-'))
    await writeFile(path.join(dir, 'place-words.yaml'), 'florist: florists\n')
    await expect(loadPlaceWords(dir, catalog)).rejects.toThrow(
      'place-words.yaml: "florist" names no category florists',
    )
    await writeFile(
      path.join(dir, 'place-words.yaml'),
      'Wine & Spirits: liquor_store\n',
    )
    await expect(loadPlaceWords(dir, catalog)).rejects.toThrow(
      'Invalid key in record',
    )
  })

  test('the card data the app downloads, the site and the hosted server read never has them', async () => {
    const downloaded = JSON.stringify(await catalogFile())
    const bundled = JSON.stringify(await loadCatalog())
    for (const text of [downloaded, bundled])
      expect(text).not.toContain('"bar and grill":"dining"')
  })
})
