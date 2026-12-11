import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { cardNews, recentCardChanges } from '../src/engine/card-news.ts'
import { shortCardName } from '../src/engine/text.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { ReleaseSchema, type Release } from '../src/schema/changes.ts'
import {
  cardNews as appCardNews,
  useCatalog,
  walletHome,
  walletSettings,
  whatChanged,
} from '../ios/engine/entry.ts'

const today = '2026-12-10'
const SOURCE = 'https://www.americanexpress.com/us/credit-cards/card/gold-card/'
let real: Catalog

beforeAll(async () => {
  real = await loadCatalog()
})

const shortName = (id: string) =>
  shortCardName(real.cards.find((c) => c.id === id)?.name ?? id)

const release = (version: string, changes: unknown[]): Release =>
  ReleaseSchema.parse({
    version,
    date: version.slice(0, 10).replaceAll('.', '-'),
    changes,
  })

const goldFee = {
  cause: 'issuer',
  card: 'amex-gold',
  field: 'annual_fee',
  was: 325,
  now: 350,
  source: SOURCE,
}

function goldCredit() {
  const credit = real.cards
    .find((c) => c.id === 'amex-gold')
    ?.credits.find((c) => c.id === 'dining')
  if (!credit) throw new Error('no dining credit')
  const { id: _id, ...rest } = credit
  return {
    cause: 'issuer',
    card: 'amex-gold',
    field: 'credits.dining',
    was: rest,
    now: { ...rest, amount: 12 },
    source: SOURCE,
  }
}

const withChanges = (releases: Release[]): Catalog => ({
  ...real,
  changes: releases,
})

const gold = { id: 'amex-gold', since: '2026-12-01' }

describe('which changes notify', () => {
  test('an issuer change to a saved card does, named in full', () => {
    const c = withChanges([release('2026.12.08', [goldFee])])
    expect(cardNews(c, [gold], '2026.12.07', shortName)).toEqual({
      title: 'Amex Gold',
      body: 'Annual fee: $325 → $350',
      cardIds: ['amex-gold'],
    })
  })

  test("earnrate's own changes never do", () => {
    const own = ['correction', 'addition', 'wording', 'quote', 'review'].map(
      (cause) => ({
        cause,
        card: 'amex-gold',
        field: 'annual_fee',
        was: 325,
        now: 350,
        summary: 'Something earnrate did.',
      }),
    )
    const c = withChanges([release('2026.12.08', own)])
    expect(cardNews(c, [gold], '2026.12.07', shortName)).toBeNull()
    expect(recentCardChanges(c, ['amex-gold'], today, shortName)).toEqual([])
  })

  test('terms only new applicants see, which offer watching covers, never do', () => {
    const c = withChanges([
      release('2026.12.08', [
        {
          ...goldFee,
          field: 'welcome_offer',
          was: { points: 60000, spend: 6000, months: 6 },
          now: { points: 100000, spend: 6000, months: 6, varies: true },
        },
        { ...goldFee, field: 'first_year_fee', was: 325, now: 0 },
        {
          ...goldFee,
          field: 'applications_closed',
          was: null,
          now: '2026-12-08',
        },
      ]),
    ])
    expect(cardNews(c, [gold], '2026.12.07', shortName)).toBeNull()
  })

  test('cards that are not saved never do', () => {
    const c = withChanges([release('2026.12.08', [goldFee])])
    const other = { id: 'chase-sapphire-preferred', since: '2026-01-01' }
    expect(cardNews(c, [other], '2026.12.07', shortName)).toBeNull()
  })

  test('the quarter Discover announced is news to someone holding the card', () => {
    const discover = { id: 'discover-it-cash-back', since: '2026-11-01' }
    const news = cardNews(real, [discover], '2026.11.30', shortName)
    expect(news?.title).toBe('Discover it Cash Back')
    expect(news?.body).toBe(
      'Rate at grocery stores and bakeries: 1% cash back (its everyday rate) → 5% cash back, Jan 1 – Mar 31, 2027, once activated, and 2 more changes',
    )
  })
})

describe('one notification per data update', () => {
  test("one card's several changes name the first and count the rest", () => {
    const c = withChanges([release('2026.12.08', [goldFee, goldCredit()])])
    const news = cardNews(c, [gold], '2026.12.07', shortName)
    expect(news?.title).toBe('Amex Gold')
    expect(news?.body).toBe('Annual fee: $325 → $350, and 1 more change')
  })

  test('changes to several cards are grouped', () => {
    const c = withChanges([
      ...(real.changes ?? []),
      release('2026.12.08', [goldFee]),
    ])
    const cards = [
      gold,
      { id: 'discover-it-cash-back', since: '2026-11-01' },
      { id: 'bank-of-america-atmos-rewards-business', since: '2026-11-01' },
    ]
    expect(cardNews(c, cards, '2026.11.01', shortName)).toEqual({
      title: '3 of your cards changed',
      body: 'Amex Gold, Discover it Cash Back and Atmos Rewards Visa Signature Business',
      cardIds: [
        'amex-gold',
        'discover-it-cash-back',
        'bank-of-america-atmos-rewards-business',
      ],
    })
  })

  test('more than four cards are counted past the third', () => {
    const ids = [
      'amex-gold',
      'amex-platinum',
      'amex-blue-cash-everyday',
      'amex-blue-cash-preferred',
      'amex-business-gold',
    ].filter((id) => real.cards.some((c) => c.id === id))
    expect(ids).toHaveLength(5)
    const c = withChanges([
      release(
        '2026.12.08',
        ids.map((card) => ({ ...goldFee, card, was: 1, now: 2 })),
      ),
    ])
    const news = cardNews(
      c,
      ids.map((id) => ({ id, since: '2026-12-01' })),
      '2026.12.07',
      shortName,
    )
    expect(news?.title).toBe('5 of your cards changed')
    expect(news?.body).toMatch(/^Amex Gold, Amex Platinum, .+ and 2 more$/)
  })
})

describe('no backlog of old changes', () => {
  const c = () =>
    withChanges([
      release('2026.12.08', [goldFee]),
      release('2026.12.02', [goldCredit()]),
    ])

  test('releases the phone already had are not told again', () => {
    expect(cardNews(c(), [gold], '2026.12.08', shortName)).toBeNull()
    expect(cardNews(c(), [gold], '2026.12.07', shortName)?.body).toBe(
      'Annual fee: $325 → $350',
    )
  })

  test('a card saved after a change reached the data never hears of it', () => {
    const late = { id: 'amex-gold', since: '2026-12-09' }
    expect(cardNews(c(), [late], '2026.11.01', shortName)).toBeNull()
    const sameDay = { id: 'amex-gold', since: '2026-12-08' }
    expect(cardNews(c(), [sameDay], '2026.11.01', shortName)?.body).toBe(
      'Annual fee: $325 → $350',
    )
  })

  test("a new install's first download skips what came before it", () => {
    const installed = { id: 'amex-gold', since: '2026-12-05' }
    const news = cardNews(c(), [installed], '2026.11.20', shortName)
    expect(news?.body).toBe('Annual fee: $325 → $350')
  })
})

describe('the What changed list', () => {
  test('lists recent issuer changes newest first, with the date and the source', () => {
    const c = withChanges([
      release('2026.12.08', [{ ...goldFee, effective: '2027-01-01' }]),
      release('2026.12.02', [goldCredit()]),
      release('2026.09.01', [{ ...goldFee, was: 300, now: 325 }]),
    ])
    const list = recentCardChanges(c, ['amex-gold'], today, shortName)
    expect(list.map((l) => [l.what, l.date])).toEqual([
      ['Annual fee: $325 → $350', 'Jan 1, 2027'],
      [
        expect.stringMatching(/ credit: \$10 back each month → \$12 back/),
        'Dec 2, 2026',
      ],
    ])
    expect(list[0]?.source).toEqual({
      url: SOURCE,
      label: 'americanexpress.com',
    })
    expect(list[0]?.card).toBe('Amex Gold')
  })

  test('the app shows it for the saved cards, with a row on My wallet', () => {
    useCatalog(
      withChanges([...(real.changes ?? []), release('2026.12.08', [goldFee])]),
    )
    const wallet = {
      version: 1,
      valuations: {},
      memberships: [],
      cards: [{ id: 'amex-gold', added: '2026-12-01' }],
    }
    const screen = whatChanged({ wallet, today })
    expect(screen.title).toBe('What changed')
    expect(screen.changes.map((c) => c.what)).toEqual([
      'Annual fee: $325 → $350',
    ])
    expect(screen.changes[0]?.art.color).toMatch(/^#/)
    expect(walletHome({ wallet, today }).changes).toEqual({
      title: 'What changed',
      count: '1 change',
    })
    expect(walletHome({ today }).changes).toBeNull()
    expect(whatChanged({ today }).changes).toEqual([])
    expect(walletSettings({ wallet }).cardChanges.label).toBe(
      'Tell me when my cards change',
    )
    expect(
      appCardNews({
        cards: [gold, { id: 'not-a-card', since: '2026-01-01' }],
        after: '2026.12.07',
      }).news?.body,
    ).toBe('Annual fee: $325 → $350')
    useCatalog(real)
  })
})
