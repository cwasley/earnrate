import { beforeAll, describe, expect, test } from 'vitest'
import { LOCAL_CURRENCY } from '../src/engine/text.ts'
import { loadCatalog } from '../src/data/load.ts'
import { COUNTRIES } from '../src/engine/countries.ts'
import { addDays } from '../src/engine/periods.ts'
import {
  REMINDER_TITLE_ROOM,
  reminders,
  travel,
  tripWhen,
  useCatalog,
  walletHome,
  type ReminderMorning,
} from '../ios/engine/entry.ts'

const SAMPLE = {
  cards: [
    { id: 'sofi-unlimited-2' },
    { id: 'amex-gold' },
    { id: 'chase-sapphire-preferred' },
    { id: 'chase-freedom-flex' },
  ],
}

const JAPAN = {
  country: 'JP',
  from: '2027-03-12',
  to: '2027-03-22',
  remind: true,
}
const US_TRIP = { ...JAPAN, country: 'US' }
const BEFORE = '2027-03-01'

beforeAll(async () => {
  useCatalog(await loadCatalog())
})

const page = (trip: unknown, today = BEFORE, here?: string) =>
  travel({ wallet: SAMPLE, today, trip, ...(here ? { here } : {}) }).trip

describe('the trip sheet', () => {
  test('its words, the U.S. and five countries first, then every other place behind More', () => {
    const s = page(null).sheet
    expect(s).toMatchObject({
      title: 'Trip dates',
      done: 'Save trip',
      where: 'Where',
      more: 'More',
      when: 'When',
      leave: 'Leave',
      back: 'Back',
      remind: 'Remind me the day before',
      remindLine: 'One line in the 9 am digest',
      kept: 'Kept on this phone.',
      remove: 'Remove trip',
      removeAsk: 'Remove this trip?',
    })
    expect(s.common.map((c) => [c.code, c.name, c.flag])).toEqual([
      ['US', 'U.S.', '🇺🇸'],
      ['JP', 'Japan', '🇯🇵'],
      ['MX', 'Mexico', '🇲🇽'],
      ['GB', 'U.K.', '🇬🇧'],
      ['IT', 'Italy', '🇮🇹'],
      ['CA', 'Canada', '🇨🇦'],
    ])
    const codes = s.all.map((c) => c.code)
    expect(new Set(codes).size).toBe(codes.length)
    expect(codes).toContain('NL')
    expect(codes).toContain('JP')
    for (const left of ['US', 'PR', 'GU', 'VI', 'AQ'])
      expect(codes).not.toContain(left)
    const names = s.all.map((c) => c.name)
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'en')))
    for (const c of s.all) {
      expect(c.name).not.toMatch(/^[A-Z]{2}$/)
      expect(Array.from(c.flag)).toHaveLength(2)
    }
  })
})

describe('the trip page with a trip saved', () => {
  test('no trip: "Add dates", nothing comes on by itself', () => {
    const t = page(null)
    expect(t.saved).toBeNull()
    expect(t.addDates).toBe('Add dates')
    expect(t.modeAuto).toBeNull()
    expect(t.there.line).toBeNull()
    expect(t.there.through).toBeNull()
    expect(t.abroad.coverage[0]?.title).toBe('Rental car abroad')
  })

  test('a day not on the calendar reads as no dates, and nothing throws', () => {
    for (const bad of [
      { ...JAPAN, from: '2027-02-31' },
      { ...JAPAN, to: '2027-13-01' },
      { ...JAPAN, from: '2027-00-10' },
    ]) {
      const t = page(bad)
      expect(t.saved).toBeNull()
      expect(t.addDates).toBe('Add dates')
      expect(
        walletHome({
          wallet: SAMPLE,
          today: BEFORE,
          trip: bad,
        }).plans.tiles.find((t) => t.id === 'trip')?.flag,
      ).toBeNull()
      expect(() =>
        reminders({ wallet: SAMPLE, today: BEFORE, trip: bad }),
      ).not.toThrow()
    }
  })

  test('Japan with dates: the trip line, "Comes on by itself in Japan." and rental coverage in Japan', () => {
    const t = page(JAPAN)
    expect(t.saved).toEqual({
      way: 'abroad',
      country: 'JP',
      flag: '🇯🇵',
      line: 'Japan · Mar 12 to 22',
      from: '2027-03-12',
      to: '2027-03-22',
      remind: true,
      now: false,
    })
    expect(t.edit).toBe('Edit')
    expect(t.modeAuto).toBe('Comes on by itself in Japan.')
    expect(t.abroad.coverage.map((c) => [c.title, c.tag, c.line])).toEqual([
      [
        'Rental car in Japan',
        'Primary',
        'Chase Sapphire Preferred · up to $60,000',
      ],
      ['Phone', null, 'None of your cards has it'],
    ])
    expect(t.abroad.how).toContain(
      'Purchases on the trip are ranked as on Mar 12, 2027, its first day.',
    )
    expect(t.abroad.credits.map((c) => c.creditId)).toEqual([
      'chase-travel-hotels',
    ])
    expect(t.there.line).toBeNull()
  })

  test('places said with "the" read right everywhere', () => {
    for (const [country, where, title] of [
      [
        'NL',
        'Comes on by itself in the Netherlands.',
        'Rental car in the Netherlands',
      ],
      ['GB', 'Comes on by itself in the U.K.', 'Rental car in the U.K.'],
      [
        'AE',
        'Comes on by itself in the United Arab Emirates.',
        'Rental car in the United Arab Emirates',
      ],
    ] as const) {
      const t = page({ ...JAPAN, country })
      expect(t.modeAuto).toBe(where)
      expect(t.abroad.coverage[0]?.title).toBe(title)
    }
    expect(page({ ...JAPAN, country: 'GB' }).saved?.line).toBe(
      'U.K. · Mar 12 to 22',
    )
  })

  test('a U.S. trip: the U.S. way, with its dates, and the switch comes on for nothing', () => {
    const t = page(US_TRIP)
    expect(t.saved?.way).toBe('us')
    expect(t.saved?.line).toBe('U.S. · Mar 12 to 22')
    expect(t.saved?.flag).toBe('🇺🇸')
    expect(t.modeAuto).toBeNull()
    expect(t.us.how).toContain(
      'Purchases on the trip are ranked as on Mar 12, 2027, its first day.',
    )
    expect(t.us.credits.map((c) => c.creditId)).toEqual([
      'chase-travel-hotels',
      'uber-cash',
    ])
    expect(t.abroad.coverage[0]?.title).toBe('Rental car abroad')
  })

  test("you're there: the trip's place and last day, or the phone's own country for rental coverage", () => {
    const during = page(JAPAN, '2027-03-15')
    expect(during.saved?.now).toBe(true)
    expect(during.there.line).toBe("You're in Japan")
    expect(during.there.through).toBe('through Mar 22')
    expect(during.modeAuto).toBeNull()
    const korea = page(JAPAN, '2027-03-15', 'KR')
    expect(korea.there.line).toBe("You're in South Korea")
    expect(korea.there.through).toBe('through Mar 22')
    expect(korea.abroad.coverage[0]?.title).toBe('Rental car in South Korea')
    const noTrip = page(null, '2027-03-15', 'NL')
    expect(noTrip.there.line).toBe("You're in the Netherlands")
    expect(noTrip.there.through).toBeNull()
  })

  test('the day after the back day the trip is gone; on the back day it still shows', () => {
    expect(page(JAPAN, '2027-03-22').saved?.now).toBe(true)
    expect(page(JAPAN, '2027-03-23').saved).toBeNull()
    expect(page(JAPAN, '2027-03-23').modeAuto).toBeNull()
  })

  test('dates the wrong way round, an unknown place or a U.S. territory read as no trip, never a throw', () => {
    expect(
      page({ ...JAPAN, from: '2027-03-22', to: '2027-03-12' }).saved,
    ).toBeNull()
    expect(page({ ...JAPAN, country: 'ZZ' }).saved).toBeNull()
    expect(page({ ...JAPAN, country: 'PR' }).saved).toBeNull()
    expect(page({ ...JAPAN, from: 'March 12' }).saved).toBeNull()
    expect(page('JP').saved).toBeNull()
  })

  test('trip dates in words', () => {
    const today = '2027-01-10'
    expect(tripWhen('2027-03-12', '2027-03-22', today)).toBe('Mar 12 to 22')
    expect(tripWhen('2027-03-28', '2027-04-03', today)).toBe('Mar 28 to Apr 3')
    expect(tripWhen('2027-12-28', '2028-01-03', today)).toBe(
      'Dec 28 to Jan 3, 2028',
    )
    expect(tripWhen('2028-03-12', '2028-03-22', today)).toBe(
      'Mar 12 to 22, 2028',
    )
    expect(tripWhen('2027-03-12', '2027-03-12', today)).toBe('Mar 12')
  })
})

describe("My wallet's trip tile", () => {
  const tile = (today: string, trip: unknown = JAPAN) =>
    walletHome({ wallet: SAMPLE, today, trip }).plans.tiles.find(
      (t) => t.id === 'trip',
    )

  test('a saved trip appears once in Plans and leaves To do unchanged', () => {
    const input = { wallet: SAMPLE, today: BEFORE }
    const saved = walletHome({ ...input, trip: JAPAN })
    expect(saved.plans.tiles.filter((t) => t.id === 'trip')).toHaveLength(1)
    expect(saved.todo).toEqual(walletHome(input).todo)
    expect(travel({ ...input, trip: JAPAN }).title).toBe('Trip planner')
    expect(travel({ today: BEFORE }).title).toBe('Trip planner')
  })

  test('shows a saved trip from the day it is saved through its back day', () => {
    expect(tile('2026-12-01')).toEqual({
      id: 'trip',
      title: 'Trip planner',
      value: 'Japan ·\u00a0in\u00a0101\u00a0days',
      flag: '🇯🇵',
    })
    expect(tile('2027-03-11')?.value).toBe('Japan ·\u00a0tomorrow')
    expect(tile('2027-03-12')?.value).toBe(
      'Japan ·\u00a0through\u00a0Mar\u00a022',
    )
    expect(tile('2027-03-22')?.value).toBe(
      'Japan ·\u00a0through\u00a0Mar\u00a022',
    )
    expect(tile('2027-03-23')?.flag).toBeNull()
    expect(tile('2027-03-23')?.value).not.toMatch(/Japan/)
    expect(tile('2027-03-01', US_TRIP)?.value).toMatch(/^U\.S\. ·/)
  })

  test('with no cards saved it still shows', () => {
    const none = walletHome({ today: BEFORE, trip: JAPAN }).plans.tiles
    expect(none[1]).toMatchObject({ id: 'trip', title: 'Trip planner' })
    expect(none.find((t) => t.id === 'trip')?.value).toMatch(/^Japan ·/)
    expect(none.find((t) => t.id === 'phone')?.value).toBeNull()
  })
})

const tripMornings = (mornings: ReminderMorning[]) =>
  mornings.filter((m) => m.items.some((i) => i.startsWith('trip-')))

describe('the one reminder', () => {
  test('Ecuador: the cards to pack and the backup without a currency tip', () => {
    const [m] = reminders({
      wallet: SAMPLE,
      today: BEFORE,
      trip: { ...JAPAN, country: 'EC' },
      deadlines: false,
    }).mornings
    expect(m).toMatchObject({
      title: 'Ecuador tomorrow',
      body: 'Pack SoFi Unlimited 2% and Amex Gold. Sapphire Preferred is your backup.',
    })
  })

  test('Japan: the cards to pack and the backup, alone on its morning', () => {
    const r = reminders({
      wallet: SAMPLE,
      today: BEFORE,
      trip: JAPAN,
      deadlines: false,
    })
    expect(r.mornings).toEqual([
      {
        id: 'trip-JP-2027-03-12',
        on: '2027-03-11',
        items: ['trip-JP-2027-03-12'],
        title: 'Japan tomorrow',
        card: null,
        body: `Pack SoFi Unlimited 2% and Amex Gold. Sapphire Preferred is your backup. ${LOCAL_CURRENCY}`,
        cardId: null,
        focus: null,
        opens: 'trip',
      },
    ])
    const { abroad, us } = page(JAPAN)
    expect(abroad.localCurrency).toBe(LOCAL_CURRENCY)
    expect(r.mornings[0]?.body).toContain(abroad.localCurrency)
    expect(us.localCurrency).toBeNull()
  })

  test('every place fits the title: a long name goes by its shorter one, the rest stay as they are', () => {
    const titles = new Map(
      COUNTRIES.map((c) => {
        const [m] = reminders({
          wallet: SAMPLE,
          today: BEFORE,
          trip: { ...JAPAN, country: c.code },
          deadlines: false,
        }).mornings
        return [c.code, m?.title]
      }),
    )
    for (const [code, title] of titles) {
      expect(title, code).toMatch(/ tomorrow$/)
      expect(
        String(title).length,
        `${code}: ${String(title)}`,
      ).toBeLessThanOrEqual(REMINDER_TITLE_ROOM)
    }
    expect(
      ['AE', 'DO', 'TC', 'VC', 'CD', 'NL', 'BS', 'JP'].map((code) =>
        titles.get(code),
      ),
    ).toEqual([
      'The U.A.E. tomorrow',
      'Dominican Republic tomorrow',
      'The Turks and Caicos tomorrow',
      'St. Vincent tomorrow',
      'DR Congo tomorrow',
      'The Netherlands tomorrow',
      'The Bahamas tomorrow',
      'Japan tomorrow',
    ])
  })

  test('a U.S. trip names the card to rent with and the one for dining, not foreign fees', () => {
    const [m] = reminders({
      wallet: SAMPLE,
      today: BEFORE,
      trip: US_TRIP,
      deadlines: false,
    }).mornings
    expect([m?.title, m?.body]).toEqual([
      'Your trip tomorrow',
      'Rent the car with Sapphire Preferred for its primary coverage. Amex Gold for dining.',
    ])
  })

  test('only the cards the person holds', () => {
    const [m] = reminders({
      wallet: { cards: [{ id: 'citi-double-cash' }] },
      today: BEFORE,
      trip: JAPAN,
      deadlines: false,
    }).mornings
    expect(m?.body).toBe(`Pack Double Cash. ${LOCAL_CURRENCY}`)
  })

  test('none with the reminder off, no cards, no dates that make sense, or the morning gone', () => {
    const none = (request: Parameters<typeof reminders>[0]) =>
      tripMornings(reminders(request).mornings)
    expect(
      none({
        wallet: SAMPLE,
        today: BEFORE,
        trip: { ...JAPAN, remind: false },
      }),
    ).toEqual([])
    expect(none({ today: BEFORE, trip: JAPAN })).toEqual([])
    expect(none({ wallet: { cards: [] }, today: BEFORE, trip: JAPAN })).toEqual(
      [],
    )
    expect(
      none({
        wallet: SAMPLE,
        today: BEFORE,
        trip: { ...JAPAN, to: '2027-03-01' },
      }),
    ).toEqual([])
    expect(none({ wallet: SAMPLE, today: '2027-03-12', trip: JAPAN })).toEqual(
      [],
    )
    expect(
      none({
        wallet: SAMPLE,
        today: BEFORE,
        trip: JAPAN,
        sent: ['trip-JP-2027-03-12'],
      }),
    ).toEqual([])
  })

  test('a combined reminder opens the trip and lists other deadlines below it', () => {
    // Freedom Flex's Q1 activation is reminded the same morning, Mar 11.
    const all = reminders({
      wallet: SAMPLE,
      today: BEFORE,
      trip: JAPAN,
    }).mornings
    const days = all.map((m) => m.on)
    expect(new Set(days).size).toBe(days.length)
    const alone = reminders({ wallet: SAMPLE, today: BEFORE }).mornings.find(
      (m) => m.on === '2027-03-11',
    )
    expect(alone?.title).toBe('Activate your bonus')
    expect(tripMornings(all)).toEqual([
      {
        id: alone?.id,
        on: '2027-03-11',
        items: [...(alone?.items ?? []), 'trip-JP-2027-03-12'],
        title: 'Japan tomorrow',
        card: null,
        body: `Pack SoFi Unlimited 2% and Amex Gold. Sapphire Preferred is your backup. ${LOCAL_CURRENCY}\nAlso: activate your bonus (Chase Freedom Flex).`,
        cardId: null,
        focus: null,
        opens: 'trip',
      },
    ])
  })
})

// The app's reminder machinery, day by day (Reminders.swift): each open
// takes down what's pending, marks as arrived what was set for a time that
// has passed, asks the engine again with those ids, and sets each morning
// at 9 am that's still ahead. A pending notification arrives at its time
// whether or not the app is opened.
type Arrived = { at: string; id: string; title: string; trip: boolean }

function simulate(
  opens: { day: string; hour: number; trip: unknown }[],
  last: string,
): Arrived[] {
  let pending: { fires: string; morning: ReminderMorning }[] = []
  let scheduled = new Map<string, string>()
  let sent = new Set<string>()
  const arrived: Arrived[] = []
  const deliver = (until: string) => {
    for (const p of pending.filter((x) => x.fires <= until))
      arrived.push({
        at: p.fires,
        id: p.morning.id,
        title: p.morning.title,
        trip: p.morning.items.some((i) => i.startsWith('trip-')),
      })
    pending = pending.filter((x) => x.fires > until)
  }
  for (const { day, hour, trip } of opens) {
    const now = `${day}T${String(hour).padStart(2, '0')}:00`
    deliver(now)
    for (const [item, fires] of scheduled) if (fires <= now) sent.add(item)
    scheduled = new Map()
    pending = []
    sent = new Set([...sent].filter((id) => id.slice(-10) >= day))
    const { mornings } = reminders({
      wallet: SAMPLE,
      today: day,
      trip,
      sent: [...sent],
    })
    for (const m of mornings) {
      const fires = `${m.on}T09:00`
      if (fires <= now) continue
      pending.push({ fires, morning: m })
      for (const item of m.items) scheduled.set(item, fires)
    }
  }
  deliver(`${last}T23:59`)
  return arrived
}

const days = (from: string, to: string) => {
  const out: string[] = []
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d)
  return out
}

describe('the reminder, day by day from two weeks before to two days after', () => {
  const start = addDays(JAPAN.from, -14)
  const end = addDays(JAPAN.to, 2)
  const trips = (list: Arrived[]) => list.filter((a) => a.trip)

  test.each([9 - 1, 12])(
    'opened every day at %i:00: once, at 9 the morning before, never again',
    (hour) => {
      const arrived = simulate(
        days(start, end).map((day) => ({ day, hour, trip: JAPAN })),
        end,
      )
      expect(trips(arrived)).toEqual([
        {
          at: '2027-03-11T09:00',
          id: 'day-2027-03-11',
          title: 'Japan tomorrow',
          trip: true,
        },
      ])
      const at = arrived.map((a) => a.at)
      expect(new Set(at).size).toBe(at.length)
    },
  )

  test('opened only once, two weeks before: still once, on the right morning', () => {
    expect(
      trips(simulate([{ day: start, hour: 12, trip: JAPAN }], end)),
    ).toEqual([
      {
        at: '2027-03-11T09:00',
        id: 'day-2027-03-11',
        title: 'Japan tomorrow',
        trip: true,
      },
    ])
  })

  test('not opened at all in the last week: still once', () => {
    const opens = days(start, addDays(JAPAN.from, -8)).map((day) => ({
      day,
      hour: 12,
      trip: JAPAN,
    }))
    expect(trips(simulate(opens, end)).map((a) => a.at)).toEqual([
      '2027-03-11T09:00',
    ])
  })

  test('removed a few days before: none', () => {
    const opens = days(start, end).map((day) => ({
      day,
      hour: 12,
      trip: day < addDays(JAPAN.from, -5) ? JAPAN : null,
    }))
    expect(trips(simulate(opens, end))).toEqual([])
  })

  test('moved to later dates: none on the old morning, once on the new one', () => {
    const later = { ...JAPAN, from: '2027-03-20', to: '2027-03-30' }
    const last = addDays(later.to, 2)
    const opens = days(start, last).map((day) => ({
      day,
      hour: 12,
      trip: day < '2027-03-05' ? JAPAN : later,
    }))
    expect(trips(simulate(opens, last)).map((a) => a.at)).toEqual([
      '2027-03-19T09:00',
    ])
  })

  test('moved after its reminder came: once more, for the new dates only', () => {
    const later = { ...JAPAN, from: '2027-03-20', to: '2027-03-30' }
    const last = addDays(later.to, 2)
    const opens = days(start, last).map((day) => ({
      day,
      hour: 12,
      trip: day <= '2027-03-11' ? JAPAN : later,
    }))
    expect(trips(simulate(opens, last)).map((a) => a.at)).toEqual([
      '2027-03-11T09:00',
      '2027-03-19T09:00',
    ])
  })
})
