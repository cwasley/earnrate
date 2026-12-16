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
