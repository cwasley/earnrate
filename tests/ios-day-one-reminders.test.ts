import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { addDays } from '../src/engine/periods.ts'
import { WalletSchema, type Wallet } from '../src/schema/wallet.ts'
import {
  reminders,
  useCatalog,
  walletSettings,
  walletHome,
  dayOneScreen,
} from '../ios/engine/entry.ts'
import {
  SETUP_TITLE,
  setupReviews,
  withSetup,
  type LocalAdd,
  type NoticeBookings,
} from '../ios/engine/day-one-reminders.ts'
import { kinds, sweep } from './ios-app-text-helpers.ts'
import { scan, type Finding } from './no-minus-helpers.ts'

const catalog = await loadCatalog()
beforeAll(() => {
  useCatalog(catalog)
})

const added = '2026-12-15'
const review = '2026-12-16'
const gold = 'amex-gold'
const platinum = 'amex-platinum'
const through = '2027-02-28'
const names: Record<string, string> = {
  [gold]: 'Amex Gold',
  [platinum]: 'Amex Platinum',
}
const cardName = (id: string) => names[id] ?? id
const wallet = (cards: object[]): Wallet => WalletSchema.parse({ cards })
const goldNew = (fields: object = {}) =>
  wallet([{ id: gold, added, ...fields }])
const reviews = (
  w: Wallet,
  adds: LocalAdd[],
  today = added,
  extra: { sent?: string[]; deadlines?: boolean; through?: string } = {},
) =>
  setupReviews(catalog, w, {
    adds,
    today,
    through: extra.through ?? through,
    cardName,
    ...extra,
  })
const goldAdd = { cardId: gold, added }

const morning = (on: string, extra: object = {}) => ({
  id: `day-${on}`,
  on,
  items: [`credit-${platinum}-resy-${on}`],
  title: 'Use Resy credit',
  card: 'Amex Platinum',
  body: 'Use your $100 Resy credit by Dec 31.',
  cardId: platinum,
  focus: 'credits' as const,
  opens: 'settings' as const,
  ...extra,
})

describe('setup reviews', () => {
  test('the day after a picker add, one stable line naming the unanswered setup', () => {
    expect(reviews(goldNew(), [goldAdd])).toEqual([
      {
        id: `enroll-${gold}-${review}`,
        cardId: gold,
        on: review,
        ids: ['dining', 'resy', 'dunkin'],
        card: 'Amex Gold',
        body: 'Check enrollment for 3 credits worth up to $304 a year.',
      },
    ])
    const resyOnly = reviews(goldNew({ enrolled: ['dining', 'dunkin'] }), [
      goldAdd,
    ])
    expect(resyOnly[0]).toMatchObject({
      id: `enroll-${gold}-${review}`,
      body: 'Check enrollment for Resy, worth up to $100 a year.',
    })
  })

  test('no review for answered setup, other adds, stale records, arrivals or trip-only mode', () => {
    expect(
      reviews(goldNew({ enrolled: ['dining', 'resy', 'dunkin'] }), [goldAdd]),
    ).toEqual([])
    expect(
      reviews(goldNew({ skipped_credits: ['dining', 'resy', 'dunkin'] }), [
        goldAdd,
      ]),
    ).toEqual([])
    expect(reviews(goldNew(), [])).toEqual([])
    expect(reviews(goldNew(), [{ cardId: gold, added: '2026-12-14' }])).toEqual(
      [],
    )
    expect(reviews(wallet([]), [goldAdd])).toEqual([])
    expect(
      reviews(goldNew(), [goldAdd], added, {
        sent: [`enroll-${gold}-${review}`],
      }),
    ).toEqual([])
    expect(reviews(goldNew(), [goldAdd], added, { deadlines: false })).toEqual(
      [],
    )
    expect(
      setupReviews(catalog, null, {
        adds: [goldAdd],
        today: added,
        through,
        cardName,
      }),
    ).toEqual([])
  })

  test('one review per card, sorted by day', () => {
    const w = wallet([
      { id: platinum, added: '2026-12-14' },
      { id: gold, added },
    ])
    const list = reviews(w, [
      goldAdd,
      goldAdd,
      { cardId: platinum, added: '2026-12-14' },
    ])
    expect(list.map((r) => r.id)).toEqual([
      `enroll-${platinum}-2026-12-15`,
      `enroll-${gold}-${review}`,
    ])
  })

  test('only yearly setup comes back on the first review day a year on', () => {
    const w = wallet([{ id: platinum, added: '2027-02-27' }])
    const adds = [{ cardId: platinum, added: '2027-02-27' }]
    const next = reviews(w, adds, '2028-01-15', { through: '2028-03-31' })
    expect(next).toEqual([
      expect.objectContaining({
        id: `enroll-${platinum}-2028-02-28`,
        ids: ['equinox', 'oura', 'airline-fee'],
        body: 'Check setup for 3 credits worth up to $700 a year.',
      }),
    ])
  })

  test('review lines read without ids or minus signs across the catalog', () => {
    const ids: Finding[] = []
    const minus: Finding[] = []
    for (const card of catalog.cards) {
      const list = reviews(wallet([{ id: card.id, added }]), [
        { cardId: card.id, added },
      ])
      const mornings = withSetup([], list, { room: 24, perDay: 4 })
      sweep(`setup ${card.id}`, mornings, ids)
      scan(`setup ${card.id}`, mornings, minus)
    }
    expect(kinds(ids)).toEqual([])
    expect(kinds(minus)).toEqual([])
  })
})

describe('the morning a review joins', () => {
  const goldReview = () => reviews(goldNew(), [goldAdd])

  test('alone it makes its own morning that opens Day one', () => {
    expect(withSetup([], goldReview(), { room: 24, perDay: 4 })).toEqual([
      {
        id: `day-${review}`,
        on: review,
        items: [`enroll-${gold}-${review}`],
        title: SETUP_TITLE,
        card: 'Amex Gold',
        body: 'Check enrollment for 3 credits worth up to $304 a year.',
        cardId: gold,
        focus: null,
        opens: 'day-one',
      },
    ])
  })

  test('beside a deadline it adds one line, keeps the title and every id, and opens the to-do', () => {
    const [m] = withSetup([morning(review)], goldReview(), {
      room: 24,
      perDay: 4,
    })
    expect(m).toEqual({
      ...morning(review),
      items: [`credit-${platinum}-resy-${review}`, `enroll-${gold}-${review}`],
      body: 'Use your $100 Resy credit by Dec 31.\nAmex Gold · Check enrollment for 3 credits worth up to $304 a year.',
      cardId: null,
      focus: null,
      opens: 'todo',
    })
  })

  test('several cards the same day are counted, with no sum across them', () => {
    const w = wallet([
      { id: gold, added },
      { id: platinum, added },
    ])
    const list = reviews(w, [goldAdd, { cardId: platinum, added }])
    const [m] = withSetup([], list, { room: 24, perDay: 4 })
    expect(m).toMatchObject({
      items: [`enroll-${gold}-${review}`, `enroll-${platinum}-${review}`],
      card: null,
      body: 'Check setup on 2 cards: Amex Gold and Amex Platinum.',
      cardId: null,
      opens: 'todo',
    })
    expect(m?.body).not.toContain('$')
  })

  test('deadlines keep their items first and a full day drops setup alone', () => {
    expect(withSetup([], goldReview(), { room: 0, perDay: 4 })).toEqual([])
    const full: NoticeBookings = {
      day: added,
      sent: 0,
      booked: [
        { id: 'offer-1', day: review },
        { id: 'offer-2', day: review },
        { id: 'change-1', day: review },
        { id: 'change-2', day: review },
      ],
    }
    expect(
      withSetup([], goldReview(), { room: 24, perDay: 4, log: full }),
    ).toEqual([])
    const superseded: NoticeBookings = {
      ...full,
      booked: [
        ...full.booked.slice(0, 3),
        { id: `reminder.day-${review}`, day: review },
      ],
    }
    expect(
      withSetup([], goldReview(), { room: 24, perDay: 4, log: superseded }),
    ).toHaveLength(1)
    const sentToday: NoticeBookings = { day: review, sent: 4, booked: [] }
    expect(
      withSetup([], goldReview(), { room: 24, perDay: 4, log: sentToday }),
    ).toEqual([])
    expect(
      withSetup([morning(review)], goldReview(), {
        room: 24,
        perDay: 4,
        log: full,
      })[0]?.items,
    ).toContain(`enroll-${gold}-${review}`)
  })

  test('a review with no free notification its day leaves its slot to a later one', () => {
    const [early] = goldReview()
    if (!early) throw new Error('no review')
    const later = '2026-12-20'
    const next = {
      ...early,
      id: `enroll-${platinum}-${later}`,
      cardId: platinum,
      on: later,
      card: 'Amex Platinum',
    }
    const full: NoticeBookings = {
      day: added,
      sent: 0,
      booked: ['a', 'b', 'c', 'd'].map((id) => ({ id, day: review })),
    }
    const out = withSetup([], [early, next], {
      room: 1,
      perDay: 4,
      log: full,
    })
    expect(out.map((m) => m.items)).toEqual([[next.id]])
  })

  test('after trip grouping the trip keeps its title and tap, and setup is one more line', () => {
    const trip = {
      country: 'JP',
      from: '2026-12-17',
      to: '2026-12-27',
      remind: true,
    }
    const w = goldNew()
    const grouped = reminders({ wallet: w, today: added, trip }).mornings
    const tripDay = grouped.find((m) => m.items.includes('trip-JP-2026-12-17'))
    expect(tripDay?.on).toBe(review)
    const composed = withSetup(grouped, goldReview(), { room: 24, perDay: 4 })
    const same = composed.find((m) => m.on === review)
    expect(composed.filter((m) => m.on === review)).toHaveLength(1)
    expect(same).toEqual({
      ...tripDay,
      items: [...(tripDay?.items ?? []), `enroll-${gold}-${review}`],
      body: `${tripDay?.body ?? ''}\nAmex Gold · Check enrollment for 3 credits worth up to $304 a year.`,
    })
  })
})

// The app's loop (Reminders.swift), with setup composed after the engine's
// mornings: each open marks what fired as arrived, recomputes and sets each
// morning still ahead at 9 am.
function replay(
  w: (day: string) => Wallet,
  opens: { day: string; hour: number }[],
  last: string,
) {
  let pending: { fires: string; items: string[]; id: string }[] = []
  let scheduled = new Map<string, string>()
  let sent = new Set<string>()
  const arrived: { at: string; id: string; items: string[] }[] = []
  const deliver = (until: string) => {
    for (const p of pending.filter((x) => x.fires <= until))
      arrived.push({ at: p.fires, id: p.id, items: p.items })
    pending = pending.filter((x) => x.fires > until)
  }
  for (const { day, hour } of opens) {
    const now = `${day}T${String(hour).padStart(2, '0')}:00`
    deliver(now)
    for (const [item, fires] of scheduled) if (fires <= now) sent.add(item)
    scheduled = new Map()
    pending = []
    sent = new Set([...sent].filter((id) => id.slice(-10) >= day))
    const wallet = w(day)
    const base = reminders({ wallet, today: day, sent: [...sent] })
    const list = reviews(wallet, [goldAdd], day, { sent: [...sent] })
    for (const m of withSetup(base.mornings, list, {
      room: 24 - base.reminders.length,
      perDay: 4,
    })) {
      const fires = `${m.on}T09:00`
      if (fires <= now) continue
      pending.push({ fires, items: m.items, id: m.id })
      for (const item of m.items) scheduled.set(item, fires)
    }
  }
  deliver(`${last}T23:59`)
  return arrived.filter((a) => a.items.some((i) => i.startsWith('enroll-')))
}

const days = (from: string, to: string) => {
  const out: string[] = []
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d)
  return out
}

describe('day by day', () => {
  const setupId = `enroll-${gold}-${review}`

  test('opened every morning and evening, the review arrives once at 9 on its day', () => {
    const opens = days(added, '2026-12-20').flatMap((day) => [
      { day, hour: 8 },
      { day, hour: 20 },
    ])
    expect(replay(() => goldNew(), opens, '2026-12-20')).toEqual([
      expect.objectContaining({ at: `${review}T09:00`, items: [setupId] }),
    ])
  })

  test('opened only on the add day, the set review still arrives', () => {
    expect(
      replay(() => goldNew(), [{ day: added, hour: 18 }], '2026-12-20'),
    ).toHaveLength(1)
  })

  test('first opened after the review day, there is no catch-up', () => {
    expect(
      replay(() => goldNew(), [{ day: '2026-12-17', hour: 8 }], '2026-12-31'),
    ).toEqual([])
  })

  test('answered before 9, the pending review is taken down', () => {
    const w = (day: string) =>
      day < review
        ? goldNew()
        : goldNew({ enrolled: ['dining', 'resy', 'dunkin'] })
    expect(
      replay(
        w,
        [
          { day: added, hour: 18 },
          { day: review, hour: 7 },
        ],
        '2026-12-20',
      ),
    ).toEqual([])
  })
})

describe('on the phone', () => {
  const swift = (file: string) =>
    readFileSync(
      new URL(`../ios/earnrate/earnrate/${file}`, import.meta.url),
      'utf8',
    )

  test('offers attach to dated to-do rows and scheduled pending setup', () => {
    const w = goldNew({ anniversary: '12-30' })
    const home = walletHome({ wallet: w, today: added, adds: [goldAdd] })
    expect(
      home.todo.some(
        (row) => row.reminderEligible && row.id.startsWith('renewal-'),
      ),
    ).toBe(true)
    const setup = dayOneScreen({
      wallet: w,
      id: gold,
      today: added,
      adds: [goldAdd],
    })
    expect(setup.pending.map((credit) => credit.id)).toContain(
      setup.reminderCredit,
    )
    expect(
      dayOneScreen({ wallet: w, id: gold, today: added }).reminderCredit,
    ).toBeNull()
    expect(
      dayOneScreen({
        wallet: w,
        id: gold,
        today: added,
        adds: [goldAdd],
        preview: true,
      }).reminderCredit,
    ).toBeNull()
  })

  test('a completed pending credit review counts toward notification offers', () => {
    const screen = swift('DayOneCreditView.swift')
    expect(screen).toContain('await save("use")')
    expect(screen).toContain('await save("skip")')
    expect(swift('AppModel.swift')).toMatch(
      /if was == nil, \["use", "skip"\]\.contains\(answer\) \{\s*self\.noteNotificationValue\(\)/,
    )
  })

  test('the reminder setting names credit setup and says when it comes', () => {
    const { reminders: setting } = walletSettings({})
    expect(setting.label).toBe('Deadlines and credit setup')
    expect(setting.footer).toContain(
      'After you add a card, it checks the next morning that its credits are set up',
    )
  })

  test('scheduling passes the picker adds and the notice log, read in line', () => {
    const app = swift('AppModel.swift')
    expect(app).toContain('"adds": dayOne.fields]')
    expect(app).toContain(
      'if let log = await Notices.savedLog() { fields["log"] = log }',
    )
    expect(swift('Notices.swift')).toMatch(
      /static func savedLog\(\) async -> Any\? \{\s*let saved = await serially/,
    )
  })

  test('a setup tap opens Day one, or My wallet once the card is gone', () => {
    expect(swift('Reminders.swift')).toContain(
      'AppModel.shared.go(.dayOne(cardId))',
    )
    expect(swift('AppModel.swift')).toContain(
      'setWalletPath(walletCards.contains { $0.id == id } ? [.dayOne(id, preview: false)] : [])',
    )
    expect(swift('Models.swift')).toContain('case dayOne = "day-one"')
  })

  test('an add is recorded before the wallet is worked out again', () => {
    const app = swift('AppModel.swift')
    const save = app.indexOf('saved?(after)')
    expect(save).toBeGreaterThan(-1)
    expect(save).toBeLessThan(app.indexOf('try await refreshWallet()', save))
  })
})
