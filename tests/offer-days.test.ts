import { expect, test } from 'vitest'
import { catalogProblems } from '../src/data/integrity.ts'
import { loadCatalog } from '../src/data/load.ts'

const catalog = await loadCatalog()

const DAYS = /\b(\d+) days\b/

test('every welcome offer whose quote states a window in days is in offer_days, with those days', () => {
  const stated = catalog.cards.flatMap((card) => {
    const quote = card.evidence.find(
      (e) => e.rule === 'welcome_offer' && DAYS.test(e.quote),
    )
    const days = quote ? DAYS.exec(quote.quote)?.[1] : undefined
    return card.welcome_offer && days ? [`${card.id} ${days}`] : []
  })
  const listed = (catalog.perks?.offer_days ?? []).map(
    (d) => `${d.card} ${String(d.days)}`,
  )
  expect(listed.sort()).toEqual(stated.sort())
})

test('a day window needs a quote that says its number of days', async () => {
  const copy = await loadCatalog()
  const entry = copy.perks?.offer_days?.find(
    (d) => d.card === 'barclays-jetblue-plus',
  )
  if (!entry) throw new Error('Missing JetBlue Plus')
  entry.days = 91
  expect(catalogProblems(copy)).toContain(
    'perks offer_days barclays-jetblue-plus: no quote says 91 days',
  )
})

test("a day window's quote must be one of the card's welcome_offer quotes", async () => {
  const copy = await loadCatalog()
  const entry = copy.perks?.offer_days?.find(
    (d) => d.card === 'barclays-jetblue-plus',
  )
  const first = entry?.evidence[0]
  if (!entry || !first) throw new Error('Missing JetBlue Plus')
  entry.evidence = [{ ...first, quote: 'within the first 90 days' }]
  expect(catalogProblems(copy)).toContain(
    "perks offer_days barclays-jetblue-plus: 'within the first 90 days' isn't one of its welcome_offer quotes",
  )
})

test("a day window must be about the card's months", async () => {
  const copy = await loadCatalog()
  const card = copy.cards.find((c) => c.id === 'barclays-jetblue-plus')
  const entry = copy.perks?.offer_days?.find((d) => d.card === card?.id)
  if (!card?.welcome_offer || !entry) throw new Error('Missing JetBlue Plus')
  card.welcome_offer.months = 6
  entry.offer.months = 6
  expect(catalogProblems(copy)).toContain(
    "perks offer_days barclays-jetblue-plus: 90 days isn't about the offer's 6 months",
  )
})

test('a day window names the welcome offer it belongs to', async () => {
  const copy = await loadCatalog()
  const card = copy.cards.find((c) => c.id === 'barclays-jetblue-plus')
  if (!card?.welcome_offer) throw new Error('Missing JetBlue Plus')
  card.welcome_offer.points = 80000
  expect(catalogProblems(copy)).toContain(
    "perks offer_days barclays-jetblue-plus: its offer isn't the card's welcome offer",
  )
})

test("a purchase outside a store needs a quote that says it's outside that store", async () => {
  const copy = await loadCatalog()
  const entry = copy.perks?.offer_days?.find(
    (d) => d.card === 'barclays-jetblue-plus',
  )
  if (!entry) throw new Error('Missing JetBlue Plus')
  entry.outside = ['jetblue', 'no-such-store']
  expect(catalogProblems(copy)).toEqual(
    expect.arrayContaining([
      'perks offer_days barclays-jetblue-plus: no quote says the purchase is outside jetblue',
      "perks offer_days barclays-jetblue-plus: 'no-such-store' is not a merchant",
    ]),
  )
})

test("REI's offer counts only a purchase outside REI, as its quote says", () => {
  const entry = catalog.perks?.offer_days?.find(
    (d) => d.card === 'capital-one-rei-co-op-mastercard',
  )
  expect(entry?.outside).toEqual(['rei'])
  expect(catalogProblems(catalog)).toEqual([])
})
