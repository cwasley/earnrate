import { describe, expect, test } from 'vitest'
import { loadCatalog, loadTaxPayments } from '../src/data/load.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../src/engine/explore.ts'
import { localToday } from '../src/engine/periods.ts'
import { ABROAD } from '../src/engine/recommend.ts'
import {
  cheapestFee,
  lowestPercent,
  offerAfterTaxFee,
  percentFee,
  taxPaymentProblems,
} from '../src/engine/tax-payments.ts'
import { wholeDollars } from '../src/engine/text.ts'
import { rankedOffers } from '../src/engine/welcome-offers.ts'
import type { TaxPayments } from '../src/schema/tax-payments.ts'
import { pageContext } from '../scripts/pages/context.ts'
import {
  outweighed,
  taxCost,
  taxAnswer,
  taxFeeSection,
  taxWorthSection,
} from '../scripts/pages/taxes.ts'

const tax = await loadTaxPayments()
const catalog = await loadCatalog()
const today = localToday()
const ctx = pageContext(catalog, { today, dataVersion: 'test' })
const offers = rankedOffers(catalog, today)

const PAGE =
  'https://www.irs.gov/payments/pay-your-taxes-by-debit-or-credit-card'
const two: TaxPayments = {
  last_verified: '2026-11-28',
  verified_by: 'claude',
  source_urls: [PAGE],
  e_file_url: PAGE,
  limits: [],
  processors: [
    {
      id: 'low',
      name: 'Low',
      credit_card: { percent: 1.75, minimum: 2.5 },
      debit_card: 2.15,
      commercial_card: { percent: 2.89, minimum: 2.5 },
    },
    {
      id: 'high',
      name: 'High',
      credit_card: { percent: 1.85, minimum: 1 },
      debit_card: 2.1,
      commercial_card: { percent: 2.95, minimum: 2.5 },
    },
  ],
  evidence: [
    {
      rule: 'low',
      url: PAGE,
      quote:
        'Low Debit card $2.15 Credit card 1.75% ($2.50 minimum) Commercial card 2.89% ($2.50 minimum)',
    },
    {
      rule: 'high',
      url: PAGE,
      quote:
        'High Debit card $2.10 Credit card 1.85% ($1.00 minimum) Commercial card 2.95% ($2.50 minimum)',
    },
    {
      rule: 'e_file',
      url: PAGE,
      quote: 'If you pay when you e-file, different card fees apply.',
    },
  ],
}

describe('the IRS card processors file', () => {
  test('loads, and every value is in a quote from its own pages', () => {
    expect(tax.processors.map((p) => p.name)).toEqual([
      'Pay1040',
      'ACI Payments',
    ])
    expect(taxPaymentProblems(tax)).toEqual([])
    for (const e of tax.evidence) expect(tax.source_urls).toContain(e.url)
  })

  test('refuses a fee its quote does not state, a value with no quote and a quote from another page', () => {
    const [low, high] = two.processors
    if (!low || !high) throw new Error('no processors')
    expect(taxPaymentProblems(two)).toEqual([])
    expect(
      taxPaymentProblems({
        ...two,
        processors: [
          { ...low, credit_card: { percent: 1.7, minimum: 2.5 } },
          high,
        ],
        limits: [
          {
            id: 'balance-due',
            form: 'Form 1040',
            payment: 'tax due',
            count: 2,
            per: 'year',
          },
        ],
        evidence: two.evidence.map((e) =>
          e.rule === 'e_file' ? { ...e, url: 'https://www.irs.gov/other' } : e,
        ),
      }),
    ).toEqual([
      'tax payments low: no quote states 1.7%',
      'tax payments: no evidence for balance-due',
      "tax payments evidence for e_file: https://www.irs.gov/other isn't in source_urls",
    ])
  })
})

describe('fees', () => {
  test('a percent of the payment, never below the minimum', () => {
    expect(percentFee({ percent: 1.75, minimum: 2.5 }, 4000)).toBe(70)
    expect(percentFee({ percent: 1.75, minimum: 2.5 }, 100)).toBe(2.5)
  })

  test('the cheapest processor wins, which can change with the amount', () => {
    expect(cheapestFee(two, 4000)).toMatchObject({ fee: 70 })
    expect(cheapestFee(two, 4000).processor.id).toBe('low')
    expect(cheapestFee(two, 100).processor.id).toBe('high')
    expect(cheapestFee(two, 1000, 'commercial_card')).toMatchObject({
      fee: 28.9,
    })
    expect(lowestPercent(two, 'credit_card')).toBe(1.75)
  })

  test('an offer is counted after the fee on its whole minimum; one with no minimum pays none', () => {
    expect(
      offerAfterTaxFee(
        two,
        { spend: 4000, firstYearValue: 750 },
        'credit_card',
      ),
    ).toEqual({ fee: 70, net: 680 })
    expect(
      offerAfterTaxFee(two, { spend: 0, firstYearValue: 100 }, 'credit_card'),
    ).toEqual({ fee: 0, net: 100 })
  })

  test('every card ranks a tax payment from abroad as at home, with no foreign fee', () => {
    const ranks = (country: string) =>
      exploreCards(
        catalog,
        {
          merchant: 'irs',
          category: null,
          amount: 5000,
          channel: null,
          date: today,
          country,
        },
        { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
      )
    const home = ranks('US')
    const away = ranks(ABROAD)
    expect(away.ranked.map((e) => [e.cardId, e.effectiveReturnPct])).toEqual(
      home.ranked.map((e) => [e.cardId, e.effectiveReturnPct]),
    )
    expect(away.assumptions).toEqual(home.assumptions)
  })
})

describe('the taxes page parts', () => {
  test('each picker row says what paying its minimum as tax costs, and a business card pays the commercial rate', () => {
    const cost = taxCost(tax)
    const personal = offers.personal.find((o) => o.spend > 0)
    const business = offers.business.find((o) => o.spend > 0)
    if (!personal || !business) throw new Error('no offers')
    const p = cost(personal, 'personal')
    expect(p.net).toBeCloseTo(
      personal.firstYearValue - cheapestFee(tax, personal.spend).fee,
    )
    expect(p.text).toMatch(/^Paying its \$[\d,]+ minimum as tax costs \$/)
    expect(cost(business, 'business').net).toBeCloseTo(
      business.firstYearValue -
        cheapestFee(tax, business.spend, 'commercial_card').fee,
    )
  })

  test('an offer already below its fee says what paying by card costs, with no minus', () => {
    const cost = taxCost(tax)
    const offer = offers.personal.find((o) => o.spend > 0)
    if (!offer) throw new Error('no offers')
    const { net, text } = cost({ ...offer, firstYearValue: -150 }, 'personal')
    expect(text).toContain(`leaving a ${wholeDollars(-net)} cost.`)
    expect(text).not.toMatch(/[−-]\$/)
  })

  test('names the offers the fee outweighs, and only those', () => {
    const html = taxWorthSection(ctx, tax, offers)
    for (const kind of ['personal', 'business'] as const) {
      const out = outweighed(tax, offers[kind], kind)
      for (const o of out) {
        expect(o.firstYearValue).toBeGreaterThan(0)
        expect(html).toContain(`href="/cards/${o.cardId}"`)
      }
    }
    const fine = offers.personal.find(
      (o) => offerAfterTaxFee(tax, o, 'credit_card').net > 0,
    )
    expect(html).not.toContain(`href="/cards/${fine?.cardId ?? ''}"`)
  })

  test('the fee table gives every processor fee from the file, and no state figures', () => {
    const html = taxFeeSection(ctx, tax)
    expect(html).toContain('card payment page</a>.</p>')
    const [fees] = tax.source_urls
    const checked = pageContext(catalog, {
      today,
      dataVersion: 'test',
      pageCheckedOn: (url) => (url === fees ? '2099-01-05' : null),
    })
    expect(taxFeeSection(checked, tax)).toContain(
      'card payment page</a>, read Jan 5, 2099.</p>',
    )
    for (const p of tax.processors) {
      expect(html).toContain(p.name)
      expect(html).toContain(`${String(p.credit_card.percent)}%`)
      expect(html).toContain(`${String(p.commercial_card.percent)}%`)
    }
    expect(html).toContain(`href="${tax.e_file_url}"`)
    expect(html).toContain('State and local tax offices')
  })

  test('the Past the minimum tile says what a card costs when its rate is under the fee, never with a minus, on one line in a narrow tile', () => {
    const html = taxAnswer(ctx, two, offers, { html: 'the card', pct: 1.5 })
    expect(html).toContain('Costs 0.25%')
    expect(html).toContain('<div class="vs-tiles" data-costs>')
    expect(html).not.toMatch(/−/)
    const earns = taxAnswer(ctx, two, offers, { html: 'the card', pct: 2 })
    expect(earns).toContain('+0.25%')
    expect(earns).toContain('<div class="vs-tiles">')
  })
})
