import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { easyModeScreen } from '../ios/engine/easy-mode.ts'
import {
  easyModeScreen as bridge,
  easyWallet,
  useCatalog,
  useChecks,
  walletHome,
} from '../ios/engine/entry.ts'
import { easyMode } from '../src/engine/easy-mode.ts'
import type { Spending } from '../src/engine/renewal.ts'
import {
  TYPICAL_MONTHLY_SPEND,
  typicalSpendLines,
} from '../src/engine/simulate.ts'
import { categoryResolution } from '../src/merchants/resolve.ts'
import { RuleSchema } from '../src/schema/card.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { loadCatalog } from '../src/data/load.ts'

const catalog = await loadCatalog()
const today = '2026-07-12'
const template = catalog.cards.find(
  (card) => card.id === 'wells-fargo-active-cash',
)
if (!template) throw new Error('Missing fixture template')
const cards = [1, 2].map((base_rate) => ({
  ...template,
  id: `fixture-${String(base_rate)}`,
  name: base_rate === 1 ? 'Everyday Card' : 'Rewards Card',
  base_rate,
  annual_fee: 0,
  rules: [],
}))
const [one, two] = cards
if (!one || !two) throw new Error('Missing fixture cards')
const fixture = { ...catalog, cards }
const wallet = WalletSchema.parse({ cards: cards.map(({ id }) => ({ id })) })
const line = (category: string, monthly: number) => ({
  label: category,
  monthly,
  merchant: categoryResolution(catalog, category, null),
})
const accepted = { defaultId: 'fixture-1' }
const spending = { lines: [line('gas', 1)], typical: false }

test('keeps a positive tiny comparison and reconciles the displayed and spoken cent figures', () => {
  const result = easyModeScreen(fixture, { wallet, today, spending, accepted })
  expect(result.kind).toBe('held')
  if (result.kind !== 'held') throw new Error(result.kind)
  expect(result.plan).toMatchObject({
    rules: [{ cardName: 'Everyday', purchase: 'Everything else' }],
    rewards: { display: '$0.12', spoken: '12 cents' },
  })
  expect(result.comparison).toMatchObject({
    reference: { display: '$0.24', spoken: '24 cents' },
    share: { display: '50%', spoken: '50 percent' },
    gap: { display: '$0.12', spoken: '12 cents' },
  })
  expect(result.details.plan.earned).toBeCloseTo(0.12)
  expect(result.details.comparison).toMatchObject({
    method: 'flexible',
    groups: [
      {
        label: 'Gas',
        direction: 'more',
        amount: { display: '$0.12', spoken: '12 cents' },
      },
    ],
  })
  expect(result.details.comparison?.reference.earned).toBeCloseTo(0.24)
  expect(JSON.stringify([result.plan.rules, result.comparison])).not.toMatch(
    /fixture-|category:|[-−]/,
  )
})

const scoreBases: [string, Spending][] = [
  [
    'typical',
    {
      typical: true,
      lines: typicalSpendLines(catalog).filter(
        (l) => l.merchant.source !== 'none',
      ),
    },
  ],
  ['edited', { typical: false, lines: [line('dining', 74)] }],
  [
    'applied rows',
    { typical: false, lines: [line('gas', 37), line('dining', 61)] },
  ],
  [
    'applied rows with typical fills and edits',
    {
      typical: false,
      lines: [line('gas', 37), line('dining', 74), line('other', 100)],
    },
  ],
]

test.each(scoreBases)('uses the resolved Score lines for %s', (_, spending) => {
  const basis = spending.typical ? 'typical' : 'edited'
  const engine = easyMode(fixture, wallet, {
    start: today,
    basis,
    lines: spending.lines,
    accepted,
  })
  const result = easyModeScreen(fixture, { wallet, today, spending, accepted })
  if (result.kind !== 'held') throw new Error(result.kind)
  expect(result.details).toMatchObject({
    basis,
    start: today,
    plan: engine.accepted?.status === 'valid' && engine.accepted.plan,
    skipped: engine.skipped,
  })
  expect(result.details.comparison?.reference.earned).toBe(
    engine.comparison?.reference.earned,
  )
})

test.each([
  [{ defaultId: 'removed-card' }, 'missing-card'],
  [
    {
      defaultId: 'fixture-1',
      exception: { cardId: 'fixture-1', keys: ['category:gas'] },
    },
    'duplicate-card',
  ],
  [
    {
      defaultId: 'fixture-1',
      exception: { cardId: 'fixture-2', keys: ['unsupported-key'] },
    },
    'unsupported-exception',
  ],
  [
    { defaultId: 'fixture-1', exception: { cardId: 'fixture-2', keys: [17] } },
    'invalid-mapping',
  ],
])(
  'returns a neutral state for invalid saved assignments (%j)',
  (accepted, reason) => {
    expect(
      easyModeScreen(fixture, { wallet, today, spending, accepted }),
    ).toMatchObject({
      kind: 'unavailable',
      reason,
    })
  },
)

test.each([
  { cards: false },
  { cards: [{ id: 'gone-product' }] },
  { version: 99 },
])('keeps unreadable wallets out of the catalog preview (%j)', (wallet) => {
  const result = easyModeScreen(fixture, { wallet, today, spending })
  expect(result).toMatchObject({
    kind: 'unavailable',
    reason: 'invalid-wallet',
  })
  expect(JSON.stringify(result)).not.toContain('gone-product')
})

test('walks a read-only catalog preview in bounded batches and shows net dollars', () => {
  const source = {
    ...fixture,
    cards: Array.from({ length: 24 }, (_, i) => ({
      ...two,
      id: `candidate-${String(i)}`,
      annual_fee: 5,
    })),
  }
  const request = {
    wallet: { cards: [] },
    today,
    spending: { ...spending, lines: [line('gas', 100)] },
  }
  const first = easyModeScreen(source, request)
  if (first.kind !== 'catalog-partial') throw new Error(first.kind)
  expect(first.prior.next).toBe(12)
  expect(
    easyModeScreen(source, {
      ...request,
      today: '2026-07-13',
      prior: first.prior,
    }),
  ).toMatchObject({
    kind: 'unavailable',
    reason: 'invalid-batch',
  })
  const result = easyModeScreen(source, { ...request, prior: first.prior })
  if (result.kind !== 'catalog') throw new Error(result.kind)
  expect(result.annual).toEqual({
    kind: 'after-fees',
    display: '$19',
    spoken: '19 dollars',
  })
  expect(result).not.toHaveProperty('comparison')
})

test('keeps a true zero distinct from an absent reference', () => {
  const source = { ...fixture, cards: [{ ...one, base_rate: 0 }] }
  const result = easyModeScreen(source, {
    wallet: { cards: [{ id: 'fixture-1' }] },
    today,
    spending,
  })
  expect(result).toMatchObject({
    kind: 'held',
    plan: { rewards: { display: '$0', spoken: '0 dollars' } },
    comparison: null,
  })
})

test('shows purchase rewards before fees for a held wallet in whole dollars', () => {
  const source = {
    ...fixture,
    cards: [
      { ...one, annual_fee: 50 },
      { ...two, annual_fee: 100 },
    ],
  }
  const result = easyModeScreen(source, {
    wallet,
    today,
    accepted,
    spending: { lines: [line('gas', 100)], typical: false },
  })
  if (result.kind !== 'held') throw new Error(result.kind)
  expect(result.plan.rewards).toEqual({ display: '$12', spoken: '12 dollars' })
  expect(result.comparison).toMatchObject({
    reference: { display: '$24', spoken: '24 dollars' },
    gap: { display: '$12', spoken: '12 dollars' },
  })
})

test('keeps a valid plan when the flexible comparison has incomplete coverage', () => {
  const blue = catalog.cards.find(({ id }) => id === 'amex-blue-cash-preferred')
  const rule = blue?.rules.find(({ id }) => id === 'us-supermarkets')
  if (!blue || !rule) throw new Error('Missing cap fixture')
  const source = {
    ...catalog,
    cards: [
      one,
      { ...blue, rules: [...blue.rules, { ...rule, id: 'second-cap' }] },
    ],
  }
  const result = easyModeScreen(source, {
    wallet: { cards: [{ id: one.id }, { id: blue.id }] },
    today,
    spending: { lines: [line('grocery.supermarket', 200000)], typical: false },
  })
  expect(result).toMatchObject({
    kind: 'held',
    plan: { rewards: { display: '$24,000', spoken: '24,000 dollars' } },
    comparison: null,
  })
})

test('does not reverse a positive group when both totals round to the same cent', () => {
  const result = easyModeScreen(fixture, {
    wallet,
    today,
    accepted,
    spending: {
      lines: [line('gas', 0.05), line('dining', 0.01)],
      typical: false,
    },
  })
  if (result.kind !== 'held') throw new Error(result.kind)
  expect(result.plan.rewards.display).toBe('$0.01')
  expect(result.comparison?.reference.display).toBe('$0.01')
  expect(result.comparison?.gap).toBeNull()
  expect(result.details.comparison?.groups).toMatchObject([
    { label: 'Gas', amount: null, direction: null },
    { label: 'Dining', amount: null, direction: null },
  ])
})

test('preserves signed offsets while making the detail cents add up to the gap', () => {
  const bonus = (id: string, rate: number) =>
    RuleSchema.parse({ id, match: { categories: [id] }, rate })
  const source = {
    ...fixture,
    cards: [
      {
        ...one,
        caps: [
          {
            id: 'shared',
            amount: 0.16,
            period: 'month' as const,
            then_rate: 1,
          },
        ],
        rules: ['gas', 'dining'].map((id) => ({
          ...bonus(id, 5),
          cap: 'shared',
        })),
      },
      { ...two, base_rate: 1, rules: [bonus('dining', 4)] },
    ],
  }
  const result = easyModeScreen(source, {
    wallet,
    today,
    accepted: {
      defaultId: two.id,
      exception: { cardId: one.id, keys: ['category:dining'] },
    },
    spending: {
      lines: [line('gas', 0.16), line('dining', 0.16)],
      typical: false,
    },
  })
  if (result.kind !== 'held') throw new Error(result.kind)
  expect(result.plan.rewards.display).toBe('$0.12')
  expect(result.comparison).toMatchObject({
    reference: { display: '$0.17' },
    gap: { display: '$0.05' },
  })
  expect(result.details.comparison?.groups).toMatchObject([
    { label: 'Gas', amount: { display: '$0.07' }, direction: 'more' },
    { label: 'Dining', amount: { display: '$0.02' }, direction: 'less' },
  ])
})

test('displays and speaks subcent positive rewards without fabricating a gap', () => {
  const result = easyModeScreen(fixture, {
    wallet,
    today,
    accepted,
    spending: { lines: [line('gas', 0.02)], typical: false },
  })
  const subcent = { display: 'Less than 1 cent', spoken: 'Less than 1 cent' }
  expect(result).toMatchObject({
    kind: 'held',
    plan: { rewards: subcent },
    comparison: {
      reference: subcent,
      share: { display: '50%', spoken: '50 percent' },
      gap: null,
    },
  })
})

describe('the bridge the app calls', () => {
  useCatalog(catalog)
  const day = '2026-12-06'
  const held = {
    version: 1,
    cards: [{ id: 'citi-double-cash' }, { id: 'amex-blue-cash-preferred' }],
  }
  const onlyGroceries = Object.fromEntries(
    TYPICAL_MONTHLY_SPEND.map(({ what }) => [
      what,
      what === 'Groceries' ? 1 : 0,
    ]),
  )

  test('uses the spending basis the score uses', () => {
    const typical = bridge({ wallet: held, today: day })
    const zero = bridge({
      wallet: held,
      today: day,
      spending: Object.fromEntries(
        TYPICAL_MONTHLY_SPEND.map(({ what }) => [what, 0]),
      ),
    })
    const own = bridge({ wallet: held, today: day, spending: { Dining: 400 } })
    if (typical.kind !== 'held' || zero.kind !== 'held' || own.kind !== 'held')
      throw new Error('expected held answers')
    expect(zero).toEqual(typical)
    expect(typical.details.assumptions[0]?.value).toMatch(/^Typical, \$/)
    expect(own.details.assumptions[0]?.value).toMatch(/^Yours, \$/)
    expect(own.amounts).not.toEqual(typical.amounts)
  })

  test('says and shows cents for a positive figure under a dollar', () => {
    const result = bridge({
      wallet: { version: 1, cards: [{ id: 'citi-double-cash' }] },
      today: day,
      spending: onlyGroceries,
    })
    if (result.kind !== 'held') throw new Error(result.kind)
    expect(result.amounts).toEqual(['$0.24 a year', '$0.24 with every rule'])
    expect(result.spoken).toContain('24 cents a year')
    expect(result.details.rules[0]?.earned).toBe('$0.24 a year')
  })

  test('keeps cents for a figure between 50 cents and a dollar', () => {
    const result = bridge({
      wallet: { version: 1, cards: [{ id: 'citi-double-cash' }] },
      today: day,
      spending: { ...onlyGroceries, Groceries: 3 },
    })
    if (result.kind !== 'held') throw new Error(result.kind)
    expect(result.amounts).toEqual(['$0.72 a year', '$0.72 with every rule'])
    expect(result.spoken).toContain('72 cents a year')
  })

  test.each([
    [{ cards: 5 }, 'invalid-wallet'],
    [{ version: 1, cards: [{ id: 'gone-product' }] }, 'invalid-wallet'],
  ])('keeps an unreadable wallet neutral (%j)', (wallet, code) => {
    const result = bridge({ wallet, today: day })
    expect(result).toMatchObject({
      kind: 'unavailable',
      code,
      savedChoice: false,
    })
    expect(JSON.stringify(result)).not.toContain('gone-product')
  })

  test('names the travel sites every rule booked through', () => {
    const travel = bridge({
      wallet: { version: 1, cards: [{ id: 'chase-freedom-unlimited' }] },
      today: day,
      spending: Object.fromEntries(
        TYPICAL_MONTHLY_SPEND.map(({ what }) => [
          what,
          what === 'Flights' || what === 'Hotels' ? 100 : 0,
        ]),
      ),
    })
    if (travel.kind !== 'held') throw new Error(travel.kind)
    expect(travel.details.notes.slice(0, 2)).toEqual([
      'U.S. purchases where accepted. Leaves out annual fees, credits and welcome bonuses.',
      'Easy mode books travel direct. Every rule uses Chase Travel where it earns more.',
    ])
    const direct = bridge({ wallet: held, today: day, spending: onlyGroceries })
    if (direct.kind !== 'held') throw new Error(direct.kind)
    expect(direct.details.notes[0]).toMatch(/booked direct/)
    expect(direct.details.notes.join(' ')).not.toMatch(/Every rule uses/)
  })

  test('flags saved rules that no longer fit the wallet', () => {
    const result = bridge({
      wallet: held,
      today: day,
      accepted: { defaultId: 'chase-freedom-flex' },
    })
    expect(result).toMatchObject({
      kind: 'unavailable',
      code: 'missing-card',
      savedChoice: true,
    })
  })

  test('offers better rules beside a valid saved choice', () => {
    const result = bridge({
      wallet: held,
      today: day,
      accepted: { defaultId: 'amex-blue-cash-preferred' },
    })
    if (result.kind !== 'held') throw new Error(result.kind)
    expect(result.rules).toHaveLength(1)
    expect(result.alternative?.action).toBe('Use new rules')
    expect(result.alternative?.mapping.defaultId).toBe('citi-double-cash')
  })

  test('walks the catalog preview to the end with no saved cards', () => {
    let result = bridge({ today: day, spending: onlyGroceries })
    let batches = 1
    while (result.kind === 'partial') {
      expect(result.done).toBeLessThan(result.total)
      result = bridge({
        today: day,
        spending: onlyGroceries,
        prior: result.prior,
      })
      batches += 1
    }
    expect(batches).toBeGreaterThan(1)
    if (result.kind !== 'catalog') throw new Error(result.kind)
    expect(result.action).toBe('Add my cards')
    expect(result.privacy).toMatch(/^Preview only/)
  })

  test('takes the batch progress back only as the text it gave', () => {
    const first = bridge({ today: day })
    if (first.kind !== 'partial') throw new Error(first.kind)
    const second = bridge({ today: day, prior: first.prior })
    if (second.kind !== 'partial') throw new Error(second.kind)
    expect(second.done).toBeGreaterThan(first.done)
    const parsed = bridge({
      today: day,
      prior: JSON.parse(first.prior) as unknown,
    })
    expect(parsed).toMatchObject({ kind: 'partial', done: first.done })
  })

  test('resumes the no-card preview after a source-check refresh', () => {
    const version = '2026.12.19.1'
    const request = { today: '2026-12-17' }
    useCatalog(catalog, version)
    try {
      let result = bridge(request)
      if (result.kind !== 'partial') throw new Error(result.kind)
      useChecks(
        JSON.stringify({
          offers: { version, days: { 'amex-gold': request.today } },
        }),
      )
      while (result.kind === 'partial') {
        const { prior } = JSON.parse(JSON.stringify(result)) as {
          prior: string
        }
        result = bridge(
          JSON.parse(JSON.stringify({ ...request, prior })) as typeof request,
        )
      }
      if (result.kind !== 'catalog') throw new Error(JSON.stringify(result))
      expect(result.action).toBe('Add my cards')
    } finally {
      useChecks('{}')
      useCatalog(catalog)
    }
  })

  const preview = (request: Parameters<typeof bridge>[0]) => {
    let result = bridge(request)
    while (result.kind === 'partial')
      result = bridge({ ...request, prior: result.prior })
    if (result.kind !== 'catalog') throw new Error(result.kind)
    return result
  }

  test('states the plan’s own confidence with no comparison', () => {
    const result = preview({ today: day, spending: onlyGroceries })
    expect(result.details.assumptions).toContainEqual({
      label: 'Confidence',
      value: 'High',
    })
  })

  test('shows the point value a pooled card was counted at', () => {
    const result = bridge({
      wallet: {
        version: 1,
        cards: [
          { id: 'chase-freedom-unlimited' },
          { id: 'chase-sapphire-preferred' },
        ],
        valuations: { UR: 1.7 },
      },
      today: day,
      accepted: { defaultId: 'chase-freedom-unlimited' },
    })
    if (result.kind !== 'held') throw new Error(result.kind)
    expect(result.details.assumptions).toContainEqual({
      label: 'Chase Ultimate Rewards',
      value: '1.7¢ a point',
    })
  })

  test('adds the rules’ amounts up to the total shown', () => {
    const dollars = (text: string | undefined) =>
      Number(text?.replace(/[$,]|a year/g, ''))
    const result = bridge({
      wallet: {
        version: 1,
        cards: [{ id: 'amex-blue-cash-preferred' }, { id: 'amex-gold' }],
      },
      today: day,
    })
    if (result.kind !== 'held') throw new Error(result.kind)
    const total = dollars(result.details.totals[0]?.value)
    const rules = result.details.rules.map((r) => dollars(r.earned))
    expect(rules).toHaveLength(2)
    expect(rules.reduce((sum, d) => sum + d, 0)).toBe(total)
  })

  test('shows each rule’s rates and which purchase each cap covers', () => {
    const result = bridge({
      wallet: {
        version: 1,
        cards: [{ id: 'amex-blue-cash-preferred' }, { id: 'amex-gold' }],
      },
      today: day,
    })
    if (result.kind !== 'held') throw new Error(result.kind)
    const [gold, blue] = result.details.rules
    expect(gold?.lines.slice(0, 2)).toEqual([
      'Dining: 4x, up to $50,000 a calendar year',
      'Flights: 3x',
    ])
    expect(blue?.lines.slice(0, 4)).toEqual([
      'Groceries: 6%, up to $6,000 a calendar year',
      'Netflix: 6%',
      'Gas and transit: 3%',
      'Everything else: 1%',
    ])
  })

  test('names every purchase behind a rate in the rules’ details', () => {
    const lines = preview({ today: day }).details.rules.flatMap((r) => r.lines)
    expect(lines.join('\n')).not.toMatch(/ and \d+ more/)
    expect(lines.some((l) => l.split(',').length > 2)).toBe(true)
  })

  test('says when a first-year rate ends beside the rate it raises', () => {
    const result = bridge({
      wallet: {
        version: 1,
        cards: [
          { id: 'discover-it-cash-back', opened: '2026-03-01' },
          { id: 'citi-double-cash' },
        ],
      },
      today: day,
      accepted: { defaultId: 'discover-it-cash-back' },
    })
    if (result.kind !== 'held') throw new Error(result.kind)
    const lines = result.details.rules[0]?.lines ?? []
    expect(lines.slice(0, 2)).toEqual([
      'Everything else: 2% in your first year, through Feb 28, 2027',
      'Everything else: 1% after that',
    ])
    expect(lines.some((l) => l.startsWith('Cashback Match'))).toBe(true)
  })

  test('keeps a quarterly rate’s dates and activation on its own line', () => {
    const result = bridge({
      wallet: {
        version: 1,
        cards: [
          {
            id: 'chase-freedom-flex',
            activated: [
              'q4-2026-grocery',
              'q4-2026-dining',
              'q1-2027-grocery',
              'q1-2027-streaming',
            ],
          },
          { id: 'citi-double-cash' },
        ],
      },
      today: day,
      accepted: { defaultId: 'chase-freedom-flex' },
    })
    if (result.kind !== 'held') throw new Error(result.kind)
    const lines = result.details.rules[0]?.lines ?? []
    expect(lines.slice(0, 2)).toEqual([
      'Groceries: 5%, Oct 1 – Dec 31, 2026, once activated, up to $1,500 a quarter',
      'Groceries and Netflix: 5%, Jan 1 – Mar 31, 2027, once activated, up to $1,500 a quarter',
    ])
    expect(lines).toContain('Everything else: 1%')
  })

  test('keeps one saved card’s preview read-only', () => {
    const one = bridge({
      wallet: { version: 1, cards: [{ id: 'citi-double-cash' }] },
      today: day,
    })
    if (one.kind !== 'held') throw new Error(one.kind)
    expect(one.rules).toHaveLength(1)
    expect(one.action).toBeNull()
    expect(one.privacy).toMatch(/^Preview only/)
    const single = bridge({
      wallet: {
        version: 1,
        cards: [{ id: 'citi-double-cash' }, { id: 'wells-fargo-active-cash' }],
      },
      today: day,
    })
    if (single.kind !== 'held') throw new Error(single.kind)
    expect(single.rules).toHaveLength(1)
    expect(single.action).toBe('Turn on Easy mode')
  })

  test('refuses a batch carried over from another day', () => {
    const first = bridge({ today: day })
    if (first.kind !== 'partial') throw new Error(first.kind)
    expect(bridge({ today: '2026-12-07', prior: first.prior })).toMatchObject({
      kind: 'unavailable',
      code: 'invalid-batch',
    })
  })
})

describe('My wallet’s Easy mode row and sheet', () => {
  useCatalog(catalog)
  const two = {
    version: 1,
    cards: [{ id: 'amex-gold' }, { id: 'citi-double-cash' }],
  }
  const accepted = {
    defaultId: 'citi-double-cash',
    exception: { cardId: 'amex-gold', keys: ['category:dining'] },
  }

  test('offers a preview for any wallet, with or without cards', () => {
    const subtitle = (wallet: unknown) => easyWallet({ wallet }).row.subtitle
    expect(subtitle(undefined)).toBe('See a pair without adding cards.')
    expect(subtitle({ version: 1, cards: [{ id: 'amex-gold' }] })).toBe(
      'See what one card earns.',
    )
    expect(subtitle(two)).toBe('Carry two cards. Remember two rules.')
    expect(easyWallet({ wallet: two }).sheet).toBeNull()
    expect(easyWallet({ wallet: two }).row.turnOff).toBeNull()
  })

  test('shows the saved rules in the sheet with a separate Turn off', () => {
    const on = easyWallet({ wallet: two, accepted })
    expect(on.row).toMatchObject({
      title: 'Easy mode · On',
      subtitle: 'Review your two rules',
      on: true,
      turnOff: 'Turn off',
    })
    expect(on.sheet?.rules.map((r) => [r.purchase, r.card])).toEqual([
      ['Dining', 'Amex Gold'],
      ['Everything else', 'Citi Double Cash'],
    ])
    expect(on.sheet?.full).toBe('Full cheat sheet')
  })

  test('reads damaged or orphaned rules as off', () => {
    for (const given of [
      { defaultId: '' },
      { defaultId: 'a-card-no-longer-offered' },
      'garbage',
    ])
      expect(easyWallet({ wallet: two, accepted: given }).row.on).toBe(false)
    expect(easyWallet({ wallet: undefined, accepted }).row.on).toBe(false)
  })

  test('reads rules on a card no longer held as off', () => {
    for (const cards of [
      [{ id: 'citi-double-cash' }, { id: 'chase-sapphire-preferred' }],
      [{ id: 'amex-gold' }, { id: 'chase-sapphire-preferred' }],
    ]) {
      const wallet = { version: 1, cards }
      expect(easyWallet({ wallet, accepted })).toMatchObject({
        row: { on: false },
        sheet: null,
      })
      expect(bridge({ wallet, today: '2026-12-17', accepted })).toMatchObject({
        kind: 'unavailable',
        code: 'missing-card',
      })
    }
  })

  test('keeps the sheet to U.S. purchases and Abroad to its own card', () => {
    const day = '2026-12-17'
    const sheet = easyWallet({ wallet: two, accepted, today: day }).sheet
    const abroad = walletHome({ wallet: two, today: day }).sheet?.rows.find(
      (r) => r.label === 'Abroad',
    )
    expect(abroad?.name).toBe('Amex Gold')
    expect(sheet?.scope).toBe('U.S. purchases where accepted')
    expect(sheet?.abroad).toMatchObject({
      purchase: 'Abroad',
      card: abroad?.name,
      art: abroad?.art,
    })
    expect(sheet?.spoken).toBe(
      'Cheat sheet, Easy mode. U.S. purchases where accepted. Dining: Amex Gold. Everything else: Citi Double Cash. Abroad: Amex Gold.',
    )
    const view = readFileSync(
      new URL('../ios/earnrate/earnrate/EasySheetView.swift', import.meta.url),
      'utf8',
    )
    expect(view).toContain('Text(sheet.scope)')
    expect(view).toContain('sheet.abroad')
    expect(sheet?.abroad).toMatchObject({ cost: null, fee: null })
  })

  test('keeps the cost and fee on Abroad when its card costs more than it earns', () => {
    const day = '2026-12-17'
    const wallet = {
      version: 1,
      cards: [{ id: 'citi-double-cash' }, { id: 'amex-blue-cash-preferred' }],
    }
    const rules = { defaultId: 'citi-double-cash' }
    const sheet = easyWallet({ wallet, accepted: rules, today: day }).sheet
    const row = walletHome({ wallet, today: day }).sheet?.rows.find(
      (r) => r.label === 'Abroad',
    )
    expect(row?.rate).toMatch(/^Costs /)
    expect(sheet?.abroad).toMatchObject({
      card: row?.name,
      cost: row?.rate,
      fee: row?.fee,
    })
    expect(sheet?.spoken).toContain(
      `${String(row?.rate)}, ${String(row?.fee)}.`,
    )
  })

  test('shows no rules for a wallet Easy mode can’t read, keeping Turn off', () => {
    const day = '2026-12-17'
    for (const wallet of [
      { ...two, cards: [...two.cards, { id: 'a-card-no-longer-offered' }] },
      { ...two, valuations: { 'not-a-currency': 1 } },
    ]) {
      expect(easyWallet({ wallet, accepted })).toMatchObject({
        row: { on: true, turnOff: 'Turn off' },
        sheet: null,
      })
      expect(walletHome({ wallet, today: day }).sheet).toBeNull()
      expect(bridge({ wallet, today: day, accepted })).toMatchObject({
        kind: 'unavailable',
        code: 'invalid-wallet',
      })
    }
  })
})

test('VoiceOver lands on the review button after Turn on, not the row', () => {
  const swift = (file: string) =>
    readFileSync(
      new URL(`../ios/earnrate/earnrate/${file}`, import.meta.url),
      'utf8',
    )
  expect(swift('WalletTab.swift')).not.toMatch(
    /EasyWalletRow\([^)]*\)\s*\.accessibilityFocused/,
  )
  const review =
    /Button \{ model\.walletPath\.append\(\.easyMode\) \}[\s\S]*?if let turnOff/.exec(
      swift('EasySheetView.swift'),
    )?.[0]
  expect(review).toContain('.accessibilityFocused(')
})
