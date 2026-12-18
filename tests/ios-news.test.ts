import { beforeAll, describe, expect, test } from 'vitest'
import {
  notice,
  noticeMornings,
  noticesOn,
  NOTICES_A_DAY,
  walletSettings,
  type NoticeLog,
} from '../ios/engine/entry.ts'
import {
  newsEntries,
  newsMornings,
  type NewsState,
} from '../ios/engine/news.ts'
import type { NewsEntry } from '../src/schema/app-news.ts'
import { kinds, sweep, useData } from './ios-app-text-helpers.ts'
import { scan, type Finding } from './no-minus-helpers.ts'

beforeAll(useData)

const TODAY = '2026-12-20'
const EARLY = 7
const LATE = 14

const entry = (over: Partial<NewsEntry> & { id: string }): NewsEntry => ({
  title: 'A new card',
  body: 'Something worth a look.',
  starts: TODAY,
  ends: '2026-12-31',
  ...over,
})

type Run = {
  news?: unknown
  state?: NewsState | undefined
  log?: NoticeLog | undefined
  today?: string
  hour?: number
  cards?: string[]
  on?: boolean
}
const run = (r: Run) =>
  newsMornings({
    on: true,
    today: TODAY,
    hour: EARLY,
    ...r,
  })

const days = (r: ReturnType<typeof run>) => r.mornings.map((m) => m.on)

describe('announcement mornings', () => {
  test('a current entry is set for 9 am on its first open morning, with its target', () => {
    const news = [
      entry({ id: '2026-12-18-card', card: 'amex-gold' }),
      entry({ id: '2026-12-18-path', path: '/abroad', starts: '2026-12-22' }),
    ]
    const r = run({ news })
    expect(r.mornings).toEqual([
      {
        id: 'news.2026-12-18-card',
        on: TODAY,
        title: 'A new card',
        body: 'Something worth a look.',
        card: 'amex-gold',
        url: 'https://earnrate.dev/cards/amex-gold',
      },
      {
        id: 'news.2026-12-18-path',
        on: '2026-12-22',
        title: 'A new card',
        body: 'Something worth a look.',
        card: null,
        url: 'https://earnrate.dev/abroad',
      },
    ])
    expect(r.log.booked).toEqual([
      { id: 'news.2026-12-18-card', day: TODAY },
      { id: 'news.2026-12-18-path', day: '2026-12-22' },
    ])
  })

  test('it never posts at the moment of a refresh: after 9, today is closed', () => {
    const r = run({ news: [entry({ id: '2026-12-18-a' })], hour: 9 })
    expect(days(r)).toEqual(['2026-12-21'])
    expect(
      days(run({ news: [entry({ id: '2026-12-18-a' })], hour: LATE })),
    ).toEqual(['2026-12-21'])
  })

  test('one announcement per 9 am', () => {
    const news = [
      entry({ id: '2026-12-18-a' }),
      entry({ id: '2026-12-18-b' }),
      entry({ id: '2026-12-18-c', ends: TODAY }),
    ]
    const r = run({ news })
    expect(r.mornings.map((m) => [m.id, m.on])).toEqual([
      ['news.2026-12-18-c', TODAY],
      ['news.2026-12-18-a', '2026-12-21'],
      ['news.2026-12-18-b', '2026-12-22'],
    ])
  })

  test('never booked twice', () => {
    const news = [entry({ id: '2026-12-18-a', starts: '2026-12-21' })]
    const first = run({ news })
    expect(days(first)).toEqual(['2026-12-21'])
    // Planned again the same day: the same morning, held once.
    const again = run({ news, state: first.state, log: first.log })
    expect(again.mornings).toEqual(first.mornings)
    expect(
      again.log.booked.filter((b) => b.id === 'news.2026-12-18-a'),
    ).toHaveLength(1)
    // On its morning before 9 it's still set for today.
    const morning = run({
      news,
      state: again.state,
      log: again.log,
      today: '2026-12-21',
    })
    expect(days(morning)).toEqual(['2026-12-21'])
    // After 9 it has arrived: it stays counted today and is never set again.
    const after = run({
      news,
      state: morning.state,
      log: morning.log,
      today: '2026-12-21',
      hour: LATE,
    })
    expect(after.mornings).toEqual([])
    expect(after.state.sent).toEqual([
      { id: '2026-12-18-a', ends: '2026-12-31' },
    ])
    expect(noticesOn(after.log, '2026-12-21')).toBe(1)
    let { state, log } = after
    for (const today of ['2026-12-22', '2026-12-25', '2026-12-31']) {
      const later = run({ news, state, log, today })
      expect(later.mornings).toEqual([])
      ;({ state, log } = later)
    }
    // A year past its ends, the record of it is let go.
    expect(run({ news, state, log, today: '2027-12-31' }).state.sent).toEqual([
      { id: '2026-12-18-a', ends: '2026-12-31' },
    ])
    expect(run({ news, state, log, today: '2028-01-01' }).state).toEqual({
      booked: [],
      sent: [],
    })
  })

  test('never sent twice when its ends moves later, or it is listed again', () => {
    const x = entry({
      id: '2026-12-14-x',
      starts: '2026-12-14',
      ends: '2026-12-15',
    })
    const booked = run({ news: [x], today: '2026-12-14' })
    expect(days(booked)).toEqual(['2026-12-14'])
    const arrived = run({
      news: [x],
      state: booked.state,
      log: booked.log,
      today: '2026-12-14',
      hour: 9,
    })
    const moved = { ...x, ends: '2026-12-25' }
    const later = run({
      news: [moved],
      state: arrived.state,
      log: arrived.log,
      today: '2026-12-16',
    })
    expect(later.mornings).toEqual([])
    expect(later.state.sent).toEqual([{ id: x.id, ends: '2026-12-25' }])
    const gone = run({ news: [], state: later.state, today: '2027-02-01' })
    expect(gone.state.sent).toEqual(later.state.sent)
    const back = run({
      news: [{ ...x, starts: '2027-06-01', ends: '2027-06-20' }],
      state: gone.state,
      today: '2027-06-01',
    })
    expect(back.mornings).toEqual([])
    expect(back.state.sent).toEqual([{ id: x.id, ends: '2027-06-20' }])
  })

  test('a duplicate id is booked once, as its first entry', () => {
    const news = [
      entry({ id: '2026-12-18-a', title: 'First' }),
      entry({ id: '2026-12-18-a', title: 'Second' }),
    ]
    expect(newsEntries(news).map((e) => e.title)).toEqual(['First'])
    const r = run({ news })
    expect(r.mornings.map((m) => [m.title, m.on])).toEqual([['First', TODAY]])
    expect(r.log.booked).toHaveLength(1)
  })

  test('a morning that passed without the app planning again counts as arrived', () => {
    const news = [entry({ id: '2026-12-18-a' })]
    const first = run({ news })
    const days2 = run({ news, state: first.state, today: '2026-12-23' })
    expect(days2.mornings).toEqual([])
    expect(days2.state.sent.map((s) => s.id)).toEqual(['2026-12-18-a'])
  })

  test('never after ends, even when the list still carries it', () => {
    const news = [
      entry({ id: '2026-11-01-old', starts: '2026-11-01', ends: '2026-11-30' }),
      entry({ id: '2026-12-01-last', starts: '2026-12-01', ends: TODAY }),
    ]
    expect(days(run({ news }))).toEqual([TODAY])
    expect(run({ news, hour: LATE }).mornings).toEqual([])
    expect(run({ news, today: '2026-12-21' }).mornings).toEqual([])
  })

  test('a fresh install gets current entries only', () => {
    const news = [
      entry({
        id: '2026-10-01-gone',
        starts: '2026-10-01',
        ends: '2026-10-20',
      }),
      entry({ id: '2026-11-25-now', starts: '2026-11-25', ends: '2026-12-24' }),
      entry({
        id: '2026-12-18-soon',
        starts: '2027-01-05',
        ends: '2027-01-20',
      }),
    ]
    const r = newsMornings({ news, today: TODAY, hour: LATE, on: true })
    expect(r.mornings.map((m) => [m.id, m.on])).toEqual([
      ['news.2026-11-25-now', '2026-12-21'],
      ['news.2026-12-18-soon', '2027-01-05'],
    ])
    expect(r.state.sent).toEqual([])
  })

  test('off by default; turning it off takes back what was set', () => {
    const news = [entry({ id: '2026-12-18-a', starts: '2026-12-22' })]
    expect(newsMornings({ news, today: TODAY, hour: EARLY }).mornings).toEqual(
      [],
    )
    const on = run({ news })
    const off = run({ news, state: on.state, log: on.log, on: false })
    expect(off.mornings).toEqual([])
    expect(off.log.booked).toEqual([])
    expect(off.state).toEqual({ booked: [], sent: [] })
  })

  test('gives way to a reminder morning when planned again', () => {
    const news = [entry({ id: '2026-12-18-a', starts: '2026-12-22' })]
    const first = run({ news })
    expect(days(first)).toEqual(['2026-12-22'])
    const reminded = noticeMornings({
      log: first.log,
      today: TODAY,
      mornings: [
        { id: 'reminder.day-2026-12-22', day: '2026-12-22' },
        { id: 'reminder.day-2026-12-23', day: '2026-12-23' },
      ],
    }).log
    const again = run({ news, state: first.state, log: reminded })
    expect(days(again)).toEqual(['2026-12-24'])
    expect(again.log.booked.map((b) => [b.id, b.day])).toEqual([
      ['reminder.day-2026-12-22', '2026-12-22'],
      ['reminder.day-2026-12-23', '2026-12-23'],
      ['news.2026-12-18-a', '2026-12-24'],
    ])
  })

  test('one with no free morning before its ends is dropped', () => {
    const news = [entry({ id: '2026-12-18-a', ends: '2026-12-22' })]
    const log = noticeMornings({
      today: TODAY,
      mornings: ['2026-12-20', '2026-12-21', '2026-12-22'].map((day) => ({
        id: `reminder.day-${day}`,
        day,
      })),
    }).log
    const r = run({ news, log })
    expect(r.mornings).toEqual([])
    expect(r.log).toEqual(log)
  })

  test(`it counts toward ${String(NOTICES_A_DAY)} a day, and waits for room`, () => {
    const news = [entry({ id: '2026-12-18-a' })]
    // Four posted already this morning, and three waiting for tomorrow.
    let log: NoticeLog | undefined
    for (let i = 0; i < NOTICES_A_DAY; i++)
      log = notice({ log, today: TODAY, kind: 'nudge' }).log
    for (const id of ['a', 'b', 'c'])
      log = notice({ log, today: TODAY, kind: 'offer', id: `offer.${id}` }).log
    expect(noticesOn(log as NoticeLog, '2026-12-21')).toBe(3)
    const r = run({ news, log })
    expect(days(r)).toEqual(['2026-12-21'])
    expect(noticesOn(r.log, '2026-12-21')).toBe(NOTICES_A_DAY)
    // A full morning: three waiting and a reminder.
    const full = noticeMornings({
      log,
      today: TODAY,
      mornings: [{ id: 'reminder.day-2026-12-21', day: '2026-12-21' }],
    }).log
    expect(days(run({ news, log: full }))).toEqual(['2026-12-22'])
    // The news booked tomorrow takes its place in the waiting count too.
    const waits = notice({
      log: r.log,
      today: TODAY,
      kind: 'change',
      id: 'changes.x',
    })
    expect(waits.on).toBe('2026-12-22')
    for (const b of waits.log.booked)
      expect(noticesOn(waits.log, b.day)).toBeLessThanOrEqual(NOTICES_A_DAY)
  })

  test('for: holds any of its cards, lacks all of its cards', () => {
    const news = [
      entry({
        id: '2026-12-18-holds',
        for: { holds: ['amex-gold', 'amex-platinum'] },
      }),
      entry({
        id: '2026-12-18-lacks',
        for: { lacks: ['chase-sapphire-preferred'] },
      }),
      entry({
        id: '2026-12-18-both',
        for: { holds: ['amex-gold'], lacks: ['amex-platinum'] },
      }),
    ]
    const ids = (cards: string[]) =>
      run({ news, cards })
        .mornings.map((m) => m.id.slice(16))
        .sort()
    expect(ids([])).toEqual(['lacks'])
    expect(ids(['amex-platinum'])).toEqual(['holds', 'lacks'])
    expect(ids(['amex-gold'])).toEqual(['both', 'holds', 'lacks'])
    expect(ids(['amex-gold', 'chase-sapphire-preferred'])).toEqual([
      'both',
      'holds',
    ])
    expect(run({ news }).mornings.map((m) => m.id)).toEqual([
      'news.2026-12-18-lacks',
    ])
  })

  test("an entry that doesn't parse is dropped, and the others still work", () => {
    const good = entry({ id: '2026-12-18-good' })
    const news = [
      { ...entry({ id: '2026-12-18-extra' }), extra: true },
      { ...entry({ id: '2026-12-18-noday' }), ends: 'soon' },
      { id: 'not-an-id', title: 'x', body: 'y', starts: TODAY, ends: TODAY },
      entry({ id: '2026-12-18-backwards', starts: '2026-12-25', ends: TODAY }),
      { ...entry({ id: '2026-12-18-away' }), path: 'https://example.com' },
      entry({ id: '2026-12-18-both', card: 'amex-gold', path: '/abroad' }),
      'text',
      null,
      good,
    ]
    expect(newsEntries(news)).toEqual([good])
    expect(run({ news }).mornings.map((m) => m.id)).toEqual([
      'news.2026-12-18-good',
    ])
    for (const junk of [undefined, null, {}, 'news', 3])
      expect(run({ news: junk }).mornings).toEqual([])
  })

  test('a broken record or log is read as empty', () => {
    const news = [entry({ id: '2026-12-18-a' })]
    for (const state of [null, 'x', { booked: 'x', sent: [3, { id: 1 }] }])
      expect(days(run({ news, state: state as never }))).toEqual([TODAY])
    expect(days(run({ news, log: { junk: true } as never }))).toEqual([TODAY])
  })

  test('the app calls it through the engine table', () => {
    const engine = (
      globalThis as unknown as {
        earnrate: Record<string, (request: string) => string>
      }
    ).earnrate
    const answer = JSON.parse(
      engine.newsMornings?.(
        JSON.stringify({
          news: [entry({ id: '2026-12-18-a' })],
          today: TODAY,
          hour: EARLY,
          on: true,
        }),
      ) ?? 'null',
    ) as ReturnType<typeof newsMornings>
    expect(answer.mornings.map((m) => m.id)).toEqual(['news.2026-12-18-a'])
  })
})

describe('the setting', () => {
  test('says what was agreed, and passes the app text rules', () => {
    const { announcements, notify, reminders, cardChanges } = walletSettings({})
    expect(notify).toEqual({
      title: 'Notify me',
      privacy: 'Set on this phone, nothing sent',
    })
    expect([reminders, cardChanges].map((x) => [x.label, x.short])).toEqual([
      ['Deadlines and credit setup', 'Activations, credits, bonuses and fees'],
      ['When my cards change', 'A rate, fee or credit'],
    ])
    expect(announcements).toEqual({
      label: 'Big card news',
      short: 'A new card or a short-lived offer, a few times a year',
      footer:
        'earnrate sends every phone the same short list with its card data. Your phone picks what fits your cards on its own.',
    })
    const ids: Finding[] = []
    const minus: Finding[] = []
    sweep('announcements', announcements, ids)
    scan('announcements', announcements, minus)
    expect(kinds(ids)).toEqual([])
    expect(kinds(minus)).toEqual([])
    expect(Object.values(announcements).join(' ')).not.toMatch(/apple/i)
  })
})
