import { describe, expect, test } from 'vitest'
import { datesSummary } from '../scripts/check-dates.ts'
import { checkedSentence } from '../scripts/pages/changes.ts'
import { checkKit } from '../scripts/pages/context.ts'
import { shortDate } from '../src/engine/text.ts'
import { cardText } from '../src/format/card-text.ts'
import { loadCatalog } from '../src/data/load.ts'
import {
  cardChecked,
  checkedDetail,
  checkedLine,
  offerChecked,
  offerSeenText,
} from '../src/engine/checked.ts'
import {
  offerAsOfShortText,
  offerAsOfText,
} from '../src/engine/next-card-text.ts'
import {
  checkedEvidence,
  quotesHash,
  type SourceStatus,
} from '../src/schema/checks.ts'
import type { Wallet } from '../src/schema/wallet.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../src/engine/explore.ts'
import { compareOffers } from '../src/engine/offers.ts'
import { EMPTY_WALLET } from '../src/engine/transient.ts'
import { walletSummary } from '../src/engine/wallet-summary.ts'
import { formatWalletSummary } from '../src/format/wallet.ts'
import { withPerkEvidence } from '../src/sources/check.ts'
import {
  applyResults,
  handResults,
  type RunResults,
} from '../src/sources/status.ts'

const catalog = await loadCatalog()
const { shortName } = cardText(catalog)
const card = catalog.cards.find((c) => c.id === 'chase-freedom-unlimited')
const other = catalog.cards.find((c) => c.id === 'capital-one-savor')
const gold = catalog.cards.find((c) => c.id === 'amex-gold')
if (!card || !other || !gold) throw new Error('cards missing')

const pass = (
  c: typeof card,
  passed: string,
  by: 'automatic' | 'browser' | 'hand',
  hash = quotesHash({ evidence: checkedEvidence(catalog, c) }, 'full'),
) => ({ passed, hash, by })

const checks: SourceStatus = {
  version: 1,
  cards: {
    [card.id]: {
      full: pass(card, '2099-01-04', 'automatic'),
      offers: {
        passed: '2099-01-07',
        hash: quotesHash(card, 'offers'),
        by: 'browser',
      },
    },
    [other.id]: { full: pass(other, '2099-01-01', 'hand') },
  },
}

describe('the checked date', () => {
  test('is the later of the review and a pass on the quotes the card has now', () => {
    expect(cardChecked(card, catalog)).toEqual({
      day: card.last_verified,
      by: 'review',
      reviewed: card.last_verified,
    })
    expect(cardChecked(card, { ...catalog, checks })).toEqual({
      day: '2099-01-04',
      by: 'automatic',
      reviewed: card.last_verified,
    })
    expect(offerChecked(card, { ...catalog, checks }).day).toBe('2099-01-07')
    const edited = {
      ...card,
      evidence: [
        ...card.evidence,
        { rule: 'base', url: card.source_urls[0] ?? '', quote: 'new words' },
      ],
    }
    expect(cardChecked(edited, { ...catalog, checks }).by).toBe('review')
    const before = {
      ...checks,
      cards: { [card.id]: { full: pass(card, '2000-01-01', 'automatic') } },
    }
    expect(cardChecked(card, { ...catalog, checks: before }).by).toBe('review')
  })

  test('a remembered day follows whatever it was worked out from', () => {
    const own = structuredClone(checks)
    const dated = { ...catalog, checks: own }
    const day = (c = card, from: typeof dated = dated) =>
      cardChecked(c, from).day
    expect([day(), day()]).toEqual(['2099-01-04', '2099-01-04'])

    const later = structuredClone(own)
    const full = later.cards[card.id]?.full
    if (!full) throw new Error('no full pass')
    full.passed = '2099-02-01'
    expect(day(card, { ...catalog, checks: later })).toBe('2099-02-01')
    expect(day()).toBe('2099-01-04')

    full.passed = '2099-02-08'
    expect(day(card, { ...catalog, checks: later })).toBe('2099-02-08')
    full.hash = '0'.repeat(16)
    expect(day(card, { ...catalog, checks: later })).toBe(card.last_verified)

    own.cards[card.id] = { full: pass(card, '2099-03-01', 'automatic') }
    expect(day()).toBe('2099-03-01')

    const [first, ...rest] = card.evidence
    if (!first) throw new Error('no quotes')
    const replaced = {
      ...card,
      evidence: [{ ...first, quote: 'new words' }, ...rest],
    }
    expect(day(replaced)).toBe(card.last_verified)
    expect(day({ ...card, last_verified: '2099-04-01' })).toBe('2099-04-01')
    expect(day()).toBe('2099-03-01')
  })

  test("a remembered day follows the catalog's perk quotes and its cards", () => {
    const platinum = catalog.cards.find((c) => c.id === 'amex-platinum')
    if (!platinum) throw new Error('no amex-platinum')
    const dated = {
      ...catalog,
      checks: {
        version: 1 as const,
        cards: {
          [platinum.id]: { full: pass(platinum, '2099-01-04', 'automatic') },
        },
      },
    }
    const by = (from: typeof dated) => cardChecked(platinum, from).by
    const changed = [
      { perks: { checkout: [], perks: [], activate: [] } },
      { protections: { cell_phone: [], car_rental: [] } },
      { travelSites: [] },
      { cards: [] },
    ]
    for (const part of changed) {
      expect(by(dated)).toBe('automatic')
      expect(by({ ...dated, ...part }), Object.keys(part)[0]).toBe('review')
    }
    expect(by({ ...dated, cards: [...dated.cards] })).toBe('automatic')
  })

  test('answers are the same with days remembered or worked out fresh', () => {
    const dated = {
      ...catalog,
      checks: {
        version: 1 as const,
        cards: Object.fromEntries(
          catalog.cards
            .filter((_, i) => i % 3 !== 0)
            .map((c, i) => [
              c.id,
              {
                full: pass(c, i % 2 ? '2026-12-21' : '2099-01-04', 'automatic'),
              },
            ]),
        ),
      },
    }
    const ask = (from: typeof dated, merchant: string, date: string) =>
      JSON.stringify(
        exploreCards(
          from,
          {
            merchant,
            category: null,
            amount: null,
            channel: null,
            date,
            country: 'US',
            payment: null,
          },
          {
            filters: ALL_PERSONAL_CARDS,
            memberships: [],
            valuations: {},
            today: date,
          },
        ),
      )
    const dates = ['2026-12-23', '2027-01-02', '2027-08-15']
    for (const merchant of ['Costco', 'Whole Foods', 'Marriott', 'Shell'])
      for (const date of dates) {
        const fresh = { ...dated, checks: structuredClone(dated.checks) }
        const answer = ask(dated, merchant, date)
        expect(answer, `${merchant} ${date}`).toBe(ask(fresh, merchant, date))
        if (date === '2027-08-15')
          expect(answer).toContain('last verified Dec 21, 2026')
      }
  })

  test("a pass the checker recorded with a card's perk and protection quotes counts where dates are shown", () => {
    const platinum = catalog.cards.find((c) => c.id === 'amex-platinum')
    if (!platinum) throw new Error('no amex-platinum')
    expect(checkedEvidence(catalog, platinum).length).toBeGreaterThan(
      platinum.evidence.length,
    )
    const status = applyResults(
      { version: 1, cards: {} },
      handResults(withPerkEvidence(catalog), [platinum.id], '2099-01-02'),
    )
    expect(cardChecked(platinum, { ...catalog, checks: status })).toMatchObject(
      { day: '2099-01-02', by: 'hand' },
    )
  })

  test('says how it was checked', () => {
    const day = (by: 'automatic' | 'browser' | 'hand' | 'review') => ({
      day: '2026-12-01',
      by,
      reviewed: '2026-11-04',
    })
    expect(checkedLine(day('automatic'), 'Chase')).toBe(
      "Checked on Chase's pages Dec 1, 2026",
    )
    expect(checkedLine(day('browser'), 'Chase')).toBe(
      "Checked on Chase's pages Dec 1, 2026",
    )
    expect(checkedLine(day('hand'), 'Wells Fargo')).toBe(
      "Checked by hand against Wells Fargo's pages Dec 1, 2026",
    )
    expect(checkedLine(day('review'), 'Chase')).toBe(
      "Checked against Chase's terms Dec 1, 2026",
    )
    expect(checkedDetail(day('automatic'), 'Chase')).toBe(
      "Automatic check: every quoted term is still on Chase's pages.",
    )
    const sapphire = catalog.cards.find(
      (c) => c.id === 'chase-sapphire-preferred',
    )
    const chase = catalog.issuers.find((i) => i.id === 'chase')
    if (!sapphire) throw new Error('no chase-sapphire-preferred')
    expect(offerSeenText(day('automatic'), sapphire, chase)).toBe(
      "offer seen on Chase's page Dec 1, 2026",
    )
    expect(offerSeenText(day('review'), sapphire, chase)).toBe(
      "per the bank's page as of Dec 1, 2026",
    )
  })

  test("an offer quoted from a partner's site is the card's page, not the issuer's", () => {
    const seen = (id: string) => {
      const card = catalog.cards.find((c) => c.id === id)
      if (!card) throw new Error(`no ${id}`)
      return offerSeenText(
        { day: '2026-12-10', by: 'automatic', reviewed: '2026-11-04' },
        card,
        catalog.issuers.find((i) => i.id === card.issuer),
      )
    }
    expect(
      Object.fromEntries(
        [
          'td-bank-nordstrom-credit-card',
          'td-bank-nordstrom-visa',
          'td-bank-target-circle-card',
          'verizon-visa-card',
          'chase-prime-visa',
          'discover-it-cash-back',
          'bilt-palladium',
          'amex-gold',
          'chase-sapphire-preferred',
        ].map((id) => [id, seen(id)]),
      ),
    ).toEqual({
      'td-bank-nordstrom-credit-card':
        "offer seen on the card's page Dec 10, 2026",
      'td-bank-nordstrom-visa': "offer seen on the card's page Dec 10, 2026",
      'td-bank-target-circle-card':
        "offer seen on the card's page Dec 10, 2026",
      'verizon-visa-card': "offer seen on the card's page Dec 10, 2026",
      'chase-prime-visa': "offer seen on Chase's page Dec 10, 2026",
      'discover-it-cash-back': "offer seen on Discover's page Dec 10, 2026",
      'bilt-palladium': "offer seen on Bilt's page Dec 10, 2026",
      'amex-gold': "offer seen on American Express' page Dec 10, 2026",
      'chase-sapphire-preferred': "offer seen on Chase's page Dec 10, 2026",
    })
  })

  test("a site is the issuer's only by its whole name", () => {
    const seen = (host: string, name: string, search: string[]) =>
      offerSeenText(
        { day: '2026-12-10', by: 'automatic', reviewed: '2026-11-04' },
        {
          evidence: [
            { rule: 'welcome_offer', url: `https://www.${host}/`, quote: 'x' },
          ],
        },
        { name, search },
      )
    const card = "offer seen on the card's page Dec 10, 2026"
    expect(seen('citizensbank.com', 'Citi', ['citibank'])).toBe(card)
    expect(seen('boat.com', 'Bank of America', ['boa'])).toBe(card)
    expect(seen('citi.com', 'Citi', ['citibank'])).toBe(
      "offer seen on Citi's page Dec 10, 2026",
    )
    expect(seen('barclaycardus.com', 'Barclays', ['barclaycard'])).toBe(
      "offer seen on Barclays' page Dec 10, 2026",
    )
  })

  test('offer lines say a check saw the offer, and read as before without one', () => {
    const o = { validTo: null, lastVerified: '2026-11-04' }
    expect(offerAsOfText(o)).toBe('Public offer as of Nov 4, 2026.')
    expect(
      offerAsOfText({ ...o, checked: '2026-12-04', checkedBy: 'automatic' }),
    ).toBe("Public offer seen on the bank's page Dec 4, 2026.")
    expect(
      offerAsOfText({ ...o, checked: '2026-11-04', checkedBy: 'review' }),
    ).toBe('Public offer as of Nov 4, 2026.')
    expect(
      offerAsOfShortText({ ...o, checked: '2026-12-04', checkedBy: 'hand' }),
    ).toBe('Offer seen Dec 4, 2026')
  })

  test('a page about many cards gives its checks as one range and its last change, with cards checked earlier behind a tap', () => {
    const kit = checkKit({ ...catalog, checks })
    expect(
      kit.updatedHtml('2026-11-20', [card.id, other.id, 'amex-gold']),
    ).toBe(
      `<details class="updated checked-on checked-older"><summary>Checked ${shortDate(gold.last_verified)} – Jan 4, 2099 · Last changed Nov 20, 2026</summary><p>${shortName('amex-gold')} ${shortDate(gold.last_verified)}, ${shortName(other.id)} Jan 1, 2099.</p></details>`,
    )
    expect(checkKit(catalog).updatedHtml('2026-11-20', [card.id])).toBe(
      '<p class="updated">Updated Nov 20, 2026</p>',
    )
    expect(kit.lastReviewed([card.id, other.id])).toBe('2099-01-04')
    expect(checkKit(catalog).lastReviewed([card.id])).toBeNull()
  })

  test("a page about offers gives the cards' offer checks", () => {
    expect(
      checkKit({ ...catalog, checks }).updatedHtml(
        '2026-11-20',
        [card.id],
        'offers',
      ),
    ).toBe(
      '<p class="updated">Checked Jan 7, 2099 · Last changed Nov 20, 2026</p>',
    )
  })

  test('the weekly source check is credited only with its own finds, not hand checks', () => {
    expect(checkedSentence({ ...catalog, checks })).toContain(
      `found every quoted term of 1 of ${String(catalog.cards.length)} cards`,
    )
    const handOnly: SourceStatus = {
      version: 1,
      cards: { [other.id]: { full: pass(other, '2099-01-01', 'hand') } },
    }
    expect(checkedSentence({ ...catalog, checks: handOnly })).toBe(
      checkedSentence(catalog),
    )
  })
})

describe('answers', () => {
  const wallet: Wallet = {
    ...EMPTY_WALLET,
    cards: [{ id: card.id, cap_usage: {}, activated: [] }],
  }
  const filters = {
    kind: 'any' as const,
    business: false,
    noAnnualFee: false,
    includeHeld: true,
  }
  test('the wallet says when each card was checked, or labels the review date', () => {
    const plain = walletSummary(catalog, wallet, '2026-12-07')
    expect(plain.cards[0]).not.toHaveProperty('checked')
    expect(formatWalletSummary(plain)).toContain(
      `Reviewed ${shortDate(card.last_verified)}`,
    )
    const checkedSummary = walletSummary(
      { ...catalog, checks },
      wallet,
      '2099-02-01',
    )
    expect(checkedSummary.cards[0]).toMatchObject({
      lastVerified: '2099-01-04',
      checked: '2099-01-04',
      checkedBy: 'automatic',
    })
    expect(formatWalletSummary(checkedSummary)).toContain(
      "Checked on Chase's pages Jan 4, 2099",
    )
  })

  test("offers carry the day a check saw them only where there's a checks file", () => {
    const none = compareOffers(catalog, wallet, filters, '2026-12-07')
    expect(none.offers.every((o) => !('checked' in o))).toBe(true)
    const withChecks = compareOffers(
      { ...catalog, checks },
      wallet,
      filters,
      '2026-12-07',
    )
    expect(withChecks.offers.every((o) => o.checkedBy !== undefined)).toBe(true)
  })
})

describe('the run measurement', () => {
  test('counts the cards whose date moved, by how, and says why the rest did not', () => {
    const results: RunResults = {
      version: 1,
      day: '2026-12-07',
      run: 'full',
      cards: [
        {
          id: 'a',
          full: { passed: true, by: 'automatic', hash: 'h1', problems: [] },
        },
        {
          id: 'b',
          full: { passed: true, by: 'browser', hash: 'h2', problems: [] },
        },
        {
          id: 'c',
          full: { passed: true, by: 'automatic', hash: 'old', problems: [] },
        },
        {
          id: 'd',
          full: {
            passed: false,
            by: 'automatic',
            hash: 'h4',
            problems: [
              {
                rule: 'base',
                url: 'https://example.com/terms',
                result: 'unreachable',
                reason: 'HTTP 403; in a full browser too: HTTP 403',
              },
            ],
          },
        },
      ],
    }
    const hashes: Record<string, string> = { a: 'h1', b: 'h2', c: 'new' }
    expect(datesSummary(results, (id) => hashes[id] ?? null)).toBe(
      [
        'full run of 2026-12-07: 4 cards checked',
        '  current date (2026-12-07): 2',
        '    automatic 2, browser 1, hand 0',
        "  passed, but the card's quotes changed since, so no page shows it: 1",
        '    c',
        '  keep an earlier date: 1',
        '    d',
        "      `base`: page couldn't be read (HTTP 403; in a full browser too: HTTP 403), https://example.com/terms",
        '',
      ].join('\n'),
    )
  })
})
