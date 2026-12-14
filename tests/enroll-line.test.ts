import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { creditSetup } from '../src/engine/checkout.ts'
import { creditChoices } from '../src/engine/credits.ts'
import { WalletCardSchema } from '../src/schema/wallet.ts'
import { enrollLine } from '../site/app/credit-enroll.ts'
import { TODAY } from './golden/fixtures.ts'

const catalog = await loadCatalog()

const choicesFor = (cardId: string, used: string[]) => {
  const card = catalog.cards.find((c) => c.id === cardId)
  if (!card) throw new Error(`no ${cardId}`)
  const held = WalletCardSchema.parse({ id: cardId, enrolled: used })
  return creditChoices(catalog, card, held, TODAY, {})
}

const line = (cardId: string, used: string[]) =>
  enrollLine(catalog, cardId, choicesFor(cardId, used))

const MAX_LENGTH = 160

describe('the enroll line in card settings', () => {
  test("Sapphire Reserve's DoorDash credits say to activate DashPass", () => {
    expect(
      line('chase-sapphire-reserve', ['doordash', 'doordash-non-restaurant']),
    ).toBe('Remember to activate DashPass for DoorDash and DoorDash groceries.')
  })

  test('a Chase credit activated on its own says to activate it with Chase', () => {
    expect(line('chase-sapphire-reserve', ['stubhub', 'peloton-credit'])).toBe(
      'Remember to activate StubHub and Peloton membership with Chase.',
    )
  })

  test('Amex Gold still says to enroll with American Express', () => {
    expect(line('amex-gold', ['resy', 'dining'])).toBe(
      'Remember to enroll in Grubhub and Resy with American Express.',
    )
  })

  test('credits set up two ways read as two short sentences', () => {
    expect(
      line('chase-sapphire-reserve', [
        'stubhub',
        'doordash',
        'doordash-non-restaurant',
      ]),
    ).toBe(
      'Remember to activate StubHub with Chase. Activate DashPass for DoorDash and DoorDash groceries.',
    )
  })

  test('a credit to opt in to each year says opt in', () => {
    expect(line('chase-united-explorer', ['rideshare'])).toBe(
      'Remember to opt in to Rideshare and taxis with Chase each year.',
    )
  })

  test('no credit to set up marked used gives no line', () => {
    expect(line('amex-gold', [])).toBeNull()
    expect(line('amex-gold', ['uber-cash'])).toBeNull()
    expect(line('chase-sapphire-reserve', [])).toBeNull()
  })

  test("every card's line, with every credit marked used, uses the issuer's word and no ids", () => {
    for (const card of catalog.cards) {
      const choices = choicesFor(
        card.id,
        card.credits.map((c) => c.id),
      )
      const text = enrollLine(catalog, card.id, choices)
      const enrolling = choices.filter((c) => c.enroll && c.answer === 'used')
      if (enrolling.length === 0) {
        expect(text, card.id).toBeNull()
        continue
      }
      if (text === null) throw new Error(`no line for ${card.id}`)
      const sentences = text.split('. ')
      for (const c of enrolling) {
        const { verb } = creditSetup(catalog, card.id, c.id)
        const said = sentences.find((s) => s.includes(c.name)) ?? ''
        expect(said.toLowerCase(), `${card.id} ${c.id}`).toContain(verb)
        if (verb !== 'enroll')
          expect(said, `${card.id} ${c.id}`).not.toMatch(/enroll/i)
      }
      for (const c of card.credits)
        expect(text, card.id).not.toMatch(new RegExp(`\\b${c.id}\\b`))
      expect(text, card.id).not.toContain(card.id)
      expect(text, card.id).not.toContain(card.issuer)
      expect(text.length, `${card.id}: ${text}`).toBeLessThanOrEqual(MAX_LENGTH)
    }
  })
})
