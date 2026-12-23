import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { offerNews, watchOffer } from '../src/engine/offer-watch.ts'

const catalog = await loadCatalog()
const today = '2026-11-19'

describe('watching an offer', () => {
  const card = (id: string) => {
    const found = catalog.cards.find((c) => c.id === id)
    if (!found) throw new Error(id)
    return found
  }

  test('the same offer again is no news', () => {
    const w = watchOffer(catalog, card('chase-aeroplan'), today)
    expect(w.value).toBeGreaterThan(0)
    const { news, watched } = offerNews(catalog, [w], today)
    expect(news).toEqual([])
    expect(watched).toEqual([w])
  })

  test('an offer worth more than at the last look is news once', () => {
    const w = {
      ...watchOffer(catalog, card('chase-aeroplan'), today),
      value: 1,
    }
    const first = offerNews(catalog, [w], today)
    expect(first.news).toHaveLength(1)
    expect(first.news[0]?.cardId).toBe('chase-aeroplan')
    expect(first.news[0]?.title).toBe('Chase Air Canada Aeroplan')
    expect(first.news[0]?.body).toMatch(
      /^Its public offer went up: [\d,]+ Aeroplan points after/,
    )
    const again = offerNews(catalog, first.watched, today)
    expect(again.news).toEqual([])
    const lower = { ...first.watched[0], value: 1 } as (typeof first.watched)[0]
    expect(offerNews(catalog, [lower], today).news).toEqual([])
  })

  test('an offer that changed to the highest recorded says so', () => {
    const w = {
      ...watchOffer(catalog, card('amex-delta-skymiles-gold'), today),
      terms: 'an older offer',
    }
    const { news } = offerNews(catalog, [w], today)
    expect(news[0]?.body).toMatch(
      /^Its public offer is now .*, the highest earnrate has recorded\.$/,
    )
  })

  test('an offer back after none is news', () => {
    const w = {
      ...watchOffer(catalog, card('chase-aeroplan'), today),
      value: null,
      terms: null,
    }
    expect(offerNews(catalog, [w], today).news[0]?.body).toMatch(
      /^It has a public offer again: /,
    )
  })
})
