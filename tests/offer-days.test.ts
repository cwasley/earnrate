import { expect, test } from 'vitest'
import { catalogProblems } from '../src/data/integrity.ts'
import { loadCatalog } from '../src/data/load.ts'
import { offerDeadline } from '../src/engine/bonus.ts'
import { withOfferDays } from '../src/engine/offers.ts'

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

test('a day window with no minimum needs a quote that says it takes a purchase', async () => {
  const copy = await loadCatalog()
  const id = 'verizon-visa-card'
  const entry = copy.perks?.offer_days?.find((d) => d.card === id)
  if (!entry) throw new Error('Missing Verizon Visa')
  const problem = `perks offer_days ${id}: no quote says it takes a purchase`
  expect(catalogProblems(copy)).not.toContain(problem)
  entry.evidence = entry.evidence.map((e) => ({
    ...e,
    quote: 'receive the $150 statement credit within 90 days.',
  }))
  expect(catalogProblems(copy)).toContain(problem)
})

test('every welcome offer with no minimum waits for a purchase or is paid on approval', () => {
  const listed = new Set(catalog.perks?.offer_days?.map((d) => d.card))
  const onApproval = catalog.cards
    .filter((c) => c.welcome_offer?.spend === 0 && !listed.has(c.id))
    .map((c) => c.id)
  expect(onApproval.sort()).toEqual([
    'bilt-blue',
    'bilt-obsidian',
    'chase-prime-visa',
    'onepay-cashrewards-mastercard',
    'td-bank-nordstrom-credit-card',
    'td-bank-nordstrom-visa',
  ])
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

test("a downloaded welcome offer whose quotes no longer say outside REI isn't called outside REI", async () => {
  const rei = (c: typeof catalog) => {
    const card = c.cards.find(
      (x) => x.id === 'capital-one-rei-co-op-mastercard',
    )
    if (!card?.welcome_offer) throw new Error('Missing REI Co-op')
    return { card, offer: card.welcome_offer }
  }
  const now = rei(catalog)
  expect(withOfferDays(catalog, now.card.id, now.offer)).toMatchObject({
    days: 60,
    outside: 'REI',
  })
  const copy = await loadCatalog()
  const changed = rei(copy)
  for (const e of changed.card.evidence)
    if (e.rule === 'welcome_offer')
      e.quote =
        'Earn a $100 REI gift card after your first purchase within 60 days from account opening.'
  const terms = withOfferDays(copy, changed.card.id, changed.offer)
  expect(terms).not.toHaveProperty('days')
  expect(terms).not.toHaveProperty('outside')
})

test("a day window isn't applied once the card's offer quote no longer says it", async () => {
  const copy = await loadCatalog()
  const card = copy.cards.find((c) => c.id === 'barclays-jetblue-plus')
  if (!card?.welcome_offer) throw new Error('Missing JetBlue Plus')
  expect(offerDeadline(copy, card, '2026-07-01')).toBe('2026-09-29')
  card.evidence = card.evidence.map((e) =>
    e.rule === 'welcome_offer'
      ? { ...e, quote: 'after spending $1,000 within 3 months of opening' }
      : e,
  )
  expect(offerDeadline(copy, card, '2026-07-01')).toBe('2026-10-01')
})
