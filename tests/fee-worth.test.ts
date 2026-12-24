import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { cardDetails, DETAILED_UP_TO } from '../src/engine/card-details.ts'
import { ALL_PERSONAL_CARDS } from '../src/engine/explore.ts'
import { feeVerdict } from '../src/engine/fee-verdict.ts'
import { feeCheckBasis, feeCheckView } from '../src/engine/fee-check.ts'
import {
  feeWorthCredits,
  feeWorthKit,
  feeWorthMix,
  feeWorthVerdict,
  highText,
  TRANSFER_VALUES,
  wholeShares,
  type FeeWorth,
} from '../src/engine/fee-worth.ts'
import {
  resolveSpendLines,
  simulateSingles,
  spendLineFor,
  typicalSpendLines,
} from '../src/engine/simulate.ts'
import { WalletCardSchema, WalletSchema } from '../src/schema/wallet.ts'
import { pageContext } from '../scripts/pages/context.ts'
import { feeWorthSection } from '../scripts/pages/fee-worth.ts'
import { TODAY } from './golden/fixtures.ts'

const catalog = await loadCatalog()
const cardOf = (id: string) => {
  const card = catalog.cards.find((c) => c.id === id)
  if (!card) throw new Error(id)
  return card
}
const plain = (html: string) => html.replace(/<[^>]+>/g, '')

describe('is the annual fee worth it', () => {
  test('the card page and the answers say the same thing', () => {
    const ctx = pageContext(catalog, { today: TODAY, dataVersion: 'test' })
    for (const id of ['amex-gold', 'chase-sapphire-preferred']) {
      const wallet = WalletSchema.parse({ cards: [{ id }] })
      const basis = feeCheckBasis(catalog, cardOf(id), TODAY, { wallet })
      if (!basis) throw new Error(id)
      const v = feeCheckView(basis)
      const page = plain(feeWorthSection(ctx, cardOf(id))).replaceAll(
        '&#39;',
        "'",
      )
      for (const part of [v.headline, v.result, v.resultNote, ...v.counted])
        expect(page).toContain(part)
      const details = cardDetails(catalog, [id], wallet, TODAY)?.[0]
      expect(details?.feeWorth).toMatchObject({
        headline: v.headline,
        result: v.result,
        kind: v.kind,
      })
      expect(details?.feeWorth?.text.startsWith(v.sentence)).toBe(true)
    }
  }, 30_000)

  test('one credit reads in the singular, several in the plural', () => {
    const { feeWorth } = feeWorthKit(catalog, TODAY)
    const one = feeWorth(cardOf('citi-strata-premier'))
    const several = feeWorth(cardOf('amex-gold'))
    if (!one || !several) throw new Error('no fee math')
    expect(feeWorthCredits(catalog, one)).toMatch(
      /^If you'd use its statement credit \(\$100 a year at hotels through Citi Travel\), it's worth more .* It's worth that only if you'd spend there anyway\.$/,
    )
    expect(feeWorthCredits(catalog, several)).toMatch(
      /^If you'd use all its statement credits \(\$424 a year: .*\), they're worth more .* They're worth that only if/,
    )
  }, 30_000)

  test('a break-even far past typical spending says why', () => {
    const { feeWorth } = feeWorthKit(catalog, '2026-11-13')
    const ink = feeWorth(cardOf('chase-ink-business-preferred'))
    const gold = feeWorth(cardOf('amex-gold'))
    const everyday = feeWorth(cardOf('amex-blue-cash-preferred'))
    if (!ink || !gold || !everyday) throw new Error('no fee math')
    expect(ink.high?.rivalCapped).toBe(true)
    expect(feeWorthVerdict(ink, 'Ink Business Preferred')).toMatch(
      /That's far more than typical spending on these \(about \$\d+ a month\), because the Ink Business Cash, a no-fee card, earns more on cell phone service, and TV and internet service until its spending cap runs out\.$/,
    )
    expect(feeWorthVerdict(gold, 'Amex Gold')).toMatch(
      /\)\. It earns only about [\d.]+¢ more per dollar than the .+, a no-fee card, and that extra has to add up to its \$\d+ fee\.$/,
    )
    expect(everyday.high).toBeNull()
    expect(feeWorthVerdict(everyday, 'Blue Cash Preferred')).not.toContain(
      'typical spending',
    )
  }, 30_000)

  test('the cents more per dollar reconcile with the break-even', () => {
    const kits = [
      feeWorthKit(catalog, TODAY),
      feeWorthKit(catalog, TODAY, TRANSFER_VALUES),
    ]
    const cards = [
      'capital-one-venture-x',
      'capital-one-venture-x-business',
      'citi-aadvantage-executive',
      'amex-gold',
    ]
    let checked = 0
    for (const { feeWorth } of kits)
      for (const id of cards) {
        const worth = feeWorth(cardOf(id))
        const high = worth?.high
        if (!worth || worth.breakEven === null || !high) continue
        const toMakeUp =
          (worth.card.annual_fee ?? 0) - (high.yearly?.value ?? 0)
        const implied = (toMakeUp / (worth.breakEven * 12)) * 100
        expect(Math.abs(high.edgeCents - implied), id).toBeLessThan(0.1)
        checked += 1
      }
    expect(checked).toBeGreaterThanOrEqual(cards.length)
    const vx = feeWorthKit(catalog, TODAY).feeWorth(
      cardOf('capital-one-venture-x'),
    )
    if (!vx) throw new Error('no fee math')
    expect(highText(vx)).toMatch(
      /It earns only about 2\.5¢ more per dollar than the .+, a no-fee card, and that extra has to add up to about \$295 a year, its \$395 fee less its 10,000 Capital One miles every year\.$/,
    )
  }, 60_000)

  test('point values change the amounts, not which categories are its bonus', () => {
    const gold = cardOf('amex-gold')
    const usual = feeWorthKit(catalog, TODAY).feeWorth(gold)
    const higher = feeWorthKit(catalog, TODAY, { MR: 2 }).feeWorth(gold)
    expect(higher?.lines.map((l) => l.label)).toEqual(
      usual?.lines.map((l) => l.label),
    )
    expect(higher?.breakEven ?? Infinity).toBeLessThan(
      usual?.breakEven ?? Infinity,
    )
  }, 30_000)

  test('card details: rates for every card, fee math only with a fee', () => {
    const details = cardDetails(
      catalog,
      ['amex-gold', 'citi-double-cash'],
      null,
      TODAY,
    )
    expect(details?.[0]?.feeWorth?.text).toMatch(/^At typical spending /)
    expect(details?.[1]?.feeWorth).toBeNull()
    expect(details?.[1]?.earning).toContain('2% cash back on everything else')
    const many = catalog.cards.slice(0, DETAILED_UP_TO + 1).map((c) => c.id)
    expect(cardDetails(catalog, many, null, TODAY)).toBeNull()
  }, 30_000)

  test('a held card with no credits marked says in the same breath what they would make it', () => {
    const saved = {
      valuations: {},
      memberships: [],
      cards: [WalletCardSchema.parse({ id: 'amex-gold' })],
    }
    const [gold] = cardDetails(catalog, ['amex-gold'], saved, TODAY) ?? []
    const f = gold?.feeWorth
    if (!f) throw new Error('no fee answer')
    expect(f.result).toMatch(/short$/)
    expect(f.pointValueToCover).toBeNull()
    expect(f.text).toMatch(
      /, not counting its credits yet\. Counting its \$\d+ in credits, it would be \$\d+ ahead\. Say which ones you use and they'll be counted\. /,
    )
    expect(f.text).not.toMatch(/Covers its fee if a point/)
  }, 30_000)

  test('a rate only on big purchases still leaves the base rate listed', () => {
    const [details] =
      cardDetails(catalog, ['amex-business-platinum'], null, TODAY) ?? []
    expect(details?.earning.at(-1)).toMatch(/on everything else$/)
  }, 30_000)
})

describe("the annual-fee section's numbers", () => {
  test('a flat 2% card on the typical mix earns round figures at every amount in the table', () => {
    const lines = typicalSpendLines(catalog)
    const total = lines.reduce((s, l) => s + l.monthly, 0)
    for (const monthly of [500, 1000, 2000, 4000]) {
      const [sim] = simulateSingles(
        catalog,
        [cardOf('wells-fargo-active-cash')],
        lines.map((l) => ({ ...l, monthly: (l.monthly / total) * monthly })),
        {
          filters: ALL_PERSONAL_CARDS,
          memberships: [],
          valuations: {},
          start: TODAY,
        },
      )
      expect(sim?.rewards).toBe(monthly * 12 * 0.02)
      expect(sim?.spend).toBe(monthly * 12)
    }
  })

  test('mix shares add up to 100, everything else comes last, and a part with its own "and" keeps the final "and"', () => {
    expect(
      wholeShares(typicalSpendLines(catalog)).reduce((s, n) => s + n, 0),
    ).toBe(100)
    const { feeWorth } = feeWorthKit(catalog, TODAY)
    for (const id of ['amex-gold', 'chase-sapphire-reserve', 'bilt-obsidian']) {
      const w = feeWorth(cardOf(id))
      if (!w) throw new Error(id)
      expect(wholeShares(w.lines).reduce((s, n) => s + n, 0)).toBe(100)
      const other = w.lines.findIndex((l) => l.merchant.category === 'other')
      if (other !== -1) expect(other).toBe(w.lines.length - 1)
    }
    const preferred = feeWorth(cardOf('amex-blue-cash-preferred'))
    if (!preferred) throw new Error('amex-blue-cash-preferred')
    expect(feeWorthMix(preferred)).toMatch(/\d+% streaming services/)
    const thirds = resolveSpendLines(catalog, [
      spendLineFor(catalog, 'Transit', 100),
      spendLineFor(catalog, 'Drugstores', 100),
      spendLineFor(catalog, 'Everything else', 100),
    ])
    expect(wholeShares(thirds)).toEqual([34, 33, 33])
    const mix = feeWorthMix({ lines: thirds } as FeeWorth)
    expect(mix).toBe(
      '34% transit, 33% drugstores and pharmacies, and 33% everything else',
    )
  })
})

test('the best no-fee card a fee is weighed against is one more businesses take, not Bread Cashback American Express', () => {
  const { feeWorth } = feeWorthKit(catalog, TODAY)
  for (const id of [
    'capital-one-venture',
    'capital-one-venture-x',
    'capital-one-quicksilverone',
  ]) {
    const w = feeWorth(cardOf(id))
    const leader =
      w?.breakEven === null
        ? w.leader
        : catalog.cards.find(
            (c) => c.id === w?.at(w.breakEven ?? 0).best.cards[0]?.cardId,
          )
    expect(leader, id).toBeDefined()
    expect(leader, id).not.toBeNull()
    expect(leader?.id, id).not.toBe('bread-cashback-amex')
    expect(['visa', 'mastercard'], id).toContain(leader?.network)
  }
})

describe("fee worth on the person's own spending", () => {
  const own = (groceries: number) =>
    resolveSpendLines(catalog, [
      spendLineFor(catalog, 'Groceries', groceries),
      spendLineFor(catalog, 'Dining', 250),
      spendLineFor(catalog, 'Gas', 150),
      spendLineFor(catalog, 'Everything else', 525),
    ])
  const comparable = (w: FeeWorth | null) =>
    w && { ...w, card: w.card.id, at: null, leader: w.leader?.id ?? null }

  test('typical spending given as the base answers as no base does', () => {
    const base = { lines: typicalSpendLines(catalog), typical: true }
    for (const id of ['amex-gold', 'chase-sapphire-preferred']) {
      const card = cardOf(id)
      const none = feeWorthKit(catalog, TODAY).feeWorth(card)
      const given = feeWorthKit(catalog, TODAY, {}, [], base).feeWorth(card)
      if (!none || !given) throw new Error(id)
      expect(comparable(given), id).toEqual(comparable(none))
      expect(none.yours, id).toBe(false)
      expect(feeVerdict(catalog, given, TODAY)).toEqual(
        feeVerdict(catalog, none, TODAY),
      )
    }
  })

  test("more groceries than typical puts more in the Gold card's lines, and says whose spending", () => {
    const card = cardOf('amex-gold')
    const typical = feeWorthKit(catalog, TODAY).feeWorth(card)
    const w = feeWorthKit(catalog, TODAY, {}, [], {
      lines: own(1500),
      typical: false,
    }).feeWorth(card)
    if (!w || !typical) throw new Error('amex-gold')
    expect(w.yours).toBe(true)
    expect(w.typical).toBeGreaterThan(typical.typical)
    const v = feeVerdict(catalog, w, TODAY)
    expect(v.typical).toMatch(/^A year, on your spending of about \$/)
    expect(v.sentence).toMatch(/^On your spending the /)
    expect([v.sentence, ...v.counted].join(' ')).not.toMatch(/typical/)
  })

  test('the held verdict and the high break-even say whose spending', () => {
    const card = cardOf('amex-gold')
    const held = WalletCardSchema.parse({ id: 'amex-gold' })
    const w = feeWorthKit(catalog, TODAY, {}, [held], {
      lines: own(100),
      typical: false,
    }).feeWorth(card)
    if (!w) throw new Error('amex-gold')
    const v = feeVerdict(catalog, w, TODAY, {}, held)
    expect(v.sentence).not.toMatch(/typical/)
    expect(v.sentence).toMatch(/on your spending/i)
    if (w.high !== null) expect(highText(w)).toMatch(/than your spending/)
  })
})
