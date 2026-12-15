import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { billsAudit } from '../../src/engine/bills.ts'
import { cheatSheet } from '../../src/engine/cheat-sheet.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../../src/engine/explore.ts'
import { feeCheckBasis, feeCheckView } from '../../src/engine/fee-check.ts'
import { keepOrReplace } from '../../src/engine/keep-or-replace.ts'
import { recommend } from '../../src/engine/recommend.ts'
import {
  resolveSpendLines,
  simulateAdditions,
  simulateSingles,
  simulateWallet,
  typicalSpendLines,
} from '../../src/engine/simulate.ts'
import { walletScore } from '../../src/engine/wallet-score.ts'
import { formatCheatSheet } from '../../src/format/cheat-sheet.ts'
import { formatRecommendation } from '../../src/format/recommendation.ts'
import { brandOnlyHeadline, NONE_SPENDABLE } from '../../src/engine/text.ts'
import { recommendationPhrases, sheetPhrases } from '../../src/mcp/phrases.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import { WalletSchema, type Wallet } from '../../src/schema/wallet.ts'
import { plain, SCORE_TODAY, typical } from './score-wallets.ts'
import {
  answer as iosAnswer,
  bills,
  travel,
  useCatalog,
  walletHome,
} from '../../ios/engine/entry.ts'

const goldenTest = test
const DATE = '2026-12-14'
const REI = 'capital-one-rei-co-op-mastercard'
const KOHLS_VISA = 'capital-one-kohls-rewards-visa'
const KOHLS_STORE = 'capital-one-kohls-card'
const NORDSTROM_VISA = 'td-bank-nordstrom-visa'
const GAP_MASTERCARD = 'barclays-gap-encore-mastercard'
const TJX_MASTERCARD = 'tjx-rewards-platinum-mastercard'
const BRAND_ONLY = [
  REI,
  KOHLS_VISA,
  KOHLS_STORE,
  NORDSTROM_VISA,
  GAP_MASTERCARD,
  'tjx-rewards-platinum-mastercard',
]
// 1% cash back on everything outside its bonus categories.
const ONE_PERCENT = 'amex-blue-cash-everyday'

let catalog: Catalog
beforeAll(async () => {
  catalog = await loadCatalog()
  useCatalog(catalog)
})

const wallet = (ids: string[]): Wallet =>
  WalletSchema.parse({ cards: ids.map((id) => ({ id })) })

const ask = (
  w: Wallet,
  merchant: string,
  amount: number | null = null,
  country = 'US',
) => {
  const purchase = {
    merchant,
    amount,
    channel: null,
    date: DATE,
    country,
  }
  const rec = recommend(
    catalog,
    w,
    purchase,
    resolvePlace(catalog, merchant, null),
    { today: DATE },
  )
  return { rec, text: formatRecommendation(rec, purchase, catalog) }
}

const everyCard = (merchant: string) =>
  exploreCards(
    catalog,
    { merchant, category: null, amount: null, channel: null, date: DATE },
    {
      filters: ALL_PERSONAL_CARDS,
      memberships: ['rei-co-op'],
      valuations: {},
    },
  )

describe('rewards spendable only at one brand count only on purchases there', () => {
  goldenTest(
    'every-card answers at another store never rank a brand-only card',
    () => {
      for (const store of ['Nike', 'Target', 'Groceries']) {
        const e = everyCard(store)
        const ids = [...e.ranked, ...e.membersOnly].map((r) => r.cardId)
        for (const id of BRAND_ONLY) expect(ids).not.toContain(id)
      }
    },
  )

  goldenTest(
    "every-card answers at the brand's own stores rank it as before",
    () => {
      const rei = everyCard('REI').ranked.find((r) => r.cardId === REI)
      expect(rei?.effectiveReturnPct).toBeCloseTo(5)
      const rack = everyCard('Nordstrom Rack').ranked.find(
        (r) => r.cardId === NORDSTROM_VISA,
      )
      expect(rack?.effectiveReturnPct).toBeCloseTo(5)
    },
  )

  goldenTest("rei.com is REI, so the REI card's rewards count there", () => {
    const { rec } = ask(wallet([REI, ONE_PERCENT]), 'rei.com', 50)
    expect(rec.merchant.merchantId).toBe('rei')
    expect(rec.decision?.cardId).toBe(REI)
    expect(rec.ranked[0]?.brandOnly).toBeUndefined()
  })

  goldenTest(
    'the Gap Encore Mastercard: left out at Nike, where it led every card at 3%; at Old Navy it earns 4% as before',
    () => {
      const ids = (store: string) =>
        everyCard(store).ranked.map((r) => r.cardId)
      expect(ids('Nike')).not.toContain(GAP_MASTERCARD)
      const oldNavy = everyCard('Old Navy').ranked.find(
        (r) => r.cardId === GAP_MASTERCARD,
      )
      expect(oldNavy?.effectiveReturnPct).toBeCloseTo(4)
      const marshalls = everyCard('Marshalls').ranked.find(
        (r) => r.cardId === 'tjx-rewards-platinum-mastercard',
      )
      expect(marshalls?.effectiveReturnPct).toBeCloseTo(5)
      expect(ids('Target')).not.toContain('tjx-rewards-platinum-mastercard')
    },
  )

  goldenTest(
    'holding only the REI card, at Nike: no pick, its row says what it earns and that its rewards are spendable only at REI',
    () => {
      const { rec, text } = ask(wallet([REI]), 'Nike', 50)
      const [top] = rec.ranked
      expect(rec.decision).toBeNull()
      expect(rec.noneSpendable).toBe(NONE_SPENDABLE)
      expect(top?.cardId).toBe(REI)
      expect(top?.rate).toBe(1.5)
      expect(top?.effectiveReturnPct).toBe(0)
      expect(top?.brandOnly).toEqual({
        where: 'REI',
        place: 'REI',
        short: '1.5% · REI only',
      })
      expect(top?.warnings).toEqual([])
      expect(text.match(/spendable only at REI/g)).toHaveLength(1)
      expect(text).not.toMatch(/can be spent only/)
      expect(text).toContain(NONE_SPENDABLE)
      expect(text).not.toMatch(/0¢|nothing back|sure answer|Use REI/)
    },
  )

  goldenTest(
    "the REI card and a 1% cash card, at Nike: the cash card, and the REI card's row says what it earns and where, not 0%",
    () => {
      const { rec, text } = ask(wallet([REI, ONE_PERCENT]), 'Nike', 50)
      expect(rec.decision?.cardId).toBe(ONE_PERCENT)
      expect(rec.ranked.map((r) => r.cardId)).toEqual([ONE_PERCENT, REI])
      expect(text).toMatch(/2\. REI Co-op Mastercard +1\.5% · REI only\n/)
      expect(text).not.toMatch(/(?<![\d.])0%/)
      expect(recommendationPhrases(rec).ranked[1]?.returnText).toBe(
        '1.5% · REI only',
      )
    },
  )

  goldenTest(
    "the Gap Encore Mastercard and a 1% cash card, at Target: the Gap card's row reads 1% · Gap only (5 points at 0.2¢), never 5x, while its reason keeps the points it earns",
    () => {
      const { rec, text } = ask(wallet([GAP_MASTERCARD, ONE_PERCENT]), 'Target')
      const gap = rec.ranked.find((r) => r.cardId === GAP_MASTERCARD)
      expect(gap?.rate).toBe(5)
      expect(gap?.brandOnly?.short).toBe('1% · Gap only')
      expect(gap?.reasoning[0]).toMatch(/^5x Gap Encore points, /)
      expect(text).toMatch(/Gap Encore Mastercard +1% · Gap only\n/)
      expect(text).not.toMatch(/5x · Gap/)
      expect(
        recommendationPhrases(rec).ranked[
          rec.ranked.findIndex((r) => r.cardId === GAP_MASTERCARD)
        ]?.returnText,
      ).toBe('1% · Gap only')
    },
  )

  goldenTest(
    "holding only the Kohl's Rewards Visa, at Nike in France: no pick, and its row says what it costs, not where its rewards go",
    () => {
      const { rec, text } = ask(wallet([KOHLS_VISA]), 'Nike', 50, 'FR')
      expect(rec.decision).toBeNull()
      expect(rec.ranked[0]?.brandOnly).toBeDefined()
      expect(rec.ranked[0]?.effectiveReturnPct).toBeLessThan(0)
      expect(text).toContain(NONE_SPENDABLE)
      const phrases = recommendationPhrases(rec)
      expect(phrases.ranked[0]?.returnText).toBe('Costs 3%')
      const app = iosAnswer({
        query: 'Nike',
        wallet: { cards: [{ id: KOHLS_VISA }] },
        abroad: true,
        today: DATE,
      })
      expect(app.pick).toBeNull()
      expect(app.verdict).toBe(NONE_SPENDABLE)
    },
  )

  goldenTest(
    'holding only a brand-only Mastercard, at Costco (Visa only in store): the online line says where its rewards go, not 0%',
    () => {
      const lines = {
        [REI]:
          'Ordering online instead? REI Co-op Mastercard works there, with rewards spendable only at REI.',
        [TJX_MASTERCARD]:
          'Ordering online instead? TJX Rewards Platinum Mastercard works there, with rewards spendable only at TJX brands.',
        [GAP_MASTERCARD]:
          'Ordering online instead? Gap Encore Mastercard works there, with rewards spendable only at Gap brands.',
      }
      for (const [id, line] of Object.entries(lines)) {
        const { rec, text } = ask(wallet([id]), 'Costco')
        expect(rec.warnings, id).toContain(line)
        expect(text, id).not.toMatch(/\(0%\)|(?<![\d.])0%/)
        const app = JSON.stringify(
          iosAnswer({
            query: 'Costco',
            wallet: { cards: [{ id }] },
            today: DATE,
          }),
        )
        expect(app, id).toContain(line)
        expect(app, id).not.toMatch(/\(0%\)/)
      }
      const { rec } = ask(wallet(['citi-double-cash']), 'Costco')
      expect(rec.warnings).toContain(
        'Ordering online instead? Citi Double Cash works there (2%).',
      )
    },
  )

  goldenTest('the REI card and a 1% cash card, at REI: the REI card', () => {
    const { rec } = ask(wallet([REI, ONE_PERCENT]), 'REI', 50)
    expect(rec.decision?.cardId).toBe(REI)
    expect(rec.ranked[0]?.effectiveReturnPct).toBeCloseTo(5)
    expect(rec.ranked[0]?.brandOnly).toBeUndefined()
    expect(rec.ranked[0]?.warnings).toEqual([])
  })

  goldenTest(
    "the Kohl's Rewards Visa alone, abroad: its row names no card",
    () => {
      const abroad = cheatSheet(catalog, wallet([KOHLS_VISA]), DATE).rows.find(
        (r) => r.label === 'Abroad',
      )
      expect(abroad?.cardId).toBeNull()
      expect(abroad?.note).toBeNull()
    },
  )

  goldenTest(
    'two brand-only cards away from their brands: no tie note saying they earn 0%',
    () => {
      const { rec, text } = ask(wallet([KOHLS_VISA, NORDSTROM_VISA]), 'Nike')
      expect(rec.notes.join(' ')).not.toMatch(/also earns?/)
      expect(text).not.toMatch(/(?<![\d.])0%/)
    },
  )

  goldenTest(
    "the Nordstrom Visa counts at Nordstrom Rack, part of Nordstrom's store family",
    () => {
      const { rec } = ask(
        wallet([NORDSTROM_VISA, ONE_PERCENT]),
        'Nordstrom Rack',
      )
      expect(rec.decision?.cardId).toBe(NORDSTROM_VISA)
      const { rec: away } = ask(
        wallet([NORDSTROM_VISA, ONE_PERCENT]),
        'Restaurants',
      )
      expect(away.decision?.cardId).toBe(ONE_PERCENT)
      expect(
        away.ranked.find((r) => r.cardId === NORDSTROM_VISA)?.brandOnly,
      ).toEqual({
        where: 'Nordstrom or Nordstrom Rack',
        place: 'Nordstrom brands',
        short: '2% · Nordstrom only',
      })
    },
  )

  goldenTest(
    'the cheat sheet never picks a brand-only card at home, and says why once; abroad it costs nothing, where the cash card pays a fee',
    () => {
      const mixed = cheatSheet(catalog, wallet([REI, ONE_PERCENT]), DATE)
      for (const row of mixed.rows.filter((r) => r.cardId !== null))
        expect(row.cardId).toBe(row.label === 'Abroad' ? REI : ONE_PERCENT)
      const alone = cheatSheet(catalog, wallet([REI]), DATE)
      const everything = alone.rows.find((r) => r.label === 'Everything else')
      expect(everything?.cardId).toBeNull()
      expect(everything?.effectiveReturnPct).toBeNull()
      expect(everything?.brandOnly).toBeUndefined()
      expect(formatCheatSheet(alone, catalog)).not.toMatch(/(?<![\d.])0%/)
      expect(
        sheetPhrases(alone).rows.find((r) => r.label === 'Everything else')
          ?.returnText,
      ).toBeNull()
      expect(
        mixed.rows.find((r) => r.label === 'Abroad')?.brandOnly?.short,
      ).toBe('1.5% · REI only')
      expect(everything?.note).toBeNull()
      expect(alone.brandOnly).toEqual([
        'REI Co-op Mastercard rewards can be spent only at REI.',
      ])
      expect(
        formatCheatSheet(alone, catalog).match(/can be spent only at REI/g),
      ).toHaveLength(1)
      expect(mixed.brandOnly).toEqual(alone.brandOnly)
      expect(
        cheatSheet(catalog, wallet([KOHLS_VISA, NORDSTROM_VISA]), DATE)
          .brandOnly,
      ).toEqual([
        "Kohl's Rewards can be spent only at Kohl's.",
        'Nordy Club points can be spent only at Nordstrom or Nordstrom Rack.',
      ])
      expect(
        cheatSheet(catalog, wallet([ONE_PERCENT]), DATE).brandOnly,
      ).toEqual([])
      expect(alone.assumptions.join(' ')).not.toMatch(/0¢/)
    },
  )

  goldenTest(
    'the typical month and Best setups: nothing from a brand-only card, except on spending at its brand',
    () => {
      const typicalLines = typicalSpendLines(catalog)
      const year = simulateWallet(catalog, wallet([REI]), typicalLines, DATE)
      expect(year.rewards).toBe(0)
      const atRei = simulateWallet(
        catalog,
        wallet([REI]),
        resolveSpendLines(catalog, [
          { merchant: 'REI', category: null, monthly: 100 },
          { merchant: null, category: 'dining', monthly: 100 },
        ]),
        DATE,
      )
      expect(atRei.rewards).toBe(60)
      const singles = simulateSingles(
        catalog,
        BRAND_ONLY.flatMap((id) => catalog.cards.filter((c) => c.id === id)),
        typicalLines,
        {
          filters: ALL_PERSONAL_CARDS,
          memberships: [],
          valuations: {},
          start: DATE,
        },
      )
      for (const s of singles) expect(s.rewards).toBe(0)
    },
  )

  goldenTest('Next card never suggests a brand-only card', () => {
    const r = simulateAdditions(
      catalog,
      wallet([ONE_PERCENT]),
      typicalSpendLines(catalog),
      {
        filters: ALL_PERSONAL_CARDS,
        memberships: [],
        valuations: {},
        start: DATE,
      },
    )
    for (const a of [...r.additions, ...r.membersOnly])
      if (BRAND_ONLY.includes(a.cardId)) expect(a.extraRewards).toBe(0)
  })

  goldenTest(
    'the score counts nothing from the REI card on a typical month',
    () => {
      const s = walletScore(
        catalog,
        plain([REI], ['rei-co-op']),
        SCORE_TODAY,
        typical(catalog),
      )
      expect(s?.net).toBe(0)
    },
  )

  goldenTest(
    'the fee section\'s "Compared with" your cards counts the REI card as adding nothing, as a Kohl\'s store card does',
    () => {
      const figures = (ids: string[]) => {
        const card = catalog.cards.find((c) => c.id === 'amex-gold')
        if (!card) throw new Error('amex-gold')
        const basis = feeCheckBasis(catalog, card, DATE, {
          wallet: wallet(ids),
        })
        if (!basis) throw new Error('no fee section')
        const v = feeCheckView(basis, { against: 'cards' })
        return { headline: v.headline, result: v.result, covered: v.covered }
      }
      expect(figures([REI])).toEqual(figures([KOHLS_STORE]))
    },
  )

  goldenTest(
    "keep-or-replace counts the REI card beside a fee card as adding nothing, as a Kohl's store card does",
    () => {
      const weigh = (other: string) => {
        const k = keepOrReplace(
          catalog,
          wallet(['amex-gold', other]),
          'amex-gold',
          DATE,
        )
        return {
          added: k?.added,
          replacements: k?.replacements.map((r) => [r.cardId, r.net]),
        }
      }
      expect(weigh(REI)).toEqual(weigh(KOHLS_STORE))
    },
  )
})

describe('a wallet whose cards earn nothing spendable here gets no pick', () => {
  const gapTjx = () => wallet([GAP_MASTERCARD, TJX_MASTERCARD])

  const netflix = [{ merchant: 'netflix', category: null, monthly: 20 }]
  goldenTest(
    'Gap and TJX on a Netflix bill show their brand figures without a pick or an everyday card',
    () => {
      const audit = billsAudit(catalog, gapTjx(), netflix, { date: DATE })
      expect(audit.everyday).toBeNull()
      expect(audit.bills[0]).toMatchObject({
        cardId: null,
        returnPct: null,
        yearly: null,
        confidence: null,
        notes: [NONE_SPENDABLE],
        brandOnlyRows: [
          'Gap Encore Mastercard · 1% · Gap only',
          'TJX Rewards Platinum Mastercard · 1% · TJX only',
        ],
      })
      const screen = bills({
        wallet: gapTjx(),
        picked: [{ key: 'netflix', monthly: 20 }],
        today: DATE,
      })
      expect(screen.total).toBeNull()
      expect(screen.rows[0]?.card).toBeNull()
      expect(screen.rows[0]?.none).toBe(
        [NONE_SPENDABLE, ...(audit.bills[0]?.brandOnlyRows ?? [])].join('\n'),
      )
      expect(screen.rows[0]?.why.join(' ')).not.toMatch(/sure answer/)
    },
  )

  goldenTest(
    'Gap and TJX on a utility bill keep the card-fee warning without a pick',
    () => {
      const { bills } = billsAudit(
        catalog,
        gapTjx(),
        [{ merchant: 'pge', category: null, monthly: 100 }],
        { date: DATE },
      )
      expect(bills[0]?.cardId).toBeNull()
      expect(bills[0]?.warnings).toContain(
        'Utility companies may charge a fee to pay by card, and it can be more than the card earns.',
      )
    },
  )

  goldenTest(
    'adding Gap and TJX leaves the Freedom Unlimited Netflix bill and everyday comparison unchanged',
    () => {
      const freedom = 'chase-freedom-unlimited'
      const audit = (ids: string[]) =>
        billsAudit(catalog, wallet(ids), netflix, { date: DATE })
      const mixed = audit([GAP_MASTERCARD, TJX_MASTERCARD, freedom])
      expect(mixed.everyday?.cardId).toBe(freedom)
      expect(mixed.bills[0]).toMatchObject({
        cardId: freedom,
        yearly: 3.6,
        confidence: 'high',
      })
      expect(mixed).toEqual(audit([freedom]))
    },
  )

  for (const place of ['Restaurants', 'Groceries'])
    goldenTest(
      `Gap Encore and TJX Rewards Mastercards at ${place}: says none earns rewards you can spend, not a sure pick, TJX's 2% before Gap's 1%`,
      () => {
        const { rec, text } = ask(gapTjx(), place)
        expect(rec.decision).toBeNull()
        expect(rec.noneSpendable).toBe(
          'None of your cards earns rewards you can spend here.',
        )
        expect(rec.ranked.map((r) => r.cardId)).toEqual([
          TJX_MASTERCARD,
          GAP_MASTERCARD,
        ])
        expect(rec.ranked.map((r) => r.brandOnly?.short)).toEqual([
          '2% · TJX only',
          '1% · Gap only',
        ])
        expect(text).toContain(
          'None of your cards earns rewards you can spend here.',
        )
        expect(text).not.toMatch(/sure answer|likely answer|Use /)
        expect(text).not.toMatch(/None of your cards work/)
        expect(text).toMatch(
          /1\. TJX Rewards Platinum Mastercard +2% · TJX only\n[^]*2\. Gap Encore Mastercard +1% · Gap only\n/,
        )
        expect(recommendationPhrases(rec).decision).toBeNull()
        const app = iosAnswer({
          query: place,
          wallet: { cards: [{ id: GAP_MASTERCARD }, { id: TJX_MASTERCARD }] },
          today: DATE,
        })
        expect(app.pick).toBeNull()
        expect(app.verdict).toBe(NONE_SPENDABLE)
      },
    )

  goldenTest(
    'Gap Encore and TJX Rewards Mastercards at a restaurant abroad: no pick, TJX (no foreign fee) first, then Gap, which costs 3%',
    () => {
      const { rec, text } = ask(gapTjx(), 'Restaurants', null, 'FR')
      expect(rec.decision).toBeNull()
      expect(rec.ranked.map((r) => r.cardId)).toEqual([
        TJX_MASTERCARD,
        GAP_MASTERCARD,
      ])
      expect(text).toContain(NONE_SPENDABLE)
      expect(text).not.toMatch(/sure answer|Use /)
      const rows = recommendationPhrases(rec).ranked
      expect([rows[0]?.returnText, rows[1]?.returnText]).toEqual([
        '2% · TJX only',
        'Costs 3%',
      ])
    },
  )

  goldenTest(
    'Gap Encore, TJX Rewards and a 1% cash card at a restaurant: the cash card, a sure answer, as before',
    () => {
      const { rec, text } = ask(
        wallet([GAP_MASTERCARD, TJX_MASTERCARD, ONE_PERCENT]),
        'Restaurants',
      )
      expect(rec.decision?.cardId).toBe(ONE_PERCENT)
      expect(rec.decision?.confidence).toBe('high')
      expect(rec.noneSpendable).toBeUndefined()
      expect(rec.ranked.map((r) => r.cardId)).toEqual([
        ONE_PERCENT,
        TJX_MASTERCARD,
        GAP_MASTERCARD,
      ])
      expect(text).toContain('This is a sure answer.')
      expect(text).not.toContain(NONE_SPENDABLE)
    },
  )

  goldenTest(
    "the cheat sheet for Gap Encore and TJX Rewards: no row names either card; the footer says once where each one's points go",
    () => {
      const sheet = cheatSheet(catalog, gapTjx(), DATE)
      for (const row of sheet.rows) {
        expect(row.cardId, row.label).toBeNull()
        expect(row.effectiveReturnPct, row.label).toBeNull()
      }
      expect(sheet.rows.find((r) => r.label === 'Dining')?.note).toBeNull()
      expect(sheet.brandOnly).toEqual([
        'TJX Rewards points can be spent only at T.J. Maxx, Marshalls, HomeGoods, Sierra or Homesense.',
        'Gap Encore points can be spent only at Gap, Gap Factory, Old Navy, Banana Republic, Banana Republic Factory or Athleta.',
      ])
      const text = formatCheatSheet(sheet, catalog)
      expect(text).toMatch(/Dining +none of your cards\n/)
      expect(text).not.toMatch(/Gap Encore Mastercard|TJX Rewards Platinum/)
    },
  )
})

describe('a brand-only card names its brand short in a headline, reason and callout', () => {
  goldenTest(
    'TJX abroad explains the foreign fee it avoids on Freedom Unlimited beside the pick',
    () => {
      const w = wallet([TJX_MASTERCARD, 'chase-freedom-unlimited'])
      const line = "Avoids Chase Freedom Unlimited's 3% fee abroad."
      const sheet = cheatSheet(catalog, w, DATE)
      expect(sheet.rows.find((r) => r.label === 'Abroad')).toMatchObject({
        cardId: TJX_MASTERCARD,
        brandOnly: { short: '1% · TJX only' },
        note: line,
      })
      expect(formatCheatSheet(sheet, catalog)).toMatch(
        /1% · TJX only\n +! Avoids Chase Freedom Unlimited's 3% fee abroad\./,
      )
      const { rec, text } = ask(w, 'Nike', null, 'FR')
      expect(rec.decision?.cardId).toBe(TJX_MASTERCARD)
      expect(rec.ranked[1]?.effectiveReturnPct).toBe(-1.5)
      expect(text).toContain(line)
      expect(text).not.toContain('already subtracted')
      const request = { wallet: w, today: DATE }
      expect(walletHome(request).sheet?.rows.at(-1)?.note).toBe(line)
      expect(travel(request).best?.why).toContain(line)
    },
  )

  goldenTest(
    'the Abroad comparison uses the checkout label and the actual fee of the best unrestricted alternative',
    () => {
      const w = WalletSchema.parse({
        cards: [
          { id: TJX_MASTERCARD },
          { id: ONE_PERCENT, checkout_label: 'Blue' },
          { id: GAP_MASTERCARD },
        ],
      })
      const row = cheatSheet(catalog, w, DATE).rows.find(
        (r) => r.label === 'Abroad',
      )
      expect(row?.note).toBe("Avoids Blue's 2.7% fee abroad.")
    },
  )

  goldenTest(
    "TJX Rewards beside a fee-charging cash card at a restaurant abroad: the pick's headline is 2% · TJX only, not every store",
    () => {
      const { rec, text } = ask(
        wallet([TJX_MASTERCARD, ONE_PERCENT]),
        'Restaurants',
        null,
        'FR',
      )
      expect(rec.decision?.cardId).toBe(TJX_MASTERCARD)
      expect(text).toMatch(
        /^Use TJX Rewards Platinum Mastercard: 2% · TJX only\. /m,
      )
      expect(text).not.toMatch(/T\.J\. Maxx/)
      expect(recommendationPhrases(rec).decision?.returnText).toBe(
        '2% · TJX only',
      )
      const pick = iosAnswer({
        query: 'Restaurants',
        wallet: { cards: [{ id: TJX_MASTERCARD }, { id: ONE_PERCENT }] },
        abroad: true,
        today: DATE,
      }).pick
      expect(pick?.detail).toBe('2% · TJX only')
    },
  )

  goldenTest(
    "the Gap card's headline is 1% · Gap only and its reason keeps its points but names Gap brands, not six stores",
    () => {
      const { rec } = ask(wallet([GAP_MASTERCARD, ONE_PERCENT]), 'Restaurants')
      const gap = rec.ranked.find((r) => r.cardId === GAP_MASTERCARD)
      expect(brandOnlyHeadline(0, gap?.brandOnly)).toBe('1% · Gap only')
      expect(gap?.reasoning[0]).toBe(
        '5x Gap Encore points, its everyday rate (no bonus here), spendable only at Gap brands.',
      )
      const tjx = ask(
        wallet([TJX_MASTERCARD, ONE_PERCENT]),
        'Restaurants',
      ).rec.ranked.find((r) => r.cardId === TJX_MASTERCARD)
      expect(tjx?.reasoning[0]).toMatch(
        /^2x TJX Rewards points on restaurants and caterers, spendable only at TJX brands\./,
      )
    },
  )
})
