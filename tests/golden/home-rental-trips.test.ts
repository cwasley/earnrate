import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../../src/engine/explore.ts'
import { recommend } from '../../src/engine/recommend.ts'
import { LIKELY_ANSWER } from '../../src/engine/text.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'
import { purchase, TODAY } from './fixtures.ts'

const catalog = await loadCatalog()
const wallet = WalletSchema.parse({
  cards: [{ id: 'chase-sapphire-preferred' }],
})
const answer = (typed: string) =>
  recommend(
    catalog,
    wallet,
    purchase(typed),
    resolvePlace(catalog, typed, null),
  )
const everyCard = (merchant: string) =>
  exploreCards(
    catalog,
    { merchant, category: null, amount: null, date: TODAY, channel: null },
    { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
  )
const likelyLines = (typed: string) =>
  everyCard(typed).assumptions.filter((a) => a === LIKELY_ANSWER)

describe('a trip a home rental site isn’t known to sell is likely', () => {
  test.each([
    ['flight through vrbo', 'vrbo'],
    ['flights on airbnb', 'airbnb'],
    ['delta through vrbo', 'vrbo'],
    ['car rental on airbnb', 'airbnb'],
    ['vrbo plane tickets', 'vrbo'],
    ['airbnb airfare', 'airbnb'],
    ['vrbo flight to paris', 'vrbo'],
    ['vrbo flights for the family', 'vrbo'],
    ['airbnb cruise booking', 'airbnb'],
    ['airbnb car rental in miami', 'airbnb'],
    ['flight through vrbo online', 'vrbo'],
  ])('%s, with one card and with every card', (typed, site) => {
    const [said, own] = [answer(typed), answer(site)]
    expect(said.decision).toEqual({ ...own.decision, confidence: 'medium' })
    expect(likelyLines(typed)).toHaveLength(1)
    expect(everyCard(typed).ranked.map((e) => e.cardId)).toEqual(
      everyCard(site).ranked.map((e) => e.cardId),
    )
  })
})

test.each([
  'vrbo',
  'airbnb',
  'hotel through vrbo',
  'vrbo cabin',
  'airbnb stay',
  'airbnb near cruise port',
  'vrbo cruise port rental',
  'airbnb near airlines arena',
  'flight through expedia',
])('%s stays sure', (typed) => {
  expect(answer(typed).decision?.confidence).toBe('high')
  expect(likelyLines(typed)).toEqual([])
})

test.each(['target dental', 'online target dental', 'pickup at target dental'])(
  '%s is likely with every card too',
  (typed) => {
    expect(likelyLines(typed)).toHaveLength(1)
  },
)
