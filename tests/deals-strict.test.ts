import { beforeAll, describe, expect, test } from 'vitest'
import {
  answer,
  dealNamedAt,
  dealsAtStore,
  dealsScreen,
  keepDeals,
  saveDeals,
  useCatalog,
} from '../ios/engine/entry.ts'
import { loadCatalog } from '../src/data/load.ts'
import {
  isAdded,
  NO_DEALS,
  parseTerms,
  type DealsFile,
} from '../src/engine/deals.ts'
import {
  AMEX,
  CHASE,
  deal,
  share,
  TODAY,
  USBANK,
  WALLET,
  type SharedDeal,
} from './golden/deals-fixtures.ts'

const catalog = await loadCatalog()
beforeAll(() => {
  useCatalog(catalog)
})

const file = (
  deals: SharedDeal[],
  { readOn = TODAY, today = TODAY, cardId = AMEX, wallet = WALLET } = {},
): DealsFile => {
  const result = saveDeals({
    share: share('amex', deals),
    cardId,
    wallet,
    readOn,
    today,
  })
  if (!result.ok) throw new Error(`Not saved: ${result.reason}`)
  return result.deals
}

type Asked = Partial<Parameters<typeof answer>[0]> & {
  channel?: 'online' | 'in_store'
}
const ask = (query: string, deals: DealsFile, more: Asked = {}) =>
  answer({ query, wallet: WALLET, today: TODAY, deals, ...more }).deals ?? null

// What an added deal at Best Buy says it's worth on an amount.
const worth = (
  amount: string,
  terms: string | null,
  spend: number,
  more: Partial<SharedDeal> = {},
  asked: Asked = {},
) => {
  const shown = ask(
    `Best Buy $${String(spend)}`,
    file([deal('Best Buy', amount, { terms, added: true, ...more })]),
    asked,
  )
  return {
    lead: shown?.lead?.figure ?? null,
    pays: shown?.rows[0]?.pays ?? null,
    shown: shown !== null,
  }
}
const NOTHING = { lead: null, pays: null, shown: true }

describe('no dollars from terms that are not all understood', () => {
  test.each<[string, string | null, number]>([
    ['5% back on purchases up to $500', null, 1000],
    ['Spend $50, earn 5% back on purchases up to $500', null, 1000],
    ['5% back', 'Spend $50 or more. 5% back on purchases, up to $500', 1000],
    ['10% back', 'Spend $50 or more, max $200.', 1000],
    ['10% back', 'Get 10% back on eligible purchases, max $200.', 1000],
    ['10% back', 'Minimum purchase $50 · Up to $200', 1000],
    ['Spend $50 or more on 3 separate purchases, get $30 back', null, 60],
    ['$30 back', 'Spend $50 or more on 3 separate purchases', 60],
    ['Spend $50 or more 3 times, get $30 back', null, 60],
    ['$30 back', 'Spend $50 or more 3 times', 60],
    ['Spend $50 or more each month for 3 months, get $30 back', null, 60],
    ['Spend $50 or more, get $10 back', 'On your card', 60],
    ['Spend $50 or more, get $10 back', 'Limit 1 per household', 60],
    ['Spend $50 or more, get $10 back', 'Not valid on sale items.', 60],
    ['Spend $50 or more, get $10 back', 'At participating locations', 60],
    ['Spend $50 or more, get $10 back', 'Valid at bestbuybusiness.com', 60],
    ['Spend $50 or more at Best Buy Express, get $10 back', null, 60],
    ['Spend $50 or more, get $10 back', 'Starts 1/5/2027', 60],
    ['Spend $50 or more, get $10 back', 'Offer valid in December', 60],
  ])('%s · %s', (amount, terms, spend) => {
    expect(worth(amount, terms, spend)).toEqual(NOTHING)
  })

  test('a percent with no minimum shown is treated as dollars with none', () => {
    expect(worth('10% back, up to $50', null, 100)).toEqual(NOTHING)
    expect(worth('$10 back', null, 100)).toEqual(NOTHING)
    expect(worth('Spend $50, get 10% back, up to $50', null, 100).lead).toBe(
      '$10 back',
    )
  })

  test('terms that are all understood still count', () => {
    for (const terms of [
      'Terms apply.',
      'Spend $50 or more at Best Buy, get $10 back.',
      'Offer valid online or in store · Expires 1/30/2027',
    ])
      expect(worth('Spend $50 or more, get $10 back', terms, 60).lead).toBe(
        '$10 back',
      )
  })
})

describe('a footnote mark is never a digit', () => {
  test.each<[string, string | null]>([
    ['$10¹ back', 'Spend $50 or more'],
    ['$10₁ back', 'Spend $50 or more'],
    ['$¹10 back', 'Spend $50 or more'],
    ['$10① back', 'Spend $50 or more'],
    ['$10⒈ back', 'Spend $50 or more'],
    ['$10½ back', 'Spend $50 or more'],
    ['1¹% back', 'Spend $50 or more, up to $500 back'],
    ['10% back', 'Spend $50 or more, up to $25² back'],
    ['10% back', 'Spend $50 or more. 10% back, up to $25²'],
    ['$10 back', 'Spend $5⁰ or more'],
    ['$10 back', 'Spend $50 or more. Expires 1/3¹'],
  ])('%s · %s', (amount, terms) => {
    expect(worth(amount, terms, 1000)).toEqual(NOTHING)
  })

  test('nor in an end date', () => {
    const [saved] = file([
      deal('Best Buy', '$10 back', { ends: '1¹ days left' }),
    ]).deals
    expect(saved).toMatchObject({ ends: null, endsText: '1¹ days left' })
  })

  test('whatever character it is', () => {
    const wrong: string[] = []
    for (let code = 0x80; code < 0x20000; code++) {
      const mark = String.fromCodePoint(code)
      if (/\p{Nd}|\p{Cs}/u.test(mark) || !/\d/.test(mark.normalize('NFKC')))
        continue
      const { reward, cap, minimum } = parseTerms(
        '10% back',
        `Spend $50${mark} or more, up to $25${mark} back. Up to $25${mark}`,
        { store: 'Best Buy', seen: TODAY },
      )
      const own = parseTerms(`$10${mark} back`, null, {
        store: 'Best Buy',
        seen: TODAY,
      })
      if (reward === null || cap !== null || minimum !== null || own.reward)
        wrong.push(mark)
    }
    expect(wrong).toEqual([])
  })

  test('full-width digits are digits', () => {
    expect(worth('＄１０ back', 'Spend ＄５０ or more', 60).lead).toBe(
      '$10 back',
    )
  })
})

describe('an end date in the terms', () => {
  test.each([
    'Spend $50 or more by 12/1/2026, get $10 back',
    'Spend $50 or more. Offer valid through 12/1/2026.',
    'Spend $50 or more · Expires Dec 1, 2026',
    'Spend $50 or more. New customers only. Offer ends 12/1/26.',
    'Spend $50 or more. Offer expired on 12/1/2026.',
  ])('%s has ended', (terms) => {
    expect(worth('$10 back', terms, 60).shown).toBe(false)
  })

  test('terms about other offers do not end this one', () => {
    const terms = "Spend $50 or more. Expired offers can't be used."
    expect(worth('$10 back', terms, 60)).toEqual(NOTHING)
  })

  test('one still ahead is shown, and the sooner of two counts', () => {
    const ends = (terms: string, own: string | null) =>
      file([deal('Best Buy', '$10 back', { terms, ends: own })]).deals[0]?.ends
        ?.date
    const by = 'Spend $50 or more by 1/5/2027, get $10 back'
    expect(ends(by, null)).toBe('2027-01-05')
    expect(ends(by, 'Expires 1/30/27')).toBe('2027-01-05')
    expect(ends(by, 'Expires 1/2/27')).toBe('2027-01-02')
  })

  test.each([
    'Expired 12/01/2026',
    'Expired',
    'Offer ended Dec 20',
    'Expired 12/21/2026',
  ])('“%s” is never current', (ends) => {
    expect(
      worth('Spend $50 or more, get $10 back', null, 60, { ends }).shown,
    ).toBe(false)
  })
})

describe('one way of buying', () => {
  // Blue Cash Everyday is itself the pick online, so its deal has no pick to
  // go above.
  const gold = {
    cardId: 'amex-gold',
    wallet: { ...WALLET, cards: [{ id: CHASE }, { id: 'amex-gold' }] },
  }
  const only = (
    terms: string | null,
    more: Partial<SharedDeal>,
    asked: Asked,
  ) => {
    const amount = 'Spend $50 or more, get $10 back'
    const saved = file(
      [deal('Best Buy', amount, { terms, added: true, ...more })],
      gold,
    )
    const shown = ask('Best Buy $60', saved, { wallet: gold.wallet, ...asked })
    return {
      lead: shown?.lead?.figure ?? null,
      pays: shown?.rows[0]?.pays ?? null,
      shown: shown !== null,
    }
  }

  test('leads only when the purchase is known to be that kind', () => {
    for (const [terms, more] of [
      ['Online only', {}],
      [null, { channel: 'online' }],
      ['Valid only on purchases made online at bestbuy.com', {}],
    ] as [string | null, Partial<SharedDeal>][]) {
      expect(only(terms, more, {})).toEqual(NOTHING)
      expect(only(terms, more, { channel: 'in_store' }).lead).toBeNull()
      expect(only(terms, more, { channel: 'online' }).lead).toBe('$10 back')
    }
    expect(only('In-store purchases only', {}, {})).toEqual(NOTHING)
    expect(only('In store only', {}, { channel: 'online' }).lead).toBeNull()
    expect(only('In store only', {}, { channel: 'in_store' }).lead).toBe(
      '$10 back',
    )
  })

  test('“Not online only” is not online only', () => {
    for (const channel of [null, 'online'] as const) {
      const [row] =
        ask(
          'Best Buy',
          file([
            deal('Best Buy', 'Spend $50 or more, get $10 back', {
              terms: 'Not online only',
              channel,
            }),
          ]),
        )?.rows ?? []
      expect(row?.sub).toBe('Add it in Amex first.')
    }
    expect(only('Not online only', {}, { channel: 'online' })).toEqual(NOTHING)
  })
})

describe('a share saved days after it was read', () => {
  const TWO_LEFT = deal('Best Buy', 'Spend $50 or more, get $10 back', {
    added: true,
    ends: '2d left',
  })

  test('its days left count from the day it was read', () => {
    const late = file([TWO_LEFT, deal('Harbor Drug', '5% back')], {
      today: '2026-12-27',
    })
    expect(late.deals.map((d) => [d.store, d.seen])).toEqual([
      ['Harbor Drug', TODAY],
    ])
    const next = file([TWO_LEFT], { today: '2026-12-22' })
    expect(next.deals[0]?.ends?.date).toBe('2026-12-23')
    expect(ask('Best Buy $60', next, { today: '2026-12-28' })).toBeNull()
  })

  test('one read after today, or on no day, is refused', () => {
    const save = (readOn: string) =>
      saveDeals({
        share: share('amex', [TWO_LEFT]),
        cardId: AMEX,
        wallet: WALLET,
        readOn,
        today: TODAY,
      })
    const refused = { ok: false, reason: 'share' }
    expect(save('2026-12-22')).toEqual(refused)
    expect(save('')).toEqual(refused)
    expect(save(undefined as unknown as string)).toEqual(refused)
    expect(save(TODAY).ok).toBe(true)
  })

  describe("one read before the page's last read is refused", () => {
    const save = (
      deals: unknown,
      listed: SharedDeal[],
      readOn: string,
      more: Parameters<typeof share>[2] = {},
    ) =>
      saveDeals({
        deals,
        share: share('amex', listed, more),
        cardId: AMEX,
        wallet: WALLET,
        readOn,
        today: TODAY,
      })
    const kept = (...args: Parameters<typeof save>) => {
      const result = save(...args)
      if (!result.ok) throw new Error(result.reason)
      return result.deals
    }
    const DROPPED = { ...TWO_LEFT, ends: null }
    const OTHER = deal('Harbor Drug', '5% back')
    const refused = { ok: false, reason: 'older' }

    test('so a deal the last read dropped stays gone', () => {
      const before = kept(null, [DROPPED, OTHER], '2026-12-10')
      expect(ask('Best Buy $60', before)?.lead?.figure).toBe('$10 back')
      const now = kept(before, [OTHER], '2026-12-20')
      expect(ask('Best Buy $60', now)).toBeNull()
      for (const status of ['full', 'partial'])
        expect(save(now, [DROPPED], '2026-12-12', { status })).toEqual(refused)
    })

    test('also when a partial read came after the full one', () => {
      const full = kept(null, [OTHER], '2026-12-19')
      const now = kept(full, [OTHER], '2026-12-20', { status: 'partial' })
      expect(save(now, [DROPPED], '2026-12-12')).toEqual(refused)
    })

    test('but not one of the same day, or of the other page', () => {
      const now = kept(null, [OTHER], '2026-12-20')
      const same = kept(now, [DROPPED], '2026-12-20')
      expect(same.deals.map((d) => d.store)).toEqual(['Best Buy'])
      expect(
        kept(now, [DROPPED], '2026-12-12', { page: 'added' }).deals.map(
          (d) => d.store,
        ),
      ).toEqual(['Harbor Drug', 'Best Buy'])
    })
  })
})

// Shares of the card's two pages, saved in the order given.
type Read = { page?: string; readOn?: string; status?: string }
const saveAll = (
  reads: [SharedDeal[], Read?][],
  today = TODAY,
): ReturnType<typeof saveDeals> =>
  reads.reduce<ReturnType<typeof saveDeals>>(
    (before, [deals, { readOn = today, ...more } = {}]) => {
      if (!before.ok) throw new Error(before.reason)
      return saveDeals({
        deals: before.deals,
        share: share('amex', deals, more),
        cardId: AMEX,
        wallet: WALLET,
        readOn,
        today,
      })
    },
    { ok: true, deals: NO_DEALS, saved: 0, pageSays: null, full: true },
  )
const savedAll = (...args: Parameters<typeof saveAll>): DealsFile => {
  const result = saveAll(...args)
  if (!result.ok) throw new Error(result.reason)
  return result.deals
}
const inStore = (deals: DealsFile, spend = 60, today = TODAY) =>
  ask(`Best Buy $${String(spend)}`, deals, { channel: 'in_store', today })?.lead
    ?.figure ?? null

describe("one deal on a card's two pages keeps every limit", () => {
  const ADDED: Read = { page: 'added' }
  const bare = (more: Partial<SharedDeal> = {}) =>
    deal('Best Buy', 'Spend $50, get $10 back', { added: true, ...more })
  const offer = (terms: string | null, more: Partial<SharedDeal> = {}) =>
    deal('Best Buy', '$10 back', { terms, added: null, ...more })
  const orders = (offers: SharedDeal[], added: SharedDeal[], today = TODAY) => [
    savedAll([[offers], [added, ADDED]], today),
    savedAll([[added, ADDED], [offers]], today),
  ]

  test('with no limits on either page it leads', () => {
    for (const deals of orders([offer('Spend $50 or more')], [bare()])) {
      expect(deals.deals).toHaveLength(1)
      expect(inStore(deals)).toBe('$10 back')
    }
  })

  test.each<[string, Partial<DealsFile['deals'][number]>]>([
    ['Spend $50 or more. Online only.', { channel: 'online', unclear: false }],
    ['Spend $50 or more. Excludes gift cards.', { unclear: true }],
  ])('%s', (terms, kept) => {
    for (const deals of orders([offer(terms)], [bare()])) {
      expect(deals.deals).toHaveLength(1)
      expect(deals.deals[0]).toMatchObject({ minimum: 50, terms, ...kept })
      expect(deals.deals.every(isAdded)).toBe(true)
      expect(inStore(deals)).toBeNull()
    }
  })

  test('also when either page is read again without its terms', () => {
    const online = offer('Spend $50 or more. Online only.')
    for (const again of [
      [[bare()], ADDED],
      [[bare({ added: null })], {}],
    ] as [SharedDeal[], Read][])
      for (const reads of [
        [[[online]], [[bare()], ADDED], again],
        [[[bare()], ADDED], [[online]], again],
      ] as [SharedDeal[], Read?][][]) {
        const deals = savedAll(reads)
        expect(deals.deals).toHaveLength(1)
        expect(inStore(deals)).toBeNull()
      }
  })

  test('and when one page is read twice, the second time without terms', () => {
    for (const status of ['full', 'partial']) {
      const deals = savedAll([
        [[bare({ terms: 'Online only.' })]],
        [[bare()], { status }],
      ])
      expect(deals.deals).toMatchObject([{ channel: 'online' }])
      expect(inStore(deals)).toBeNull()
    }
  })

  test('whichever share is saved first', () => {
    const online = offer('Spend $50 or more. Online only.')
    const deals = savedAll([
      [[bare()], { ...ADDED, readOn: '2026-12-20' }],
      [[online], { readOn: '2026-12-12' }],
    ])
    expect(deals.deals).toMatchObject([
      { channel: 'online', pageAdded: true, seen: '2026-12-20' },
    ])
    expect(inStore(deals)).toBeNull()
  })

  test('a minimum, a cap and an end only one page gives', () => {
    const percent = (terms: string | null, more: Partial<SharedDeal> = {}) =>
      deal('Best Buy', '10% back', { terms, added: null, ...more })
    for (const deals of [
      ...orders(
        [percent('Spend $50 or more', { ends: 'Expires 1/5/27' })],
        [percent('Up to $25 back', { added: true })],
      ),
      ...orders(
        [percent('Up to $25 back')],
        [percent('Spend $50 or more', { added: true, ends: 'Expires 1/5/27' })],
      ),
    ])
      expect(deals.deals).toMatchObject([
        {
          minimum: 50,
          cap: 25,
          unclear: false,
          ends: { date: '2027-01-05' },
        },
      ])
    for (const deals of orders(
      [offer('Spend $50 or more', { ends: 'While supplies last' })],
      [bare()],
    ))
      expect(inStore(deals)).toBeNull()
  })

  test('two that contradict each other are unclear, at the lesser of each', () => {
    const percent = (cap: number, ends: string, added: boolean | null) =>
      deal('Best Buy', '10% back', {
        terms: `Spend $50 or more, up to $${String(cap)} back`,
        ends,
        added,
      })
    for (const deals of [
      ...orders(
        [percent(20, 'Expires 1/30/27', null)],
        [percent(30, 'Expires 1/30/27', true)],
      ),
      ...orders(
        [percent(20, 'Expires 1/30/27', null)],
        [percent(20, 'Expires 2/28/27', true)],
      ),
    ]) {
      expect(deals.deals).toMatchObject([
        { cap: 20, unclear: true, ends: { date: '2027-01-30' } },
      ])
      expect(inStore(deals, 200)).toBeNull()
    }
    // The added page's one could be either of these.
    for (const deals of orders(
      [
        offer('Spend $50 or more. Online only.'),
        offer('Spend $50 or more. In store only.'),
      ],
      [bare()],
    )) {
      expect(deals.deals).toMatchObject([{ unclear: true, channel: null }])
      expect(inStore(deals)).toBeNull()
    }
  })

  test('the same shares again change nothing', () => {
    const reads: [SharedDeal[], Read?][] = [
      [[offer('Spend $50 or more. Online only.', { ends: 'Expires 1/5/27' })]],
      [[bare({ ends: 'Expires 1/30/27' })], ADDED],
    ]
    for (const order of [reads, reads.toReversed()]) {
      const once = savedAll(order)
      for (const more of reads)
        expect(savedAll([...order, more]).deals).toEqual(once.deals)
    }
  })

  test('days left, counted a day apart, are one end', () => {
    for (const deals of orders(
      [offer('Spend $50 or more', { ends: '9 days left' })],
      [bare({ ends: 'Expires 12/31/26' })],
    ))
      expect(deals.deals).toMatchObject([
        { unclear: false, ends: { date: '2026-12-30' } },
      ])
  })

  test('a later read of the same page can still extend a deal', () => {
    const deals = savedAll([
      [[bare({ ends: 'Expires 12/23/26' })], { readOn: '2026-12-10' }],
      [[bare({ ends: 'Expires 1/30/27' })]],
    ])
    expect(deals.deals).toMatchObject([
      { unclear: false, ends: { date: '2027-01-30' } },
    ])
    expect(inStore(deals)).toBe('$10 back')
  })
})

describe('copies of one deal that disagree', () => {
  const copies = (...added: (boolean | null)[]) =>
    added.map((a) => deal('Best Buy', 'Spend $50, get $10 back', { added: a }))

  test('whatever the order, added stays unknown', () => {
    for (const said of [
      [true, false],
      [true, false, true],
      [false, true, false],
      [true, null, false, true],
    ])
      expect(file(copies(...said)).deals[0]?.pageAdded).toBeNull()
    expect(file(copies(null, true)).deals[0]?.pageAdded).toBe(true)
  })

  test('also when an earlier read said added', () => {
    const again = saveDeals({
      deals: file(copies(true)),
      share: share('amex', copies(true, false, true)),
      cardId: AMEX,
      wallet: WALLET,
      readOn: TODAY,
      today: TODAY,
    })
    expect(again.ok && again.deals.deals[0]?.pageAdded).toBeNull()
  })
})

describe('names of one earnrate merchant that are different businesses', () => {
  const shows = (query: string, store: string) =>
    ask(query, file([deal(store, '10% back')])) !== null

  test.each([
    ['UPS', 'The UPS Store'],
    ['Verizon', 'Verizon Wireless'],
    ['AT&T', 'AT&T Wireless'],
    ['Cox', 'Cox Internet'],
    ['ESPN', 'ESPN+'],
    ['ChatGPT', 'ChatGPT Plus'],
    ['Royal Farms', 'Royal Farms Gas'],
    ['Air Canada', 'Air Canada Rouge'],
    ['ARCO', 'ARCO ampm'],
    ['Resy', 'Resy Pay'],
    ['Foodland', 'Foodland Farms'],
  ])('%s and %s', (a, b) => {
    expect(shows(a, a)).toBe(true)
    expect(shows(b, b)).toBe(true)
    expect(shows(a, b)).toBe(false)
    expect(shows(b, a)).toBe(false)
  })

  test.each([
    ['Viking Ocean Cruises', 'Viking River Cruises'],
    ['Viking', 'Viking River Cruises'],
  ])('%s and %s, which no answer shows a deal for', (a, b) => {
    const lists = (query: string, store: string) =>
      dealNamedAt({
        query,
        deals: file([deal(store, '10% back')]),
        today: TODAY,
      })
    expect(lists(a, a)).toBe(true)
    expect(lists(b, b)).toBe(true)
    expect(lists(a, b)).toBe(false)
    expect(lists(b, a)).toBe(false)
  })

  test.each([
    ['CVS', 'CVS Pharmacy'],
    ['Whole Foods', 'Whole Foods Market'],
    ['wholefoods', 'Whole Foods Market'],
    ["Domino's", "Domino's Pizza"],
    ['Costco', 'Costco Wholesale'],
    ['Total Wine', 'Total Wine & More'],
    ['TJ Max', 'T.J. Maxx'],
    ['Delta', 'Delta Air Lines'],
    ['Enterprise', 'Enterprise Rent-A-Car'],
  ])('but %s is %s', (a, b) => {
    expect(shows(a, b)).toBe(true)
    expect(shows(b, a)).toBe(true)
  })
})

describe('keepDeals', () => {
  test('only a wallet that can be read removes deals', () => {
    const saved = file([deal('Best Buy', '10% back')])
    const refused = { ok: false }
    expect(keepDeals({ deals: saved })).toEqual(refused)
    for (const wallet of [
      null,
      'x',
      {},
      { cards: 'x' },
      { ...WALLET, version: 9 },
    ])
      expect(keepDeals({ deals: saved, wallet })).toEqual(refused)
    expect(keepDeals({ deals: saved, wallet: WALLET })).toEqual({
      ok: true,
      deals: saved,
    })
    expect(
      keepDeals({ deals: saved, wallet: { ...WALLET, cards: [] } }),
    ).toEqual({ ok: true, deals: NO_DEALS })
  })
})

describe('words', () => {
  const say = (deals: DealsFile) =>
    dealsAtStore({ query: 'Best Buy', deals, wallet: WALLET, today: TODAY })
      ?.say

  test("Siri says to check a deal when it isn't known to be added", () => {
    expect(say(file([deal('Best Buy', '10% back', { added: null })]))).toBe(
      "Yes, one. 10% back with Amex Blue Cash Everyday. Check it's added in Amex.",
    )
    expect(
      say(
        file([
          deal('Best Buy', '10% back', { added: null }),
          deal('Best Buy', '5% back', { added: true }),
          deal('Best Buy', '3% back', { added: false }),
        ]),
      ),
    ).toBe(
      "Yes, three. 5% back with Amex Blue Cash Everyday, already added. 10% back with Amex Blue Cash Everyday, but check it's added. 3% back with Amex Blue Cash Everyday, not added yet.",
    )
  })

  test('an amount as written loses its last period', () => {
    const deals = file([deal('Best Buy', 'Up to $50 back.')])
    expect(say(deals)).toBe(
      'Yes, one. Up to $50 back, with Amex Blue Cash Everyday. Add it in Amex first.',
    )
    expect(ask('Best Buy', deals)?.rows[0]?.title).toBe(
      'Up to $50 back, with Amex Blue Cash Everyday',
    )
  })

  test('an unclear deal is shown as written, with no word on what is missing', () => {
    const shown = ask(
      'Best Buy',
      file([
        deal('Best Buy', '10% cash back', { terms: 'New customers only.' }),
      ]),
    )
    expect(shown?.rows[0]?.title).toBe(
      '10% cash back, with Amex Blue Cash Everyday',
    )
    expect(shown?.worked[0]).toMatch(/read Dec 21\. Check its terms\.$/)
  })
})

describe('an unclear deal in the list shows a minimum its terms state', () => {
  const MORE = "More terms on the bank's page."
  const listed = (amount: string, terms: string | null) => {
    const deals = file([deal('Best Buy', amount, { terms })])
    expect(deals.deals[0]?.unclear).toBe(true)
    return dealsScreen({ deals, wallet: WALLET, today: TODAY })?.rows[0]?.amount
  }

  test.each([
    ['$20 back', `Spend $100 or more, get $20 back · ${MORE}`, ' on $100'],
    ['10% cash back', 'Spend $50 or more. New customers only.', ' on $50'],
    ['10% back, up to $20', `Spend $50 or more. ${MORE}`, ', $50 minimum'],
    ...[
      'Must be made in a single purchase.',
      'Valid on one purchase.',
      'Limit 2 items per purchase.',
      'Valid on your first purchase.',
      'Good through 12/31/26 on eligible purchases.',
      'Must post by Dec 12th in one transaction.',
    ].map((rule) => ['$20 back', `Spend $50 or more. ${rule}`, ' on $50']),
  ])('%s · %s', (amount, terms, more) => {
    expect(listed(amount, terms)).toBe(amount + more)
  })

  test.each([
    // The amount has it already.
    ['Spend $25, earn $5 back', MORE],
    // None is stated, or it's one of several.
    ['$20 back', MORE],
    ['$20 back', 'Spend $50 or more. Spend $100 or more.'],
    ['$20 back', 'Spend $50 or more. New customers must spend $100.'],
    ['$20 back', 'Spend $50 or more. Half that minimum in store.'],
    ['$30 back', 'Spend $50 or more on 3 separate purchases'],
    // It takes more than one purchase.
    ['$20 back', 'On purchases of $50 or more. Requires two purchases.'],
    ['$20 back', 'Spend $100 or more. Valid after 2 purchases.'],
    ['$20 back', 'Spend $50 or more. Requires two (2) purchases.'],
    ['$20 back', 'Spend $50 or more. Make 3 or more separate transactions.'],
    ['$20 back', 'Spend $50 or more. Two qualifying in-store purchases.'],
    ['$20 back', 'Spend $50 or more. Paid after your second purchase.'],
    ['$20 back', 'Spend $50 or more. Good on the 2nd eligible transaction.'],
    ['$20 back', 'Spend $50 or more. You must shop twice.'],
    ['$20 back', 'Spend $50 or more. You must shop 3 times.'],
    // It goes with another reward, or can't be this one's.
    ['$10 back', 'Spend $100 or more, get $20 back'],
    ['$30 back', 'Spend $20 or more'],
    ['Get double rewards', 'Spend $50 or more'],
  ])('and none it is not sure of: %s · %s', (amount, terms) => {
    expect(listed(amount, terms)).toBe(amount)
  })
})

test('a minimum that takes two purchases is in no title and not said', () => {
  const at = (rule: string) => {
    const deals = file([
      deal('Best Buy', '$20 back', { terms: `Spend $50 or more. ${rule}` }),
    ])
    const siri = { query: 'Best Buy', deals, wallet: WALLET, today: TODAY }
    return [ask('Best Buy', deals)?.rows[0]?.title, dealsAtStore(siri)?.say]
  }
  for (const words of at('Valid on one purchase.'))
    expect(words).toContain('$20 back on $50')
  for (const words of at('Requires two purchases.')) {
    expect(words).toContain('$20 back')
    expect(words).not.toContain('$50')
  }
})

test('the same file text is read once, and changed text is read again', () => {
  const first = file([deal('Best Buy', '10% back')])
  const second = file([deal('Best Buy', '20% back')])
  const title = (deals: unknown) =>
    ask('Best Buy', JSON.parse(JSON.stringify(deals)) as DealsFile)?.rows[0]
      ?.amount
  expect([first, first, second, first].map(title)).toEqual([
    '10% back',
    '10% back',
    '20% back',
    '10% back',
  ])
  expect(ask('Best Buy', { ...first, format: 2 } as never)).toBeNull()
  expect(title(first)).toBe('10% back')
})

describe("the iPhone reader's own output", () => {
  const CHASE_PAGE = {
    format: 1,
    bank: 'chase',
    page: 'offers',
    status: 'full',
    pageSays: null,
    deals: [
      ['Fern Bakery', '10% cash back', null, '12 days left', false, null],
      ['Moss & Main Books', '5% cash back', null, null, true, null],
      [
        'Juniper Hound Supply',
        'Up to 15% cash back',
        'Online only',
        null,
        false,
        'online',
      ],
      [
        'Harbor Lane Hardware',
        '8% cash back',
        'On your card',
        null,
        true,
        null,
      ],
      ['Little Owl Toyshop', '$12.50 back', null, null, null, null],
      [
        'Tandem Fox Luggage',
        '$20 back',
        'Spend $100 or more, get $20 back. Member',
        null,
        false,
        null,
      ],
      [
        'Quarry Road Cycles',
        '$20 back',
        'Spend $100 or more, get $20 back · In-store only',
        'Expires 12/31/2026',
        true,
        'in_store',
      ],
    ].map(([store, amount, terms, ends, added, channel]) => ({
      store,
      amount,
      terms,
      ends,
      added,
      channel,
    })),
  }

  test('is saved and shown', () => {
    const result = saveDeals({
      share: CHASE_PAGE,
      cardId: CHASE,
      wallet: WALLET,
      readOn: TODAY,
      today: TODAY,
    })
    if (!result.ok) throw new Error(result.reason)
    expect(result).toMatchObject({ saved: 7, full: true, pageSays: null })
    expect(
      result.deals.deals.map((d) => [
        d.store,
        d.unclear,
        d.minimum,
        d.pageAdded,
        d.channel,
        d.ends?.date ?? null,
      ]),
    ).toEqual([
      ['Fern Bakery', false, null, false, null, '2027-01-02'],
      ['Moss & Main Books', false, null, true, null, null],
      ['Juniper Hound Supply', true, null, false, 'online', null],
      ['Harbor Lane Hardware', true, null, true, null, null],
      ['Little Owl Toyshop', false, null, null, null, null],
      ['Tandem Fox Luggage', true, 100, false, null, null],
      ['Quarry Road Cycles', false, 100, true, 'in_store', '2026-12-31'],
    ])
    const screen = dealsScreen({
      deals: result.deals,
      wallet: WALLET,
      today: TODAY,
    })
    expect(screen?.rows.map((r) => [r.store, r.amount])).toEqual([
      ['Fern Bakery', '10% back'],
      ['Harbor Lane Hardware', '8% cash back'],
      ['Juniper Hound Supply', 'Up to 15% cash back'],
      ['Little Owl Toyshop', '$12.50 back'],
      ['Moss & Main Books', '5% back'],
      ['Quarry Road Cycles', '$20 back on $100'],
      ['Tandem Fox Luggage', '$20 back on $100'],
    ])
    expect(result.deals.deals.some((d) => d.cardId === USBANK)).toBe(false)
  })
})
