import { readFile } from 'node:fs/promises'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import {
  behindPace,
  bonusStatus,
  countsTowardBonus,
} from '../src/engine/bonus.ts'
import { catalogCheatSheet, cheatSheet } from '../src/engine/cheat-sheet.ts'
import { checklist, checklistRows } from '../src/engine/checklist.ts'
import { ALL_PERSONAL_CARDS } from '../src/engine/explore.ts'
import { milestoneProgress } from '../src/engine/milestones.ts'
import {
  currentPeriodEnd,
  localToday,
  periodEnd,
  periodKey,
} from '../src/engine/periods.ts'
import { recommend } from '../src/engine/recommend.ts'
import { bookPurchase } from '../src/engine/record.ts'
import { renewalDue } from '../src/engine/renewal.ts'
import { rotationGap } from '../src/engine/rotation.ts'
import { updateInWallet } from '../src/engine/wallet-change.ts'
import { walletSummary } from '../src/engine/wallet-summary.ts'
import { formatWalletSummary } from '../src/format/wallet.ts'
import type { Card } from '../src/schema/card.ts'
import { WalletSchema, type Wallet } from '../src/schema/wallet.ts'
import * as credits from '../src/engine/credits.ts'
import * as entry from '../ios/engine/entry.ts'
import { passContents, type PassWallet } from '../pass/src/pass.ts'
import {
  reminders,
  useCatalog,
  walletHome,
  widgets,
} from '../ios/engine/entry.ts'

const catalog = { ...(await loadCatalog()), changes: [] }
useCatalog(catalog)

const DEC_14 = '2026-12-14'
const DEC_15 = '2026-12-15'
const DEC_31 = '2026-12-31'
const JAN_1 = '2027-01-01'
const MAR_14 = '2027-03-14'

const cardOf = (id: string): Card => {
  const card = catalog.cards.find((c) => c.id === id)
  if (!card) throw new Error(`no ${id}`)
  return card
}

const answer = (wallet: Wallet, merchant: string, date: string) =>
  recommend(catalog, wallet, {
    merchant,
    amount: 50,
    channel: null,
    date,
    country: 'US',
  })

const rateOf = (wallet: Wallet, merchant: string, date: string, id: string) =>
  answer(wallet, merchant, date).ranked.find((r) => r.cardId === id)
    ?.effectiveReturnPct

describe('period keys and ends across the new year', () => {
  test.each([
    ['month', DEC_31, '2026-12', '2026-12-31'],
    ['month', JAN_1, '2027-01', '2027-01-31'],
    ['quarter', DEC_31, '2026-Q4', '2026-12-31'],
    ['quarter', JAN_1, '2027-Q1', '2027-03-31'],
    ['half_year', DEC_31, '2026-H2', '2026-12-31'],
    ['half_year', JAN_1, '2027-H1', '2027-06-30'],
    ['calendar_year', DEC_31, '2026', '2026-12-31'],
    ['calendar_year', JAN_1, '2027', '2027-12-31'],
  ] as const)('%s on %s is %s, ending %s', (period, date, key, end) => {
    expect(periodKey(period, date, null)).toBe(key)
    expect(periodEnd(period, key, null)).toBe(end)
    expect(currentPeriodEnd(period, date, null)).toBe(end)
  })

  test('a Jan 1 anniversary starts a cardmember year on Jan 1 and ends the last on Dec 31', () => {
    expect(periodKey('cardmember_year', DEC_31, '01-01')).toBe('2026')
    expect(periodEnd('cardmember_year', '2026', '01-01')).toBe(DEC_31)
    expect(periodKey('cardmember_year', JAN_1, '01-01')).toBe('2027')
  })

  test('a Dec 31 anniversary turns the cardmember year on Dec 31', () => {
    expect(periodKey('cardmember_year', '2026-12-30', '12-31')).toBe('2025')
    expect(periodEnd('cardmember_year', '2025', '12-31')).toBe('2026-12-30')
    expect(periodKey('cardmember_year', DEC_31, '12-31')).toBe('2026')
  })

  test('a Feb 29 anniversary in 2027 ends the year on Feb 28 and starts the next on Mar 1', () => {
    expect(periodKey('cardmember_year', '2027-02-28', '02-29')).toBe('2026')
    expect(periodEnd('cardmember_year', '2026', '02-29')).toBe('2027-02-28')
    expect(periodKey('cardmember_year', '2027-03-01', '02-29')).toBe('2027')
    expect(periodEnd('cardmember_year', '2027', '02-29')).toBe('2028-02-28')
    expect(periodKey('cardmember_year', '2028-02-29', '02-29')).toBe('2028')
  })
})

describe("today's date and time zones", () => {
  const savedTz = process.env.TZ
  afterEach(() => {
    process.env.TZ = savedTz
    vi.useRealTimers()
  })

  // 9:30 pm on Dec 31 in Los Angeles.
  const pacificEvening = new Date('2027-01-01T05:30:00Z')

  test('localToday is the date where the device is: Dec 31 in Los Angeles, Jan 1 in UTC', () => {
    process.env.TZ = 'America/Los_Angeles'
    expect(localToday(pacificEvening)).toBe(DEC_31)
    process.env.TZ = 'Pacific/Honolulu'
    expect(localToday(pacificEvening)).toBe(DEC_31)
    process.env.TZ = 'UTC'
    expect(localToday(pacificEvening)).toBe(JAN_1)
    process.env.TZ = 'Pacific/Kiritimati'
    expect(localToday(new Date('2026-12-31T10:00:00Z'))).toBe(JAN_1)
  })

  test('localToday reads the clock at local midnight, not UTC midnight', () => {
    process.env.TZ = 'America/Los_Angeles'
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2027-01-01T07:59:59Z'))
    expect(localToday()).toBe(DEC_31)
    vi.setSystemTime(new Date('2027-01-01T08:00:00Z'))
    expect(localToday()).toBe(JAN_1)
  })

  test('the hosted server dates answers in U.S. Eastern time, so Pacific evenings after 9 pm on Dec 31 are already Jan 1 there', async () => {
    const app = await readFile('remote/src/app.ts', 'utf8')
    expect(app).toMatch(/timeZone: 'America\/New_York'/)
    expect(app).toMatch(/today = easternToday/)
    const eastern = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/New_York',
    })
    expect(eastern.format(new Date('2027-01-01T04:59:00Z'))).toBe(DEC_31)
    expect(eastern.format(pacificEvening)).toBe(JAN_1)
  })

  test('the local MCP server, the CLI and the iPhone engine take today from the local clock', async () => {
    expect(await readFile('src/mcp/serve.ts', 'utf8')).toMatch(
      /localToday as today/,
    )
    expect(await readFile('src/cli/bin.ts', 'utf8')).toMatch(
      /today: localToday\(\)/,
    )
    expect(await readFile('ios/engine/entry.ts', 'utf8')).toMatch(
      /request\.today \?\? localToday\(\)/,
    )
  })
})

describe('Chase Freedom Flex: Q4 2026 to Q2 2027', () => {
  const flex = cardOf('chase-freedom-flex')
  const q4Only = WalletSchema.parse({
    cards: [{ id: 'chase-freedom-flex', activated: ['q4-2026-grocery'] }],
  })
  const both = WalletSchema.parse({
    cards: [
      {
        id: 'chase-freedom-flex',
        activated: ['q4-2026-grocery', 'q1-2027-grocery'],
        cap_usage: {
          'five-percent-quarterly': { period: '2026-Q4', spent: 1500 },
        },
      },
    ],
  })

  test('the data covers three quarters, and the next gap is Q3 2027', () => {
    expect(rotationGap(flex, DEC_31)).toBeNull()
    expect(rotationGap(flex, JAN_1)).toBeNull()
    expect(rotationGap(flex, '2027-03-31')).toBeNull()
    expect(rotationGap(flex, '2027-04-01')).toBeNull()
    expect(rotationGap(flex, '2027-06-30')).toBeNull()
    expect(rotationGap(flex, '2027-07-01')).toBe('2027-Q3')
  })

  test('Q2 activation opens March 15 and covers gas and EV charging through June 30', () => {
    const activation = (date: string) =>
      checklist(catalog, both, date).find((i) => i.kind === 'activate')
    expect(activation(MAR_14)?.due).toBe('2027-03-15')
    expect(activation('2027-03-15')?.due).toBe('2027-06-14')
    const q2 = WalletSchema.parse({
      cards: [{ id: flex.id, activated: ['q2-2027-gas'] }],
    })
    for (const merchant of ['Shell', 'ChargePoint']) {
      expect(rateOf(both, merchant, '2027-04-01', flex.id)).toBe(1)
      expect(rateOf(q2, merchant, '2027-03-31', flex.id)).toBe(1)
      expect(rateOf(q2, merchant, '2027-04-01', flex.id)).toBe(5)
      expect(rateOf(q2, merchant, '2027-06-30', flex.id)).toBe(5)
      expect(rateOf(q2, merchant, '2027-07-01', flex.id)).toBe(1)
    }
    for (const merchant of [
      'BART',
      'Ticketmaster',
      'Uber',
      'Blacklane',
      'parking',
      'tolls',
      'Disneyland',
      'Kroger',
      'Netflix',
    ]) {
      expect(rateOf(q2, merchant, '2027-04-01', flex.id), merchant).toBe(1)
    }
  })

  test('Q4 dining keeps the retired 7% term separate from current quotes', () => {
    const quotes = flex.evidence
      .filter((e) => e.rule === 'q4-2026-dining')
      .map((e) => e.quote)
    expect(quotes).not.toContainEqual(
      expect.stringMatching(/4% additional Cash Back rewards$/),
    )
    expect(flex.todo).toContainEqual(
      expect.stringMatching(/7%.*dining.*removed/i),
    )
  })

  test('Q4 dining stops at 7% after Dec 31 and Q1 grocery starts on Jan 1', () => {
    expect(rateOf(q4Only, 'Chipotle', DEC_31, flex.id)).toBe(7)
    expect(rateOf(q4Only, 'Chipotle', JAN_1, flex.id)).toBe(3)
    expect(rateOf(q4Only, 'Kroger', DEC_31, flex.id)).toBe(5)
    expect(rateOf(q4Only, 'Netflix', DEC_31, flex.id)).toBe(1)
  })

  test('Q1 grocery and streaming earn 5% only once activated', () => {
    expect(rateOf(q4Only, 'Kroger', JAN_1, flex.id)).toBe(1)
    const kroger = answer(q4Only, 'Kroger', JAN_1).ranked.find(
      (r) => r.cardId === flex.id,
    )
    expect(kroger?.warnings.join(' ')).toMatch(
      /^Activate this bonus with Chase \(it's free\) by Mar 14, 2027 to earn 5% cash back here through Mar 31, 2027\./,
    )
    expect(rateOf(both, 'Kroger', JAN_1, flex.id)).toBe(5)
    expect(rateOf(both, 'Netflix', JAN_1, flex.id)).toBe(5)
  })

  test("a Q4 cap used up doesn't hold back Q1", () => {
    expect(rateOf(both, 'Kroger', DEC_31, flex.id)).toBe(1)
    expect(rateOf(both, 'Kroger', JAN_1, flex.id)).toBe(5)
    const booked = bookPurchase(catalog, both, {
      cardId: flex.id,
      merchant: 'Kroger',
      amount: 100,
      date: JAN_1,
      channel: null,
    })
    expect(booked.cap).toMatchObject({
      period: '2027-Q1',
      before: 0,
      after: 100,
    })
  })

  test('a Q4 activation not done by Dec 14 is past its deadline from Dec 15', () => {
    const none = WalletSchema.parse({ cards: [{ id: 'chase-freedom-flex' }] })
    const due = (date: string) =>
      checklist(catalog, none, date)
        .filter((i) => i.kind === 'activate')
        .map((i) => i.due)
    expect(due(DEC_14)).toEqual([DEC_14, DEC_15])
    expect(due(DEC_15)).toEqual([MAR_14])
    const kroger = answer(none, 'Kroger', DEC_15).ranked.find(
      (r) => r.cardId === flex.id,
    )
    expect(kroger?.effectiveReturnPct).toBe(1)
    expect(kroger?.warnings).toContain(
      'The bonus here (5% cash back) needed activating by Dec 14, 2026.',
    )
  })

  test("Q1's activation opens on Dec 15: the to-do waits for it, and marking it done waits too", () => {
    const rows = (date: string) =>
      checklistRows(catalog, q4Only, date).filter((i) => i.kind === 'activate')
    const [before] = rows(DEC_14)
    expect(before?.due).toBe(DEC_15)
    expect(before?.row.when).toBe('from Dec 15')
    expect(before?.text).toBe(
      "Chase Freedom Flex's Q1 2027 bonus at grocery stores and on select streaming services opens for activation Dec 15, 2026; activate it by Mar 14, 2027.",
    )
    const [opened] = rows(DEC_15)
    expect(opened?.row.button).toBe('Activate')
    expect(opened?.row.when?.startsWith('from ')).not.toBe(true)

    const mark = (date: string) =>
      updateInWallet(
        catalog,
        q4Only,
        { id: flex.id, activated: ['q4-2026-grocery', 'q1-2027-grocery'] },
        date,
      )
    const early = mark(DEC_14)
    expect(early.ok).toBe(false)
    expect(JSON.stringify(early)).toMatch(
      /'q1-2027-grocery' can't be activated until Dec 15, 2026/,
    )
    expect(mark(DEC_15).ok).toBe(true)
  })

  test("the cheat sheet turns to Q1 2027 on Jan 1 and names Q1's activation from Dec 15", () => {
    const sheet = (date: string) => cheatSheet(catalog, q4Only, date)
    expect(sheet(DEC_31).quarter).toBe('Q4 2026')
    expect(sheet(JAN_1).quarter).toBe('Q1 2027')
    const dining = (date: string) =>
      sheet(date).rows.find((r) => r.label === 'Dining')
    expect(dining(DEC_31)).toMatchObject({
      cardId: flex.id,
      effectiveReturnPct: 7,
    })
    expect(dining(JAN_1)).toMatchObject({
      cardId: flex.id,
      effectiveReturnPct: 3,
    })
    expect(sheet(DEC_14).notes.join(' ')).toMatch(/opens for activation Dec 15/)
    expect(sheet(DEC_15).notes.join(' ')).toMatch(
      /Activate Chase Freedom Flex's bonus at grocery stores and on select streaming services by Mar 14, 2027 \(it starts Jan 1, 2027\)\./,
    )
  })
})

describe('Discover it: Q4 2026 to Q1 2027', () => {
  const id = 'discover-it-cash-back'
  const wallet = WalletSchema.parse({
    cards: [{ id, activated: ['q4-2026-restaurants', 'q1-2027-grocery'] }],
  })

  test('restaurants earn 5% through Dec 31, groceries from Jan 1', () => {
    expect(rotationGap(cardOf(id), DEC_31)).toBeNull()
    expect(rotationGap(cardOf(id), JAN_1)).toBeNull()
    expect(rateOf(wallet, 'Chipotle', DEC_31, id)).toBe(5)
    expect(rateOf(wallet, 'Chipotle', JAN_1, id)).toBe(1)
    expect(rateOf(wallet, 'Kroger', DEC_31, id)).toBe(1)
    expect(rateOf(wallet, 'Kroger', JAN_1, id)).toBe(5)
  })

  test("Q1's activation can be done before the quarter starts, by Mar 31", () => {
    const fresh = WalletSchema.parse({ cards: [{ id }] })
    const rows = checklist(catalog, fresh, DEC_15).filter(
      (i) => i.kind === 'activate',
    )
    expect(rows.map((i) => i.due)).toContain('2027-03-31')
    expect(
      updateInWallet(
        catalog,
        fresh,
        { id, activated: ['q1-2027-grocery'] },
        DEC_14,
      ).ok,
    ).toBe(true)
  })
})

describe('every-card answers across the new year', () => {
  const settings = {
    filters: ALL_PERSONAL_CARDS,
    memberships: [],
    valuations: {},
  }

  test('the every-card cheat sheet names its quarter and leaves no row empty', () => {
    const before = catalogCheatSheet(catalog, DEC_31, settings)
    const after = catalogCheatSheet(catalog, JAN_1, settings)
    expect(before.quarter).toBe('Q4 2026')
    expect(after.quarter).toBe('Q1 2027')
    for (const sheet of [before, after])
      for (const row of sheet.rows)
        if (row.label !== 'Costco') expect(row.cardId).not.toBeNull()
  })
})

describe('caps that reset by quarter and by year', () => {
  const wallet = WalletSchema.parse({
    cards: [
      {
        id: 'amex-blue-cash-preferred',
        cap_usage: { 'us-supermarkets': { period: '2026', spent: 6000 } },
      },
    ],
  })

  test('a used-up calendar-year cap earns the base rate on Dec 31 and the bonus again on Jan 1', () => {
    expect(rateOf(wallet, 'Kroger', DEC_31, 'amex-blue-cash-preferred')).toBe(1)
    expect(rateOf(wallet, 'Kroger', JAN_1, 'amex-blue-cash-preferred')).toBe(6)
  })

  test('the to-do drops the used-up cap on Jan 1', () => {
    const caps = (date: string) =>
      checklist(catalog, wallet, date).filter((i) => i.kind === 'cap')
    expect(caps(DEC_31)).toHaveLength(1)
    expect(caps(DEC_31)[0]?.due).toBe(DEC_31)
    expect(caps(JAN_1)).toEqual([])
  })

  test("spending recorded on Jan 1 starts the new year's cap from zero", () => {
    const booked = bookPurchase(catalog, wallet, {
      cardId: 'amex-blue-cash-preferred',
      merchant: 'Kroger',
      amount: 80,
      date: JAN_1,
      channel: null,
    })
    expect(booked.cap).toMatchObject({ period: '2027', before: 0, after: 80 })
  })

  test('a calendar-year spend bonus tracked in 2026 starts over in 2027', () => {
    const card = catalog.cards.find((c) =>
      c.milestones.some((m) => m.period === 'calendar_year'),
    )
    if (!card) throw new Error('no calendar-year milestone in the data')
    const m = card.milestones.find((x) => x.period === 'calendar_year')
    if (!m) throw new Error('unreachable')
    const held = WalletSchema.parse({
      cards: [
        {
          id: card.id,
          milestone_usage: { [m.id]: { period: '2026', spent: m.spend - 1 } },
        },
      ],
    }).cards[0]
    if (!held) throw new Error('unreachable')
    const spent = (date: string) =>
      milestoneProgress(card, held, date).find((p) => p.milestone.id === m.id)
        ?.spent
    expect(spent(DEC_31)).toBe(m.spend - 1)
    expect(spent(JAN_1)).toBe(0)
  })
})

describe('statement credits across the new year', () => {
  const wallet = WalletSchema.parse({
    cards: [
      {
        id: 'amex-platinum',
        enrolled: ['lululemon', 'resy', 'hotel', 'airline-fee'],
        credit_usage: {
          'uber-cash': { period: '2026-12', used: 10 },
          resy: { period: '2026-Q4', used: 40 },
          hotel: { period: '2026-H2', used: 100 },
          'airline-fee': { period: '2026', used: 50 },
        },
      },
    ],
  })
  const held = wallet.cards[0]
  if (!held) throw new Error('unreachable')
  const platinum = cardOf('amex-platinum')
  const state = (id: string, date: string) =>
    credits
      .creditStates(catalog, platinum, held, date)
      .find((s) => s.credit.id === id)

  test.each([
    ['uber-cash', 35, 25, '2026-12-31', 15, 15, '2027-01-31'],
    ['resy', 100, 60, '2026-12-31', 100, 100, '2027-03-31'],
    ['hotel', 300, 200, '2026-12-31', 300, 300, '2027-06-30'],
    ['airline-fee', 200, 150, '2026-12-31', 200, 200, '2027-12-31'],
  ] as const)(
    '%s: Dec 31 has $%d with $%d left until %s; Jan 1 has $%d with $%d left until %s',
    (id, decAmount, decLeft, decUntil, janAmount, janLeft, janUntil) => {
      expect(state(id, DEC_31)).toMatchObject({
        periodAmount: decAmount,
        left: decLeft,
        until: decUntil,
      })
      expect(state(id, JAN_1)).toMatchObject({
        periodAmount: janAmount,
        used: 0,
        left: janLeft,
        until: janUntil,
      })
    },
  )

  test("the to-do's credit rows are due Dec 31 on Dec 31, and say the new period's amounts on Jan 1", () => {
    const credits = (date: string) =>
      checklistRows(catalog, wallet, date).filter((i) => i.kind === 'credit')
    const dec = credits(DEC_31)
    expect(dec.every((i) => i.due === DEC_31)).toBe(true)
    expect(dec.find((i) => i.ref === 'uber-cash')?.row).toMatchObject({
      when: 'by Dec 31',
      amount: '$25 left',
    })
    const jan = credits(JAN_1)
    expect(jan.find((i) => i.ref === 'uber-cash')?.row).toMatchObject({
      when: 'by Jan 31',
      amount: '$15 left',
    })
    expect(jan.find((i) => i.ref === 'hotel')?.row).toMatchObject({
      when: 'by Jun 30',
      amount: '$300 left',
    })
    expect(jan.find((i) => i.ref === 'airline-fee')?.row).toMatchObject({
      when: 'by Dec 31',
      amount: '$200 left',
    })
  })

  test('the wallet summary agrees with the to-do on each side of midnight', () => {
    const summary = (date: string) =>
      walletSummary(catalog, wallet, date).cards[0]?.credits.find(
        (c) => c.id === 'resy',
      )
    expect(summary(DEC_31)).toMatchObject({
      currentPeriod: '2026-Q4',
      left: 60,
    })
    expect(summary(JAN_1)).toMatchObject({
      currentPeriod: '2027-Q1',
      left: 100,
    })
  })

  test('a credit used on Dec 31 is booked to Q4 and a credit used on Jan 1 to Q1', () => {
    const at = (date: string) =>
      bookPurchase(catalog, wallet, {
        cardId: 'amex-platinum',
        merchant: 'Resy',
        amount: 30,
        date,
        channel: null,
      }).credit
    expect(at(DEC_31)).toMatchObject({
      period: '2026-Q4',
      before: 40,
      after: 70,
    })
    expect(at(JAN_1)).toMatchObject({ period: '2027-Q1', before: 0, after: 30 })
  })
})

describe('welcome bonus windows that cross the new year', () => {
  const wallet = WalletSchema.parse({
    cards: [
      {
        id: 'chase-sapphire-preferred',
        bonus: { opened: '2026-11-30', spent: 1000 },
      },
    ],
  })
  const held = wallet.cards[0]
  if (!held) throw new Error('unreachable')

  test('three months from Nov 30 ends Feb 28, 2027, and the days left count through Jan 1', () => {
    const dec = bonusStatus(catalog, wallet, held, DEC_31)
    const jan = bonusStatus(catalog, wallet, held, JAN_1)
    expect(dec?.deadline).toBe('2027-02-28')
    expect(dec?.daysLeft).toBe(59)
    expect(jan?.daysLeft).toBe(58)
    expect(jan?.state).toBe('open')
    if (!dec) throw new Error('unreachable')
    expect(countsTowardBonus(dec, DEC_31)).toBe(true)
    expect(countsTowardBonus(dec, JAN_1)).toBe(true)
    expect(countsTowardBonus(dec, '2027-03-01')).toBe(false)
  })

  test('pace moves smoothly from Dec 31 to Jan 1', () => {
    const status = bonusStatus(catalog, wallet, held, JAN_1)
    if (!status || status.spend === null) throw new Error('no bonus')
    const onPace = { ...status, spent: status.spend * (32 / 90) }
    expect(behindPace(onPace, DEC_31)).toBe(false)
    expect(behindPace(onPace, JAN_1)).toBe(false)
    const behind = { ...status, spent: 0 }
    expect(behindPace(behind, DEC_31)).toBe(true)
    expect(behindPace(behind, JAN_1)).toBe(true)
  })
})

describe('renewals around Jan 1 and Feb 29', () => {
  test('a Jan 5 anniversary shows from Dec 6 and stays until Jan 20', () => {
    const held = { id: 'amex-gold', anniversary: '01-05' } as const
    const h = WalletSchema.parse({ cards: [held] }).cards[0]
    if (!h) throw new Error('unreachable')
    expect(renewalDue(h, '2026-12-05')).toBeNull()
    expect(renewalDue(h, '2026-12-06')).toBe('2027-01-05')
    expect(renewalDue(h, DEC_31)).toBe('2027-01-05')
    expect(renewalDue(h, JAN_1)).toBe('2027-01-05')
    expect(renewalDue(h, '2027-01-20')).toBe('2027-01-05')
    expect(renewalDue(h, '2027-01-21')).toBeNull()
  })

  test('a Dec 31 anniversary is still due in mid-January', () => {
    const h = WalletSchema.parse({
      cards: [{ id: 'amex-gold', anniversary: '12-31' }],
    }).cards[0]
    if (!h) throw new Error('unreachable')
    expect(renewalDue(h, '2027-01-10')).toBe(DEC_31)
  })

  test('a Feb 29 anniversary falls on Feb 28 in 2027', () => {
    const h = WalletSchema.parse({
      cards: [{ id: 'amex-gold', opened: '2024-02-29' }],
    }).cards[0]
    if (!h) throw new Error('unreachable')
    expect(renewalDue(h, '2027-02-01')).toBe('2027-02-28')
    expect(renewalDue(h, '2027-03-01')).toBe('2027-02-28')
    expect(renewalDue(h, '2028-02-01')).toBe('2028-02-29')
  })

  test("a card opened in late 2026 isn't up for renewal at its first Jan 1", () => {
    const h = WalletSchema.parse({
      cards: [{ id: 'amex-gold', opened: '2026-01-15' }],
    }).cards[0]
    if (!h) throw new Error('unreachable')
    expect(renewalDue(h, DEC_31)).toBe('2027-01-15')
    const young = WalletSchema.parse({
      cards: [{ id: 'amex-gold', opened: '2026-11-15' }],
    }).cards[0]
    if (!young) throw new Error('unreachable')
    expect(renewalDue(young, '2027-11-01')).toBe('2027-11-15')
    expect(renewalDue(young, DEC_31)).toBeNull()
  })
})

describe('category picks across the new year', () => {
  const wallet = WalletSchema.parse({
    cards: [
      {
        id: 'usbank-cash-plus',
        chosen: {
          period: '2026-Q4',
          picks: {
            'five-percent': ['fast-food', 'ground-transportation'],
            'two-percent': ['grocery'],
          },
        },
      },
    ],
  })

  test("Q4's picks count through Dec 31 and are flagged as stale on Jan 1", () => {
    expect(rateOf(wallet, "McDonald's", DEC_31, 'usbank-cash-plus')).toBe(5)
    const jan = answer(wallet, "McDonald's", JAN_1).ranked.find(
      (r) => r.cardId === 'usbank-cash-plus',
    )
    expect(jan?.effectiveReturnPct).toBe(1)
    expect(jan?.warnings).toContain(
      "Your chosen categories are set for Q4 2026, not the current period, so chosen-category bonuses don't apply until you update them.",
    )
  })

  test('the to-do asks for picks on Jan 1, for this quarter, and before then only to choose them at U.S. Bank', () => {
    const picks = (date: string) =>
      checklistRows(catalog, wallet, date).filter((i) => i.kind === 'pick')
    expect(picks('2026-12-11')).toEqual([])
    expect(picks('2026-12-12').map((i) => i.row.button)).toEqual([null])
    expect(picks(DEC_31).map((i) => i.row.button)).toEqual([null])
    for (const day of [JAN_1, '2027-01-02']) {
      const [pick, ...more] = picks(day)
      expect(more).toEqual([])
      expect(pick?.text).toBe(
        "Pick U.S. Bank Cash+ Visa Signature Card's 5% and 2% categories for this quarter; until then they earn the everyday rate. If you haven't chosen them at U.S. Bank yet, choose them there now: they start three business days after you choose and aren't backdated.",
      )
      expect(pick?.row).toMatchObject({
        title: 'Pick 5% and 2% categories',
        when: 'this quarter',
        amount: null,
        button: 'Pick',
      })
      expect(pick?.due).toBe('2027-03-31')
    }
  })
})

describe('the iPhone engine across the new year', () => {
  const wallet = {
    cards: [
      { id: 'chase-freedom-flex', activated: ['q4-2026-grocery'] },
      { id: 'amex-platinum', enrolled: ['resy'] },
    ],
  }

  test("widgets get Dec 31's sheet and Q1's, which starts on Jan 1", () => {
    const { sheets } = widgets({ wallet, today: DEC_31 })
    expect(sheets.map((s) => [s.from, s.until, s.quarter])).toEqual([
      [DEC_31, DEC_31, 'Q4 2026'],
      [JAN_1, '2027-03-31', 'Q1 2027'],
    ])
    const dining = sheets.map(
      (s) => s.rows.find((r) => r.label === 'Dining')?.line,
    )
    expect(dining).toEqual([
      'Dining · Chase Freedom Flex 7%',
      'Dining · Chase Freedom Flex 3%',
    ])
  })

  test("widgets on Jan 1 show Q1's sheet and Q2's next", () => {
    const { sheets } = widgets({ wallet, today: JAN_1 })
    expect(sheets.map((s) => s.quarter)).toEqual(['Q1 2027', 'Q2 2027'])
  })

  test("reminders set in December reach Q1's activation and credits", () => {
    const found = reminders({ wallet, today: '2026-12-10' }).reminders
    const resy = found.filter((r) => r.title === 'Use Resy credit')
    expect(resy.map((r) => r.due)).toEqual([DEC_31, '2027-03-31'])
    expect(found.every((r) => r.remindOn >= '2026-12-10')).toBe(true)
    expect(found.every((r) => r.remindOn <= r.due)).toBe(true)
  })

  test("My wallet's sheet and to-do on Jan 1 are Q1's", () => {
    const home = walletHome({ wallet, today: JAN_1 }) as unknown as {
      sheet: { subtitle: string } | null
      todo: { title: string; when: string | null }[]
    }
    expect(home.sheet?.subtitle).toMatch(/^Q1 2027 · /)
    expect(home.todo.find((t) => t.title === 'Use Resy credit')?.when).toBe(
      'by Mar 31',
    )
  })
})

// On the iPhone 1.4 branch (build 49) only, until it merges: the Welcome
// bonus widget and the wallet-wide credit lookup.
type BonusWidgetFn = (request: { wallet?: unknown; today?: string }) => {
  days: { day: string; bonuses: { cardId: string; days: string | null }[] }[]
}
type WalletCreditsAtFn = (
  catalog: unknown,
  wallet: Wallet,
  merchant: unknown,
  date: string,
  country: string,
) => { cardId: string; state: { left: number | null; until: string | null } }[]
const bonusWidget = (entry as Record<string, unknown>).bonusWidget as
  BonusWidgetFn | undefined
const walletCreditsAt = (credits as Record<string, unknown>).walletCreditsAt as
  WalletCreditsAtFn | undefined

describe.runIf(bonusWidget !== undefined)(
  "the Welcome bonus widget's days across the new year",
  () => {
    test('days left count down through Jan 1 without a jump', () => {
      const wallet = {
        cards: [
          {
            id: 'chase-sapphire-preferred',
            bonus: { opened: '2026-11-30', spent: 1000 },
          },
        ],
      }
      const days = bonusWidget?.({ wallet, today: '2026-12-30' }).days ?? []
      const left = (day: string) =>
        days.find((d) => d.day === day)?.bonuses[0]?.days
      expect(left('2026-12-30')).toBe('60 days left')
      expect(left(DEC_31)).toBe('59 days left')
      expect(left(JAN_1)).toBe('58 days left')
    })
  },
)

describe.runIf(walletCreditsAt !== undefined)(
  'credits that pay here, across the new year',
  () => {
    test("a Q4 credit's money left on Dec 31 is Q1's whole credit on Jan 1", async () => {
      const { resolveMerchant } = await import('../src/merchants/resolve.ts')
      const wallet = WalletSchema.parse({
        cards: [
          {
            id: 'amex-platinum',
            enrolled: ['resy'],
            credit_usage: { resy: { period: '2026-Q4', used: 40 } },
          },
        ],
      })
      const resy = resolveMerchant(catalog, 'Resy', null)
      const at = (date: string) =>
        walletCreditsAt?.(catalog, wallet, resy, date, 'US').map((c) => [
          c.cardId,
          c.state.left,
          c.state.until,
        ])
      expect(at(DEC_31)).toEqual([['amex-platinum', 60, DEC_31]])
      expect(at(JAN_1)).toEqual([['amex-platinum', 100, '2027-03-31']])
    })
  },
)

type NoticeFn = (request: {
  log?: unknown
  today: string
  kind: 'nudge' | 'change' | 'offer' | 'question' | 'note'
  id?: string
}) => { send: 'now' | 'wait' | 'drop'; on: string | null; log: unknown }
const notice = (entry as Record<string, unknown>).notice as NoticeFn | undefined

describe.runIf(notice !== undefined)(
  'the daily notification limit across the new year',
  () => {
    test("Dec 31's four notices don't count on Jan 1, and a wait on Dec 31 lands on Jan 1", () => {
      const full = { day: DEC_31, sent: 4, booked: [] }
      expect(
        notice?.({ log: full, today: DEC_31, kind: 'change', id: 'c1' }),
      ).toMatchObject({ send: 'wait', on: JAN_1 })
      expect(
        notice?.({ log: full, today: DEC_31, kind: 'nudge', id: 'n1' }),
      ).toMatchObject({ send: 'drop' })
      expect(
        notice?.({ log: full, today: JAN_1, kind: 'nudge', id: 'n1' }),
      ).toMatchObject({ send: 'now' })
    })
  },
)

describe('a purchase recorded late, dated in the quarter before', () => {
  const flex = WalletSchema.parse({
    cards: [
      {
        id: 'chase-freedom-flex',
        activated: ['q4-2026-grocery', 'q1-2027-grocery'],
      },
    ],
  })

  test('recording a Dec 31 purchase on Jan 2 keeps the Q1 cap spending already recorded', () => {
    let wallet = bookPurchase(catalog, flex, {
      cardId: 'chase-freedom-flex',
      merchant: 'Kroger',
      amount: 1450,
      date: '2027-01-02',
      channel: null,
    }).wallet
    wallet = bookPurchase(catalog, wallet, {
      cardId: 'chase-freedom-flex',
      merchant: 'Kroger',
      amount: 50,
      date: '2026-12-31',
      channel: null,
    }).wallet
    expect(wallet.cards[0]?.cap_usage['five-percent-quarterly']).toEqual({
      period: '2027-Q1',
      spent: 1450,
    })
  })

  test('recording a Dec 31 Resy charge on Jan 2 keeps the Q1 Resy credit already used', () => {
    const platinum = WalletSchema.parse({
      cards: [{ id: 'amex-platinum', enrolled: ['resy'] }],
    })
    let wallet = bookPurchase(catalog, platinum, {
      cardId: 'amex-platinum',
      merchant: 'Resy',
      amount: 100,
      date: '2027-01-02',
      channel: null,
    }).wallet
    wallet = bookPurchase(catalog, wallet, {
      cardId: 'amex-platinum',
      merchant: 'Resy',
      amount: 30,
      date: '2026-12-31',
      channel: null,
    }).wallet
    expect(wallet.cards[0]?.credit_usage?.resy).toEqual({
      period: '2027-Q1',
      used: 100,
    })
  })
})

describe("next quarter's category picks, made when the to-do asks", () => {
  const wallet = WalletSchema.parse({
    cards: [
      {
        id: 'usbank-cash-plus',
        chosen: {
          period: '2026-Q4',
          picks: {
            'five-percent': ['fast-food', 'ground-transportation'],
            'two-percent': ['grocery'],
          },
        },
      },
    ],
  })

  test("on Dec 20 the to-do says to choose next quarter's picks at U.S. Bank by its last day, with no button, and picks saved then are Q4's", () => {
    const asks = (date: string) =>
      checklistRows(catalog, wallet, date).filter((i) => i.kind === 'pick')
    expect(asks('2026-12-11')).toEqual([])
    const [ask, ...more] = asks('2026-12-20')
    expect(more).toEqual([])
    expect(ask?.text).toBe(
      "Choose U.S. Bank Cash+ Visa Signature Card's categories for next quarter at U.S. Bank by Dec 26, 2026, its last day to choose them. Then pick them here on Jan 1, 2027.",
    )
    expect(ask?.row).toMatchObject({
      title: "Choose next quarter's categories at U.S. Bank",
      when: 'by Dec 26',
      amount: null,
      button: null,
    })
    expect(ask?.due).toBe('2026-12-26')
    expect(asks('2027-01-01')[0]?.row.when).toBe('this quarter')
    const change = updateInWallet(
      catalog,
      wallet,
      {
        id: 'usbank-cash-plus',
        picks: { 'five-percent': ['home-utilities', 'cell-phone'] },
      },
      '2026-12-20',
    )
    if (!change.ok) throw new Error('refused')
    const next = change.wallet
    expect(next.cards[0]?.chosen?.period).toBe('2026-Q4')
    expect(rateOf(next, 'Verizon', '2026-12-20', 'usbank-cash-plus')).toBe(5)
  })

  test("the iPhone's row for it doesn't open Settings at the picks", () => {
    const picked = {
      cards: [
        {
          id: 'usbank-cash-plus',
          chosen: {
            period: '2026-Q4',
            picks: {
              'five-percent': ['fast-food', 'ground-transportation'],
              'two-percent': ['grocery-stores'],
            },
          },
        },
      ],
    }
    const home = walletHome({
      wallet: picked,
      today: '2026-12-20',
    }) as unknown as {
      todo: { title: string; button: string | null; focus: string | null }[]
    }
    const row = home.todo.find(
      (t) => t.title === "Choose next quarter's categories at U.S. Bank",
    )
    expect(row).toMatchObject({ button: null, focus: null })
  })

  test("after U.S. Bank's last day the row says picks made now start three business days later and aren't backdated", () => {
    const [late, ...more] = checklistRows(catalog, wallet, '2026-12-27').filter(
      (i) => i.kind === 'pick',
    )
    expect(more).toEqual([])
    expect(late?.text).toBe(
      "U.S. Bank's last day to choose U.S. Bank Cash+ Visa Signature Card's categories for next quarter was Dec 26, 2026. If you haven't chosen them, choose them there now: they start three business days after you choose and aren't backdated. Then pick them here on Jan 1, 2027.",
    )
    expect(late?.row).toMatchObject({
      title: "Choose next quarter's categories at U.S. Bank",
      when: 'now',
      amount: 'starts 3 business days after choosing',
      button: null,
    })
    expect(late?.due).toBe(DEC_31)
  })

  test("without this quarter's picks saved, next quarter's row shows beside this quarter's", () => {
    const none = WalletSchema.parse({ cards: [{ id: 'usbank-cash-plus' }] })
    const rows = (date: string) =>
      checklistRows(catalog, none, date)
        .filter((i) => i.kind === 'pick')
        .map((i) => [i.row.title, i.row.when])
    expect(rows('2026-12-11')).toEqual([
      ['Pick 5% and 2% categories', 'this quarter'],
    ])
    expect(rows('2026-12-20')).toEqual([
      ["Choose next quarter's categories at U.S. Bank", 'by Dec 26'],
      ['Pick 5% and 2% categories', 'this quarter'],
    ])
    expect(rows('2026-12-27')).toEqual([
      ['Pick 5% and 2% categories', 'this quarter'],
      ["Choose next quarter's categories at U.S. Bank", 'now'],
    ])
    expect(rows('2027-01-15')).toEqual([
      ['Pick 5% and 2% categories', 'this quarter'],
    ])
    expect(rows('2027-03-12')).toEqual([
      ["Choose next quarter's categories at U.S. Bank", 'by Mar 26'],
      ['Pick 5% and 2% categories', 'this quarter'],
    ])
  })

  test("the pass gives U.S. Bank's last day, then says now, and this quarter's picks with no date, since late picks aren't backdated", () => {
    const front = (cards: PassWallet['cards'], date: string) => {
      const { pass } = passContents(
        catalog,
        { memberships: [], cards },
        date,
        { passTypeIdentifier: 'pass.test', teamIdentifier: 'TEAM' },
        'serial-cash-plus',
      )
      const card = pass.storeCard as { secondaryFields: { value: string }[] }
      return card.secondaryFields[0]?.value
    }
    const q4 = [
      {
        id: 'usbank-cash-plus',
        chosen: {
          period: '2026-Q4',
          picks: {
            'five-percent': ['fast-food', 'cell-phone'],
            'two-percent': ['grocery-stores'],
          },
        },
      },
    ]
    expect(front(q4, '2026-12-20')).toBe('Pick Cash+ categories by Dec 26')
    expect(front(q4, '2026-12-27')).toBe('Pick Cash+ categories now')
    expect(front(q4, '2027-01-02')).toBe('Pick Cash+ categories')
    expect(front([{ id: 'usbank-cash-plus' }], '2026-12-11')).toBe(
      'Pick Cash+ categories',
    )
    expect(front([{ id: 'amex-business-gold' }], '2026-12-11')).toBe(
      'Pick Amex Business Gold categories by Dec 31',
    )
  })

  test('a card the issuer picks for itself gets no row before the period starts', () => {
    const automatic = WalletSchema.parse({
      cards: [
        {
          id: 'citi-custom-cash',
          chosen: {
            period: '2026-12',
            picks: { 'top-category': ['restaurants'] },
          },
        },
      ],
    })
    expect(
      checklistRows(catalog, automatic, '2026-12-20').filter(
        (i) => i.kind === 'pick',
      ),
    ).toEqual([])
  })
})

describe('to-do wording at the turn of the year', () => {
  test('a used-up cap says it resets on Jan 1, the day it does', () => {
    const wallet = WalletSchema.parse({
      cards: [
        {
          id: 'amex-blue-cash-preferred',
          cap_usage: { 'us-supermarkets': { period: '2026', spent: 6000 } },
        },
      ],
    })
    const [cap] = checklistRows(catalog, wallet, '2026-12-20').filter(
      (i) => i.kind === 'cap',
    )
    expect(cap?.row.when).toBe('resets Jan 1, 2027')
  })

  test("Freedom Flex's activation row still names Q1 2027 once activation opens on Dec 15", () => {
    const wallet = WalletSchema.parse({
      cards: [{ id: 'chase-freedom-flex', activated: ['q4-2026-grocery'] }],
    })
    const [row] = checklistRows(catalog, wallet, '2026-12-15').filter(
      (i) => i.kind === 'activate',
    )
    expect(row?.row.title).toMatch(/Q1 2027/)
  })
})

test('a used-up quarterly cap names its quarter in words', () => {
  const wallet = WalletSchema.parse({
    cards: [
      {
        id: 'chase-freedom-flex',
        activated: ['q4-2026-grocery'],
        cap_usage: {
          'five-percent-quarterly': { period: '2026-Q4', spent: 1500 },
        },
      },
      { id: 'citi-double-cash' },
    ],
  })
  const text = JSON.stringify(answer(wallet, 'Kroger', DEC_15))
  expect(text).toContain('is used up for Q4 2026')
  expect(text).not.toContain('2026-Q4')
})

describe("Discover's 5%, which counts only from the day it's activated", () => {
  const discover = (activated: string[]) =>
    WalletSchema.parse({ cards: [{ id: 'discover-it-cash-back', activated }] })
  const activations = (wallet: Wallet, date: string) =>
    checklistRows(catalog, wallet, date).filter((i) => i.kind === 'activate')

  test('before the quarter, the to-do says to activate before it starts, since 5% counts only from then', () => {
    const [q1, ...more] = activations(
      discover(['q4-2026-restaurants']),
      '2026-12-20',
    )
    expect(more).toEqual([])
    expect(q1?.text).toBe(
      "Activate Discover it Cash Back Credit Card's bonus at grocery stores, bakeries, home improvement, furniture stores and department stores before it starts Jan 1, 2027: the 5% counts only from the day you activate (activation is open through Mar 31, 2027).",
    )
    expect(q1?.row).toMatchObject({
      title: 'Activate Q1 2027 bonus: grocery stores, bakeries and 3 more',
      when: 'before Jan 1, 2027',
      amount: '5% from the day you activate',
      button: 'Activate',
    })
  })

  test('in the quarter, it says now', () => {
    const [q1] = activations(discover([]), '2027-01-15')
    expect(q1?.text).toBe(
      "Activate Discover it Cash Back Credit Card's bonus at grocery stores, bakeries, home improvement, furniture stores and department stores now: the 5% counts only from the day you activate (activation is open through Mar 31, 2027).",
    )
    expect(q1?.row.when).toBe('now')
    expect(q1?.due).toBe('2027-03-31')
  })

  test("Freedom Flex, whose activation by Chase's deadline counts the whole quarter, keeps its deadline", () => {
    const flex = WalletSchema.parse({ cards: [{ id: 'chase-freedom-flex' }] })
    const [q1] = activations(flex, '2026-12-20').filter((i) =>
      i.row.title.startsWith('Activate Q1 2027'),
    )
    expect(q1?.text).toMatch(/ by Mar 14, 2027 \(it starts Jan 1, 2027\)\.$/)
    expect(q1?.row.when).toBe('by Mar 14, 2027')
    expect(q1?.row.amount).toBeNull()
  })

  const activateLine = (wallet: Wallet, merchant: string, date: string) =>
    answer(wallet, merchant, date)
      .ranked.find((r) => r.cardId === wallet.cards[0]?.id)
      ?.warnings.filter((w) => w.startsWith('Activate'))

  test('the wallet and the purchase answer say the 5% counts from the day you activate, not activate by Mar 31', () => {
    const summary = walletSummary(catalog, discover([]), '2027-01-05')
    expect(summary.cards[0]?.toActivate).toEqual([
      'grocery stores, bakeries, home improvement, furniture stores and department stores (Jan 1, 2027 to Mar 31, 2027, the 5% counts only from the day you activate)',
    ])
    expect(formatWalletSummary(summary)).toContain(
      '  Not activated yet: grocery stores, bakeries, home improvement, furniture stores and department stores (Jan 1, 2027 to Mar 31, 2027, the 5% counts only from the day you activate). Activating once with Discover covers each group.',
    )
    expect(activateLine(discover([]), 'Kroger', '2027-01-05')).toEqual([
      "Activate this bonus with Discover (it's free) now to earn 5% cash back here through Mar 31, 2027: the 5% counts only from the day you activate.",
    ])
  })

  test("a first-year holder's lines say the doubled rate the purchase answer gives", () => {
    const firstYear = WalletSchema.parse({
      cards: [{ id: 'discover-it-cash-back', opened: '2026-10-01' }],
    })
    const [q1] = activations(firstYear, '2027-01-05')
    expect(q1?.text).toBe(
      "Activate Discover it Cash Back Credit Card's bonus at grocery stores, bakeries, home improvement, furniture stores and department stores now: the 10% counts only from the day you activate (activation is open through Mar 31, 2027).",
    )
    expect(q1?.row.amount).toBe('10% from the day you activate')
    expect(
      walletSummary(catalog, firstYear, '2027-01-05').cards[0]?.toActivate,
    ).toEqual([
      'grocery stores, bakeries, home improvement, furniture stores and department stores (Jan 1, 2027 to Mar 31, 2027, the 10% counts only from the day you activate)',
    ])
    expect(activateLine(firstYear, 'Kroger', '2027-01-05')).toEqual([
      "Activate this bonus with Discover (it's free) now to earn 10% cash back here through Mar 31, 2027: the 10% counts only from the day you activate.",
    ])
    const ending = WalletSchema.parse({
      cards: [
        {
          id: 'discover-it-cash-back',
          opened: '2026-01-01',
          activated: ['q4-2026-restaurants'],
        },
      ],
    })
    expect(activations(ending, '2026-12-20')[0]?.row.amount).toBe(
      '5% from the day you activate',
    )
  })

  describe('the to-do and wallet say the first-year rate only when it lasts the whole quarter', () => {
    const holder = (opened: string | null) =>
      WalletSchema.parse({
        cards: [
          {
            id: 'discover-it-cash-back',
            activated: ['q4-2026-restaurants'],
            ...(opened === null ? {} : { opened }),
          },
        ],
      })
    const lines = (opened: string | null, date: string) => {
      const wallet = holder(opened)
      return [
        activations(wallet, date)[0]?.row.amount,
        walletSummary(catalog, wallet, date).cards[0]?.toActivate[0]?.match(
          /the \d+% counts only from the day you activate/,
        )?.[0],
        activateLine(wallet, 'Kroger', date)?.[0]?.match(
          /the \d+% counts only from the day you activate/,
        )?.[0],
      ]
    }
    const fromDay = (rate: string) =>
      `the ${rate} counts only from the day you activate`

    test.each([
      ['2026-01-10', '2026-12-20', '5%', undefined],
      ['2026-01-10', '2027-01-05', '5%', '10%'],
      ['2026-01-10', '2027-01-15', '5%', '5%'],
      ['2026-06-01', '2026-12-20', '10%', undefined],
      ['2026-06-01', '2027-01-05', '10%', '10%'],
      ['2026-06-01', '2027-01-15', '10%', '10%'],
      [null, '2026-12-20', '5%', undefined],
      [null, '2027-01-05', '5%', '5%'],
      [null, '2027-01-15', '5%', '5%'],
      ['2025-06-01', '2026-12-20', '5%', undefined],
      ['2025-06-01', '2027-01-05', '5%', '5%'],
      ['2025-06-01', '2027-01-15', '5%', '5%'],
    ])(
      'opened %s, on %s: %s for the quarter, the purchase answer %s',
      (opened, date, quarter, purchase) => {
        expect(lines(opened, date)).toEqual([
          `${quarter} from the day you activate`,
          fromDay(quarter),
          purchase === undefined ? undefined : fromDay(purchase),
        ])
      },
    )

    test('Q4 2026, which ends before the first year does, keeps the doubled rate', () => {
      const wallet = WalletSchema.parse({
        cards: [{ id: 'discover-it-cash-back', opened: '2026-01-10' }],
      })
      const [q4] = activations(wallet, '2026-12-20')
      expect(q4?.row.title).toContain('restaurants')
      expect(q4?.row.amount).toBe('10% from the day you activate')
    })
  })

  test('Freedom Flex keeps activate by Mar 14 in the wallet and the purchase answer', () => {
    const flex = WalletSchema.parse({
      cards: [{ id: 'chase-freedom-flex', activated: [] }],
    })
    expect(
      walletSummary(catalog, flex, '2027-01-05').cards[0]?.toActivate,
    ).toEqual([
      'grocery stores and select streaming services (Jan 1, 2027 to Mar 31, 2027, activate by Mar 14, 2027)',
    ])
    expect(activateLine(flex, 'Kroger', '2027-01-05')).toEqual([
      "Activate this bonus with Chase (it's free) by Mar 14, 2027 to earn 5% cash back here through Mar 31, 2027.",
    ])
    expect(activateLine(flex, 'Kroger', '2026-12-20')).toEqual([
      "Activate its next bonus here with Chase (it's free) by Mar 14, 2027 to earn 5% cash back from Jan 1, 2027 through Mar 31, 2027.",
    ])
  })

  test('the pass says now, or before the day it starts', () => {
    const front = (activated: string[], date: string) => {
      const { pass } = passContents(
        catalog,
        {
          memberships: [],
          cards: [{ id: 'discover-it-cash-back', activated }],
        },
        date,
        { passTypeIdentifier: 'pass.test', teamIdentifier: 'TEAM' },
        'serial-discover',
      )
      const card = pass.storeCard as { secondaryFields: { value: string }[] }
      return card.secondaryFields[0]?.value
    }
    expect(front([], '2026-12-20')).toBe('Activate Discover it Cash Back now')
    expect(front(['q4-2026-restaurants'], '2026-12-20')).toBe(
      'Activate Discover it Cash Back before Jan 1',
    )
    expect(front([], '2027-01-15')).toBe('Activate Discover it Cash Back now')
  })
})

describe("Bilt Obsidian's 3X pick, kept until it's changed in January", () => {
  const grocery = WalletSchema.parse({
    cards: [
      {
        id: 'bilt-obsidian',
        chosen: { period: '2026', picks: { 'three-x-category': ['grocery'] } },
      },
    ],
  })
  const none = WalletSchema.parse({ cards: [{ id: 'bilt-obsidian' }] })
  const picks = (wallet: Wallet, date: string) =>
    checklistRows(catalog, wallet, date).filter((i) => i.kind === 'pick')

  test("a grocery pick saved in 2026 still earns 3X at the supermarket in 2027, and dining doesn't", () => {
    expect(rateOf(grocery, 'Kroger', '2027-01-02', 'bilt-obsidian')).toBe(3)
    expect(rateOf(grocery, 'Chipotle', '2027-01-02', 'bilt-obsidian')).toBe(1)
    expect(
      answer(grocery, 'Kroger', '2027-01-02').ranked.find(
        (r) => r.cardId === 'bilt-obsidian',
      )?.warnings ?? [],
    ).not.toContainEqual(expect.stringMatching(/not the current period/))
  })

  test('in January only, one row with nothing to tap says January is the only month to change it', () => {
    expect(picks(grocery, '2026-12-20')).toEqual([])
    expect(picks(grocery, '2027-02-01')).toEqual([])
    const [jan, ...more] = picks(grocery, '2027-01-15')
    expect(more).toEqual([])
    expect(jan?.text).toBe(
      "January is the only month Bilt Obsidian Card's 3x category can be changed. It's supermarkets here, kept until you change it; if you change it, change it here too.",
    )
    expect(jan?.row).toMatchObject({
      title: '3x category changes only in January',
      when: null,
      amount: 'now supermarkets',
      button: null,
    })
    expect(jan?.due).toBeNull()
  })

  test('with no pick saved, the assumed pick row says it in January instead of a second row', () => {
    const [dec] = picks(none, '2026-12-20')
    expect(dec?.text).not.toMatch(/January/)
    const [jan, ...more] = picks(none, '2027-01-02')
    expect(more).toEqual([])
    expect(jan?.text).toMatch(
      /; set it if you picked something else\. January is the only month it can be changed\.$/,
    )
  })

  test("the pass's front line leaves the January row off and the iPhone row opens nothing", () => {
    const { pass } = passContents(
      catalog,
      {
        memberships: [],
        cards: [
          {
            id: 'bilt-obsidian',
            chosen: {
              period: '2026',
              picks: { 'three-x-category': ['grocery'] },
            },
          },
        ],
      },
      '2027-01-15',
      { passTypeIdentifier: 'pass.test', teamIdentifier: 'TEAM' },
      'serial-bilt',
    )
    const card = pass.storeCard as {
      secondaryFields: { label: string; value: string }[]
    }
    expect(card.secondaryFields).toEqual([
      expect.objectContaining({
        label: 'To do',
        value: "Activate Bilt Obsidian's bonus",
      }),
    ])
    const home = walletHome({
      wallet: {
        cards: [
          {
            id: 'bilt-obsidian',
            chosen: {
              period: '2026',
              picks: { 'three-x-category': ['grocery'] },
            },
          },
        ],
      },
      today: '2027-01-15',
    }) as unknown as {
      todo: { title: string; button: string | null; focus: string | null }[]
    }
    expect(
      home.todo.find((t) => t.title === '3x category changes only in January'),
    ).toMatchObject({ button: null, focus: null })
  })
})
