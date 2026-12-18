import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { cheatSheet } from '../../src/engine/cheat-sheet.ts'
import { ABROAD, recommend } from '../../src/engine/recommend.ts'
import { welcomeFeeAbroadText } from '../../src/engine/text.ts'
import { formatRecommendation } from '../../src/format/recommendation.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'

const goldenTest = test
const catalog = await loadCatalog()
const DATE = '2026-12-06'

const wallet = (cards: (string | { id: string; opened: string })[]) =>
  WalletSchema.parse({
    cards: cards.map((c) =>
      typeof c === 'string'
        ? { id: c }
        : { id: c.id, bonus: { opened: c.opened } },
    ),
  })

const ask = (
  w: ReturnType<typeof wallet>,
  merchant: string,
  country: string,
  amount: number | null = null,
) => {
  const purchase = { merchant, amount, channel: null, date: DATE, country }
  const rec = recommend(
    catalog,
    w,
    purchase,
    resolvePlace(catalog, merchant, null),
    { today: DATE },
  )
  return { rec, text: formatRecommendation(rec, purchase, catalog) }
}

const FREEDOM_BONUS = { id: 'chase-freedom-unlimited', opened: '2026-11-16' }
const SAID =
  'Chase Freedom Unlimited still needs $500 for its welcome bonus, but it charges a 3% foreign transaction fee here.'

describe('#56 abroad, a card that charges a foreign transaction fee takes the pick for its welcome bonus only when the best card charges one too', () => {
  const freedomAndSavor = wallet([FREEDOM_BONUS, 'capital-one-savor'])

  goldenTest(
    '#56a restaurants in the UK: Savor at 3%, not Freedom Unlimited at 0% for its bonus, with one sentence saying why',
    () => {
      const { rec, text } = ask(freedomAndSavor, 'Restaurants', 'GB')
      expect(rec.decision?.cardId).toBe('capital-one-savor')
      expect(rec.bonus).toBeNull()
      expect(rec.notes).toContain(SAID)
      expect(text).toContain(SAID)
      expect(text).not.toMatch(/for its welcome bonus:/)
      expect(text).not.toMatch(/behind pace/)
      expect(text).not.toMatch(/already subtracted/)
    },
  )

  goldenTest(
    '#56b everyday spending abroad: Savor at 1%, not Freedom Unlimited at a cost of 1.5%',
    () => {
      const { rec } = ask(freedomAndSavor, 'Everything else', ABROAD, 100)
      expect(rec.decision?.cardId).toBe('capital-one-savor')
      expect(rec.bonus).toBeNull()
      expect(rec.notes).toContain(SAID)
    },
  )

  goldenTest('#56c at home, Freedom Unlimited still takes the pick', () => {
    const { rec } = ask(freedomAndSavor, 'Restaurants', 'US')
    expect(rec.decision?.cardId).toBe('chase-freedom-unlimited')
    expect(rec.bonus?.cardId).toBe('chase-freedom-unlimited')
    expect(rec.notes.join(' ')).not.toMatch(/foreign transaction fee/)
  })

  goldenTest(
    '#56d a bonus card with no foreign transaction fee keeps taking the pick abroad',
    () => {
      const { rec } = ask(
        wallet([
          { id: 'chase-sapphire-preferred', opened: '2026-11-16' },
          'amex-gold',
        ]),
        'Restaurants',
        'GB',
      )
      expect(rec.decision?.cardId).toBe('chase-sapphire-preferred')
      expect(rec.bonus?.cardId).toBe('chase-sapphire-preferred')
      expect(rec.notes.join(' ')).not.toMatch(/still needs/)
    },
  )

  goldenTest(
    "#56e the cheat sheet's Abroad row and the abroad answer name the same card",
    () => {
      const row = cheatSheet(catalog, freedomAndSavor, DATE).rows.find(
        (r) => r.label === 'Abroad',
      )
      const { rec } = ask(freedomAndSavor, 'Everything else', ABROAD)
      expect(row?.cardId).toBe('capital-one-savor')
      expect(rec.decision?.cardId).toBe(row?.cardId)
    },
  )

  goldenTest(
    "#56f another card's fee is still said, apart from the bonus card's sentence",
    () => {
      const { rec } = ask(
        wallet([FREEDOM_BONUS, 'capital-one-savor', 'citi-double-cash']),
        'Restaurants',
        'GB',
      )
      expect(rec.decision?.cardId).toBe('capital-one-savor')
      expect(rec.notes).toEqual([
        SAID,
        'Citi Double Cash charges a 3% foreign transaction fee here, already subtracted in the ranking.',
      ])
    },
  )

  goldenTest(
    "#56h when the best card charges a fee too, the bonus card takes the pick as at home, and nothing blames the bonus card's fee",
    () => {
      const { rec, text } = ask(
        wallet([
          { id: 'amex-blue-cash-preferred', opened: '2026-11-20' },
          'citi-double-cash',
        ]),
        'Everything else',
        'GB',
        100,
      )
      expect(rec.decision?.cardId).toBe('amex-blue-cash-preferred')
      expect(rec.bonus?.cardId).toBe('amex-blue-cash-preferred')
      expect(text).toMatch(/which the bonus outweighs\./)
      expect(text).not.toMatch(/still needs/)
    },
  )

  goldenTest(
    '#56i Freedom Unlimited takes the pick for its bonus on groceries abroad over Double Cash, which charges a fee too',
    () => {
      const { rec, text } = ask(
        wallet([FREEDOM_BONUS, 'citi-double-cash']),
        'Groceries',
        'GB',
      )
      expect(rec.decision?.cardId).toBe('chase-freedom-unlimited')
      expect(rec.bonus?.cardId).toBe('chase-freedom-unlimited')
      expect(text).toContain(
        'Here it costs 1.5% and Citi Double Cash costs 1%.',
      )
      expect(text).not.toMatch(/still needs|−/)
    },
  )

  goldenTest(
    "#56j a bonus on pace that wouldn't take the pick at home gets no sentence abroad, only the usual fee note",
    () => {
      const onPace = WalletSchema.parse({
        cards: [
          {
            id: 'chase-freedom-unlimited',
            bonus: { opened: '2026-11-16', spent: 450 },
          },
          { id: 'capital-one-savor' },
        ],
      })
      const home = ask(onPace, 'Groceries', 'US', 100)
      expect(home.rec.notes.join(' ')).not.toMatch(/welcome bonus/)
      const { rec } = ask(onPace, 'Groceries', 'GB', 100)
      expect(rec.decision?.cardId).toBe('capital-one-savor')
      expect(rec.notes).toEqual([
        'Chase Freedom Unlimited charges a 3% foreign transaction fee here, already subtracted in the ranking.',
      ])
    },
  )

  goldenTest(
    '#56g with no fee on file it only may charge one, and with no spend on file it is still working on the bonus',
    () => {
      expect(welcomeFeeAbroadText("Kohl's Rewards Visa", 250, null)).toBe(
        "Kohl's Rewards Visa still needs $250 for its welcome bonus, but it may charge a foreign transaction fee here.",
      )
      expect(welcomeFeeAbroadText('Citi Double Cash', null, 3)).toBe(
        'Citi Double Cash is still working on its welcome bonus, but it charges a 3% foreign transaction fee here.',
      )
    },
  )
})

describe('a fee that only may apply', () => {
  test('is not a sure answer when, without it, another card would be the pick', async () => {
    const both = wallet(['citi-double-cash', 'chase-sapphire-preferred'])
    const sanJuan = ask(both, 'shore excursion', 'PR').rec
    expect(sanJuan.decision).toMatchObject({
      cardId: 'chase-sapphire-preferred',
      confidence: 'medium',
    })
    expect(ask(both, 'shore excursion', 'MX').rec.decision?.confidence).toBe(
      'high',
    )
    const unknown = await loadCatalog()
    const doubleCash = unknown.cards.find((c) => c.id === 'citi-double-cash')
    if (doubleCash) doubleCash.foreign_transaction_fee = null
    const purchase = {
      merchant: 'shore excursion',
      amount: null,
      channel: null,
      date: DATE,
      country: 'MX',
    }
    const rec = recommend(
      unknown,
      both,
      purchase,
      resolvePlace(unknown, purchase.merchant, null),
      { today: DATE },
    )
    expect(rec.decision).toMatchObject({
      cardId: 'chase-sapphire-preferred',
      confidence: 'medium',
    })
  })

  test('is not a sure answer when, without it, another card would tie and win the tiebreak', () => {
    const both = wallet([
      'amex-hilton-honors-business',
      'wells-fargo-active-cash',
    ])
    expect(ask(both, 'shore excursion', 'US').rec.decision?.cardId).toBe(
      'wells-fargo-active-cash',
    )
    expect(ask(both, 'shore excursion', 'PR').rec.decision).toMatchObject({
      cardId: 'amex-hilton-honors-business',
      confidence: 'medium',
    })
  })

  test('stays a sure answer when, without it, a card would tie and go first only by the fixed order', () => {
    const both = wallet([
      'amex-blue-business-cash',
      'amex-hilton-honors-business',
    ])
    expect(ask(both, 'shore excursion', 'PR').rec.decision).toMatchObject({
      cardId: 'amex-hilton-honors-business',
      confidence: 'high',
    })
  })

  test("stays a sure answer when no card's uncertain fee could change the pick", () => {
    const { rec } = ask(
      wallet(['chase-sapphire-preferred', 'chase-freedom-unlimited']),
      'Restaurants',
      'PR',
    )
    expect(rec.decision).toMatchObject({
      cardId: 'chase-sapphire-preferred',
      confidence: 'high',
    })
  })

  test('in a U.S. territory, the welcome-bonus note says the fee may apply', () => {
    const { rec } = ask(
      wallet([FREEDOM_BONUS, 'capital-one-savor']),
      'Restaurants',
      'PR',
    )
    expect(rec.decision).toMatchObject({
      cardId: 'capital-one-savor',
      confidence: 'medium',
    })
    expect(rec.notes).toContain(
      'Chase Freedom Unlimited still needs $500 for its welcome bonus, but it may charge a 3% foreign transaction fee here.',
    )
    expect(rec.notes.join(' ')).not.toMatch(/\bcharges a/)
    const brandOnly = ask(
      wallet(['tjx-rewards-platinum-mastercard', 'chase-freedom-unlimited']),
      'Nike',
      'PR',
    ).rec
    expect(brandOnly.notes).toEqual([
      'Chase Freedom Unlimited may charge a 3% foreign transaction fee here, already subtracted in the ranking.',
    ])
  })
})
