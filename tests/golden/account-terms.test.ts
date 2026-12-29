import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { catalogProblems } from '../../src/data/integrity.ts'
import {
  catalogOn,
  creditsOn,
  namedPerks,
  withSideCurrencies,
} from '../../src/engine/account-terms.ts'
import {
  checklist,
  checklistCalendar,
  checklistRows,
} from '../../src/engine/checklist.ts'
import { cardDetails, cardWorthAnswer } from '../../src/engine/card-details.ts'
import { usedCreditsYear } from '../../src/engine/credits.ts'
import { exploreCards, ALL_PERSONAL_CARDS } from '../../src/engine/explore.ts'
import { feeCheckBasis, feeCheckView } from '../../src/engine/fee-check.ts'
import { keepOrReplace } from '../../src/engine/keep-or-replace.ts'
import {
  cardWorthBasis,
  cardWorthView,
  worthOffers,
} from '../../src/engine/offer-worth.ts'
import { recommend } from '../../src/engine/recommend.ts'
import { bonusEligibility } from '../../src/engine/repeat-bonus.ts'
import { cardInfo } from '../../src/engine/setup.ts'
import { typicalSpendLines } from '../../src/engine/simulate.ts'
import { spendingAmounts } from '../../src/engine/spending-range.ts'
import {
  reportStart,
  walletReportText,
  walletReport,
} from '../../src/engine/wallet-report.ts'
import { walletScore, walletScoreInput } from '../../src/engine/wallet-score.ts'
import { walletSummary } from '../../src/engine/wallet-summary.ts'
import { cardFields } from '../../src/engine/wallet-change.ts'
import { formatCardInfo, termsBeside } from '../../src/format/cards.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import type { AccountTerms, Perks } from '../../src/schema/perks.ts'
import { WalletSchema, type Wallet } from '../../src/schema/wallet.ts'
import { heldFeeData } from '../../scripts/pages/fee-worth.ts'
import { decodeReport, encodeReport } from '../../site/rate/link.ts'
import { forLink, walletReportInput } from '../../site/rate/own-report.ts'
import { rateNotes } from '../../site/rate/picture-text.ts'
import { steps } from '../../site/rate/steps.ts'
import { heldFee } from '../../site/cards/held-fee.ts'
import { worthTopHtml } from '../../site/cards/worth-html.ts'

const counting = await loadCatalog()
const CASH = 'bilt-cash'
// #90 is the rule on its own: Bilt Cash named and not counted.
const catalog: Catalog = {
  ...counting,
  cards: counting.cards.map((c) => ({
    ...c,
    credits: c.credits.filter((x) => x.id !== CASH),
  })),
  perks: {
    ...(counting.perks as Perks),
    side_currencies: (counting.perks?.side_currencies ?? []).map((s) => ({
      ...s,
      worth: undefined,
    })),
  },
}
const PALLADIUM = 'bilt-palladium'
const OBSIDIAN = 'bilt-obsidian'
const CREDIT = 'hotel-credit'
const NYE = '2026-12-31'
const NEW_YEAR = '2027-01-01'

const cardOf = (id: string, from = catalog) => {
  const card = from.cards.find((c) => c.id === id)
  if (!card) throw new Error(id)
  return card
}
const wallet = (held: object, id = PALLADIUM): Wallet =>
  WalletSchema.parse({ cards: [{ id, enrolled: [CREDIT], ...held }] })
const summaryOf = (w: Wallet, day: string, from = catalog) => {
  const [card] = walletSummary(from, w, day).cards
  if (!card) throw new Error('no card')
  return card
}
const creditIds = (id: string, held: object | null, day: string) =>
  creditsOn(
    catalog,
    cardOf(id),
    held && (wallet(held, id).cards[0] ?? null),
    day,
  ).map((c) => c.id)
const yearOf = (held: object, day: string, id = PALLADIUM) => {
  const w = wallet(held, id)
  const [h] = w.cards
  if (!h) throw new Error(id)
  return usedCreditsYear(catalog, cardOf(id), h, day, {}).yearly
}
const buy = (held: object, date: string) =>
  recommend(
    catalog,
    wallet(held),
    {
      merchant: 'Bilt Travel hotels',
      amount: 300,
      channel: null,
      date,
      country: 'US',
    },
    undefined,
    { today: date },
  )

describe('golden #90: terms that depend on when the account opened', () => {
  test("#90a someone without the card sees today's terms through Dec 31 and the new ones from Jan 1", () => {
    for (const [id, perk] of [
      [PALLADIUM, '$600 Bilt Cash a year'],
      [OBSIDIAN, '$100 Bilt Cash a year'],
    ] as const) {
      const card = cardOf(id)
      expect(creditsOn(catalog, card, null, NYE)).toBe(card.credits)
      expect(creditIds(id, null, NEW_YEAR)).toEqual([])
      expect(cardInfo(catalog, card, null, NYE).accountTerms).toBeUndefined()
      const names = (day: string) =>
        JSON.stringify(feeCheckBasis(catalog, card, day))
      expect(feeCheckBasis(catalog, card, NEW_YEAR)?.credits).toEqual([])
      expect(names(NYE)).not.toContain(perk)
      expect(names(NEW_YEAR)).toContain(perk)
    }
    expect(cardInfo(catalog, cardOf(PALLADIUM), null, NEW_YEAR)).toMatchObject({
      credits: [],
      accountTerms:
        '$600 a year in Bilt Cash, not counted. Opened before Jan 1, 2027: $200 back each half year at hotels through Bilt Travel until the first anniversary after that, or longer by opting out.',
    })
    expect(
      cardInfo(catalog, cardOf(PALLADIUM), null, '2028-01-01').accountTerms,
    ).toBe('$600 a year in Bilt Cash, not counted.')
  })

  test('#90b Next card counts no hotel credit, in year one or two, from Jan 1 only', () => {
    const credits = (day: string) =>
      cardWorthBasis(
        catalog,
        WalletSchema.parse({ cards: [] }),
        PALLADIUM,
        day,
        spendingAmounts(catalog, { range: null }),
      )?.credits.map((c) => c.id)
    expect(credits(NYE)).toEqual([CREDIT])
    expect(credits(NEW_YEAR)).toEqual([])
  })

  test('#90c a card for a hotel booking names the credit only to someone who still has it', () => {
    const picks = (day: string, held: object | null) =>
      exploreCards(
        catalog,
        {
          merchant: 'Bilt Travel hotels',
          category: null,
          amount: null,
          channel: null,
          date: day,
        },
        {
          filters: ALL_PERSONAL_CARDS,
          memberships: [],
          valuations: {},
          ...(held ? { heldCards: wallet(held).cards } : {}),
        },
      ).credits.map((c) => c.cardId)
    expect(picks(NYE, null)).toContain(PALLADIUM)
    expect(picks(NEW_YEAR, null)).not.toContain(PALLADIUM)
    expect(picks(NEW_YEAR, {})).toContain(PALLADIUM)
  })

  test.each([
    [PALLADIUM, '$600 a year in Bilt Cash, not counted.'],
    [OBSIDIAN, '$100 a year in Bilt Cash, not counted.'],
  ])('#90p from Jan 1 the verdict on %s says "%s"', (id, line) => {
    const spending = spendingAmounts(catalog, { range: null })
    const nobody = WalletSchema.parse({ cards: [] })
    const basis = (day: string) => {
      const b = cardWorthBasis(catalog, nobody, id, day, spending)
      if (!b) throw new Error(id)
      return b
    }
    const saidOn = (day: string) => {
      const view = cardWorthView(basis(day))
      return [
        cardWorthAnswer(basis(day), []).text,
        worthTopHtml(view, { offer: null, assumes: null }),
        cardInfo(catalog, cardOf(id), null, day).accountTerms ?? '',
      ]
    }
    for (const said of saidOn(NEW_YEAR)) expect(said).toContain(line)
    for (const said of saidOn(NYE)) expect(said).not.toContain('Bilt Cash')
    const row = (day: string) => {
      const w = worthOffers(
        catalog,
        nobody,
        {
          kind: 'any',
          noAnnualFee: false,
          business: false,
          includeHeld: false,
        },
        day,
        spending,
      )
      return [...w.keep, ...w.bonus, ...w.unlikely, ...w.leftOut].find(
        (o) => o.cardId === id,
      )
    }
    // Obsidian publishes no offer to rank.
    if (id === PALLADIUM) expect(row(NEW_YEAR)?.sideLine).toBe(line)
    expect(row(NYE)?.sideLine).toBeUndefined()
  })

  test('#90d a holder with an opening day keeps the credit until the first statement after the 2027 anniversary', () => {
    const held = { opened: '2026-03-15' }
    expect(summaryOf(wallet(held), NYE).credits).toMatchObject([
      { left: 200, until: '2026-12-31' },
    ])
    expect(summaryOf(wallet(held), NYE).credits[0]?.text).not.toContain('opt')
    const before = summaryOf(wallet(held), '2027-03-14')
    expect(before.credits).toMatchObject([
      {
        left: 200,
        until: '2027-03-14',
        text: '$200 back each half year at hotels through Bilt Travel: $200 left this half year, through Mar 14, 2027. Ends with your first statement after Mar 15, 2027, unless you opt out.',
      },
    ])
    expect(before.endedCredits).toBeUndefined()
    for (const day of ['2027-03-15', '2027-04-14']) {
      const between = summaryOf(wallet(held), day)
      expect(between.credits).toMatchObject([
        {
          left: 200,
          until: null,
          by: 'before your first statement after Mar 15, 2027',
          text: '$200 back each half year at hotels through Bilt Travel: $200 left this half year. Ends with your first statement after Mar 15, 2027, unless you opt out.',
        },
      ])
      expect(between.endedCredits).toBeUndefined()
      expect(between.usedCredits).toBe(0)
    }
    const after = summaryOf(wallet(held), '2027-04-15')
    expect(after.credits).toEqual([])
    expect(after.endedCredits).toBe(
      'Its Bilt Travel hotel credit ended with your first statement after Mar 15, 2027, replaced by $600 a year in Bilt Cash, not counted, unless you opted out.',
    )
    expect(after.usedCredits).toBe(0)
  })

  test('#90q opened Feb 7, 2026, a $400 booking on Feb 15, 2027 still has the $200', () => {
    const said = JSON.stringify(
      recommend(
        catalog,
        wallet({ opened: '2026-02-07' }),
        {
          merchant: 'Bilt Travel hotels',
          amount: 400,
          channel: null,
          date: '2027-02-15',
          country: 'US',
        },
        undefined,
        { today: '2027-02-15' },
      ),
    )
    expect(said).toContain('$200 back from its Bilt Travel hotel credit')
    expect(said).toContain(
      'Ends with your first statement after Feb 7, 2027, unless you opt out.',
    )
    expect(said).not.toContain('ended')
  })

  test('#90r the to-do says when to use it by: a date, then now, or the anniversary with no day saved', () => {
    const todo = (held: object, day: string) => {
      const items = checklistRows(catalog, wallet(held), day)
      const item = items.find((i) => i.kind === 'credit')
      const ics = checklistCalendar(items, '20270101T000000Z').replace(
        /\r\n /g,
        '',
      )
      return [item?.text, item?.row.when, item?.due, ics] as const
    }
    const held = { opened: '2026-02-07' }
    const use = 'Use your $200 Bilt Travel hotel credit on Bilt Palladium Card'
    expect(todo(held, '2027-01-10').slice(0, 3)).toEqual([
      `${use} by Feb 6, 2027.`,
      'by Feb 6',
      '2027-02-06',
    ])
    expect(todo(held, '2027-02-15').slice(0, 3)).toEqual([
      `${use} before your first statement after Feb 7, 2027.`,
      'now',
      null,
    ])
    const [text, when, , ics] = todo({}, '2027-01-10')
    expect(text).toBe(`${use} before your 2027 anniversary.`)
    expect(when).toBe('before your 2027 anniversary')
    expect(ics).toContain('before your 2027 anniversary')
    expect(ics).not.toContain('by Jun 30')
    expect(todo({}, NYE).slice(0, 2)).toEqual([
      `${use} by Dec 31, 2026.`,
      'by Dec 31',
    ])
  })

  test('#90s a used-up credit about to end is never said to renew', () => {
    const used = (day: string) =>
      JSON.stringify(
        buy(
          {
            opened: '2026-03-15',
            credit_usage: { [CREDIT]: { period: '2027-H1', used: 200 } },
          },
          day,
        ),
      )
    for (const day of ['2027-01-10', '2027-03-20']) {
      expect(used(day)).toContain('used up')
      expect(used(day)).not.toContain('renews')
    }
  })

  test('#90e the year ahead counts one half of the credit before a spring anniversary, both before one in December', () => {
    expect(yearOf({ opened: '2026-03-15' }, NEW_YEAR)).toBe(200)
    expect(yearOf({ opened: '2025-12-20' }, NEW_YEAR)).toBe(400)
    expect(yearOf({ opened: '2026-03-15' }, NEW_YEAR, OBSIDIAN)).toBe(50)
  })

  test('#90f a saved renewal date dates the change with no opening day', () => {
    expect(
      creditIds(PALLADIUM, { anniversary: '03-15' }, '2027-03-14'),
    ).toEqual([CREDIT])
    expect(
      creditIds(PALLADIUM, { anniversary: '03-15' }, '2027-03-15'),
    ).toEqual([])
  })

  test('#90g a holder with no day saved keeps the credit all of 2027, told what it depends on', () => {
    expect(summaryOf(wallet({}), NYE).credits[0]?.text).not.toContain('Ends')
    const [credit] = summaryOf(wallet({}), NEW_YEAR).credits
    expect(credit).toMatchObject({ left: 200, until: '2027-06-30' })
    expect(credit?.text).toContain(
      "Ends at your first account anniversary in 2027, unless you opt out. Save the card's opening or renewal date to see when.",
    )
    expect(yearOf({}, NEW_YEAR)).toBe(400)
    expect(creditIds(PALLADIUM, {}, '2027-12-31')).toEqual([CREDIT])
    expect(creditIds(PALLADIUM, {}, '2028-01-01')).toEqual([])
  })

  test('#90h an account opened on or after Jan 1 never has it, and is told of no change', () => {
    expect(creditIds(PALLADIUM, { opened: NYE }, NEW_YEAR)).toEqual([CREDIT])
    expect(creditIds(PALLADIUM, { opened: NYE }, NYE)).toEqual([CREDIT])
    for (const day of [NEW_YEAR, '2027-06-01', '2028-06-01']) {
      const card = summaryOf(wallet({ opened: NEW_YEAR }), day)
      expect(card.credits).toEqual([])
      expect(card.endedCredits).toBeUndefined()
    }
  })

  test('#90i use saved for a half year after the anniversary is an opt-out: the credit stays, with no line', () => {
    const held = {
      opened: '2026-03-15',
      credit_usage: { [CREDIT]: { period: '2027-H2', used: 50 } },
    }
    const [credit] = summaryOf(wallet(held), '2027-08-01').credits
    expect(credit).toMatchObject({ left: 150, until: '2027-12-31' })
    expect(credit?.text).not.toContain('opt')
    expect(creditIds(PALLADIUM, held, '2028-03-01')).toEqual([CREDIT])
    const same = { [CREDIT]: { period: '2027-H1', used: 50 } }
    expect(
      creditIds(PALLADIUM, { ...held, credit_usage: same }, '2027-08-01'),
    ).toEqual([])
  })

  test('#90j a purchase uses the credit before the anniversary and says why not after', () => {
    const held = { opened: '2026-03-15' }
    const before = JSON.stringify(buy(held, '2027-03-14'))
    expect(before).toContain('$200 back from its Bilt Travel hotel credit')
    expect(before).toContain(
      'Ends with your first statement after Mar 15, 2027, unless you opt out.',
    )
    const after = JSON.stringify(buy(held, '2027-04-15'))
    expect(after).not.toContain('$200 back')
    expect(after).toContain(
      'Its Bilt Travel hotel credit ended with your first statement after Mar 15, 2027',
    )
  })

  test('#90k the renewal, Keep or replace and the fee section count the year past the anniversary without it', () => {
    const w = wallet({ opened: '2026-02-07' })
    const day = '2027-01-10'
    const gone =
      'Its Bilt Travel hotel credit ends with your first statement after Feb 7, 2027, replaced by $600 a year in Bilt Cash, not counted, unless you opt out.'
    const k = keepOrReplace(catalog, w, PALLADIUM, day)
    expect(k).toMatchObject({
      start: '2027-02-07',
      renewal: { credits: 0, terms: gone },
    })
    const todo = checklist(catalog, w, day).find((i) => i.kind === 'renewal')
    expect(todo?.text).toContain(gone)
    const basis = feeCheckBasis(catalog, cardOf(PALLADIUM), day, { wallet: w })
    if (!basis) throw new Error('no fee section')
    expect(basis.credits).toEqual([])
    expect(JSON.stringify(feeCheckView(basis))).toContain(gone)
    // Past the renewal the year is still the new terms', though the credit
    // itself can last into March.
    const later = '2027-02-15'
    expect(keepOrReplace(catalog, w, PALLADIUM, later)?.renewal).toMatchObject({
      credits: 0,
      terms: gone,
    })
    expect(
      feeCheckBasis(catalog, cardOf(PALLADIUM), later, { wallet: w })?.credits,
    ).toEqual([])
  })

  test('#90t a saved renewal date is the day itself', () => {
    const held = { opened: '2026-02-07', anniversary: '02-20' }
    expect(summaryOf(wallet(held), '2027-02-19').credits[0]?.text).toContain(
      'Ends around Feb 20, 2027, unless you opt out.',
    )
    expect(creditIds(PALLADIUM, held, '2027-02-20')).toEqual([])
  })

  test('#90l asked on Dec 31, a renewal in January still counts it', () => {
    const w = wallet({ opened: '2026-01-10' })
    const k = keepOrReplace(catalog, w, PALLADIUM, NYE)
    expect(k).toMatchObject({ start: '2027-01-10', renewal: { credits: 400 } })
    expect(k?.renewal.terms).toBeUndefined()
    const later = catalogOn(catalog, NEW_YEAR)
    expect(catalogOn(catalog, '2027-01-02')).toBe(later)
    expect(catalogOn(later, NEW_YEAR)).toBe(later)
    expect(catalogOn(catalog, NYE).perks?.account_terms?.cards).toEqual([])
  })

  test('#90m the Obsidian weighed in its place has no hotel credit from Jan 1', () => {
    const at = (day: string) =>
      keepOrReplace(catalog, wallet({}), PALLADIUM, day)?.samePoints
    expect(at(NYE)).toMatchObject({
      cardId: OBSIDIAN,
      credits: { yearly: 100 },
    })
    expect(at(NEW_YEAR)).toMatchObject({ cardId: OBSIDIAN, credits: null })
  })

  test('#90u asked in January about a renewal in late December, the terms are the ones on the day asked', () => {
    const at = (day: string) => {
      const k = keepOrReplace(
        catalog,
        wallet({ anniversary: '12-20' }),
        PALLADIUM,
        day,
      )
      return [
        k?.start,
        k?.renewal.credits,
        k?.renewal.terms,
        k?.samePoints?.credits?.yearly,
      ]
    }
    expect(at(NYE)).toEqual(['2026-12-20', 400, undefined, 100])
    expect(at(NEW_YEAR)).toEqual([
      '2026-12-20',
      400,
      'Its Bilt Travel hotel credit ends around Dec 20, 2027, replaced by $600 a year in Bilt Cash, not counted, unless you opt out.',
      undefined,
    ])
  })

  test("#90n the score and the report read the holder's own day", () => {
    const typical = { lines: typicalSpendLines(catalog), typical: true }
    const score = (held: object, day: string) => {
      const input = walletScoreInput(catalog, wallet(held), day)
      return [
        input.cards[0]?.opening,
        walletScore(catalog, input, day, typical, { memo: false })?.score,
      ]
    }
    const [none, before] = score({ opened: '2026-03-15' }, NYE)
    expect(none).toBeUndefined()
    const [opening, after] = score({ opened: '2026-03-15' }, '2027-04-20')
    expect(opening).toEqual({ opened: '2026-03-15' })
    expect(Number(after)).toBeLessThan(Number(before))
    const day = '2027-04-20'
    const input = walletReportInput(
      catalog,
      wallet({ opened: '2026-03-15' }),
      day,
    )
    expect(input.cards[0]?.used).toEqual([CREDIT])
    const said = walletReportText(
      catalog,
      walletReport(catalog, input, day, typical, ''),
    )
    expect(said).not.toContain('in credits you use')
    expect(said).toContain(
      'hotel credit ended with your first statement after Mar 15, 2027',
    )
    expect(forLink(catalog, input, day).cards[0]?.used).toEqual([])
  })

  test("#90o the card page's own fee section follows what the browser has saved", () => {
    const day = '2027-04-20'
    expect(heldFeeData(catalog, cardOf(PALLADIUM), NYE)?.since).toBeUndefined()
    const data = heldFeeData(catalog, cardOf(PALLADIUM), NEW_YEAR)
    if (!data) throw new Error('no fee data')
    const credits = (held: object) => {
      const fee = heldFee(
        data,
        { wallet: wallet(held), rows: null, range: null },
        day,
      )
      return fee.kind === 'year' ? fee.basis.credits.map((c) => c.id) : fee.kind
    }
    expect(credits({})).toEqual([CREDIT])
    expect(credits({ opened: '2026-05-01' })).toBe('error')
    expect(credits({ opened: '2026-03-15' })).toEqual([])
    expect(credits({ opened: '2027-01-02' })).toEqual([])
  })

  test('#90v a report opened from a link says which terms it counts, in one line, all of 2027', () => {
    const typical = { lines: typicalSpendLines(catalog), typical: true }
    const linked = (ids: string[]) => {
      const cards = ids.map((id) => ({ id, picks: {}, used: [CREDIT] }))
      const read = decodeReport(
        catalog,
        encodeReport(catalog, {
          input: { cards, memberships: [], valuations: {} },
          lines: null,
        }),
      )
      if (!read.ok) throw new Error(read.message)
      return read.link.input
    }
    const said = (ids: string[], day: string, from = catalog) => {
      const start = reportStart(from, linked(ids), day, typical, 'neutral')
      return {
        hotels: start.counted.some((c) => c.creditIds.includes(CREDIT)),
        terms: rateNotes(from, start, 'test', 'neutral', day).filter((n) =>
          /older terms|anniversary|opt out/.test(n),
        ),
      }
    }
    const line = "Counts Bilt Palladium's older terms, from before Jan 1, 2027."
    for (const day of ['2027-01-02', '2027-12-31'])
      expect(said([PALLADIUM], day)).toEqual({ hotels: true, terms: [line] })
    expect(said([OBSIDIAN, PALLADIUM], '2027-01-02').terms).toEqual([
      "Counts Bilt Obsidian's and Bilt Palladium's older terms, from before Jan 1, 2027.",
    ])
    expect(said([PALLADIUM], NYE)).toEqual({ hotels: true, terms: [] })
    expect(said([PALLADIUM], '2028-01-01')).toEqual({
      hotels: false,
      terms: [],
    })
    expect(said(['amex-gold'], '2027-01-02').terms).toEqual([])
    const own = walletReportInput(catalog, wallet({}), '2027-01-02')
    expect(
      rateNotes(
        catalog,
        reportStart(catalog, own, '2027-01-02', typical),
        'test',
        'you',
        '2027-01-02',
      ).join(' '),
    ).not.toContain('older terms')
  })

  test("#90w a linked report's fee section says which terms it counts, never the reader's own anniversary", () => {
    const fee = (voice: 'you' | 'neutral', day: string) => {
      const [part] = steps(catalog, {
        input: walletReportInput(catalog, wallet({}), day),
        today: day,
        spending: { lines: typicalSpendLines(catalog), typical: true },
        voice,
        score: null,
      })
        .map((step) => step())
        .filter((p) => p.part === 'fee' && p.cardId === PALLADIUM)
      return JSON.stringify(part)
    }
    const line = "Counts Bilt Palladium's older terms, from before Jan 1, 2027."
    expect(fee('neutral', '2027-01-02')).toContain(line)
    expect(fee('neutral', '2027-01-02')).not.toContain('your first')
    expect(fee('you', '2027-01-02')).toContain('your first')
    expect(fee('you', '2027-01-02')).not.toContain(line)
    expect(fee('neutral', NYE)).not.toMatch(/older terms|your first/)
  })
})

describe('golden #91: Bilt Cash counted as a credit to use, from Jan 1', () => {
  const held = (o: object, id = PALLADIUM) =>
    wallet({ enrolled: [CREDIT, CASH], ...o }, id)
  const total = (id: string, day: string, from: Catalog) =>
    (feeCheckBasis(from, cardOf(id, from), day)?.credits ?? []).reduce(
      (sum, c) => sum + c.yearly,
      0,
    )
  const infoOf = (id: string, day: string, w: Wallet | null = null) =>
    cardInfo(counting, cardOf(id, counting), w, day)

  test('#91a without a worth nothing counts it, and with one the data passes', () => {
    expect(withSideCurrencies(catalog)).toBe(catalog)
    expect(catalogProblems(counting)).toEqual([])
    const noNote = (counting.perks?.side_currencies ?? []).map((s) => ({
      ...s,
      note: undefined,
    }))
    expect(
      catalogProblems({
        ...counting,
        perks: { ...(counting.perks as Perks), side_currencies: noNote },
      }).join(),
    ).toContain('needs a note on its limits')
  })

  test.each([
    [PALLADIUM, NYE, 400, 400],
    [PALLADIUM, NEW_YEAR, 0, 600],
    [OBSIDIAN, NYE, 100, 100],
    [OBSIDIAN, NEW_YEAR, 0, 100],
  ])('#91b %s on %s: $%d in credits, $%d with it', (id, day, not, counted) => {
    expect(total(id, day, catalog)).toBe(not)
    expect(total(id, day, counting)).toBe(counted)
  })

  test('#91c on Dec 31 every answer is as if it had no worth, a January renewal too', () => {
    for (const id of [PALLADIUM, OBSIDIAN]) {
      const answers = (from: Catalog) =>
        [{}, { opened: '2026-01-10' }].map((o) => {
          const w = held(o, id)
          return [
            { ...summaryOf(w, NYE, from) },
            checklist(from, w, NYE),
            keepOrReplace(from, w, id, NYE),
            feeCheckBasis(from, cardOf(id, from), NYE, { wallet: w }),
            cardInfo(from, cardOf(id, from), w, NYE),
            cardInfo(from, cardOf(id, from), null, NYE),
          ]
        })
      expect(answers(counting)).toEqual(answers(catalog))
    }
  })

  test('#91i asked from Jan 1 about a renewal in late December, a year of Bilt Cash counts', () => {
    const w = held({ opened: '2025-12-20' })
    const at = (day: string) => [
      keepOrReplace(counting, w, PALLADIUM, day)?.renewal.credits,
      feeCheckBasis(counting, cardOf(PALLADIUM, counting), day, {
        wallet: w,
      })?.credits.map((c) => c.yearly),
      checklist(counting, w, day).find((i) => i.kind === 'renewal')?.text,
    ]
    expect(at(NYE)).toEqual([
      400,
      [400],
      expect.stringContaining('plus $400 in credits you use'),
    ])
    expect(at(NEW_YEAR)).toEqual([
      600,
      [400, 200],
      expect.stringMatching(/plus \$600 in credits you use: about .* ahead/),
    ])
  })

  test('#91j a search says its limits once, beside the verdict', () => {
    const limits =
      'Bilt Cash expires after 12 months and works only with Bilt and its partners, in limited amounts.'
    for (const id of [PALLADIUM, OBSIDIAN]) {
      const worth = {
        spending: spendingAmounts(counting, { range: null }),
        credits: [],
      }
      const said = (w: Wallet | null) => {
        const [details] =
          cardDetails(counting, [id], w, NEW_YEAR, { worth }) ?? []
        const info = infoOf(id, NEW_YEAR, w)
        return formatCardInfo(counting, info, details)
      }
      const text = said(null)
      expect(text.split(limits.slice(0, -1)).length - 1).toBe(1)
      expect(text.split('is it worth it')[1]).toContain(limits)
      expect(text).toContain('Opened before Jan 1, 2027')
      const own = held({ opened: NEW_YEAR }, id)
      expect(said(own)).toContain(limits.slice(0, -1))
      expect(termsBeside(infoOf(id, NEW_YEAR, own), null)).toBe(limits)
    }
  })

  test.each([
    ['before the anniversary', { opened: '2026-03-15' }, NEW_YEAR, 400],
    ['the month after it', { opened: '2026-03-15' }, '2027-03-20', 600],
    ['after it', { opened: '2026-03-15' }, '2027-04-15', 600],
    ['with no day saved', {}, NEW_YEAR, 600],
    ['opened on the new terms', { opened: NEW_YEAR }, NEW_YEAR, 600],
    [
      'opted out',
      {
        opened: '2026-03-15',
        credit_usage: { [CREDIT]: { period: '2027-H2', used: 50 } },
      },
      '2027-08-01',
      600,
    ],
  ])('#91d a Palladium holder %s', (_, o, day, used) => {
    expect(summaryOf(held(o), day, counting).usedCredits).toBe(used)
  })

  test('#91e a holder has $200 of it before the anniversary and $600 after, and can mark that much used', () => {
    const at = (day: string) => {
      const w = held({ anniversary: '03-15' })
      const cash = summaryOf(w, day, counting).credits.find(
        (c) => c.id === CASH,
      )
      const most = [200, 600].filter(
        (n) =>
          typeof cardFields(
            counting,
            cardOf(PALLADIUM, counting),
            w.cards[0] ?? null,
            { id: PALLADIUM, creditUsed: { [CASH]: n } },
            day,
          ) !== 'string',
      )
      return [cash?.left, cash?.until, most]
    }
    expect(at('2027-03-14')).toEqual([200, '2027-03-14', [200]])
    expect(at('2027-03-15')).toEqual([600, '2028-03-14', [200, 600]])
  })

  test('#91f it is asked about, and counts only once said to be used', () => {
    const w = wallet({ opened: '2026-03-15' })
    const day = '2027-04-15'
    expect(summaryOf(w, day, counting).usedCredits).toBe(0)
    expect(
      checklist(counting, w, day).find((i) => i.kind === 'enroll')?.text,
    ).toBe(
      "Do you use Bilt Palladium Card's Bilt Cash credit? Once you say you do, it counts against the annual fee.",
    )
  })

  test("#91g every card's words say its limits and never call it a statement credit", () => {
    for (const id of [PALLADIUM, OBSIDIAN]) {
      const card = cardOf(id, counting)
      const basis = cardWorthBasis(
        counting,
        WalletSchema.parse({ cards: [] }),
        id,
        NEW_YEAR,
        spendingAmounts(counting, { range: null }),
      )
      if (!basis) throw new Error(id)
      const said = [
        formatCardInfo(counting, infoOf(id, NEW_YEAR)),
        cardWorthAnswer(basis, []).text,
      ]
      for (const text of said) {
        expect(text).toContain(
          'Bilt Cash expires after 12 months and works only with Bilt and its partners, in limited amounts.',
        )
        expect(text).not.toMatch(/statement credit/i)
        expect(text).not.toContain('not counted')
      }
      expect(said[0]).toContain(
        `credit: $${id === PALLADIUM ? '600' : '100'} of Bilt Cash each cardmember year`,
      )
      expect(
        namedPerks(counting, card, null, NEW_YEAR).some(
          (p) => p.kind === 'special' && p.pays,
        ),
      ).toBe(false)
    }
  })

  test('#91h what replaces the hotel credit is no longer "not counted"', () => {
    expect(
      summaryOf(held({ opened: '2026-03-15' }), '2027-04-15', counting)
        .endedCredits,
    ).toBe(
      'Its Bilt Travel hotel credit ended with your first statement after Mar 15, 2027, replaced by $600 a year in Bilt Cash, unless you opted out.',
    )
  })

  test('#91k a report opened from a link counts the $200 of the older terms it names, all of 2027', () => {
    const typical = { lines: typicalSpendLines(counting), typical: true }
    const read = decodeReport(
      counting,
      encodeReport(counting, {
        input: {
          cards: [{ id: PALLADIUM, picks: {}, used: [CREDIT, 'bilt-cash'] }],
          memberships: [],
          valuations: {},
        },
        lines: null,
      }),
    )
    if (!read.ok) throw new Error(read.message)
    const { input } = read.link
    const said = (day: string) => {
      const start = reportStart(counting, input, day, typical, 'neutral')
      return [
        start.counted.map((c) => c.yearly),
        rateNotes(counting, start, 'test', 'neutral', day).filter((n) =>
          n.includes('older terms'),
        ),
      ]
    }
    const line = "Counts Bilt Palladium's older terms, from before Jan 1, 2027."
    expect(said(NYE)).toEqual([[400], []])
    expect(said('2027-01-02')).toEqual([[600], [line]])
    expect(said('2027-12-31')).toEqual([[600], [line]])
  })

  test.each([
    [OBSIDIAN, 200],
    ['bilt-blue', 100],
  ])(
    '#91l %s: its welcome offer counts at $%i before Jan 1 too, called Bilt Cash and nothing else',
    (id, dollars) => {
      for (const day of [NYE, NEW_YEAR]) {
        const none = WalletSchema.parse({ cards: [] })
        const spending = spendingAmounts(counting, { range: null })
        const basis = cardWorthBasis(counting, none, id, day, spending)
        expect(basis?.bonus?.value).toBe(dollars)
        const [details] =
          cardDetails(counting, [id], none, day, {
            worth: { spending, credits: [] },
          }) ?? []
        const [offer = ''] =
          formatCardInfo(counting, infoOf(id, day), details).match(
            /welcome offer \(published\).*/,
          ) ?? []
        expect(offer).toContain(
          `$${String(dollars)} with no minimum spend. $${String(dollars)} in Bilt Cash on approval, to spend in limited amounts with Bilt and its partners within 12 months.`,
        )
        expect(offer).not.toMatch(/cash back|statement credit/i)
      }
    },
  )

  test("#91m having or having had one of Bilt's three cards rules out all three offers", () => {
    const ids = ['bilt-blue', OBSIDIAN, PALLADIUM]
    const state = (w: object, id: string) =>
      bonusEligibility(
        counting,
        WalletSchema.parse({ cards: [], ...w }),
        id,
        NYE,
      )?.state
    for (const had of ids)
      for (const id of ids) {
        expect(state({ past_cards: [{ id: had }] }, id)).toBe('once-used')
        if (id !== had)
          expect(state({ cards: [{ id: had }] }, id)).toBe('once-used')
      }
    expect(state({ cards: [{ id: 'amex-gold' }] }, OBSIDIAN)).toBeUndefined()
  })
})

describe('account_terms integrity', () => {
  const perks = catalog.perks as Perks
  const terms = perks.account_terms
  if (!terms) throw new Error('no account_terms')
  const problems = (change: Partial<AccountTerms>, evidence = terms.evidence) =>
    catalogProblems({
      ...catalog,
      perks: {
        ...perks,
        account_terms: {
          ...terms,
          cards: terms.cards.map((t) =>
            t.card === PALLADIUM ? { ...t, ...change } : t,
          ),
          evidence,
        },
      },
    })

  test('passes as written', () => {
    expect(problems({})).toEqual([])
  })

  test.each([
    [{ from: '2027-01-02' }, 'no quote for from says 2027-01-02'],
    [{ ends: ['airline'] }, "bilt-palladium has no credit 'airline'"],
    [
      { perks: [{ order: 2, label: '$700 Bilt Cash a year' }] },
      "no quote has every figure of '$700 Bilt Cash a year'",
    ],
    [
      { perks: [{ order: 6, label: '$600 Bilt Cash a year' }] },
      'order should run 1 to 5',
    ],
    [{ card: 'no-such-card' }, "card 'no-such-card' is not in the catalog"],
    [{ opt_out: undefined }, 'bilt-palladium.opt-out: a quote for nothing'],
  ])('refuses %j', (change, said) => {
    expect(problems(change).join('\n')).toContain(said)
  })

  test('refuses terms with no quote for the older accounts, and a quote from another page', () => {
    expect(
      problems(
        {},
        terms.evidence.filter((e) => e.rule !== 'bilt-palladium.earlier'),
      ).join('\n'),
    ).toContain('no quote for earlier')
    expect(
      problems(
        {},
        terms.evidence.map((e) => ({ ...e, url: 'https://example.com/' })),
      ).join('\n'),
    ).toContain("isn't in its source_urls")
  })
})
