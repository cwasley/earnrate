import { beforeAll, expect, test } from 'vitest'
import { answer, useCatalog } from '../ios/engine/entry.ts'
import { loadCatalog } from '../src/data/load.ts'

const today = '2026-12-15'
const wallet = {
  cards: [{ id: 'amex-blue-cash-preferred' }, { id: 'amex-gold' }],
}
const bonus = {
  cards: [
    {
      id: 'chase-sapphire-preferred',
      bonus: { opened: '2026-11-01', spent: 0 },
    },
    { id: 'citi-double-cash' },
  ],
}

beforeAll(async () => {
  useCatalog(await loadCatalog())
})

test('a saved pick and its rule, cap, confidence, and quote stay together', () => {
  const pick = answer({ query: 'Whole Foods', today, wallet }).pick
  expect(pick?.cardId).toBe('amex-blue-cash-preferred')
  expect(pick?.compact?.conditions).toEqual([
    'Up to $6,000 of spending a calendar year.',
  ])
  expect(pick?.compact?.explanation.title).toBe('How this is worked out')
  expect(pick?.compact?.explanation.confidence).toContain('sure answer')
  expect(pick?.compact?.explanation.rule.join(' ')).toContain('6% cash back')
  expect(pick?.compact?.explanation.evidence?.quote).toContain('$6,000')
  expect(pick?.compact?.explanation.evidence?.url).toMatch(/^https:/)
})

test('the compact bonus pick names the regular alternative', () => {
  const pick = answer({ query: 'Home Depot', today, wallet: bonus }).pick
  expect(pick?.compact?.bonusLead).toMatch(
    /\$5,000 more by Feb 1, 2027.*worth about \$750/,
  )
  expect(pick?.compact?.bonusLead).toContain(
    'Citi Double Cash at 2% vs. 1% here',
  )
})

test.each([
  ['Whole Foods', 'amex-gold', '4x Amex Membership Rewards at supermarkets'],
  [
    'Home Depot',
    'chase-sapphire-preferred',
    '1x Chase Ultimate Rewards on everything else',
  ],
])('%s keeps the ordinary points wording for %s', (query, id, reason) => {
  const pick = answer({ query, today, wallet: { cards: [{ id }] } }).pick
  expect(pick).toMatchObject({ cardId: id, reason, compact: null })
})

test('issuer notes folded for explicitly named earners contain only merchant exclusions', async () => {
  const catalog = await loadCatalog()
  const notes = catalog.cards.flatMap((card) =>
    card.rules.flatMap((rule) =>
      rule.note &&
      rule.named?.earning?.length &&
      rule.named.not_earning?.length &&
      rule.exclude?.categories?.length
        ? [rule.note]
        : [],
    ),
  )
  expect(new Set(notes)).toEqual(
    new Set([
      'Superstores, convenience stores, warehouse clubs and meal-kit delivery services are not supermarkets.',
      'Not superstores or warehouse clubs.',
      'Groceries at superstores, warehouse clubs and convenience stores, and meal-kit delivery services, earn the 3x base rate.',
    ]),
  )
})

test.each([
  'hotels',
  'Hilton through Chase Travel',
  'flights',
  'car rentals',
  'Verizon',
  'taxes',
  'Uber Eats',
])('%s keeps the existing pick presentation in both scopes', (query) => {
  for (const cards of [wallet, undefined]) {
    expect(answer({ query, today, wallet: cards }).pick).toMatchObject({
      compact: null,
    })
  }
})
