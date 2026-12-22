import { describe, expect, test } from 'vitest'
import {
  dealsFile,
  editDeal,
  isAdded,
  keepDealCards,
  mergeDeals,
  NO_DEALS,
  type DealsFile,
} from '../src/engine/deals.ts'
import {
  AMEX,
  CHASE,
  deal,
  merged,
  share,
  TODAY,
  type Share,
} from './golden/deals-fixtures.ts'

const LATER = '2026-12-28'
const OTHER_CHASE = 'chase-sapphire-preferred'

const DRUG = deal('Harbor Drug', '10% back')
const FORK = deal('Corner Fork', '5% back')
const PETS = deal('Northside Pets', '8% back')

const chase = (
  file: DealsFile,
  deals: unknown[],
  more: Partial<Share> = {},
  today = TODAY,
) => merged(file, share('chase', deals, more), CHASE, today)

const stores = (file: DealsFile, cardId = CHASE) =>
  file.deals
    .filter((d) => d.cardId === cardId)
    .map((d) => d.store)
    .sort()
const at = (file: DealsFile, store: string) => {
  const found = file.deals.filter((d) => d.store === store)
  expect(found).toHaveLength(1)
  const [d] = found
  if (d === undefined) throw new Error('No deal.')
  return d
}
const tap = (
  file: DealsFile,
  store: string,
  edit: Parameters<typeof editDeal>[2],
) => editDeal(file, at(file, store).key, edit)

describe('full and partial reads', () => {
  const first = chase(NO_DEALS, [DRUG, FORK])

  test("a full read replaces that card's list", () => {
    const next = chase(first, [DRUG, PETS], {}, LATER)
    expect(stores(next)).toEqual(['Harbor Drug', 'Northside Pets'])
    expect(at(next, 'Harbor Drug').seen).toBe(LATER)
  })

  test('a partial read adds and refreshes, and removes nothing', () => {
    const next = chase(first, [DRUG, PETS], { status: 'partial' }, LATER)
    expect(stores(next)).toEqual([
      'Corner Fork',
      'Harbor Drug',
      'Northside Pets',
    ])
    expect(at(next, 'Harbor Drug').seen).toBe(LATER)
    expect(at(next, 'Corner Fork').seen).toBe(TODAY)
  })

  test("the reader says what is full; the page's own count is only passed on", () => {
    const next = mergeDeals(first, share('chase', [PETS], { pageSays: 112 }), {
      cardId: CHASE,
      readOn: TODAY,
      today: TODAY,
    })
    expect(next).toMatchObject({ full: true, saved: 1, pageSays: 112 })
    expect(next.ok && stores(next.deals)).toEqual(['Northside Pets'])
  })

  test('a malformed deal is left out, and the read then removes nothing', () => {
    const next = chase(first, [
      PETS,
      DRUG,
      { ...FORK, amount: 5 },
      { ...FORK, store: ' ' },
    ])
    expect(stores(next)).toEqual([
      'Corner Fork',
      'Harbor Drug',
      'Northside Pets',
    ])
  })

  test('the same share twice changes nothing', () => {
    const shared = share('chase', [DRUG, PETS], { pageSays: 2 })
    const once = merged(first, shared, CHASE)
    expect(merged(once, shared, CHASE)).toEqual(once)
  })

  test('two cards at one bank keep their own deals', () => {
    const two = merged(first, share('chase', [PETS]), OTHER_CHASE)
    expect(stores(two)).toEqual(['Corner Fork', 'Harbor Drug'])
    expect(stores(two, OTHER_CHASE)).toEqual(['Northside Pets'])
    expect(stores(chase(two, [FORK]), OTHER_CHASE)).toEqual(['Northside Pets'])
    expect(keepDealCards(two, new Set([OTHER_CHASE]))).toMatchObject({
      deals: [{ store: 'Northside Pets' }],
      reads: [{ cardId: OTHER_CHASE }],
    })
  })

  test('ended deals go, and an end date still ahead outlives a read without one', () => {
    const file = chase(NO_DEALS, [
      { ...DRUG, ends: 'Expires 12/24/26' },
      { ...FORK, ends: 'Expires 1/30/27' },
    ])
    const next = chase(file, [FORK], { status: 'partial' }, LATER)
    expect(stores(next)).toEqual(['Corner Fork'])
    expect(at(next, 'Corner Fork').ends?.date).toBe('2027-01-30')
  })

  test('a deal listed twice is one deal, at the reading that promises least', () => {
    const file = chase(NO_DEALS, [
      { ...DRUG, terms: 'Up to $20 back', added: true },
      { ...DRUG, terms: 'Up to $10 back', ends: '10d left', added: false },
    ])
    expect(at(file, 'Harbor Drug')).toMatchObject({
      cap: 10,
      pageAdded: null,
      ends: { date: '2026-12-31' },
    })
  })
})

describe('I added it, and hidden deals', () => {
  const tapped = tap(chase(NO_DEALS, [DRUG, FORK]), 'Harbor Drug', 'added')

  test('a tap holds through a partial read and one that can not tell', () => {
    expect(isAdded(at(tapped, 'Harbor Drug'))).toBe(true)
    const partial = chase(tapped, [DRUG], { status: 'partial' }, LATER)
    expect(isAdded(at(partial, 'Harbor Drug'))).toBe(true)
    const unsure = chase(tapped, [{ ...DRUG, added: null }], {}, LATER)
    expect(isAdded(at(unsure, 'Harbor Drug'))).toBe(true)
  })

  test('until a full read says otherwise, or the person does', () => {
    expect(isAdded(at(chase(tapped, [DRUG], {}, LATER), 'Harbor Drug'))).toBe(
      false,
    )
    expect(stores(chase(tapped, [FORK], {}, LATER))).toEqual(['Corner Fork'])
    expect(
      isAdded(at(tap(tapped, 'Harbor Drug', 'not-added'), 'Harbor Drug')),
    ).toBe(false)
  })

  test('both hold when a later read only adds terms to the same deal', () => {
    const file = tap(
      tap(
        chase(NO_DEALS, [{ ...DRUG, added: null }, FORK]),
        'Harbor Drug',
        'added',
      ),
      'Corner Fork',
      'hide',
    )
    const next = chase(
      file,
      [
        { ...DRUG, added: null, terms: 'Spend $50 or more. Online only.' },
        { ...FORK, terms: 'Minimum purchase $20 · Up to $5 back' },
      ],
      {},
      LATER,
    )
    expect(at(next, 'Harbor Drug')).toMatchObject({
      minimum: 50,
      channel: 'online',
      personAdded: true,
    })
    expect(at(next, 'Corner Fork')).toMatchObject({ minimum: 20, hidden: true })
  })

  test('but not when it could be another deal', () => {
    const start = (deals: unknown[]) => {
      const file = chase(NO_DEALS, deals)
      return {
        ...file,
        deals: file.deals.map((d) => ({ ...d, personAdded: true })),
      }
    }
    const loose = { ...DRUG, added: null }
    const on50 = { ...loose, terms: 'Spend $50 or more' }
    const on90 = { ...loose, terms: 'Spend $90 or more' }
    const carried = (before: unknown[], after: unknown[]) =>
      chase(start(before), after, {}, LATER).deals.some((d) => d.personAdded)
    expect(carried([loose], [on50])).toBe(true)
    expect(carried([loose], [on50, on90])).toBe(false)
    expect(carried([on50], [on90])).toBe(false)
    expect(carried([loose], [{ ...on50, amount: '15% back' }])).toBe(false)
    expect(carried([{ ...loose, terms: 'In store only' }], [on50])).toBe(false)
  })

  test('a hidden deal stays hidden while that deal is listed', () => {
    const hidden = tap(tapped, 'Harbor Drug', 'hide')
    const same = chase(hidden, [DRUG, FORK], {}, LATER)
    expect(at(same, 'Harbor Drug').hidden).toBe(true)
    const better = chase(hidden, [{ ...DRUG, amount: '15% back' }], {}, LATER)
    expect(at(better, 'Harbor Drug').hidden).toBe(false)
    const gone = chase(hidden, [FORK], {}, LATER)
    expect(at(chase(gone, [DRUG], {}, LATER), 'Harbor Drug').hidden).toBe(false)
    expect(at(tap(hidden, 'Harbor Drug', 'show'), 'Harbor Drug').hidden).toBe(
      false,
    )
  })
})

describe("a card's offers page and its added page", () => {
  const FOX = deal('Little Fox Books', 'Spend $50 or more, earn $10 back')
  const preview = { ...FOX, added: true }
  const amex = (
    file: DealsFile,
    deals: unknown[],
    more: Partial<Share> = {},
    today = TODAY,
  ) => merged(file, share('amex', deals, more), AMEX, today)
  const added = { page: 'added' }
  const listed = { ...preview, terms: 'Online only.', ends: 'Expires 1/30/27' }

  test('a preview alone is an added deal', () => {
    const file = amex(NO_DEALS, [preview, DRUG])
    expect(isAdded(at(file, 'Little Fox Books'))).toBe(true)
  })

  test('the added page takes the place of the preview, in either order', () => {
    for (const file of [
      amex(amex(NO_DEALS, [preview, DRUG]), [listed], added),
      amex(amex(NO_DEALS, [listed], added), [preview, DRUG]),
    ]) {
      expect(stores(file, AMEX)).toEqual(['Harbor Drug', 'Little Fox Books'])
      expect(at(file, 'Little Fox Books')).toMatchObject({
        page: 'added',
        pageAdded: true,
        channel: 'online',
        ends: { date: '2027-01-30' },
      })
    }
  })

  test("the offers page doesn't take away what the added page listed", () => {
    const file = amex(amex(NO_DEALS, [listed], added), [DRUG], {}, LATER)
    expect(stores(file, AMEX)).toEqual(['Harbor Drug', 'Little Fox Books'])
  })

  test("a full added page takes away what it doesn't list", () => {
    const start = tap(
      amex(NO_DEALS, [preview, DRUG, FORK]),
      'Harbor Drug',
      'added',
    )
    const next = amex(start, [{ ...FORK, added: true }], added, LATER)
    expect(stores(next, AMEX)).toEqual(['Corner Fork', 'Harbor Drug'])
    expect(isAdded(at(next, 'Corner Fork'))).toBe(true)
    expect(isAdded(at(next, 'Harbor Drug'))).toBe(false)
  })
})

describe('what is refused', () => {
  const refused = (
    shared: unknown,
    saved: unknown = NO_DEALS,
    today = TODAY,
  ) => {
    const result = mergeDeals(saved, shared, {
      cardId: CHASE,
      readOn: today,
      today,
    })
    return result.ok ? null : result.reason
  }
  const good = share('chase', [DRUG])

  test('a share in another format', () => {
    expect(refused(good)).toBeNull()
    for (const bad of [
      null,
      'text',
      {},
      { ...good, format: 2 },
      { ...good, bank: 'other' },
      { ...good, page: 'home' },
      { ...good, status: 'unreadable' },
      { ...good, pageSays: -1 },
      { ...good, deals: 'none' },
      { ...good, extra: true },
    ])
      expect(refused(bad)).toBe('share')
    expect(refused(good, NO_DEALS, '12/21/26')).toBe('share')
    expect(refused(good, NO_DEALS, '2026-02-30')).toBe('share')
  })

  test('a share of mostly malformed deals, or of none', () => {
    const bad = [
      { ...DRUG, added: 'yes' },
      { ...DRUG, store: '' },
      { ...DRUG, amount: '' },
      { ...DRUG, amount: '-$5 back' },
      { ...DRUG, channel: 'phone' },
      { store: 'Harbor Drug', amount: '10% back' },
      { ...DRUG, account: '1' },
    ]
    for (const d of bad) expect(refused(share('chase', [d]))).toBe('deals')
    expect(refused(share('chase', []))).toBe('deals')
    for (const pageSays of [0, 40])
      expect(refused(share('chase', [], { pageSays }))).toBe('deals')
  })

  test("a saved file that can't be read is never written over or read as empty", () => {
    for (const saved of [{}, 'x', { ...NO_DEALS, format: 2 }, { format: 1 }]) {
      expect(dealsFile(saved)).toBeNull()
      expect(refused(good, saved)).toBe('saved')
    }
    expect(dealsFile(null)).toEqual(NO_DEALS)
    const file = chase(NO_DEALS, [DRUG])
    expect(dealsFile(JSON.parse(JSON.stringify(file)))).toEqual(file)
  })
})
