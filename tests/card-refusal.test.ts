import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { cardRefusal, refusesCard } from '../src/engine/card-refusal.ts'
import { WalletSchema } from '../src/schema/wallet.ts'

const DATE = '2026-12-22'
const catalog = await loadCatalog()
const refusal = (cardId: string, wallet: object, today = DATE) =>
  cardRefusal(catalog, WalletSchema.parse(wallet), cardId, today)

describe("cards a bank likely won't open", () => {
  test('every card whose terms refuse the card, not only its bonus', () => {
    expect(
      catalog.cards
        .filter(refusesCard)
        .map((c) => c.id)
        .sort(),
    ).toEqual([
      'bank-of-america-customized-cash-rewards',
      'bank-of-america-premium-rewards',
      'bank-of-america-travel-rewards',
      'bank-of-america-unlimited-cash-rewards',
      'chase-aer-lingus',
      'chase-aeroplan',
      'chase-british-airways',
      'chase-disney-inspire-visa',
      'chase-disney-premier-visa',
      'chase-disney-visa',
      'chase-freedom-flex',
      'chase-freedom-unlimited',
      'chase-iberia',
      'chase-ihg-one-rewards',
      'chase-ihg-one-rewards-premier',
      'chase-ihg-one-rewards-premier-select',
      'chase-marriott-bonvoy-bold',
      'chase-marriott-bonvoy-bountiful',
      'chase-southwest-plus',
      'chase-southwest-premier',
      'chase-southwest-priority',
      'chase-united-business',
      'chase-united-club',
      'chase-united-club-business',
      'chase-united-explorer',
      'chase-united-gateway',
      'chase-united-quest',
    ])
  })

  test('a card held is named, with no date', () => {
    expect(
      refusal('chase-ihg-one-rewards-premier', {
        cards: [{ id: 'chase-ihg-one-rewards' }],
      }),
    ).toEqual({
      text: "Chase likely won't open this card while you have your IHG One Rewards.",
      cardIds: ['chase-ihg-one-rewards'],
      from: null,
    })
  })

  test('a recent bonus gives the month the wait ends, on this card or another', () => {
    const had = (id: string, bonus: object) => ({
      past_cards: [{ id, closed: '2026-11', ...bonus }],
    })
    const march = { bonus_received: '2026-03' }
    expect(
      refusal('chase-freedom-unlimited', had('chase-freedom-unlimited', march)),
    ).toEqual({
      text: "Chase likely won't open this card again before March 2028.",
      cardIds: ['chase-freedom-unlimited'],
      from: '2028-03',
    })
    expect(
      refusal(
        'chase-ihg-one-rewards-premier',
        had('chase-ihg-one-rewards', march),
      ),
    ).toEqual({
      text: "Chase likely won't open this card before March 2028, because of your IHG One Rewards bonus.",
      cardIds: ['chase-ihg-one-rewards'],
      from: '2028-03',
    })
  })

  test('a wait from the day a card was closed ends that long after it', () => {
    const id = 'bank-of-america-travel-rewards'
    const wallet = { past_cards: [{ id, closed: '2026-06' }] }
    expect(refusal(id, wallet)?.from).toBe('2028-06')
    expect(refusal(id, wallet, '2028-07-01')).toBeNull()
  })

  test('never without the month, on a card held, or for a rule about the bonus', () => {
    const id = 'chase-freedom-flex'
    expect(refusal(id, { past_cards: [{ id }] })).toBeNull()
    expect(
      refusal(id, { cards: [{ id, bonus_received: '2026-03' }] }),
    ).toBeNull()
    for (const [card, held] of [
      ['td-bank-nordstrom-credit-card', 'td-bank-nordstrom-visa'],
      ['td-bank-nordstrom-visa', 'td-bank-nordstrom-credit-card'],
      ['amex-gold', 'amex-platinum'],
    ] as const)
      expect(refusal(card, { cards: [{ id: held }] })).toBeNull()
    expect(
      refusal('capital-one-savor', {
        past_cards: [{ id: 'capital-one-savor', bonus_received: '2026-03' }],
      }),
    ).toBeNull()
  })

  test("another bank's card held costs Bountiful its bonus, not the card", () => {
    const id = 'chase-marriott-bonvoy-bountiful'
    expect(
      refusal(id, { cards: [{ id: 'amex-marriott-bonvoy-brilliant' }] }),
    ).toBeNull()
    expect(
      refusal(id, { past_cards: [{ id, bonus_received: '2026-03' }] })?.text,
    ).toBe("Chase likely won't open this card again before March 2028.")
  })

  test("another bank's card costs Bonvoy Bold its bonus, not the card", () => {
    const past = (id: string) => ({
      past_cards: [{ id, bonus_received: '2026-03' }],
    })
    const bold = 'chase-marriott-bonvoy-bold'
    expect(refusal(bold, past('amex-marriott-bonvoy-brilliant'))).toBeNull()
    expect(refusal(bold, past('chase-marriott-bonvoy-boundless'))?.from).toBe(
      '2028-03',
    )
  })
})
