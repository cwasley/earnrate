import { beforeEach, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { answer, useCatalog } from '../ios/engine/entry.ts'
import { loadCatalog } from '../src/data/load.ts'
import type { PaymentMethod, Rule } from '../src/schema/card.ts'
import type { Catalog } from '../src/schema/catalog.ts'

const today = '2026-12-21'
const RACK = 'td-bank-nordstrom-visa'
const SAVOR = 'capital-one-savor'
let catalog: Catalog

beforeEach(async () => {
  catalog = await loadCatalog()
  useCatalog(catalog)
})

function edit(cardId: string, ruleId: string, change: (rule: Rule) => void) {
  const rule = catalog.cards
    .find((c) => c.id === cardId)
    ?.rules.find((r) => r.id === ruleId)
  if (!rule) throw new Error(`No ${cardId} ${ruleId}`)
  change(rule)
  useCatalog(catalog)
}

const excludeAtRack = (payment: PaymentMethod[]) => {
  edit(RACK, 'nordstrom-rack', (rule) => {
    rule.exclude = { payment }
  })
}

const pickAt = (
  query: string,
  id: string | null,
  payment: PaymentMethod | null = null,
) =>
  answer({
    query,
    today,
    payment,
    ...(id === null ? {} : { wallet: { cards: [{ id }] } }),
  }).pick

test.each<[PaymentMethod[], string]>([
  [['paypal'], 'Not with PayPal'],
  [['paypal', 'apple-pay'], 'Not with Apple Pay or PayPal'],
  [
    ['google-pay', 'paypal', 'apple-pay'],
    'Not with Apple Pay, Google Pay or PayPal',
  ],
])('a rate %j lose reads "%s"', (payment, line) => {
  excludeAtRack(payment)
  const pick = pickAt('Nordstrom Rack', RACK)
  expect(pick?.detail).toBe('5% back')
  expect(pick?.compact).toBeNull()
  expect(pick?.notWith).toBe(line)
})

test('every-card answers and a place from Card for here say it too', () => {
  for (const rule of catalog.cards.flatMap((c) => c.rules))
    if (rule.id === 'nordstrom-rack')
      rule.exclude = { payment: ['apple-pay', 'paypal'] }
  useCatalog(catalog)
  expect(pickAt('Nordstrom Rack', null)?.notWith).toBe(
    'Not with Apple Pay or PayPal',
  )
  expect(
    answer({
      query: 'Nordstrom Rack',
      whole: true,
      today,
      wallet: { cards: [{ id: RACK }] },
    }).pick?.notWith,
  ).toBe('Not with Apple Pay or PayPal')
})

test('a Credit One rate that PayPal loses says so from the shipped data', () => {
  expect(pickAt('Shell', 'credit-one-platinum-x5')?.notWith).toBe(
    'Not with PayPal',
  )
})

test('a way of paying the person gave takes the line away', () => {
  excludeAtRack(['apple-pay', 'paypal'])
  const card = pickAt('Nordstrom Rack', RACK, 'card')
  expect(card?.detail).toBe('5% back')
  expect(card?.notWith).toBeNull()
  const apple = pickAt('Nordstrom Rack', RACK, 'apple-pay')
  expect(apple?.detail).not.toBe('5% back')
  expect(apple?.notWith).toBeNull()
})

test('a rate no way of paying loses has no line', () => {
  expect(pickAt('Whole Foods', 'amex-blue-cash-preferred')?.notWith).toBeNull()
  expect(pickAt('Shell', 'citi-double-cash')?.notWith).toBeNull()
})

test('a rate another rule still pays has no line', () => {
  excludeAtRack(['apple-pay'])
  const card = catalog.cards.find((c) => c.id === RACK)
  const rule = card?.rules.find((r) => r.id === 'nordstrom-rack')
  if (!card || !rule) throw new Error('No Rack rule')
  card.rules.push({ ...rule, id: 'rack-any', exclude: undefined })
  useCatalog(catalog)
  expect(pickAt('Nordstrom Rack', RACK)?.detail).toBe('5% back')
  expect(pickAt('Nordstrom Rack', RACK)?.notWith).toBeNull()
})

test('a visible note that says it already is not said twice', () => {
  const withNote = (note: string) => {
    edit(SAVOR, 'dining', (rule) => {
      rule.note = note
      rule.exclude = { payment: ['paypal'] }
    })
    return pickAt('Chipotle', SAVOR)
  }
  const said = withNote('Not through PayPal.')
  expect(said?.compact?.conditions).toContain('Not through PayPal.')
  expect(said?.notWith).toBeNull()
  const unsaid = withNote('Restaurants only.')
  expect(unsaid?.compact?.conditions).toContain('Restaurants only.')
  expect(unsaid?.notWith).toBe('Not with PayPal')
})

test("the hero and Who pays?'s every-card pick show the line first", () => {
  const swift = (name: string) =>
    readFileSync(
      new URL(`../ios/earnrate/earnrate/${name}.swift`, import.meta.url),
      'utf8',
    )
  expect(swift('Deck')).toMatch(
    /let conditions = \[pick\.notWith, pick\.site\]/,
  )
  expect(swift('WhoPaysResult')).toMatch(/let conditions = \[pick\.notWith\]/)
})
