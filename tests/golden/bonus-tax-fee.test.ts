import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { cardWorthAnswer } from '../../src/engine/card-details.ts'
import {
  offerAnswer,
  offerData,
  shownOffers,
} from '../../src/engine/offer-answer.ts'
import { cardWorthBasis, cardWorthView } from '../../src/engine/offer-worth.ts'
import { compareOffers, type OfferFilters } from '../../src/engine/offers.ts'
import { recommend } from '../../src/engine/recommend.ts'
import { resolveSpendLines, spendLineFor } from '../../src/engine/simulate.ts'
import { spendingAmounts } from '../../src/engine/spending-range.ts'
import { minimumSpendText } from '../../src/engine/text.ts'
import { formatOffers } from '../../src/format/offers.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import { CardSchema } from '../../src/schema/card.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'
import { purchase } from './fixtures.ts'

const goldenTest = test
const loaded = await loadCatalog()
const DATE = '2026-12-27'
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
    expect(a.plan.minimumSpend).toEqual({
      reachable: true,
      weeks: 13,
      irsFee: 70,
    })
    expect(a.plan.twoYears).toBe(680)
    expect(a.offer.bonusValue).toBe(750)
    expect(a.offer.firstYearValue).toBe(680)
    expect(a.bonus).toBe(680)
    const said =
      'About 3 months of your spending. Counted after about $70 in IRS card fees.'
    expect(a.view.bonusLine).toBe(said)
    expect(a.listed.bonusLine).toBe(said)
    expect(a.text).toContain(said)
    expect(a.text).toContain(
      'The bonus alone is worth about $680 after about $70 in IRS card fees.',
    )
    expect(a.worth).toContain(
      'Its bonus takes about 3 months of your spending. It counts after about $70 in IRS card fees.',
    )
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

  goldenTest('#76k the minimum in words', () => {
    const at = (irsFee: number, reachable: boolean) =>
      minimumSpendText(4000, 3, { reachable, weeks: 13, irsFee }, false)
    expect(at(70, true)).toBe(
      'The $4,000 minimum takes about 13 weeks of all your spending, and about $70 in IRS card fees.',
    )
    expect(at(70, false)).toBe(
      "The $4,000 minimum would take about $70 in IRS card fees, more than the bonus is worth, so the bonus isn't counted.",
    )
  })
})

describe('#76 paying the IRS with a bonus in progress', () => {
  const pay = (
    dollars: number,
    other: string,
    amount: number | null,
    typed = 'irs',
  ) =>
    recommend(
      catalog,
      WalletSchema.parse({
        cards: [
          {
            id: 'new',
            bonus: {
              opened: '2026-10-05',
              spent: 0,
              spend: 4000,
              by: '2027-01-05',
              dollars,
            },
          },
          { id: other },
        ],
      }),
      purchase(typed, { amount, date: DATE }),
      resolvePlace(catalog, typed, null),
      { today: DATE },
    )

  goldenTest('#76l a bonus worth less than the fee is no reason to pay', () => {
    for (const amount of [4000, null]) {
      expect(pay(750, 'one', amount).bonus?.cardId).toBe('new')
      expect(pay(60, 'one', amount).bonus).toBeNull()
    }
    expect(pay(60, 'one', 4000, 'state tax').bonus?.cardId).toBe('new')
    expect(pay(60, 'one', 4000, 'costco').bonus?.cardId).toBe('new')
  })

  goldenTest('#76m taxes a card pays anyway can help any bonus', () => {
    expect(pay(60, 'two', 4000).bonus?.cardId).toBe('new')
  })
})
