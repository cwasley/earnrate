import { beforeAll, describe, expect, test } from 'vitest'
import {
  answer,
  dealsAtStore,
  dealsScreen,
  editDeal,
  keepDeals,
  saveDeals,
  suggest,
  useCatalog,
} from '../ios/engine/entry.ts'
import { loadCatalog } from '../src/data/load.ts'
import { NO_DEALS } from '../src/engine/deals.ts'
import {
  AMEX,
  CHASE,
  deal,
  saved,
  share,
  TODAY,
  USBANK,
  WALLET,
} from './golden/deals-fixtures.ts'

const catalog = await loadCatalog()
beforeAll(() => {
  useCatalog(catalog)
})

const FILE = saved({
  [AMEX]: [
    deal('Corner Fork', 'Spend $30, earn $6 back', {
      added: true,
      ends: 'Expires 2/2/27',
    }),
    deal('Harbor Drug', 'Spend $25, earn $5 back', { ends: 'Expires 1/30/27' }),
    deal('Little Fox Books', 'Spend $50, earn $10 back', {
      added: true,
      ends: 'Expires 12/25/26',
    }),
    deal('Maple Market', 'Spend $40, earn $5 back', {
      added: true,
      ends: 'Expires 12/26/26',
    }),
  ],
  [CHASE]: [
    deal('Harbor Drug', '10% back'),
    deal('Oak & Ember', '7% back', { added: true, ends: '9d left' }),
  ],
  [USBANK]: [
    deal('Bluebird Coffee', '5% back'),
    deal('Northside Pets', '10% back', { added: true }),
  ],
})

const screen = (more: Partial<Parameters<typeof dealsScreen>[0]> = {}) => {
  const shown = dealsScreen({
    deals: FILE,
    wallet: WALLET,
    today: TODAY,
    ...more,
  })
  if (shown === null) throw new Error('No screen.')
  return shown
}

describe('the Deals page', () => {
  test('all of them, by store', () => {
    const { rows, count, filters } = screen()
    expect(count).toBe(8)
    expect(
      rows.map((r) => [r.store, r.card.name, r.amount, r.added, r.detail]),
    ).toEqual([
      ['Bluebird Coffee', 'U.S. Bank Cash+', '5% back', false, null],
      [
        'Corner Fork',
        'Amex Blue Cash Everyday',
        '$6 back on $30',
        true,
        'Ends Feb 2',
      ],
      [
        'Harbor Drug',
        'Amex Blue Cash Everyday',
        '$5 back on $25',
        false,
        'Ends Jan 30',
      ],
      ['Harbor Drug', 'Chase Freedom Unlimited', '10% back', false, null],
      [
        'Little Fox Books',
        'Amex Blue Cash Everyday',
        '$10 back on $50',
        true,
        'Ends Fri',
      ],
      [
        'Maple Market',
        'Amex Blue Cash Everyday',
        '$5 back on $40',
        true,
        'Ends Sat',
      ],
      ['Northside Pets', 'U.S. Bank Cash+', '10% back', true, null],
      [
        'Oak & Ember',
        'Chase Freedom Unlimited',
        '7% back',
        true,
        '9 days left',
      ],
    ])
    expect(filters.map((f) => f.label)).toEqual([
      'All',
      'Added',
      'Ends soon',
      'Amex',
      'Chase',
      'U.S. Bank',
    ])
  })

  test("a deal the person marked can be taken back, a bank's own can't", () => {
    const [first] = screen({ query: 'harb' }).rows
    const marked = editDeal({
      deals: FILE,
      key: first?.key ?? '',
      edit: 'added',
    })
    if (!marked.ok) throw new Error('Not saved')
    const rows = screen({ deals: marked.deals }).rows
    expect(rows.filter((r) => r.marked).map((r) => r.key)).toEqual([first?.key])
    expect(rows.filter((r) => r.added).length).toBeGreaterThan(1)
    expect(screen().rows.some((r) => r.marked)).toBe(false)
  })

  test('its filters and search', () => {
    const names = (more: Parameters<typeof screen>[0]) =>
      screen(more).rows.map((r) => r.store)
    expect(names({ filter: 'added' })).toEqual([
      'Little Fox Books',
      'Maple Market',
      'Oak & Ember',
      'Corner Fork',
      'Northside Pets',
    ])
    expect(names({ filter: 'soon' })).toEqual([
      'Little Fox Books',
      'Maple Market',
    ])
    expect(names({ filter: 'chase' })).toEqual(['Harbor Drug', 'Oak & Ember'])
    expect(names({ query: 'harb' })).toEqual(['Harbor Drug', 'Harbor Drug'])
    expect(names({ query: 'rug' })).toEqual([])
    expect(screen({ query: 'zzz' }).empty).toBe('No deals saved for zzz.')
  })

  test("My wallet's block, and each bank's last read", () => {
    const { soon, updated, banks } = screen()
    expect(soon.map((d) => [d.store, d.amount, d.ends])).toEqual([
      ['Little Fox Books', '$10 back', 'ends Fri'],
      ['Maple Market', '$5 back', 'ends Sat'],
    ])
    expect(updated).toMatchObject({ text: 'Updated Dec 21', due: false })
    expect(screen({ today: '2027-01-20' }).updated).toMatchObject({
      from: 'From Dec 21',
      due: true,
    })
    expect(
      banks.map((b) => [b.name, b.cards[0]?.count, b.cards[0]?.read?.text]),
    ).toEqual([
      ['Amex', 4, 'Dec 21'],
      ['Chase', 2, 'Dec 21'],
      ['U.S. Bank', 2, 'Dec 21'],
    ])
  })

  test('hidden deals and cards no longer held are left out', () => {
    const [first] = screen().rows
    const hidden = editDeal({
      deals: FILE,
      key: first?.key ?? '',
      edit: 'hide',
    })
    if (!hidden.ok) throw new Error('Not hidden.')
    expect(screen({ deals: hidden.deals }).count).toBe(7)
    const wallet = { ...WALLET, cards: [{ id: CHASE }] }
    expect(screen({ wallet }).count).toBe(2)
    const kept = keepDeals({ deals: FILE, wallet })
    expect(kept.ok && kept.deals.deals.length).toBe(2)
  })

  test('nothing saved yet, and a file that can not be read', () => {
    expect(screen({ deals: null })).toMatchObject({ count: 0, updated: null })
    expect(
      dealsScreen({ deals: { format: 9 }, wallet: WALLET, today: TODAY }),
    ).toBeNull()
    expect(keepDeals({ deals: {}, wallet: WALLET })).toEqual({ ok: false })
  })
})

describe('saving a share', () => {
  const save = (cardId: string, more: object = {}) =>
    saveDeals({
      share: share('chase', [deal('Harbor Drug', '10% back')], {
        status: 'partial',
        pageSays: 112,
      }),
      cardId,
      wallet: WALLET,
      readOn: TODAY,
      today: TODAY,
      ...more,
    })

  test('says what it read of the page', () => {
    expect(save(CHASE)).toMatchObject({
      ok: true,
      saved: 1,
      pageSays: 112,
      full: false,
    })
  })

  test("refuses a card that isn't held, or is another bank's", () => {
    const refused = { ok: false, reason: 'card' }
    expect(save(AMEX)).toEqual(refused)
    expect(save('chase-sapphire-preferred')).toEqual(refused)
    expect(save('no-such-card')).toEqual(refused)
    expect(save(CHASE, { wallet: null })).toEqual(refused)
    expect(save(CHASE, { share: null })).toEqual(refused)
  })
})

describe('Siri', () => {
  const say = (query: string, more: object = {}) =>
    dealsAtStore({ query, deals: FILE, wallet: WALLET, today: TODAY, ...more })

  test('names each deal, its card and whether to add it first', () => {
    expect(say('Harbor Drug')?.title).toBe('Harbor Drug')
    expect(say('Harbor Drug')?.say).toBe(
      'Yes, two. $5 back on $25 with Amex Blue Cash Everyday, and 10% back with Chase Freedom Unlimited. Add either one first.',
    )
    expect(say('Harbor Drug')?.rows.map((r) => [r.figure, r.detail])).toEqual([
      ['$5', 'Not added · Ends Jan 30'],
      ['10%', 'Not added'],
    ])
    expect(say('Northside Pets')?.say).toBe(
      "Yes, one. 10% back with U.S. Bank Cash+. It's added.",
    )
    expect(say('Bluebird Coffee')?.say).toBe(
      'Yes, one. 5% back with U.S. Bank Cash+. Add it in U.S. Bank first.',
    )
  })

  test('some added and some not, or more than two', () => {
    const file = saved({
      [CHASE]: [deal('Harbor Drug', '10% back')],
      [AMEX]: [
        deal('Harbor Drug', '6% back, up to $20', {
          added: true,
          channel: 'online',
        }),
      ],
    })
    expect(say('Harbor Drug', { deals: file })?.say).toBe(
      'Yes, two. 6% back, up to $20, with Amex Blue Cash Everyday, online only, already added. 10% back with Chase Freedom Unlimited, not added yet.',
    )
  })

  test('none, none yet, and a month old', () => {
    expect(say('Fern Bakery')).toMatchObject({
      say: 'None saved for Fern Bakery. You last updated on Dec 21.',
      rows: [],
      empty: { title: 'No deals saved', detail: 'Updated Dec 21' },
    })
    expect(say('Fern Bakery', { deals: NO_DEALS })?.say).toBe(
      'No deals saved yet. Add them from My wallet in earnrate.',
    )
    expect(say('Northside Pets', { today: '2027-01-21' })?.say).toBe(
      "None right now for Northside Pets. You had 10% back with U.S. Bank Cash+ on Dec 21. See if it's still there.",
    )
  })
})

describe('the search box', () => {
  const texts = (query: string, deals?: unknown) =>
    suggest({
      query,
      today: TODAY,
      ...(deals === undefined ? {} : { deals }),
    }).suggestions

  test('stores with a deal go below the ones earnrate knows', () => {
    for (const query of ['har', 'c', 'ma', 'zzz', '', 'cvs 20', 'harbor'])
      expect(
        texts(query, FILE).filter(
          (s) => !FILE.deals.some((d) => d.store === s.text),
        ),
      ).toEqual(texts(query))
    expect(texts('harbor', FILE).at(-1)).toMatchObject({
      text: 'Harbor Drug',
      kind: 'store',
    })
    expect(texts('little fox $62', FILE)[0]).toMatchObject({
      text: 'Little Fox Books',
      query: 'Little Fox Books $62',
    })
    expect(texts('northside', FILE)).toMatchObject([
      { text: 'Northside Pets', kind: 'store' },
      { text: 'northside', kind: 'search' },
    ])
  })

  test('a store earnrate knows is suggested once', () => {
    const file = saved({ [CHASE]: [deal('CVS', '10% back')] })
    expect(texts('cvs', file)).toEqual(texts('cvs'))
  })
})

test('no words show an id, a minus sign or a placeholder', () => {
  const queries = [...new Set(FILE.deals.map((d) => d.store))]
  const said: string[] = []
  const collect = (value: unknown, key = '') => {
    if (typeof value === 'string') {
      if (
        !['key', 'id', 'cardId', 'bank', 'day', 'color', 'chip'].includes(key)
      )
        said.push(value)
    } else if (Array.isArray(value))
      value.forEach((v) => {
        collect(v, key)
      })
    else if (value !== null && typeof value === 'object')
      for (const [k, v] of Object.entries(value)) collect(v, k)
  }
  for (const today of [TODAY, '2027-01-21']) {
    const screenOf = screen({ today })
    collect({ ...screenOf, filters: screenOf.filters.map((f) => f.label) })
    for (const store of queries) {
      collect(
        dealsAtStore({ query: store, deals: FILE, wallet: WALLET, today }),
      )
      for (const amount of ['', ' $10', ' $62'])
        collect(
          answer({
            query: `${store}${amount}`,
            deals: FILE,
            wallet: WALLET,
            today,
          }).deals,
        )
    }
  }
  expect(said.length).toBeGreaterThan(200)
  for (const line of said)
    expect(line).not.toMatch(
      /[−|]|-\$?\d|undefined|null|NaN|in_store|usbank|chase-|amex-|\d{4}-\d{2}/,
    )
})
