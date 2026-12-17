import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createContext, runInContext } from 'node:vm'
import { build } from 'esbuild'
import { describe, expect, test } from 'vitest'
import { walletProblems } from '../src/data/integrity.ts'
import { loadCatalog } from '../src/data/load.ts'
import { codeTables, shortCode } from '../src/engine/link-codes.ts'
import {
  addMoved,
  decodeMove,
  encodeMove,
  movable,
  MOVE_MAX_CARDS,
  MOVE_ORIGIN,
  movePart,
  moveUrl,
  replaceWithMoved,
} from '../src/engine/move-link.ts'
import { appRoute, categoryAddress, slugify } from '../src/engine/site-paths.ts'
import { resolvePlace } from '../src/merchants/resolve.ts'
import type { Wallet } from '../src/schema/wallet.ts'
import { AASA_PATH, MOVE_POLICY } from '../site/app-links.ts'
import { encodeSheet } from '../site/sheet/link.ts'
import {
  addCards,
  applyMove,
  moveOffer,
  openLink,
  sentSheet,
  useCatalog,
} from '../ios/engine/entry.ts'
import { ROOT } from './helpers.ts'

const catalog = await loadCatalog()
useCatalog(catalog)
const TODAY = '2026-11-22'

const FULL: Wallet = {
  version: 1,
  valuations: { UR: 1.7, MR: 1.6 },
  memberships: ['amazon-prime', 'bofa-rewards-preferred-plus'],
  cards: [
    {
      id: 'chase-freedom-flex',
      cap_usage: {},
      activated: ['q4-2026-grocery', 'q4-2026-dining'],
      opened: '2025-03-14',
    },
    {
      id: 'usbank-cash-plus',
      cap_usage: {},
      activated: [],
      chosen: {
        period: '2026-Q4',
        picks: {
          'five-percent': ['tv-internet-streaming', 'movie-theaters'],
          'two-percent': ['gas-ev-charging'],
        },
      },
    },
    {
      id: 'amex-platinum',
      cap_usage: {},
      activated: [],
      anniversary: '03-15',
      opened: '2024-03-15',
      enrolled: ['uber-cash', 'resy'],
      skipped_credits: ['equinox'],
      credit_usage: {
        'uber-cash': { period: '2026-11', used: 15 },
        resy: { period: '2026-H2', used: 50 },
      },
      bonus_received: '2024-06',
    },
    {
      id: 'chase-sapphire-preferred',
      cap_usage: {},
      activated: [],
      opened: '2026-10-01',
      bonus: {
        opened: '2026-10-01',
        spent: 1234.5,
        spend: 5000,
        by: '2027-01-01',
        points: 75000,
        met: '2026-11',
      },
    },
    {
      id: 'chase-marriott-bonvoy-boundless',
      cap_usage: {},
      activated: [],
      enrolled: ['anniversary-night'],
      night_values: { 'anniversary-night': 120 },
      bonus_received: false,
    },
    {
      id: 'amex-gold',
      cap_usage: {},
      activated: [],
      bonus: { opened: '2026-09-02', spent: 0, dollars: 300 },
    },
  ],
  past_cards: [
    {
      id: 'chase-sapphire-reserve',
      opened: '2019-05',
      closed: '2023-02',
      bonus_received: '2019-08',
      bonus_met: '2019-07',
    },
    { id: 'citi-double-cash' },
  ],
}

const decoded = (fragment: string) => {
  const d = decodeMove(catalog, fragment)
  if (!d.ok) throw new Error(d.message)
  return d.link
}
const refused = (fragment: string) => {
  const d = decodeMove(catalog, fragment)
  return d.ok ? null : d.message
}

describe('a move link', () => {
  test('carries the whole wallet the app keeps, and reads back to it', () => {
    expect(walletProblems(FULL, catalog)).toEqual([])
    const fragment = encodeMove(catalog, FULL, TODAY)
    const link = decoded(`#${fragment}`)
    expect(link.made).toBe(TODAY)
    expect(link.unknown).toBe(0)
    expect(link.wallet).toEqual(FULL)
    expect(walletProblems(link.wallet, catalog)).toEqual([])
  })

  test('only fixed statement credits require a newer reader', () => {
    const id = 'chase-freedom-unlimited'
    const code = shortCode('card', id)
    const bonus = { opened: '2026-10-01', spent: 0, dollars: 100 }
    const card = { id, activated: [], cap_usage: {}, bonus }
    const ordinary = { cards: [card], memberships: [], valuations: {} }
    const fixed = {
      ...card,
      bonus: { ...bonus, statement_credit: true as const },
    }
    const v1 = `m=1/${TODAY}/${code}.b20261001~~~~~100`
    const v2 = `m=2/${TODAY}/${code}.b20261001~~~~~c100`
    expect(encodeMove(catalog, ordinary, TODAY)).toBe(v1)
    expect(decoded(v1).wallet.cards).toEqual([card])
    expect(encodeMove(catalog, { ...ordinary, cards: [fixed] }, TODAY)).toBe(v2)
    expect(decoded(v2).wallet.cards).toEqual([fixed])
    expect(decoded(v1.replace('m=1/', 'm=2/')).wallet.cards).toEqual([card])
    expect(refused(v2.replace('m=2/', 'm=1/'))).toMatch(/damaged/)
    for (const invalid of ['c', 'cc100', 'c0', 'c-1', 'c1_234', '100c', 'C100'])
      expect(refused(v2.replace('c100', invalid))).toMatch(/damaged/)
    expect(refused(v2.replace('~c100', '123~c100'))).toMatch(/damaged/)
  })

  test('stays short: a six-card wallet fits in a few hundred characters', () => {
    const url = moveUrl(catalog, FULL, TODAY)
    expect(url.startsWith(`${MOVE_ORIGIN}/move#m=1/${TODAY}/`)).toBe(true)
    expect(url.length).toBeLessThan(400)
    expect(url).toMatch(/^[A-Za-z0-9:/.#=,~_-]+$/)
  })

  test('holds no labels, cap or spend totals, or anything else the app sets itself', () => {
    const wallet: Wallet = {
      ...FULL,
      skipped_issuers: ['chase'],
      cards: FULL.cards.map((c) => ({
        ...c,
        added: '2026-01-01',
        checkout_label: 'Blue one',
        cap_usage: { x: { period: '2026-Q4', spent: 900 } },
        milestone_usage: { m: { period: '2026', spent: 10 } },
      })),
    }
    const fragment = encodeMove(catalog, wallet, TODAY)
    expect(fragment).toBe(encodeMove(catalog, FULL, TODAY))
    expect(fragment).not.toMatch(/Blue|chase|900/)
  })

  test('leaves out picks from an earlier period and activations that ended', () => {
    const later = '2027-01-05'
    const link = decoded(encodeMove(catalog, FULL, later))
    const plus = link.wallet.cards.find((c) => c.id === 'usbank-cash-plus')
    const flex = link.wallet.cards.find((c) => c.id === 'chase-freedom-flex')
    expect(plus?.chosen).toBeUndefined()
    expect(flex?.activated).toEqual([])
  })

  test('is offered only for a wallet with a card earnrate knows, up to the most a link holds', () => {
    expect(movable(catalog, FULL)).toBe(true)
    expect(movable(catalog, { ...FULL, cards: [] })).toBe(false)
    const many = catalog.cards
      .slice(0, MOVE_MAX_CARDS + 1)
      .map((c) => ({ id: c.id, cap_usage: {}, activated: [] }))
    expect(movable(catalog, { ...FULL, cards: many })).toBe(false)
  })

  test('skips cards, picks and memberships this copy of earnrate does not know yet', () => {
    const tables = codeTables(catalog)
    const free = ['zzzz', 'zzzy', 'zzzx'].find((c) => !tables.card.has(c))
    const gold = shortCode('card', 'amex-gold')
    expect(free).toBeDefined()
    const link = decoded(
      `m=1/${TODAY}/${gold}.p0000.u0000,${free ?? ''}.o20250101/0000`,
    )
    expect(link.unknown).toBe(1)
    expect(link.wallet.cards).toEqual([
      { id: 'amex-gold', cap_usage: {}, activated: [] },
    ])
    expect(link.wallet.memberships).toEqual([])
    expect(refused(`m=1/${TODAY}/${free ?? ''}`)).toMatch(/no cards/)
  })

  test('refuses links it cannot read, saying why, and never throws', () => {
    const good = encodeMove(catalog, FULL, TODAY)
    const gold = shortCode('card', 'amex-gold')
    expect(refused(`#${good}`)).toBeNull()
    expect(refused(`#m=3/${TODAY}/${gold}`)).toMatch(/newer version/)
    for (const bad of [
      '',
      '#s=1/2026-11-12/abcd',
      '#m=1',
      `#m=1/${TODAY}`,
      `#m=0/${TODAY}/${gold}`,
      `#m=1/2026-02-30/${gold}`,
      `#m=1/today/${gold}`,
      `#m=1/${TODAY}/${gold},${gold}`,
      `#m=1/${TODAY}/${gold}.q0000`,
      `#m=1/${TODAY}/${gold}.o20250230`,
      `#m=1/${TODAY}/${gold}.o2025010`,
      `#m=1/${TODAY}/${gold}.o20250101.o20250102`,
      `#m=1/${TODAY}/${gold}.r1340`,
      `#m=1/${TODAY}/${gold}.b20260101~-5`,
      `#m=1/${TODAY}/${gold}.b20260101~1~2~3~4~5~6~7`,
      `#m=1/${TODAY}/${gold}.b20260101~~~~0`,
      `#m=1/${TODAY}/${gold}.g202613`,
      `#m=1/${TODAY}/${gold}.cabcd~5~2026-Q5`,
      `#m=1/${TODAY}/${gold}.nabcd~0`,
      `#m=1/${TODAY}/${gold}.p<script>`,
      `#m=1/${TODAY}/${gold}//xx:1`,
      `#m=1/${TODAY}/${gold}///${gold}.x202601`,
      `#m=1/${TODAY}/${gold}///${gold},${gold}`,
      `#m=1/${TODAY}/${gold}////`,
      `#m=1/${TODAY}/${gold}/%E0%A4%A`,
      `#m=1/${TODAY}/${gold}${'.p0000'.repeat(2000)}`,
    ])
      expect(refused(bad), bad).toMatch(/damaged/)

    let seed = 11
    const random = () => {
      seed = (seed * 16807) % 2147483647
      return seed / 2147483647
    }
    const alphabet = 'abcdz0129.,/:~-%pauxcnorbg'
    for (let i = 0; i < 3000; i++) {
      const text = Array.from(
        { length: Math.floor(random() * 60) },
        () => alphabet[Math.floor(random() * alphabet.length)],
      ).join('')
      const fragment = `m=1/${TODAY}/${gold}.${text}`
      expect(() => decodeMove(catalog, fragment)).not.toThrow()
      const d = decodeMove(catalog, fragment)
      if (d.ok) expect(walletProblems(d.link.wallet, catalog)).toEqual([])
    }
  })

  test('is found among other parts of the address', () => {
    expect(movePart('#m=1/a')).toBe('1/a')
    expect(movePart('#x&m=1/a')).toBe('1/a')
    expect(movePart('#s=1/a')).toBeNull()
  })
})

describe("the app's choice for a moved wallet", () => {
  const moved = FULL
  const app: Wallet = {
    version: 1,
    valuations: { UR: 2 },
    memberships: ['bofa-rewards-member'],
    cards: [
      {
        id: 'amex-gold',
        cap_usage: {},
        activated: [],
        anniversary: '07-01',
      },
    ],
    past_cards: [{ id: 'citi-double-cash', closed: '2020-01' }],
  }

  test("Add these cards keeps the app's own where both have something", () => {
    const next = addMoved(catalog, app, moved, TODAY)
    expect(next.cards.map((c) => c.id)).toEqual([
      'amex-gold',
      ...moved.cards.map((c) => c.id).filter((id) => id !== 'amex-gold'),
    ])
    expect(next.cards[0]).toEqual(app.cards[0])
    expect(next.cards.slice(1).every((c) => c.added === TODAY)).toBe(true)
    expect(next.memberships).toEqual(['bofa-rewards-member', 'amazon-prime'])
    expect(next.valuations).toEqual({ UR: 2, MR: 1.6 })
    expect(next.past_cards).toEqual([
      { id: 'citi-double-cash', closed: '2020-01' },
      moved.past_cards?.[0],
    ])
    expect(walletProblems(next, catalog)).toEqual([])
  })

  test("Replace my wallet is the link's wallet, each card added today", () => {
    const next = replaceWithMoved(moved, TODAY)
    expect(next.cards.map(({ added, ...c }) => [added, c])).toEqual(
      moved.cards.map((c) => [TODAY, c]),
    )
    expect(next.memberships).toEqual(moved.memberships)
  })

  test('the app offers both, and adds only when asked', () => {
    const fragment = encodeMove(catalog, moved, TODAY)
    const fresh = moveOffer({ fragment })
    expect(fresh).toMatchObject({
      ok: true,
      title: 'Add these 6 cards to your wallet?',
      add: 'Add these cards',
      replace: null,
      unknown: null,
    })
    const offer = moveOffer({ fragment, wallet: app })
    if (!offer.ok) throw new Error(offer.message)
    expect(offer.replace).toBe('Replace my wallet')
    expect(offer.cards.find((c) => c.id === 'amex-gold')?.held).toBe(true)
    const added = applyMove({
      fragment,
      wallet: app,
      mode: 'add',
      today: TODAY,
    })
    expect(added.ok && added.wallet?.cards.length).toBe(6)
    const replaced = applyMove({
      fragment,
      wallet: app,
      mode: 'replace',
      today: TODAY,
    })
    expect(replaced.ok && replaced.wallet?.cards[0]?.anniversary).toBe(
      undefined,
    )
    expect(moveOffer({ fragment: 'm=1/nope' })).toMatchObject({
      ok: false,
      title: "Couldn't open this link",
    })
  })

  test('an empty wallet is asked to add every card in the link', () => {
    const fragment = encodeMove(catalog, moved, TODAY)
    const offer = moveOffer({ fragment, wallet: { ...app, cards: [] } })
    if (!offer.ok) throw new Error(offer.message)
    expect(offer).toMatchObject({
      title: 'Add these 6 cards to your wallet?',
      add: 'Add these cards',
      replace: null,
      confirmReplace: null,
    })
    expect(offer.cards.map((c) => c.id)).toEqual(moved.cards.map((c) => c.id))
    expect(offer.cards.some((c) => c.held)).toBe(false)
    const one = { ...moved, cards: moved.cards.slice(0, 1) }
    expect(
      moveOffer({ fragment: encodeMove(catalog, one, TODAY) }),
    ).toMatchObject({
      title: 'Add this card to your wallet?',
      add: 'Add this card',
    })
  })

  test('with some cards held, the app counts only the new ones and lists them first', () => {
    const fragment = encodeMove(catalog, moved, TODAY)
    const offer = moveOffer({ fragment, wallet: app })
    if (!offer.ok) throw new Error(offer.message)
    expect(offer).toMatchObject({
      title: 'Add 5 new cards to your wallet?',
      add: 'Add 5 cards',
      replace: 'Replace my wallet',
      held: 'In your wallet',
    })
    expect(offer.cards.map((c) => [c.id, c.held])).toEqual([
      ...moved.cards
        .filter((c) => c.id !== 'amex-gold')
        .map((c) => [c.id, false]),
      ['amex-gold', true],
    ])
    const allButOne = {
      ...app,
      cards: moved.cards.slice(1).map((c) => ({ ...c, added: TODAY })),
    }
    expect(moveOffer({ fragment, wallet: allButOne })).toMatchObject({
      title: 'Add 1 new card to your wallet?',
      add: 'Add 1 card',
    })
  })

  test('Replace my wallet asks first, counting both wallets', () => {
    const fragment = encodeMove(catalog, moved, TODAY)
    expect(moveOffer({ fragment, wallet: app })).toMatchObject({
      confirmReplace: {
        title: 'Replace your wallet?',
        message:
          'Your card and its settings will be replaced by the 6 cards from earnrate.dev.',
        replace: 'Replace',
      },
    })
    const one = { ...moved, cards: moved.cards.slice(0, 1) }
    const single = { ...app, cards: moved.cards.slice(2, 3) }
    expect(
      moveOffer({ fragment: encodeMove(catalog, one, TODAY), wallet: single }),
    ).toMatchObject({
      confirmReplace: {
        message:
          'Your card and its settings will be replaced by the card from earnrate.dev.',
      },
    })
    const several = { ...app, cards: moved.cards.slice(1, 4) }
    expect(moveOffer({ fragment, wallet: several })).toMatchObject({
      confirmReplace: {
        message:
          'Your 3 cards and their settings will be replaced by the 6 cards from earnrate.dev.',
      },
    })
  })

  test('with every card held, the app offers only Replace my wallet', () => {
    const fragment = encodeMove(catalog, moved, TODAY)
    const offer = moveOffer({ fragment, wallet: moved })
    if (!offer.ok) throw new Error(offer.message)
    expect(offer).toMatchObject({
      title: 'These cards are already in your wallet.',
      add: null,
      replace: 'Replace my wallet',
      cancel: 'Cancel',
    })
    expect(offer.cards.every((c) => c.held)).toBe(true)
    const one = { ...moved, cards: moved.cards.slice(0, 1) }
    expect(
      moveOffer({ fragment: encodeMove(catalog, one, TODAY), wallet: moved }),
    ).toMatchObject({
      title: 'This card is already in your wallet.',
      add: null,
    })
  })
})

describe('earnrate.dev links the app opens', () => {
  const at = (p: string) => appRoute(catalog, `https://earnrate.dev${p}`)

  test('every store and category page opens its answer', () => {
    const merchants = new Map(
      [...catalog.merchants.seed, ...catalog.merchants.overrides].map((m) => [
        m.id,
        m,
      ]),
    )
    for (const m of merchants.values()) {
      if (m.kind === 'booking') continue
      const route = at(`/best/${m.id}`)
      if (route.kind !== 'answer') throw new Error(`/best/${m.id}`)
      expect(
        resolvePlace(catalog, route.query, null).merchantId,
        `/best/${m.id}`,
      ).toBe(m.id)
    }
    for (const cat of catalog.categories) {
      const page =
        cat.page === undefined
          ? cat
          : catalog.categories.find((c) => c.id === cat.page)
      const route = at(`/best/${categoryAddress(cat)}`)
      if (route.kind !== 'answer')
        throw new Error(`/best/${categoryAddress(cat)}`)
      const r = resolvePlace(catalog, route.query, null)
      expect([r.source, r.category], categoryAddress(cat)).toEqual([
        'category',
        page?.id,
      ])
    }
  })

  test('a category named the way the site redirects opens its answer', () => {
    const caterers = at('/best/caterers')
    if (caterers.kind !== 'answer') throw new Error('/best/caterers')
    expect(resolvePlace(catalog, caterers.query, null).category).toBe(
      'caterers',
    )
    for (const cat of catalog.categories) {
      const page =
        cat.page === undefined
          ? cat
          : catalog.categories.find((c) => c.id === cat.page)
      const slug = slugify(cat.name)
      const route = at(`/best/${slug}`)
      if (route.kind !== 'answer') throw new Error(`/best/${slug}`)
      const r = resolvePlace(catalog, route.query, null)
      if (r.source === 'category') expect(r.category, slug).toBe(page?.id)
    }
  })

  test('cards, sent sheets and moved wallets open their screens', () => {
    expect(at('/cards/amex-gold')).toEqual({ kind: 'card', id: 'amex-gold' })
    expect(at('/cards/amex-gold/')).toEqual({ kind: 'card', id: 'amex-gold' })
    expect(at('/cards/no-such-card')).toEqual({ kind: 'cards' })
    expect(at('/sheet#s=1/x')).toEqual({ kind: 'sheet', fragment: 's=1/x' })
    expect(at('/move#m=1/x')).toEqual({ kind: 'move', fragment: 'm=1/x' })
    expect(appRoute(catalog, `${MOVE_ORIGIN}/move#m=1/x`)).toEqual({
      kind: 'move',
      fragment: 'm=1/x',
    })
    expect(at('/best/costco?utm=x#top')).toMatchObject({ kind: 'answer' })
  })

  test('the protection guides open their screens, not a store answer', () => {
    expect(at('/best/phone-protection')).toEqual({
      kind: 'protection',
      id: 'phone',
    })
    expect(at('/best/rental-car-coverage/')).toEqual({
      kind: 'protection',
      id: 'rental',
    })
    expect(
      appRoute(catalog, 'https://www.earnrate.dev/best/Phone-Protection?x=1'),
    ).toEqual({ kind: 'protection', id: 'phone' })
    expect(at('/best/costco')).toMatchObject({ kind: 'answer' })
    for (const p of ['/best/constructor', '/best/phone-protection/x'])
      expect(at(p), p).toEqual({ kind: 'none' })
  })

  test('a comparison opens Compare with its two cards, in its order', () => {
    expect(at('/compare/amex-gold-vs-chase-sapphire-preferred')).toEqual({
      kind: 'compare',
      a: 'amex-gold',
      b: 'chase-sapphire-preferred',
    })
    expect(at('/compare/chase-sapphire-preferred-vs-amex-gold/')).toEqual({
      kind: 'compare',
      a: 'chase-sapphire-preferred',
      b: 'amex-gold',
    })
    for (const p of [
      '/compare/',
      '/compare/amex-gold',
      '/compare/amex-gold-vs-amex-gold',
      '/compare/amex-gold-vs-no-such-card',
      '/compare/amex-gold-vs-chase-sapphire-preferred/more',
    ])
      expect(at(p), p).toEqual({ kind: 'none' })
  })

  test('everything else stays on the site', () => {
    for (const p of [
      '',
      '/',
      '/best/',
      '/best/no-such-store',
      '/rate',
      '/rate#w=1/abcd',
      '/statement',
      '/changes',
      '/quarterly/',
      '/year-end/2026',
      '/privacy',
      '/terms',
      '/api/wallet',
      '/r/abcdefgh',
      '/sheet/x',
      '/cards/amex-gold/more',
    ])
      expect(at(p), p).toEqual({ kind: 'none' })
    expect(at('/cards/')).toEqual({ kind: 'cards' })
    for (const url of [
      'http://earnrate.dev/cards/amex-gold',
      'https://preview.earnrate.dev/cards/amex-gold',
      'https://earnrate.dev.example.com/cards/amex-gold',
      'earnrate://sheet',
      'not a url',
    ])
      expect(appRoute(catalog, url), url).toEqual({ kind: 'none' })
  })
})

describe("the app's Universal Links file", () => {
  const file = readFileSync(path.join(ROOT, 'site/public', AASA_PATH), 'utf8')
  const aasa = JSON.parse(file) as {
    applinks: {
      details: {
        appIDs: string[]
        components: Record<string, string>[]
      }[]
    }
  }
  const [details] = aasa.applinks.details
  // Apple's pattern rules: ? is one character, * any run of them.
  const matches = (pattern: string, text: string) =>
    new RegExp(
      `^${pattern
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\?/g, '.')
        .replace(/\*/g, '.*')}$`,
    ).test(text)
  const opens = (p: string, fragment = '') =>
    (details?.components ?? []).some(
      (c) =>
        matches(c['/'] ?? '*', p) &&
        (c['#'] === undefined || matches(c['#'], fragment)),
    )

  test('names the app and exactly the pages it opens', () => {
    expect(aasa.applinks.details).toHaveLength(1)
    expect(details?.appIDs).toEqual(['W9CW43H7L6.dev.earnrate.app'])
    expect(details?.components.map(({ comment: _, ...c }) => c)).toEqual([
      { '/': '/best/?*' },
      { '/': '/cards/?*' },
      { '/': '/compare/?*' },
      { '/': '/sheet', '#': 's=*' },
      { '/': '/move' },
      { '/': '/who-pays', '#': 'p=*' },
    ])
    for (const [p, fragment] of [
      ['/best/costco', ''],
      ['/best/groceries', ''],
      ['/cards/amex-gold', ''],
      ['/compare/amex-gold-vs-chase-sapphire-preferred', ''],
      ['/sheet', 's=1/2026-11-12/abcd'],
      ['/move', 'm=1/2026-11-22/abcd'],
      ['/who-pays', 'p=1/ocsm.zh6r'],
    ] as const) {
      expect(opens(p, fragment), p).toBe(true)
      expect(at(p, fragment).kind, p).not.toBe('none')
    }
    for (const p of [
      '/',
      '/best/',
      '/cards/',
      '/compare/',
      '/rate',
      '/statement',
      '/changes',
      '/quarterly/',
      '/year-end/2026',
      '/privacy',
      '/terms',
      '/api/wallet',
      '/r',
      '/r/abcdefgh',
      '/support',
      '/companies',
    ])
      expect(opens(p), p).toBe(false)
    expect(opens('/sheet')).toBe(false)
    expect(opens('/compare/amex-gold-vs-chase-sapphire-preferred')).toBe(true)
  })

  test('opens Who pays? only with its cards, and a bad list still reaches the app safely', () => {
    expect(opens('/who-pays')).toBe(false)
    expect(opens('/who-pays', 's=1/abcd')).toBe(false)
    expect(opens('/who-pays/', 'p=1/abcd')).toBe(false)
    expect(opens('/who-pays.html', 'p=1/abcd')).toBe(false)
    for (const fragment of ['p=1/zzzz', 'p=2/abcd', 'p=1/abcd.abcd', 'p=x'])
      expect(at('/who-pays', fragment)).toEqual({ kind: 'who-pays', fragment })
    expect(at('/who-pays', '')).toEqual({ kind: 'none' })
  })

  test('is served as JSON, and /move with a policy that lets nothing leave', () => {
    const headers = readFileSync(
      path.join(ROOT, 'site/public/_headers'),
      'utf8',
    )
    expect(headers).toMatch(
      new RegExp(
        `\\n${AASA_PATH.replace(/[.]/g, '\\.')}\\n  Content-Type: application/json\\n`,
      ),
    )
    expect(headers).toContain(
      `\n/move\n  Content-Security-Policy: ${MOVE_POLICY}\n  Cache-Control: no-transform\n`,
    )
    expect(MOVE_POLICY).toMatch(/default-src 'none'/)
    expect(MOVE_POLICY).not.toMatch(/script-src|connect-src/)
  })

  const at = (p: string, fragment: string) =>
    appRoute(
      catalog,
      `https://earnrate.dev${p}${fragment ? `#${fragment}` : ''}`,
    )
})

describe('/move without the app', () => {
  const page = readFileSync(path.join(ROOT, 'site/move.html'), 'utf8')

  test('runs no script, reads and writes nothing, and points to the App Store', () => {
    expect(page).not.toMatch(/<script|\son[a-z]+=|localStorage|fetch\(/i)
    expect(page).toContain('<meta name="robots" content="noindex, nofollow" />')
    expect(page).toContain('href="https://apps.apple.com/app/id6837844691"')
    expect(page).toContain('or update it, then open this link again')
    const vite = readFileSync(path.join(ROOT, 'site/vite.config.ts'), 'utf8')
    expect(vite).toContain('move.html')
    const pages = readFileSync(
      path.join(ROOT, 'scripts/build-pages.ts'),
      'utf8',
    )
    expect(pages).not.toMatch(/'move'/)
  })

  test('the privacy page says what the link holds and that nothing is sent', () => {
    const privacy = readFileSync(path.join(ROOT, 'site/privacy.html'), 'utf8')
    expect(privacy).toContain('id="move-links"')
    expect(privacy).toContain('earnrate never receives it')
    expect(privacy).toContain('<code>app-move</code>')
  })
})

describe("the app's engine", () => {
  test('opens a sent cheat sheet and adds its cards only when asked', () => {
    const sheet = encodeSheet(catalog, FULL, TODAY)
    const route = openLink({ url: `https://earnrate.dev/sheet#${sheet}` })
    if (route.kind !== 'sheet') throw new Error(route.kind)
    const shown = sentSheet({ fragment: route.fragment, today: TODAY })
    if (!shown.ok) throw new Error(shown.message)
    expect(shown.rows.length).toBeGreaterThan(5)
    expect(shown.cards).toHaveLength(6)
    expect(shown.add).toBe('Add these cards')
    expect(shown.ask).toBe('Add these 6 cards to your wallet?')
    const mine = { cards: [{ id: 'amex-gold' }] }
    const partly = sentSheet({
      fragment: route.fragment,
      wallet: mine,
      today: TODAY,
    })
    expect(partly.ok && partly.ask).toBe('Add these 5 cards to your wallet?')
    const added = addCards({
      wallet: mine,
      ids: FULL.cards.map((c) => c.id),
      today: TODAY,
    })
    expect(added.ok && added.wallet?.cards.map((c) => c.id)).toEqual([
      'amex-gold',
      ...FULL.cards.map((c) => c.id).filter((id) => id !== 'amex-gold'),
    ])
    expect(sentSheet({ fragment: 's=1/x' }).ok).toBe(false)
  })

  test('the bundle reads a move link the site made, without a URL class, as in JavaScriptCore', async () => {
    const bundle = await build({
      entryPoints: [path.join(ROOT, 'ios/engine/entry.ts')],
      bundle: true,
      format: 'iife',
      platform: 'neutral',
      target: 'es2022',
      write: false,
      logLevel: 'silent',
    })
    const context = createContext({})
    expect(runInContext('typeof URL', context)).toBe('undefined')
    runInContext(bundle.outputFiles[0]?.text ?? '', context)
    const engine = runInContext('earnrate', context) as Record<
      string,
      (json: string) => string
    >
    engine.load?.(JSON.stringify({ version: '2026.01.01', catalog }))
    const ask = (name: string, request: unknown): unknown =>
      JSON.parse(engine[name]?.(JSON.stringify(request)) ?? '')
    const url = moveUrl(catalog, FULL, TODAY)
    const route = ask('openLink', { url }) as { kind: string; fragment: string }
    expect(route).toEqual({ kind: 'move', fragment: url.split('#')[1] })
    const offer = ask('moveOffer', { fragment: route.fragment }) as {
      ok: boolean
      cards: { id: string }[]
    }
    expect(offer.ok).toBe(true)
    expect(offer.cards.map((c) => c.id)).toEqual(FULL.cards.map((c) => c.id))
    const applied = ask('applyMove', {
      fragment: route.fragment,
      mode: 'add',
      today: TODAY,
    }) as { ok: boolean; wallet: Wallet }
    expect(applied.ok).toBe(true)
    expect(applied.wallet).toEqual(replaceWithMoved(FULL, TODAY))
  })
})

test('only the exact Who pays URL passes its raw fragment to the decoder', () => {
  const url = 'https://earnrate.dev/who-pays#p=1/r9sd'
  expect(appRoute(catalog, url)).toEqual({
    kind: 'who-pays',
    fragment: 'p=1/r9sd',
  })
  for (const invalid of [
    ' ' + url,
    url + ' ',
    url.replace('https:', 'http:'),
    ...[
      'www.earnrate.dev',
      'EARNRATE.DEV',
      'earnrate.dev.example',
      'earnrate.dev:443',
      'user@earnrate.dev',
    ].map((host) => url.replace('earnrate.dev', host)),
    ...[
      '//who-pays',
      '/who-pays/',
      '/who-pays/more',
      '/who-pays?x=1',
      '/who%2Dpays',
    ].map((path) => url.replace('/who-pays', path)),
    ...['', '#p=', '#s=1/r9sd', '#m=1/r9sd', '#p=1/r9sd#x'].map((hash) =>
      url.replace('#p=1/r9sd', hash),
    ),
  ])
    expect(appRoute(catalog, invalid), invalid).toEqual({ kind: 'none' })
  expect(
    appRoute(catalog, ' https://WWW.earnrate.dev/move///?x=1#m=1/x '),
  ).toEqual({ kind: 'move', fragment: 'm=1/x' })
})
