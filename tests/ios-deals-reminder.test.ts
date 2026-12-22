import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import {
  dealsReminder,
  type DealsReminder,
} from '../ios/engine/deals-reminder.ts'
import { notice, noticeMornings } from '../ios/engine/entry.ts'
import { ROOT } from './helpers.ts'

const SWIFT = path.join(ROOT, 'ios/earnrate/earnrate')
const swift = (file: string) => readFile(path.join(SWIFT, file), 'utf8')

const ID = 'deals-reminder'
const BANKS = ['Chase', 'U.S. Bank']
type Ask = Partial<Parameters<typeof dealsReminder>[0]>

// One phone: each call starts from what the last one left.
function phone(shared: string | null = '2026-12-21') {
  let last: DealsReminder | null = null
  let share = shared
  return {
    share: (day: string | null) => (share = day),
    open: (today: string, more: Ask = {}) => {
      last = dealsReminder({
        state: last?.state,
        log: last?.log,
        today,
        hour: 12,
        on: true,
        shared: share,
        banks: BANKS,
        ...more,
      })
      return last
    },
  }
}

const APRIL = '2027-04-01'

describe('the monthly deals reminder', () => {
  test('arrives 30 days after the last share, naming the banks only', () => {
    const { morning, state, log } = phone().open('2026-12-21')
    expect(morning).toEqual({
      id: ID,
      on: '2027-01-20',
      title: 'Time to update your deals',
      body: 'Chase and U.S. Bank',
    })
    expect(log.booked).toEqual([{ id: ID, day: '2027-01-20' }])
    expect(state).toEqual({
      shared: '2026-12-21',
      booked: '2027-01-20',
      sent: null,
      ignored: 0,
    })
    expect(phone().open('2026-12-21', { banks: ['Chase'] }).morning?.body).toBe(
      'Chase',
    )
  })

  test('stays off until Remind me, and with nothing shared', () => {
    const off = phone().open('2026-12-21', { on: false })
    expect(off.morning).toBeNull()
    expect(off.log.booked).toEqual([])
    const none = phone(null).open('2026-12-21')
    expect(none).toMatchObject({ morning: null, state: null })
  })

  test('is one at a time, on the same morning each time the app opens', () => {
    const p = phone()
    for (const day of ['2026-12-21', '2026-12-30', '2027-01-19']) {
      const { morning, log } = p.open(day)
      expect(morning?.on).toBe('2027-01-20')
      expect(log.booked).toHaveLength(1)
    }
    expect(p.open('2027-01-20', { hour: 8 }).morning?.on).toBe('2027-01-20')
  })

  test('moves with each new share', () => {
    const p = phone()
    p.open('2026-12-21')
    p.share('2027-01-05')
    const moved = p.open('2027-01-05')
    expect(moved.morning?.on).toBe('2027-02-04')
    expect(moved.log.booked).toEqual([{ id: ID, day: '2027-02-04' }])
  })

  test('stops after two ignored, until the next share', () => {
    const p = phone()
    p.open('2026-12-21')
    const first = p.open('2027-01-20')
    expect(first).toMatchObject({ stands: true, state: { ignored: 1 } })
    expect(first.morning?.on).toBe('2027-02-19')
    const second = p.open('2027-02-25')
    expect(second.state?.ignored).toBe(2)
    expect(second.morning).toBeNull()
    expect(p.open(APRIL).morning).toBeNull()

    p.share(APRIL)
    const again = p.open(APRIL)
    expect(again.morning?.on).toBe('2027-05-01')
    expect(again).toMatchObject({ stands: false, state: { ignored: 0 } })
  })

  test('counts one opened as answered, even once it had stopped', () => {
    const p = phone()
    p.open('2026-12-21')
    p.open('2027-01-20')
    p.open('2027-02-19')
    const tapped = p.open('2027-02-19', { tapped: true })
    expect(tapped.state?.ignored).toBe(0)
    expect(tapped.morning?.on).toBe('2027-03-21')
  })

  test('is canceled when the deals are deleted, or the last card with any goes', () => {
    const p = phone()
    p.open('2026-12-21')
    p.share(null)
    expect(p.open('2026-12-22')).toEqual({
      morning: null,
      stands: false,
      state: null,
      log: { day: '2026-12-22', sent: 0, booked: [] },
    })
    expect(phone().open('2026-12-21', { banks: [] }).morning).toBeNull()
  })

  test('is canceled while Deals is switched off, and comes back where it was', () => {
    const p = phone()
    p.open('2026-12-21')
    p.open('2027-01-20')
    const off = p.open('2027-01-25', { shared: undefined })
    expect(off).toMatchObject({ morning: null, state: { ignored: 1 } })
    expect(off.log.booked).toEqual([])
    const back = p.open('2027-01-26')
    expect(back.morning?.on).toBe('2027-02-19')
    expect(back.state?.ignored).toBe(1)
  })

  test('turned off and on again after one arrived, waits a month more', () => {
    const p = phone()
    p.open('2026-12-21')
    expect(p.open('2027-01-20', { on: false }).morning).toBeNull()
    expect(p.open('2027-01-20').morning?.on).toBe('2027-02-19')
  })

  test('turned on over old deals, arrives the next 9 am', () => {
    expect(phone('2026-10-01').open('2026-12-21').morning?.on).toBe(
      '2026-12-22',
    )
    expect(
      phone('2026-10-01').open('2026-12-21', { hour: 8 }).morning?.on,
    ).toBe('2026-12-21')
  })

  test('takes one of the four a day, and waits past a full one', () => {
    const { log } = phone('2026-11-21').open('2026-12-21', { hour: 8 })
    let counted = log
    const sends = [1, 2, 3, 4].map(() => {
      const said = notice({ log: counted, today: '2026-12-21', kind: 'nudge' })
      counted = said.log
      return said.send
    })
    expect(sends).toEqual(['now', 'now', 'now', 'drop'])

    const full = {
      day: '2026-12-21',
      sent: 0,
      booked: ['a', 'b', 'c', 'd'].map((id) => ({ id, day: '2027-01-20' })),
    }
    expect(phone().open('2026-12-21', { log: full }).morning?.on).toBe(
      '2027-01-21',
    )
  })

  test('still counts toward the day it arrived, and outlives the other reminders being set again', () => {
    const p = phone('2026-11-21')
    const set = p.open('2026-12-21', { hour: 8 })
    const others = noticeMornings({
      log: set.log,
      today: '2026-12-21',
      mornings: [{ id: 'reminder.x', day: '2027-01-02' }],
    })
    expect(others.log.booked).toContainEqual({ id: ID, day: '2026-12-21' })
    p.share('2026-12-21')
    const after = p.open('2026-12-21', { log: others.log })
    expect(after.log.booked.filter((b) => b.id === ID)).toEqual([
      { id: ID, day: '2026-12-21' },
      { id: ID, day: '2027-01-20' },
    ])
  })

  test('a damaged record starts over', () => {
    for (const state of [null, 'x', { shared: 5 }, []])
      expect(phone().open('2026-12-21', { state }).morning?.on).toBe(
        '2027-01-20',
      )
  })
})

describe('the app', () => {
  test('plans in the notice line, sets one notification at 9, then keeps the record', async () => {
    const source = await swift('DealsReminder.swift')
    expect(source).toContain(`static let id = "${ID}"`)
    expect(source).toContain('private static let hour = 9')
    const plan = source.slice(
      source.indexOf('static func plan('),
      source.indexOf('static func opened('),
    )
    expect(plan).toContain('await Notices.logged("dealsReminder", fields: {')
    expect(plan).toContain('fields["on"] = on && allowed')
    const [removed, added, kept] = [
      'center.removePendingNotificationRequests(withIdentifiers: [id])\n            if !planned.stands',
      'try await center.add(',
      'defaults.set(',
    ].map((part) => plan.indexOf(part))
    expect(removed).toBeGreaterThan(-1)
    expect(added).toBeGreaterThan(removed ?? 0)
    expect(kept).toBeGreaterThan(added ?? 0)
    expect(plan.match(/center\.add\(/g)).toHaveLength(1)
    expect(plan).toContain('repeats: false')
  })

  test('sends the engine days and bank names, never a store, a card or an amount', async () => {
    const source = await swift('DealsReminder.swift')
    const asked = source.slice(
      source.indexOf('private static func asked('),
      source.indexOf('private static func content('),
    )
    expect([...asked.matchAll(/"(\w+)"/g)].map((m) => m[1])).toEqual([
      'today',
      'hour',
      'shared',
      'banks',
    ])
    expect(source).not.toMatch(/\.rows|\.soon|\.store|\.amount/)
  })

  test('asks to allow notifications only on Remind me', async () => {
    const released = (await swift('DealsReminder.swift')).replaceAll(
      /#if DEBUG[\s\S]*?#endif/g,
      '',
    )
    expect(released).not.toMatch(/\ballow\(|requestAuthorization/)
    expect(await swift('AppModel.swift')).toMatch(
      /func setDealsReminder\(_ on: Bool\)[^}]*if on \{\s*let allowed = await ReminderSchedule\.allow\(\)/,
    )
  })

  test('a tap opens the update sheet and counts as an answer', async () => {
    expect(await swift('Reminders.swift')).toMatch(
      /let deals = response\.notification\.request\.identifier == DealsReminder\.id[\s\S]*else if deals \{\s*DealsReminder\.opened\(\)/,
    )
    expect(await swift('DealsReminder.swift')).toMatch(
      /static func opened\(\) \{\s*UserDefaults\.standard\.set\(true, forKey: tappedKey\)\s*AppModel\.shared\.go\(\.deals\)/,
    )
  })
})
