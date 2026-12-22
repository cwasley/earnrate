import { beforeAll, describe, expect, test } from 'vitest'
import { answer, useCatalog } from '../../ios/engine/entry.ts'
import { loadCatalog } from '../../src/data/load.ts'
import { addDays } from '../../src/engine/periods.ts'
import type { DealsFile } from '../../src/engine/deals.ts'
import {
  AMEX,
  CHASE,
  deal,
  saved,
  TODAY,
  USBANK,
  WALLET,
  type SharedDeal,
} from './deals-fixtures.ts'

const catalog = await loadCatalog()
beforeAll(() => {
  useCatalog(catalog)
})

type Asked = Partial<Parameters<typeof answer>[0]>

const ask = (query: string, deals: DealsFile, more: Asked = {}) =>
  answer({ query, wallet: WALLET, today: TODAY, deals, ...more })

const rowsOf = (query: string, deals: DealsFile, more: Asked = {}) =>
  ask(query, deals, more).deals?.rows ?? []

const only = (query: string, deals: DealsFile, more: Asked = {}) => {
  const rows = rowsOf(query, deals, more)
  expect(rows).toHaveLength(1)
  const [row] = rows
  if (row === undefined) throw new Error('No deal.')
  return row
}

const leadOf = (query: string, deals: DealsFile, more: Asked = {}) =>
  ask(query, deals, more).deals?.lead ?? null

describe('how a deal affects the answer', () => {
  test('added, on the picked card', () => {
    const file = saved({
      [CHASE]: [
        deal('Oak & Ember', '7% back', { added: true, ends: '9 days left' }),
      ],
    })
    const row = only('Oak & Ember', file)
    expect(row).toMatchObject({
      title: 'Plus a 7% back deal',
      status: 'Added',
      sub: 'Added · 9 days left',
      open: null,
      addedButton: null,
      hideButton: 'Hide deal',
      pays: null,
    })
  })

  test('not added, on the picked card', () => {
    const row = only(
      'Harbor Drug',
      saved({ [CHASE]: [deal('Harbor Drug', '10% back')] }),
    )
    expect(row).toMatchObject({
      title: 'Plus a 10% back deal',
      status: null,
      sub: 'Add it in Chase first.',
      open: 'Open Chase',
      addedButton: 'I added it',
      hideButton: null,
    })
  })

  test('on another card, added or not: the pick stays', () => {
    const file = saved({
      [USBANK]: [
        deal('Northside Pets', '10% back', {
          added: true,
          channel: 'in_store',
        }),
      ],
      [AMEX]: [
        deal('Pine Street Shoes', 'Spend $100 or more, earn $20 back', {
          ends: 'Expires 1/20/27',
        }),
      ],
    })
    const pets = ask('Northside Pets', file)
    expect(pets.pick?.cardId).toBe(CHASE)
    expect(pets.deals?.lead).toBeNull()
    expect(pets.deals?.rows[0]).toMatchObject({
      title: '10% back with U.S. Bank Cash+',
      sub: 'Added · In store only',
    })
    const shoes = ask('Pine Street Shoes', file)
    expect(shoes.pick?.cardId).toBe(CHASE)
    expect(shoes.deals?.rows[0]).toMatchObject({
      title: '$20 back on $100 with Amex Blue Cash Everyday',
      sub: 'Add it in Amex first. Ends Jan 20.',
      open: 'Open Amex',
    })
  })

  test('a minimum spend is in the title, and an amount under it needs more', () => {
    const file = saved({
      [CHASE]: [
        deal('Pine Street Shoes', 'Spend $100, get $20 back', { added: true }),
      ],
    })
    expect(only('Pine Street Shoes', file)).toMatchObject({
      title: 'Plus a deal: $20 back on $100',
      sub: 'Added',
    })
    expect(only('Pine Street Shoes $99.99', file).sub).toBe(
      'Added · Needs $100',
    )
    expect(only('Pine Street Shoes $100', file).sub).toBe('Added')
  })

  test('a cap is shown, and the deal pays the lower of the two', () => {
    const file = saved({
      [CHASE]: [
        deal('Harbor Drug', 'Spend $20, get 10% back', {
          terms: 'Up to $5 back.',
          added: true,
        }),
      ],
      [USBANK]: [
        deal('Harbor Drug', 'Spend $20, get 10% back', {
          terms: 'Up to $5 back.',
        }),
      ],
    })
    const [own, other] = rowsOf('Harbor Drug $40', file)
    expect(own).toMatchObject({
      title: 'Plus a deal: 10% back on $20, up to $5',
      pays: '$4 back on this purchase',
    })
    expect(other).toMatchObject({
      title: '10% back on $20, up to $5, with U.S. Bank Cash+',
      pays: 'Would be $4 back',
    })
    expect(rowsOf('Harbor Drug $80', file)[0]?.pays).toBe(
      '$5 back on this purchase',
    )
    expect(rowsOf('Harbor Drug', file)[0]?.pays).toBeNull()
  })

  test('with no cap known: no deal dollars, and the details say so', () => {
    const file = saved({ [CHASE]: [deal('Harbor Drug', '10% back')] })
    const shown = ask('Harbor Drug $40', file)
    expect(shown.deals?.rows[0]?.pays).toBeNull()
    expect(shown.deals?.worked).toEqual([
      "The 10% deal isn't counted in the 1.5%. It's on this card's Chase page, read Dec 21. Chase's list doesn't show a minimum, limit or end date, so check it when you add it.",
    ])
  })

  test('ends today or later, then not shown', () => {
    const file = saved({
      [CHASE]: [deal('Harbor Drug', '10% back', { ends: 'Expires 12/25/26' })],
    })
    const sub = (today: string) =>
      rowsOf('Harbor Drug', file, { today })[0]?.sub ?? null
    expect(sub('2026-12-21')).toBe('Add it in Chase first. Ends Fri.')
    expect(sub('2026-12-24')).toBe('Add it in Chase first. Ends tomorrow.')
    expect(sub('2026-12-25')).toBe('Add it in Chase first. Ends today.')
    expect(
      ask('Harbor Drug', file, { today: '2026-12-26' }),
    ).not.toHaveProperty('deals')
  })

  test('no end date: current through day 30, had through day 60, then gone', () => {
    const file = saved(
      { [USBANK]: [deal('Bluebird Coffee', '5% back', { added: true })] },
      '2026-11-21',
    )
    const on = (days: number) =>
      rowsOf('Bluebird Coffee', file, { today: addDays('2026-11-21', days) })
    expect(on(30)[0]).toMatchObject({
      had: false,
      title: '5% back with U.S. Bank Cash+',
    })
    for (const day of [31, 60])
      expect(on(day)[0]).toMatchObject({
        had: true,
        title: 'Had 5% back on Nov 21',
        sub: "With U.S. Bank Cash+. See if it's still there.",
        status: null,
        open: 'Open U.S. Bank',
        addedButton: null,
        pays: null,
      })
    expect(on(61)).toEqual([])
  })

  test('online only or in store only says so, and never leads the other way', () => {
    const online = (channel: SharedDeal['channel']) =>
      saved({
        [AMEX]: [
          deal('Harbor Drug', 'Spend $50, earn $10 back', {
            added: true,
            channel,
          }),
        ],
      })
    expect(only('Harbor Drug', online('online')).sub).toBe(
      'Added · Online only',
    )
    const atStore = { whole: true, amount: 62 }
    expect(leadOf('Harbor Drug', online('online'), atStore)).toBeNull()
    expect(leadOf('Harbor Drug', online('in_store'), atStore)).not.toBeNull()
  })

  test("several: the picked card's, then added, then the rest, each on its own", () => {
    const file = saved({
      [AMEX]: [deal('Harbor Drug', 'Spend $25, earn $5 back')],
      [USBANK]: [deal('Harbor Drug', '6% back', { added: true })],
      [CHASE]: [deal('Harbor Drug', '10% back')],
    })
    const rows = rowsOf('Harbor Drug', file)
    expect(rows.map((r) => r.card.id)).toEqual([CHASE, USBANK, AMEX])
    expect(rows.map((r) => r.amount)).toEqual([
      '10% back',
      '6% back',
      '$5 back on $25',
    ])
  })
})

const FOX = deal('Little Fox Books', 'Spend $50 or more, earn $10 back', {
  added: true,
  ends: 'Expires 12/25/26',
})
const fox = (more: Partial<SharedDeal> = {}) =>
  saved({ [AMEX]: [{ ...FOX, ...more }] })
const FOX_62 = 'Little Fox Books $62'

describe('a sure deal goes first', () => {
  test('when all eight conditions hold', () => {
    const shown = ask(FOX_62, fox())
    expect(shown.pick?.cardId).toBe(CHASE)
    expect(shown.deals).toMatchObject({
      lead: {
        label: 'With your deal',
        card: { id: AMEX, name: 'Amex Blue Cash Everyday' },
        figure: '$10 back',
        line: 'Added. $62 meets the $50 minimum. Ends Fri.',
        without: {
          label: 'Without the deal',
          card: { id: CHASE },
          rate: '1.5% back',
          earned: 'about $0.93',
        },
      },
      rows: [],
    })
  })

  test('a percent whose cap the page gave', () => {
    const amount = 'Spend $50, earn 10% back, up to $25'
    const file = fox({ amount, ends: null })
    expect(leadOf(FOX_62, file)).toMatchObject({
      figure: '$6.20 back',
      line: 'Added. 10% back on $50, up to $25. $62 meets the $50 minimum.',
    })
  })

  test('1: added on the page or by the person', () => {
    const file = fox({ added: false })
    expect(leadOf(FOX_62, file)).toBeNull()
    expect(leadOf(FOX_62, fox({ added: null }))).toBeNull()
    const tapped = {
      ...file,
      deals: file.deals.map((d) => ({ ...d, personAdded: true })),
    }
    expect(leadOf(FOX_62, tapped)).not.toBeNull()
  })

  test('2: seen in the last 30 days and not ended', () => {
    const later = (days: number, ends: string | null) =>
      leadOf(FOX_62, fox({ ends }), { today: addDays(TODAY, days) })
    expect(later(30, 'Expires 3/1/27')).not.toBeNull()
    expect(later(31, 'Expires 3/1/27')).toBeNull()
    expect(later(30, null)).not.toBeNull()
    expect(later(31, null)).toBeNull()
    expect(later(4, 'Expires 12/25/26')).not.toBeNull()
    expect(later(5, 'Expires 12/25/26')).toBeNull()
    expect(later(0, 'While supplies last')).toBeNull()
  })

  test('3: the store matches exactly', () => {
    expect(leadOf('Little Fox Books Cafe $62', fox())).toBeNull()
    expect(leadOf('Little Fox $62', fox())).toBeNull()
  })

  test('4: the card is in the wallet', () => {
    const wallet = { ...WALLET, cards: [{ id: CHASE }, { id: USBANK }] }
    expect(ask(FOX_62, fox(), { wallet })).not.toHaveProperty('deals')
  })

  test('5: an amount is entered and meets the minimum', () => {
    expect(leadOf('Little Fox Books', fox())).toBeNull()
    expect(leadOf('Little Fox Books $49.99', fox())).toBeNull()
    expect(leadOf('Little Fox Books $50', fox())).not.toBeNull()
    expect(leadOf(FOX_62, fox({ amount: '$10 back' }))).toBeNull()
  })

  test('6: in dollars, or a percent whose cap the page gave', () => {
    expect(leadOf(FOX_62, fox({ amount: '20% back' }))).toBeNull()
    expect(leadOf(FOX_62, fox({ amount: '5,000 points' }))).toBeNull()
  })

  test("7: the deal's dollars alone beat everything the pick earns", () => {
    const small = fox({ amount: 'Spend $50, earn $1 back' })
    // Freedom Unlimited's 1.5%: $0.93, exactly $1, then $1.01.
    expect(leadOf(FOX_62, small)).not.toBeNull()
    expect(leadOf('Little Fox Books $66.67', small)).toBeNull()
    expect(leadOf('Little Fox Books $67', small)).toBeNull()
  })

  test("7: the pick's own added deal counts for it", () => {
    const both = (own: string) =>
      saved({
        [AMEX]: [FOX],
        [CHASE]: [deal('Little Fox Books', own, { added: true })],
      })
    expect(leadOf(FOX_62, both('10% back'))).toBeNull()
    expect(leadOf(FOX_62, both('Spend $60, earn $10 back'))).toBeNull()
    expect(
      leadOf(FOX_62, both('Spend $50, get 10% back, up to $5')),
    ).not.toBeNull()
    expect(leadOf(FOX_62, both('Spend $90, earn $20 back'))).not.toBeNull()
  })

  test("8: the pick's card isn't working on a welcome bonus", () => {
    const wallet = {
      ...WALLET,
      cards: [
        { id: CHASE, bonus: { opened: '2026-12-01', spent: 100 } },
        { id: AMEX },
        { id: USBANK },
      ],
    }
    const shown = ask(FOX_62, fox(), { wallet })
    expect(shown.pick?.cardId).toBe(CHASE)
    expect(shown.deals?.lead).toBeNull()
    expect(shown.deals?.rows[0]?.status).toBe('Added')
  })

  test("8: not abroad, where a bank's deals aren't shown at all", () => {
    expect(ask(FOX_62, fox(), { abroad: true })).not.toHaveProperty('deals')
  })

  test("the deal's own card is the pick: nothing to swap", () => {
    const file = saved({ [CHASE]: [FOX] })
    expect(leadOf(FOX_62, file)).toBeNull()
    expect(only(FOX_62, file).title).toBe('Plus a deal: $10 back on $50')
  })

  test("a store that doesn't take the deal's card", () => {
    const file = saved({
      [AMEX]: [{ ...FOX, store: 'Costco' }],
    })
    const shown = ask('Costco $62', file, { whole: false })
    expect(shown.deals?.lead).toBeNull()
    expect(shown.deals?.rows).toHaveLength(1)
  })
})

describe('only the same store', () => {
  const at = (store: string) =>
    saved({ [CHASE]: [deal(store, '10% back', { added: true })] })
  const shows = (query: string, store: string, more: Asked = {}) =>
    rowsOf(query, at(store), more).length > 0

  test('the same name, however it is written', () => {
    expect(shows('harbor drug', 'Harbor Drug')).toBe(true)
    expect(shows('Oak & Ember $20', 'OAK & EMBER')).toBe(true)
    expect(shows('CVS', 'CVS Pharmacy')).toBe(true)
    expect(shows('CVS Pharmacy', 'CVS')).toBe(true)
    expect(shows('Whole Foods', 'Whole Foods Market')).toBe(true)
    expect(shows('barnes and noble', 'Barnes & Noble')).toBe(true)
  })

  test('never a longer name', () => {
    expect(shows('Whole Foods Market Pharmacy', 'Whole Foods Market')).toBe(
      false,
    )
    expect(shows('Whole Foods', 'Whole Foods Market Pharmacy')).toBe(false)
    expect(shows('Target Optical', 'Target')).toBe(false)
    expect(shows('Target', 'Target Optical')).toBe(false)
    expect(shows('Harbor Drug', 'Harbor Drug Photo')).toBe(false)
  })

  test('never a parent brand, or a brand under it', () => {
    expect(shows('Hampton Inn', 'Hilton')).toBe(false)
    expect(shows('Hilton', 'Hampton Inn')).toBe(false)
    expect(shows('Marriott', 'Le Meridien')).toBe(false)
    expect(shows('Le Meridien', 'Marriott')).toBe(false)
    expect(shows('Walt Disney World', 'Epcot')).toBe(false)
    expect(shows('Uber', 'Uber Eats')).toBe(false)
    expect(shows('Gap Factory', 'Gap')).toBe(false)
  })

  test('never a kind of place', () => {
    expect(shows('drugstores', 'CVS Pharmacy')).toBe(false)
    expect(shows('restaurants', 'Restaurants')).toBe(false)
    expect(shows('CVS', 'Drugstores')).toBe(false)
    expect(shows('Corner Fork', 'Harbor Drug', { kind: 'restaurants' })).toBe(
      false,
    )
  })

  test("a store ending in a number, which the search box can't tell from an amount", () => {
    expect(only('Studio 54', at('Studio 54')).pays).toBeNull()
  })

  test('not on Every card, which picks from cards the person may not have', () => {
    expect(
      ask('Harbor Drug', at('Harbor Drug'), { scope: 'every' }),
    ).not.toHaveProperty('deals')
  })
})
