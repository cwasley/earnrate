import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { writeProgress } from '../src/data/wallet-edit.ts'
import { addMonths, bonusStatus } from '../src/engine/bonus.ts'
import { purchaseUndo, undoPurchase } from '../src/engine/purchase-undo.ts'
import { bookPurchase } from '../src/engine/record.ts'
import { answerWording, recommend } from '../src/engine/recommend.ts'
import { resolvePlace } from '../src/merchants/resolve.ts'
import { CardSchema } from '../src/schema/card.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { WalletSchema, type Wallet } from '../src/schema/wallet.ts'
import { purchase, TODAY } from './golden/fixtures.ts'

const realCatalog = await loadCatalog()

const offerCard = CardSchema.parse({
  id: 'test-offer',
  name: 'Test Offer Card',
  issuer: 'test',
  network: 'visa',
  currency: 'UR',
  last_verified: '2026-10-01',
  verified_by: 'test',
  source_urls: ['https://example.com/terms'],
  base_rate: 1,
  foreign_transaction_fee: 0,
  welcome_offer: { points: 60000, spend: 4000, months: 3 },
})

const cashCard = CardSchema.parse({
  ...offerCard,
  id: 'test-cash-offer',
  currency: 'cash',
  pools_into: { currency: 'UR', when_wallet_has: ['chase-sapphire-preferred'] },
  welcome_offer: { dollars: 200, spend: 500, months: 3 },
})

const catalog: Catalog = {
  ...realCatalog,
  cards: [...realCatalog.cards, offerCard, cashCard],
}

function wallet(bonus: object, extra: object[] = []): Wallet {
  return WalletSchema.parse({
    cards: [
      { id: 'amex-blue-cash-preferred' },
      { id: 'test-offer', bonus },
      ...extra,
    ],
  })
}

const status = (w: Wallet, id = 'test-offer', today = TODAY) => {
  const held = w.cards.find((c) => c.id === id)
  if (!held) throw new Error('missing card')
  return bonusStatus(catalog, w, held, today)
}

test.each([
  ['2026-10-01', 3, '2027-01-01'],
  ['2026-11-30', 3, '2027-02-28'],
  ['2027-11-30', 3, '2028-02-29'],
  ['2026-01-31', 1, '2026-02-28'],
])('addMonths(%s, %i) is %s', (date, months, expected) => {
  expect(addMonths(date, months)).toBe(expected)
})

describe('bonusStatus', () => {
  test("gift cards don't count on a card that earns nothing on them", () => {
    const after = (id: string, merchant: string) =>
      bookPurchase(
        catalog,
        WalletSchema.parse({
          cards: [{ id, bonus: { opened: '2026-10-01' } }],
        }),
        { cardId: id, merchant, amount: 50, date: '2026-10-20', channel: null },
        resolvePlace(catalog, merchant, null),
      ).bonus?.after
    expect(after('amex-gold', 'target')).toBe(50)
    expect(after('amex-gold', 'target gift card')).toBeUndefined()
    expect(after('amex-gold', 'visa gift card at kroger')).toBeUndefined()
    expect(after('chase-sapphire-preferred', 'target gift card')).toBe(50)
  })

  test('REI progress needs a purchase outside REI within 60 days', () => {
    const id = 'capital-one-rei-co-op-mastercard'
    const w = WalletSchema.parse({
      cards: [{ id, bonus: { opened: '2026-10-01' } }],
    })
    const record = (merchant: string, date: string) =>
      bookPurchase(catalog, w, {
        cardId: id,
        merchant,
        amount: 0.01,
        date,
        channel: null,
      })
    expect(status(w, id)?.state).toBe('open')
    for (const merchant of ['REI', 'rei.com', 'REI #123']) {
      const booked = record(merchant, '2026-11-30')
      expect(booked.bonus).toBeNull()
      expect(booked.wallet).toEqual(w)
    }
    expect(record('Shell', '2026-09-30').bonus).toBeNull()
    expect(record('Shell', '2026-12-01').bonus).toBeNull()
    const booked = record('Shell', '2026-11-30')
    expect(booked.bonus).toMatchObject({ after: 0.01, met: '2026-11' })
    expect(status(booked.wallet, id, '2026-11-30')?.state).toBe('met')
    const undone = undoPurchase(
      catalog,
      booked.wallet,
      purchaseUndo(id, booked, null),
    )
    expect(undone.cards[0]?.bonus).toEqual(w.cards[0]?.bonus)
    expect(status(undone, id, '2026-11-30')?.state).toBe('open')
    expect(status(w, id, '2026-12-01')?.state).toBe('expired')
  })

  test('Verizon progress needs one purchase within 90 days', () => {
    const id = 'verizon-visa-card'
    const w = WalletSchema.parse({
      cards: [{ id, bonus: { opened: '2026-10-01' } }],
    })
    const record = (date: string) =>
      bookPurchase(catalog, w, {
        cardId: id,
        merchant: 'Shell',
        amount: 0.5,
        date,
        channel: null,
      })
    expect(status(w, id, '2026-10-01')).toMatchObject({
      state: 'open',
      remaining: null,
      deadline: '2026-12-30',
      daysLeft: 90,
    })
    expect(record('2026-12-31').bonus).toBeNull()
    const booked = record('2026-12-30')
    expect(booked.bonus).toMatchObject({ after: 0.5, met: '2026-12' })
    expect(status(booked.wallet, id, '2026-12-30')?.state).toBe('met')
    expect(status(w, id, '2026-12-30')?.state).toBe('open')
    expect(status(w, id, '2026-12-31')?.state).toBe('expired')
  })

  test('an offer paid on approval is met the day the account opens', () => {
    const id = 'chase-prime-visa'
    const w = WalletSchema.parse({
      cards: [{ id, bonus: { opened: '2026-10-01' } }],
    })
    expect(status(w, id, '2026-10-01')).toMatchObject({
      state: 'met',
      remaining: 0,
    })
  })

  test('fills the terms in from the published offer', () => {
    expect(status(wallet({ opened: '2026-10-01', spent: 1000 }))).toEqual({
      cardId: 'test-offer',
      opened: '2026-10-01',
      spent: 1000,
      spend: 4000,
      deadline: '2027-01-01',
      remaining: 3000,
      daysLeft: 69,
      value: 600,
      state: 'open',
    })
  })

  test("the wallet's terms win over the published offer", () => {
    expect(
      status(
        wallet({
          opened: '2026-10-01',
          spend: 3000,
          by: '2026-12-15',
          points: 80000,
        }),
      ),
    ).toMatchObject({ spend: 3000, deadline: '2026-12-15', value: 800 })
  })

  test('is met once the spend is reached, and expired after the deadline', () => {
    expect(status(wallet({ opened: '2026-10-01', spent: 4000 }))?.state).toBe(
      'met',
    )
    expect(status(wallet({ opened: '2026-06-01', spent: 100 }))?.state).toBe(
      'expired',
    )
  })

  test('is incomplete when no offer or wallet terms say what it takes', () => {
    const w = WalletSchema.parse({
      cards: [{ id: 'sofi-unlimited-2', bonus: { opened: '2026-10-01' } }],
    })
    expect(status(w, 'sofi-unlimited-2')?.state).toBe('incomplete')
  })

  test('a fixed Freedom Unlimited credit never pools through Sapphire Preferred', () => {
    const id = 'chase-freedom-unlimited'
    const w = WalletSchema.parse({
      valuations: { UR: 2 },
      cards: [{ id }, { id: 'chase-sapphire-preferred' }],
    })
    const held = w.cards[0]
    if (!held) throw new Error('missing card')
    held.bonus = {
      opened: '2026-10-01',
      spent: 0,
      dollars: 100,
      statement_credit: true,
    }
    expect(status(w, id)?.value).toBe(100)
  })

  test("a cash back card's bonus pools when its rewards do", () => {
    const w = WalletSchema.parse({
      valuations: { UR: 2 },
      cards: [
        { id: 'test-cash-offer', bonus: { opened: '2026-10-01' } },
        { id: 'chase-sapphire-preferred' },
      ],
    })
    expect(status(w, 'test-cash-offer')?.value).toBe(400)
  })
})

describe('recommendations', () => {
  test.each([10, 15])(
    'a $%s Savor bonus does not outweigh the rewards lost at Whole Foods',
    (dollars) => {
      const w = WalletSchema.parse({
        cards: [
          {
            id: 'capital-one-savor',
            bonus: { opened: '2026-10-01', spend: 500, spent: 0, dollars },
          },
          { id: 'amex-blue-cash-preferred' },
        ],
      })
      const rec = recommend(
        catalog,
        w,
        purchase('Whole Foods', { amount: 500 }),
      )
      expect(rec.ranked.map((card) => card.earned)).toEqual([30, 15])
      expect(rec.decision?.cardId).toBe('amex-blue-cash-preferred')
      expect(rec.bonus).toBeNull()
      expect(rec.notes.join(' ')).not.toMatch(/outweighs/)
    },
  )

  test('an unaffordable Double Cash bonus cannot hide a less urgent Savor bonus', () => {
    const terms = { opened: '2026-11-01', by: '2027-02-01' }
    const w = WalletSchema.parse({
      cards: [
        { id: 'amex-blue-cash-preferred' },
        {
          id: 'citi-double-cash',
          bonus: { ...terms, spend: 500, dollars: 10 },
        },
        {
          id: 'capital-one-savor',
          bonus: { ...terms, spend: 400, dollars: 200 },
        },
      ],
    })
    const rec = recommend(
      catalog,
      w,
      purchase('Whole Foods', { amount: 500, date: '2026-12-15' }),
    )
    expect(rec.decision?.cardId).toBe('capital-one-savor')
    expect(rec.bonus).toMatchObject({ value: 200, costHere: 15 })
  })

  test('a behind-pace bonus of unknown value still wins and shows the cost', () => {
    const w = WalletSchema.parse({
      cards: [
        { id: 'citi-double-cash' },
        {
          id: 'barclays-gap-encore-mastercard',
          bonus: { opened: '2026-10-01', spend: 500, by: '2027-01-01' },
        },
      ],
    })
    const rec = recommend(catalog, w, purchase('Home Depot', { amount: 100 }))
    expect(rec.decision?.cardId).toBe('barclays-gap-encore-mastercard')
    expect(rec.bonus).toMatchObject({ value: null, costHere: 2 })
    expect(rec.notes[0]).toContain(
      'Using it here earns $2 less than Citi Double Cash.',
    )
    expect(rec.notes[0]).not.toContain('outweighs')
  })

  test.each([null, 1])(
    'a ten-cent bonus with a purchase amount of %s keeps its cents and compares only known costs',
    (amount) => {
      const w = WalletSchema.parse({
        cards: [
          { id: 'amex-blue-cash-preferred' },
          {
            id: 'capital-one-savor',
            bonus: {
              opened: '2026-10-01',
              spend: 500,
              by: '2027-01-01',
              dollars: 0.1,
            },
          },
        ],
      })
      const rec = recommend(
        catalog,
        w,
        purchase('Whole Foods', { amount, date: '2026-12-15' }),
      )
      expect(rec.decision?.cardId).toBe('capital-one-savor')
      expect(rec.bonus?.costHere).toBe(amount === null ? null : 0.03)
      expect(rec.notes[0]).toContain('worth about $0.10')
      expect(answerWording(catalog, rec).compact[0]).toContain(
        'worth about $0.10',
      )
      if (amount === null) {
        expect(rec.notes[0]).toContain(
          '3% here against 6% on Amex Blue Cash Preferred.',
        )
        expect(rec.notes[0]).not.toContain('outweighs')
      }
    },
  )

  test('the highest ordinary earner is not the regular pick when a milestone wins', () => {
    const id = 'amex-blue-cash-preferred'
    const ihg = {
      id: 'chase-ihg-one-rewards-premier',
      milestone_usage: { 'spend-15k': { period: '2026', spent: 14990 } },
    }
    const bonus = {
      opened: '2026-10-01',
      by: '2027-01-01',
      spend: 500,
      dollars: 100,
    }
    const shop = purchase('Whole Foods', { amount: 500, date: '2026-12-15' })
    const without = recommend(
      catalog,
      WalletSchema.parse({ cards: [{ id }, ihg] }),
      shop,
    )
    expect(without.decision?.cardId).toBe(ihg.id)
    const rec = recommend(
      catalog,
      WalletSchema.parse({ cards: [{ id, bonus }, ihg] }),
      shop,
    )
    expect(rec.decision?.cardId).toBe(id)
    expect(rec.bonus?.costHere).toBe(0)
    const view = answerWording(catalog, rec)
    for (const line of [view.compact[0], view.details.bonus]) {
      expect(line).not.toContain('also the regular pick')
      expect(line).toMatch(/Without the welcome bonus, IHG.*spending bonus/)
    }
  })

  test('a bonus behind pace wins over a better earner, and says what it costs', () => {
    const rec = recommend(
      catalog,
      wallet({ opened: '2026-10-01', spent: 500 }),
      purchase('Whole Foods', { amount: 100 }),
    )
    expect(rec.ranked[0]?.cardId).toBe('amex-blue-cash-preferred')
    expect(rec.decision?.cardId).toBe('test-offer')
    expect(rec.bonus).toEqual({
      cardId: 'test-offer',
      checkoutLabel: null,
      remaining: 3500,
      deadline: '2027-01-01',
      daysLeft: 69,
      value: 600,
      costHere: 5,
    })
    expect(rec.notes[0]).toMatch(
      /behind pace on .*\$3,500 more to spend by Jan 1, 2027 \(about \$355 a week\), worth about \$600\. Using it here earns \$5 less than Amex Blue Cash Preferred/,
    )
  })

  test("a bonus on pace isn't picked, or mentioned where its card trails", () => {
    const rec = recommend(
      catalog,
      wallet({ opened: '2026-10-01', spent: 1000 }),
      purchase('Whole Foods', { amount: 100 }),
    )
    expect(rec.decision?.cardId).toBe('amex-blue-cash-preferred')
    expect(rec.bonus).toBeNull()
    expect(rec.notes.join(' ')).not.toMatch(/welcome bonus/)
  })

  test("a shortfall under a week's share of the spending isn't picked", () => {
    const rec = recommend(
      catalog,
      wallet({ opened: '2026-10-01', spent: 800 }),
      purchase('Whole Foods', { amount: 100 }),
    )
    expect(rec.decision?.cardId).toBe('amex-blue-cash-preferred')
    expect(rec.bonus).toBeNull()
  })

  test('in the last two weeks, any shortfall is picked', () => {
    const rec = recommend(
      catalog,
      wallet({ opened: '2026-10-01', by: '2026-11-05', spent: 2500 }),
      purchase('Whole Foods', { amount: 100 }),
    )
    expect(rec.decision?.cardId).toBe('test-offer')
  })

  test("a spend bonus the purchase would reach on the best card isn't counted as lost", () => {
    const w = wallet({ opened: '2026-10-01', spent: 500 }, [
      {
        id: 'chase-ihg-one-rewards-premier',
        milestone_usage: { 'spend-15k': { period: '2026', spent: 14990 } },
      },
    ])
    const rec = recommend(catalog, w, purchase('Holiday Inn', { amount: 100 }))
    const first = rec.ranked[0]
    const top = rec.ranked.find((r) => r.cardId === 'test-offer')
    expect(first?.cardId).toBe('chase-ihg-one-rewards-premier')
    expect(first?.milestoneBonus).not.toBeNull()
    expect(rec.decision?.cardId).toBe('test-offer')
    expect(rec.bonus?.costHere).toBe(
      Math.round(((first?.earned ?? 0) - (top?.earned ?? 0)) * 100) / 100,
    )
  })

  test('a milestone cannot lower the cost of choosing Savor over Blue Cash Preferred', () => {
    const atWholeFoods = (dollars: number) =>
      recommend(
        catalog,
        WalletSchema.parse({
          cards: [
            { id: 'amex-blue-cash-preferred' },
            {
              id: 'capital-one-savor',
              bonus: { opened: '2026-11-01', spend: 500, dollars },
            },
            {
              id: 'chase-ihg-one-rewards-premier',
              milestone_usage: {
                'spend-15k': { period: '2026', spent: 14990 },
              },
            },
          ],
        }),
        purchase('Whole Foods', { amount: 500, date: '2026-12-15' }),
      )
    const rec = atWholeFoods(10)
    expect(rec.ranked.map((r) => r.earned)).toEqual([12.5, 30, 15])
    expect(rec.ranked[0]?.milestoneBonus?.dollars).toBe(75)
    expect(rec.decision?.cardId).toBe('chase-ihg-one-rewards-premier')
    expect(rec.bonus).toBeNull()
    expect(atWholeFoods(15).bonus).toBeNull()

    const affordable = atWholeFoods(15.01)
    expect(affordable.bonus).toMatchObject({
      cardId: 'capital-one-savor',
      costHere: 15,
    })
    expect(affordable.notes[0]).toContain(
      '$15 less than Amex Blue Cash Preferred',
    )
    expect(answerWording(catalog, affordable).details.bonus).toMatch(
      /Without the welcome bonus, IHG.*spending bonus/,
    )
    expect(answerWording(catalog, affordable).compact.join(' ')).toMatch(
      /Blue Cash Preferred.*\$15 more here/,
    )
  })

  test('a bonus behind pace stands aside for a credit that pays here', () => {
    const w = wallet({ opened: '2026-10-01', spent: 500 }, [
      { id: 'amex-platinum', enrolled: ['lululemon'] },
    ])
    const rec = recommend(catalog, w, purchase('Lululemon', { amount: 100 }))
    expect(rec.decision?.cardId).toBe('amex-platinum')
    expect(rec.bonus).toBeNull()
    expect(rec.notes).toContain(
      "Use Amex Platinum's Lululemon credit here: what's left of it ends Dec 31, 2026. Test Offer's welcome bonus can catch up on other purchases ($3,500 more to spend by Jan 1, 2027).",
    )
  })

  test('a credit beats both a spend bonus and a welcome bonus behind pace', () => {
    const w = wallet({ opened: '2026-10-01', spent: 500 }, [
      { id: 'amex-platinum', enrolled: ['lululemon'] },
      {
        id: 'chase-ihg-one-rewards-premier',
        milestone_usage: { 'spend-15k': { period: '2026', spent: 14900 } },
      },
    ])
    const rec = recommend(catalog, w, purchase('Lululemon', { amount: 100 }))
    expect(rec.ranked.map((r) => r.cardId).slice(0, 2)).toEqual([
      'amex-platinum',
      'chase-ihg-one-rewards-premier',
    ])
    expect(rec.decision?.cardId).toBe('amex-platinum')
    expect(rec.bonus).toBeNull()
    expect(rec.notes).toContain(
      "Use Amex Platinum's Lululemon credit here: what's left of it ends Dec 31, 2026. IHG One Rewards Premier's spend bonus can come with a later purchase on it. Test Offer's welcome bonus can catch up on other purchases ($3,500 more to spend by Jan 1, 2027).",
    )
  })

  test('once the credit is used up, the bonus takes the pick again', () => {
    const w = wallet({ opened: '2026-10-01', spent: 500 }, [
      {
        id: 'amex-platinum',
        enrolled: ['lululemon'],
        credit_usage: { lululemon: { period: '2026-Q4', used: 75 } },
      },
    ])
    const rec = recommend(catalog, w, purchase('Lululemon', { amount: 100 }))
    expect(rec.decision?.cardId).toBe('test-offer')
  })

  test.each([
    ['met', { opened: '2026-10-01', spent: 4000 }],
    ['expired', { opened: '2026-06-01' }],
    ['not opened yet', { opened: '2026-11-01' }],
  ])('a bonus that is %s changes nothing', (_name, bonus) => {
    const rec = recommend(catalog, wallet(bonus), purchase('Whole Foods'))
    expect(rec.decision?.cardId).toBe('amex-blue-cash-preferred')
    expect(rec.bonus).toBeNull()
  })

  test('a bonus behind pace beats one ahead; then the one needing more per day wins', () => {
    const w = wallet({ opened: '2026-10-01', spent: 500 }, [
      { id: 'test-cash-offer', bonus: { opened: '2026-10-20' } },
    ])
    expect(recommend(catalog, w, purchase('Etsy')).bonus?.cardId).toBe(
      'test-offer',
    )
    const later = wallet({ opened: '2026-10-01', spent: 3990 }, [
      { id: 'test-cash-offer', bonus: { opened: '2026-10-20' } },
    ])
    expect(recommend(catalog, later, purchase('Etsy')).bonus?.cardId).toBe(
      'test-cash-offer',
    )
  })

  test("a bonus card isn't picked where it isn't accepted", () => {
    const w = WalletSchema.parse({
      cards: [
        { id: 'chase-freedom-unlimited' },
        {
          id: 'amex-gold',
          bonus: {
            opened: '2026-10-01',
            spend: 6000,
            by: '2026-12-31',
            points: 60000,
          },
        },
      ],
    })
    const rec = recommend(
      catalog,
      w,
      purchase('Costco', { channel: 'in_store' }),
    )
    expect(rec.decision?.cardId).toBe('chase-freedom-unlimited')
    expect(rec.bonus).toBeNull()
  })
})

describe('credits and spend bonuses', () => {
  const held = (usage: number) =>
    WalletSchema.parse({
      cards: [
        { id: 'amex-platinum', enrolled: ['lululemon'] },
        {
          id: 'chase-ihg-one-rewards-premier',
          milestone_usage: { 'spend-15k': { period: '2026', spent: usage } },
        },
      ],
    })

  test('a credit that pays here ranks above a card that leads only on a spend bonus', () => {
    const rec = recommend(
      catalog,
      held(14900),
      purchase('Lululemon', { amount: 100 }),
    )
    expect(rec.decision?.cardId).toBe('amex-platinum')
    expect(rec.ranked[1]?.milestoneBonus).not.toBeNull()
    expect(rec.notes).toContain(
      "Use Amex Platinum's Lululemon credit here: what's left of it ends Dec 31, 2026. IHG One Rewards Premier's spend bonus can come with a later purchase on it.",
    )
  })

  test('a card that leads on its own rate keeps its place', () => {
    const rec = recommend(
      catalog,
      held(14900),
      purchase('Holiday Inn', { amount: 100 }),
    )
    expect(rec.decision?.cardId).toBe('chase-ihg-one-rewards-premier')
    expect(rec.notes.join(' ')).not.toMatch(/credit here/)
  })

  test('without a spend bonus in reach, nothing moves or is said', () => {
    const rec = recommend(
      catalog,
      held(0),
      purchase('Lululemon', { amount: 100 }),
    )
    expect(rec.decision?.cardId).toBe('amex-platinum')
    expect(rec.notes.join(' ')).not.toMatch(/credit here/)
  })
})

describe('writing welcome-bonus progress', () => {
  async function write(yaml: string, spent = 1250.5): Promise<string> {
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-bonus-'))
    const file = path.join(dir, 'wallet.yaml')
    await writeFile(file, yaml)
    await writeProgress(file, [], [{ cardId: 'amex-gold', after: spent }])
    return readFile(file, 'utf8')
  }

  test('updates spent in a one-line bonus, keeping comments', async () => {
    expect(
      await write(
        'cards:\n  - id: amex-gold # mine\n    bonus: { opened: 2026-10-01, spent: 100 }\n',
      ),
    ).toBe(
      'cards:\n  - id: amex-gold # mine\n    bonus: { opened: 2026-10-01, spent: 1250.5 }\n',
    )
  })

  test('adds spent to a one-line bonus that has none', async () => {
    expect(
      await write(
        'cards:\n  - id: amex-gold\n    bonus: { opened: 2026-10-01 }\n',
      ),
    ).toBe(
      'cards:\n  - id: amex-gold\n    bonus: { opened: 2026-10-01, spent: 1250.5 }\n',
    )
  })

  test('adds spent to a block bonus', async () => {
    expect(
      await write(
        'cards:\n  - id: amex-gold\n    bonus:\n      opened: 2026-10-01\n      spend: 6000\n  - id: amex-platinum\n',
      ),
    ).toBe(
      'cards:\n  - id: amex-gold\n    bonus:\n      opened: 2026-10-01\n      spend: 6000\n      spent: 1250.5\n  - id: amex-platinum\n',
    )
  })

  test('refuses a card without a bonus', async () => {
    await expect(write('cards:\n  - id: amex-gold\n')).rejects.toThrow(
      /has no bonus/,
    )
  })
})
