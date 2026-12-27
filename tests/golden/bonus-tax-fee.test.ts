import { describe, expect, test } from 'vitest'
import { walletNotes } from '../../site/app/answer-page.ts'
import { loadCatalog } from '../../src/data/load.ts'
import { cardWorthAnswer } from '../../src/engine/card-details.ts'
import {
  offerAnswer,
  offerData,
  shownOffers,
} from '../../src/engine/offer-answer.ts'
import { cardWorthBasis, cardWorthView } from '../../src/engine/offer-worth.ts'
import { compareOffers, type OfferFilters } from '../../src/engine/offers.ts'
import { answerWording, recommend } from '../../src/engine/recommend.ts'
import { resolveSpendLines, spendLineFor } from '../../src/engine/simulate.ts'
import { spendingAmounts } from '../../src/engine/spending-range.ts'
import { minimumSpendText } from '../../src/engine/text.ts'
import { formatOffers } from '../../src/format/offers.ts'
import { formatRecommendation } from '../../src/format/recommendation.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import { CardSchema } from '../../src/schema/card.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'
import { purchase } from './fixtures.ts'

const goldenTest = test
const loaded = await loadCatalog()
const DATE = '2026-12-27'
const SAVOR = 'capital-one-savor'
const QUICKSILVER = 'capital-one-quicksilver'
const FLEX = 'chase-freedom-flex'
const INK = 'chase-ink-business-cash'
const UNLIMITED_INK = 'chase-ink-business-unlimited'
const DOUBLE = 'citi-double-cash'
const SAPPHIRE = 'chase-sapphire-preferred'
const LEAVES_OUT = [
  'bilt-palladium',
  'usaa-cashback-rewards-plus',
  'usaa-eagle-adapt',
]
const made = (id: string, extra: object = {}) =>
  CardSchema.parse({
    id,
    name: `Test ${id}`,
    issuer: 'test',
    network: 'visa',
    currency: 'cash',
    last_verified: '2026-12-01',
    verified_by: 'test',
    source_urls: ['https://example.com/terms'],
    base_rate: 1,
    foreign_transaction_fee: 0,
    annual_fee: 0,
    ...extra,
  })
const BONUS = { dollars: 750, spend: 4000, months: 3 }
const TAXED_3 = {
  base_rate: 1,
  rules: [
    {
      id: 'taxes',
      match: { categories: ['government.taxes'] },
      rate: 3,
      cap: { amount: 500, period: 'month', then_rate: 1 },
    },
  ],
}
const catalog: Catalog = {
  ...loaded,
  cards: [
    made('one'),
    made('two', { base_rate: 2 }),
    made('capped', TAXED_3),
    made('held-business', { base_rate: 3, business: true }),
    made('new', { welcome_offer: BONUS }),
    made('new-fee', { welcome_offer: BONUS, annual_fee: 95 }),
    made('new-business', { welcome_offer: BONUS, business: true }),
    made('new-small', { welcome_offer: { ...BONUS, dollars: 60 } }),
  ],
}
const EVERY: OfferFilters = {
  kind: 'any',
  business: false,
  noAnnualFee: false,
  includeHeld: false,
}
const holding = (...ids: string[]) =>
  WalletSchema.parse({ cards: ids.map((id) => ({ id })) })
const linesOf = (spend: Record<string, number>, from: Catalog) =>
  resolveSpendLines(
    from,
    Object.entries(spend).map(([what, n]) => spendLineFor(from, what, n)),
  )

// One card's answer on every surface, which must all say the same amount.
function ask(
  id: string,
  spend: Record<string, number>,
  held = 'one',
  from: Catalog = catalog,
) {
  const wallet = holding(held)
  const lines = linesOf(spend, from)
  const filters = { ...EVERY, only: [id] }
  const compared = compareOffers(from, wallet, filters, DATE, {
    lines,
    typical: false,
  })
  const [offer] = [...compared.offers, ...compared.membersOnly]
  const spending = spendingAmounts(from, { lines })
  const answer = offerAnswer(from, wallet, filters, DATE, spending)
  const shown = shownOffers(answer, 5)
  const [listed] = offerData(answer, shown).offers
  const basis = cardWorthBasis(from, wallet, id, DATE, spending)
  if (!offer?.plan || !listed?.plan || basis === null)
    throw new Error(`no answer for ${id}`)
  const view = cardWorthView(basis)
  expect(listed.plan.twoYears).toBe(offer.plan.twoYears)
  expect(view.twoYears).toBe(Math.round(offer.plan.twoYears))
  return {
    offer,
    plan: offer.plan,
    listed,
    view,
    bonus: view.earns.find((e) => e.kind === 'bonus')?.value ?? 0,
    text: formatOffers(answer, shown, from),
    worth: cardWorthAnswer(basis, []).text,
  }
}

describe('#76 federal taxes that go toward a welcome bonus cost their IRS fee', () => {
  goldenTest('#76a the whole $4,000 minimum paid as tax: $70', () => {
    const a = ask('new', { taxes: 2000 })
    expect(a.plan.minimumSpend).toEqual({ reachable: true, irsFee: 70 })
    expect(a.listed.bonusMonths).toBeNull()
    expect(a.plan.twoYears).toBe(680)
    expect(a.offer.bonusValue).toBe(750)
    expect(a.offer.firstYearValue).toBe(680)
    expect(a.bonus).toBe(680)
    const said = 'Counted after about $70 in IRS card fees.'
    expect(a.view.bonusLine).toBe(said)
    expect(a.listed.bonusLine).toBe(said)
    expect(a.text).toContain(said)
    expect(a.text).toContain(
      'The bonus alone is worth about $680 after about $70 in IRS card fees.',
    )
    expect(a.worth).toContain(
      'Its bonus counts after about $70 in IRS card fees.',
    )
    expect(`${a.text} ${a.worth}`).not.toMatch(/of your spending|weeks/)
  })

  goldenTest('#76b only what other spending leaves short is charged', () => {
    const a = ask('new', { taxes: 2000, 'everything else': 1000 })
    expect(a.plan.minimumSpend?.irsFee).toBe(17.5)
    expect(a.plan.twoYears).toBe(732.5)
  })

  goldenTest('#76c no fee where other spending reaches it alone', () => {
    const a = ask('new', { taxes: 2000, 'everything else': 1500 })
    expect(a.plan.minimumSpend).toEqual({ reachable: true, weeks: 12 })
    expect(a.plan.twoYears).toBe(750)
    expect(a.view.bonusLine).toBe('About 3 months of your spending.')
    expect(a.text).not.toContain('IRS card fees')
  })

  goldenTest('#76d taxes a card pays anyway are charged once', () => {
    const a = ask('new', { taxes: 2000 }, 'two')
    expect(a.plan.minimumSpend).toEqual({ reachable: true, weeks: 9 })
    expect(a.plan.twoYears).toBe(750)
  })

  goldenTest('#76e so is the part of them a capped rate takes', () => {
    // $500 of each month's $2,000 already goes on the card at 3%.
    const a = ask('new', { taxes: 2000 }, 'capped')
    expect(a.plan.minimumSpend?.irsFee).toBe(43.75)
    expect(a.plan.twoYears).toBe(706.25)
  })

  goldenTest('#76f a business card pays the commercial fee', () => {
    const a = ask('new-business', { taxes: 2000 })
    expect(a.plan.minimumSpend?.irsFee).toBe(115.6)
    expect(a.plan.twoYears).toBe(634.4)
  })

  goldenTest('#76g a bonus worth less than the fee is left out', () => {
    const a = ask('new-small', { taxes: 2000 })
    expect(a.plan.minimumSpend).toMatchObject({ reachable: false, irsFee: 70 })
    expect(a.plan.twoYears).toBe(0)
    expect(a.bonus).toBe(0)
    expect(a.listed.bonusCounted).toBe(false)
    expect(a.plan.minimumSpend).not.toHaveProperty('weeks')
    expect(`${a.text} ${a.worth}`).not.toMatch(/of your spending|weeks/)
    const why =
      "Reaching it would cost about $70 in IRS card fees, more than it's worth, so it isn't counted."
    expect(a.view.bonusLine).toBe(why)
    expect(a.text).toContain(why)
    expect(a.worth).toContain(
      "Its bonus would cost about $70 in IRS card fees, more than it's worth, so it isn't counted.",
    )
    expect(
      ask('new-small', { taxes: 2000, 'everything else': 1500 }).plan.twoYears,
    ).toBe(60)
  })

  goldenTest('#76h with an annual fee, both are said', () => {
    const a = ask('new-fee', { taxes: 2000 })
    expect(a.offer.firstYearValue).toBe(585)
    expect(a.text).toContain(
      "The bonus alone is worth about $585 after the first year's fee and about $70 in IRS card fees.",
    )
    expect(a.view.fees).toBe(190)
  })

  goldenTest('#76i a state or property tax has no fee on file', () => {
    for (const typed of ['state tax', 'property tax']) {
      const a = ask('new', { [typed]: 2000 })
      expect(a.plan.minimumSpend).toEqual({ reachable: true, weeks: 9 })
      expect(a.plan.twoYears).toBe(750)
    }
  })

  goldenTest("#76j taxes the bank won't count don't reach it", () => {
    const from: Catalog = {
      ...catalog,
      ...(catalog.purchaseTerms && {
        purchaseTerms: {
          ...catalog.purchaseTerms,
          bonus_leaves_out: catalog.purchaseTerms.bonus_leaves_out.map((b) => ({
            ...b,
            card: 'new',
          })),
        },
      }),
    }
    for (const typed of ['taxes', 'state tax']) {
      const a = ask('new', { [typed]: 2000 }, 'one', from)
      expect(a.plan.minimumSpend?.reachable).toBe(false)
      expect(a.plan.minimumSpend?.irsFee).toBeUndefined()
      expect(a.plan.twoYears).toBe(0)
    }
  })

  goldenTest('#76k the minimum in words, with no length', () => {
    const at = (irsFee: number, reachable: boolean) =>
      minimumSpendText(4000, 3, { reachable, irsFee }, false)
    expect(at(70, true)).toBe(
      'Its bonus counts after about $70 in IRS card fees.',
    )
    expect(at(0.3, true)).toBe(
      'Its bonus counts after less than $1 in IRS card fees.',
    )
    expect(at(70, false)).toBe(
      "Reaching the $4,000 minimum would cost about $70 in IRS card fees, more than the bonus is worth, so the bonus isn't counted.",
    )
    expect(
      minimumSpendText(4000, 3, { reachable: true, weeks: 12 }, false),
    ).toBe('The $4,000 minimum takes about 12 weeks of all your spending.')
  })

  goldenTest('#76q beside the offer: the fee, not how long it takes', () => {
    const a = ask(
      'amex-blue-cash-preferred',
      { groceries: 300, taxes: 2000 },
      QUICKSILVER,
      loaded,
    )
    expect(a.text).toContain(
      'Up to $300 after $3,000 in purchases within 6 months. Counted after about $21 in IRS card fees.',
    )
  })

  goldenTest(
    '#76r a business card costs more than the card taxes are on',
    () => {
      // $6,000 at 2.89% less the 1.75% already paid.
      const a = ask(UNLIMITED_INK, { taxes: 2000 }, DOUBLE, loaded)
      expect(a.plan.minimumSpend).toEqual({ reachable: true, irsFee: 68.4 })
      expect(a.view.bonusLine).toBe('Counted after about $68 in IRS card fees.')
      expect(a.plan.twoYears).toBe(a.offer.bonusValue - 68.4)
      // The same next to the no-fee 2% card, with none saved.
      const spending = spendingAmounts(loaded, {
        lines: linesOf({ taxes: 2000 }, loaded),
      })
      const basis = cardWorthBasis(
        loaded,
        holding(),
        UNLIMITED_INK,
        DATE,
        spending,
      )
      expect(basis?.bonus?.irsFee).toBe(68.4)
      // Only $3,000 of it is tax.
      expect(
        ask(
          UNLIMITED_INK,
          { taxes: 2000, 'everything else': 1000 },
          DOUBLE,
          loaded,
        ).plan.minimumSpend?.irsFee,
      ).toBe(34.2)
    },
  )

  goldenTest('#76s with no card for them, it costs the whole fee', () => {
    expect(
      ask(UNLIMITED_INK, { taxes: 2000 }, QUICKSILVER, loaded).plan.minimumSpend
        ?.irsFee,
    ).toBe(173.4)
  })

  goldenTest('#76t taxes on a business card cost no more on any card', () => {
    for (const id of ['new', 'new-business']) {
      const a = ask(id, { taxes: 2000 }, 'held-business')
      expect(a.plan.minimumSpend).toEqual({ reachable: true, weeks: 9 })
      expect(a.bonus).toBe(750)
    }
  })

  goldenTest('#76u taxes that cost the least count first', () => {
    // $1,500 already goes on the capped card: 1.14% more. $2,500 doesn't:
    // the whole 2.89%.
    const a = ask('new-business', { taxes: 2000 }, 'capped')
    expect(a.plan.minimumSpend?.irsFee).toBe(89.35)
  })

  goldenTest("#76v taxes that don't count are why, only when they are", () => {
    const why = "Taxes don't count toward it, so it isn't counted."
    const short = "That may be more than you spend, so it isn't counted."
    // USAA's offers end on a date, so none is on file.
    const from: Catalog = {
      ...loaded,
      cards: loaded.cards.map((c) =>
        LEAVES_OUT.includes(c.id) && c.welcome_offer === undefined
          ? CardSchema.parse({
              ...c,
              requires_membership: undefined,
              welcome_offer: { dollars: 200, spend: 1000, months: 3 },
            })
          : c,
      ),
    }
    for (const id of LEAVES_OUT) {
      for (const typed of ['taxes', 'state tax']) {
        const a = ask(id, { groceries: 300, [typed]: 3000 }, QUICKSILVER, from)
        expect(a.view.bonusLine).toBe(why)
        expect(a.listed.bonusLine).toBe(why)
        expect(a.text).not.toContain('more than you spend')
        expect(a.worth).toContain(
          "Taxes don't count toward its bonus, so it isn't counted.",
        )
        expect(a.plan.twoYears).toBe(
          ask(id, { groceries: 300 }, QUICKSILVER, from).plan.twoYears,
        )
      }
      for (const spend of [{ groceries: 50 }, { groceries: 50, taxes: 10 }]) {
        const a = ask(id, spend, QUICKSILVER, from)
        expect(a.view.bonusLine).toBe(short)
        expect(a.plan.minimumSpend).not.toHaveProperty('taxesLeftOut')
      }
    }
    // A card that takes them, on too little spending.
    expect(
      ask(SAPPHIRE, { groceries: 50, taxes: 10 }, QUICKSILVER, loaded).view
        .bonusLine,
    ).toBe(short)
    expect(
      minimumSpendText(
        4000,
        3,
        { reachable: false, weeks: 58, taxesLeftOut: true },
        false,
      ),
    ).toBe(
      "Taxes don't count toward the $4,000 minimum, so the bonus isn't counted.",
    )
  })
})

describe('#76 paying the IRS with a bonus in progress', () => {
  type Progress = { dollars: number; by?: string; spend?: number }
  const pay = (
    bonuses: Record<string, Progress>,
    others: string[],
    amount: number | null = 3000,
    typed = 'irs',
  ) => {
    const bought = purchase(typed, { amount, date: DATE })
    const rec = recommend(
      loaded,
      WalletSchema.parse({
        cards: [
          ...Object.entries(bonuses).map(([id, b]) => ({
            id,
            bonus: {
              opened: '2026-10-15',
              spent: 0,
              spend: 3000,
              by: '2027-01-15',
              ...b,
            },
          })),
          ...others.map((id) => ({ id })),
        ],
      }),
      bought,
      resolvePlace(loaded, typed, null),
      { today: DATE },
    )
    return {
      pick: rec.decision?.cardId,
      bonus: rec.bonus,
      costs: rec.taxNet?.headline,
      lead: answerWording(loaded, rec).welcomeBonus?.lead,
      note: rec.categoryNote,
      callouts: walletNotes(loaded, rec).callouts,
      text: formatRecommendation(rec, bought, loaded),
    }
  }
  const STILL = 'It can still make sense when it gets you to a welcome bonus.'

  goldenTest('#76l every card pays the fee, so it decides nothing', () => {
    // $30 - $52.50 + $50 = $27.50 ahead, against $7.50 behind.
    const savor = pay({ [SAVOR]: { dollars: 50 } }, [QUICKSILVER])
    expect(savor.pick).toBe(SAVOR)
    expect(savor.bonus?.costHere).toBe(15)
    expect(savor.lead).toBe(
      'Spend $3,000 more by Jan 15, 2027 for the welcome bonus, worth about $50. With Capital One Quicksilver Cash Rewards you’d earn $15 more here.',
    )
    expect(savor.text).toContain(
      'Use Capital One Savor Rewards Credit Card for its welcome bonus: costs about $22.50 after the IRS fee.',
    )
    // $30 - $52.50 + $30 = $7.50 ahead, against $22.50 behind.
    const flex = pay({ [FLEX]: { dollars: 30 } }, [SAVOR])
    expect(flex.pick).toBe(FLEX)
    expect(flex.bonus?.costHere).toBeNull()
  })

  goldenTest('#76m a business card is judged after its own fee', () => {
    // $30 - $86.70 + $80 = $23.30 ahead, against $7.50 behind.
    const at80 = pay({ [INK]: { dollars: 80 } }, [QUICKSILVER])
    expect(at80.pick).toBe(INK)
    expect(at80.costs).toBe('Costs about $56.70 after the IRS fee')
    expect(at80.bonus?.costHere).toBe(49.2)
    for (const amount of [3000, null]) {
      const at49 = pay({ [INK]: { dollars: 49 } }, [QUICKSILVER], amount)
      expect(at49.pick).toBe(QUICKSILVER)
      expect(at49.bonus).toBeNull()
      const at50 = pay({ [INK]: { dollars: 50 } }, [QUICKSILVER], amount)
      expect(at50.pick).toBe(INK)
    }
  })

  goldenTest('#76n a loss the bonus leaves is said, not urged', () => {
    // $30 - $52.50 + $20 = $2.50 behind, still less than $7.50.
    const a = pay({ [SAVOR]: { dollars: 20 } }, [QUICKSILVER])
    expect(a.pick).toBe(SAVOR)
    const said =
      'Even with its welcome bonus, worth about $20, paying this by card costs about $2.50 more than it earns.'
    expect(a.lead).toBe(said)
    expect(a.callouts).toEqual([said])
    expect(a.text).toContain(
      'Capital One Savor Rewards Credit Card costs about $22.50 after the IRS fee.',
    )
    expect(a.text).toContain(said)
    expect(a.text).not.toMatch(/Use |behind pace|outweighs/)
    const b = pay({ [SAVOR]: { dollars: 20 } }, [QUICKSILVER], null)
    expect(b.lead).toBe(
      'Even with its welcome bonus, worth about $20, paying $3,000 of taxes by card costs more than it earns.',
    )
  })

  goldenTest('#76o nor is a bonus that makes up for nothing', () => {
    // Quicksilver loses $7.50, and Savor $22.50 for its $15.
    const a = pay({ [SAVOR]: { dollars: 15 } }, [QUICKSILVER])
    expect(a.pick).toBe(QUICKSILVER)
    expect(a.text).toContain(
      'Capital One Quicksilver Cash Rewards Credit Card costs about $7.50 after the IRS fee.',
    )
    expect(a.text).not.toMatch(/Use |welcome bonus/)
    expect(pay({}, [QUICKSILVER, SAVOR]).note).toContain(STILL)
  })

  goldenTest('#76p any other tax or store is judged as before', () => {
    for (const typed of ['state tax', 'target'])
      expect(
        pay({ [FLEX]: { dollars: 5 } }, [SAVOR], 3000, typed).bonus?.cardId,
      ).toBe(FLEX)
  })
})
