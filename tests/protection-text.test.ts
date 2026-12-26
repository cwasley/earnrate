import { beforeAll, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { heldProtections } from '../src/engine/protections.ts'
import { cardText } from '../src/format/card-text.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { protectionShown } from '../site/protection-text.ts'

let catalog: Catalog
let shortName: (id: string) => string
beforeAll(async () => {
  catalog = await loadCatalog()
  shortName = cardText(catalog).shortName
})

const shown = (
  category: string,
  cards: [string, number][],
  amount: number | null,
) => {
  const [note] = heldProtections(
    catalog,
    category,
    cards.map(([cardId, pct]) => ({ cardId, name: shortName(cardId), pct })),
    { pick: cards[0]?.[0] ?? null, amount },
  )
  if (!note) throw new Error('no note')
  return { note, ...protectionShown(catalog, note, shortName) }
}

test("a trade shows its one sentence above the line, and behind the tap what the cover means and needs and the issuer's condition, each once", () => {
  const s = shown(
    'travel.car_rental',
    [
      ['citi-double-cash', 2],
      ['chase-sapphire-reserve', 1],
    ],
    300,
  )
  expect(s.above).toBe(
    'Paying with Chase Sapphire Reserve instead earns $3.00 less and comes with primary rental car coverage, up to $75,000.',
  )
  expect(s.line).toBe('Chase Sapphire Reserve')
  expect(s.how).toBe(
    "It pays before your own car insurance. Pay for the whole rental with it and decline the counter's collision waiver. For New York residents it's secondary inside the U.S.",
  )
  expect(s.items).toEqual([])
  const all = [s.above, s.line, s.how, ...s.items.map((i) => i.text)].join(' ')
  expect(all.match(/\$75,000/g)).toHaveLength(1)
  expect(all.match(/New York/g)).toHaveLength(1)
  expect(all.match(/collision waiver/g)).toHaveLength(1)
})

test("where a card's cover doesn't hold comes before what it needs", () => {
  const s = shown('travel.car_rental', [['wells-fargo-active-cash', 2]], null)
  const how =
    "Not for rentals in Ireland, Northern Ireland, Israel or Jamaica. It pays after your own car insurance. Pay for the whole rental with it and decline the counter's collision waiver."
  expect(s.note.text).toBe(
    `Wells Fargo Active Cash comes with secondary rental car coverage. ${how}`,
  )
  expect(s.how).toBe(how)
})

test('a phone trade says its cap above and only the claims limit behind the tap', () => {
  const s = shown(
    'phone',
    [
      ['citi-double-cash', 2],
      ['amex-platinum', 1],
    ],
    115,
  )
  expect(s.above).toBe(
    'Paying with Amex Platinum instead earns $1.15 less and comes with cell phone protection, up to $800 a claim with a $50 deductible.',
  )
  expect(s.how).toBe('Pay the monthly bill with it.')
  expect(s.items.map((i) => i.text)).toEqual([
    'Amex Platinum · 2 claims in 12 months',
  ])
})

test("in a mix of coverage, a card whose type isn't on file says so in its own line, never that it has none", () => {
  const s = shown(
    'travel.car_rental',
    [
      ['citi-costco-anywhere-visa', 3],
      ['amex-gold', 1],
    ],
    300,
  )
  expect(s.line).toBe('Costco Anywhere Visa by Citi')
  expect(s.items.map((i) => i.text)).toEqual([
    "Costco Anywhere Visa by Citi has it, but its terms on file don't say primary or secondary.",
    'Amex Gold · secondary. Not for rentals in Australia, Italy or New Zealand.',
  ])
})

test('a list of cards with cover ends every line alike once one is a sentence', () => {
  for (const [kind, ids] of [
    [
      'travel.car_rental',
      ['citi-costco-anywhere-visa', 'amex-gold', 'chase-sapphire-reserve'],
    ],
    [
      'travel.car_rental',
      ['amex-gold', 'chase-sapphire-reserve', 'amex-platinum'],
    ],
    [
      'phone',
      ['amex-platinum', 'capital-one-venture-x', 'wells-fargo-autograph'],
    ],
  ] as const) {
    const s = shown(
      kind,
      ids.map((id, i) => [id, 3 - i] as [string, number]),
      300,
    )
    const ends = s.items.map((i) => i.text.endsWith('.'))
    expect(new Set(ends).size, ids.join(' ')).toBeLessThanOrEqual(1)
  }
})
