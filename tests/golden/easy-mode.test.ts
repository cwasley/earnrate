import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { EPSILON, takenFewerPlaces } from '../../src/engine/compare.ts'
import {
  easySupports,
  supportsException,
  type EasyMapping,
} from '../../src/engine/easy-groups.ts'
import { easyMode, type EasyPlan } from '../../src/engine/easy-mode.ts'
import {
  easyProjection,
  type EasyProjection,
} from '../../src/engine/easy-projection.ts'
import {
  simulateWallet,
  typicalSpendLines,
  type ResolvedLine,
} from '../../src/engine/simulate.ts'
import {
  categoryResolution,
  resolvePlace,
} from '../../src/merchants/resolve.ts'
import { RuleSchema, type Card } from '../../src/schema/card.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import { WalletSchema, type Wallet } from '../../src/schema/wallet.ts'

const catalog = await loadCatalog()
const start = '2026-07-12'
const basis = 'edited' as const
const visa = 'wells-fargo-active-cash'
const flex = 'chase-freedom-flex'
const sapphire = 'chase-sapphire-preferred'
const store = 'amazon-store-card'
const dining = 'category:dining'
const gas = 'category:gas'
const wallet = (...ids: string[]) =>
  WalletSchema.parse({ cards: ids.map((id) => ({ id })) })

function category(id: string, monthly = 100): ResolvedLine {
  return { label: id, monthly, merchant: categoryResolution(catalog, id, null) }
}

function named(label: string, monthly = 100): ResolvedLine {
  return { label, monthly, merchant: resolvePlace(catalog, label, null) }
}

function product(id: string) {
  const card = catalog.cards.find((c) => c.id === id)
  if (!card) throw new Error(id)
  return card
}

function flat(id: string, rate: number, overrides: Partial<Card> = {}): Card {
  return { ...product(visa), id, base_rate: rate, rules: [], ...overrides }
}

function exhaustive(p: EasyProjection) {
  const plans: { mapping: EasyMapping; earned: number; narrow: number }[] = []
  const ids = p.wallet.cards.map((h) => h.id)
  const keys = p.exceptions.map((g) => g.key).sort()
  const sets = keys.reduce<string[][]>(
    (all, key) => [...all, ...all.map((s) => [...s, key])],
    [[]],
  )
  for (const general of p.candidates) {
    if (!general.canDefault) continue
    for (const special of [null, ...p.candidates]) {
      if (general === special) continue
      for (const set of sets) {
        if (
          special
            ? !supportsException(p.catalog, special.card, set)
            : set.length
        )
          continue
        const exception = p.lines.filter((l) => l.key && set.includes(l.key))
        const remainder = p.lines.filter((l) => !exception.includes(l))
        if (!remainder.length) continue
        let earned = 0
        let covered = true
        let narrow = 0
        for (const side of special ? [general, special] : [general]) {
          const rows = side === general ? remainder : exception
          if (
            !rows.every((l) =>
              easySupports(p.catalog, side.card, l.line.merchant),
            )
          ) {
            covered = false
            break
          }
          narrow += Number(takenFewerPlaces(side.card.network))
          simulateWallet(
            p.catalog,
            { ...p.wallet, cards: [side.holding] },
            rows.map((l) => l.line),
            p.start,
            ids,
            'you',
            false,
            (event) => {
              if (event.kind === 'allocated') earned += event.earned
              else covered = false
            },
          )
        }
        if (!covered) continue
        const mapping: EasyMapping = { defaultId: general.card.id }
        if (special) mapping.exception = { cardId: special.card.id, keys: set }
        plans.push({ mapping, earned, narrow })
      }
    }
  }
  const peak = Math.max(...plans.map((x) => x.earned))
  return plans
    .filter((x) => peak - x.earned <= EPSILON)
    .sort((a, b) => {
      const x = a.mapping
      const y = b.mapping
      return (
        (x.exception?.keys.length ?? 0) - (y.exception?.keys.length ?? 0) ||
        a.narrow - b.narrow ||
        x.defaultId.localeCompare(y.defaultId) ||
        (x.exception?.cardId ?? '').localeCompare(y.exception?.cardId ?? '') ||
        (x.exception?.keys.join() ?? '').localeCompare(
          y.exception?.keys.join() ?? '',
        )
      )
    })[0]
}

function checkReplay(p: EasyProjection, plan: EasyPlan) {
  const { mapping, allocations } = plan
  expect(allocations.reduce((sum, a) => sum + a.earned, 0)).toBeCloseTo(
    plan.earned,
    9,
  )
  const months = Map.groupBy(allocations, (a) => a.date)
  expect(months.size).toBe(12)
  for (const events of months.values()) {
    const byIndex = Map.groupBy(events, (a) => a.lineIndex)
    expect([...byIndex.keys()]).toEqual(p.lines.map((l) => l.index))
    for (const { index, key, line } of p.lines) {
      const card =
        key && mapping.exception?.keys.includes(key)
          ? mapping.exception.cardId
          : mapping.defaultId
      const splits = byIndex.get(index) ?? []
      expect(splits.every((a) => a.cardId === card)).toBe(true)
      expect(splits.reduce((sum, a) => sum + a.amount, 0)).toBeCloseTo(
        line.monthly,
        9,
      )
    }
  }
}

function compare(
  source: Catalog,
  owner: Wallet,
  lines: ResolvedLine[],
  basis: 'typical' | 'edited' = 'edited',
) {
  const options = { start, lines, basis }
  const projection = easyProjection(source, owner, options)
  const expected = exhaustive(projection)
  const result = easyMode(source, owner, options)
  expect(result.basis).toBe(basis)
  const { best } = result
  expect(best?.mapping).toEqual(expected?.mapping)
  if (!best || !expected) throw new Error('Expected a complete plan')
  expect(best.earned).toBeCloseTo(expected.earned, 9)
  checkReplay(projection, best)
  return best
}

describe('fixed Easy assignments', () => {
  test('matches exhaustive search on the typical month with a store card and two general cards', () => {
    compare(
      catalog,
      wallet(visa, flex, store),
      typicalSpendLines(catalog),
      'typical',
    )
  })

  test('finds the legal runner-up when both sides prefer the same capped card', () => {
    const capped = flat('leader', 1, {
      rules: [
        RuleSchema.parse({
          id: 'shared',
          match: { any: true },
          rate: 5,
          cap: { amount: 1200, period: 'calendar_year', then_rate: 1 },
        }),
      ],
    })
    const source = {
      ...catalog,
      cards: [capped, flat('second', 2), flat('third', 1)],
    }
    const lines = [
      category('dining', 60),
      category('housing'),
      category('other', 100),
      named('Chipotle', 50.13),
    ]
    const plan = compare(source, wallet('third', 'leader', 'second'), lines)
    expect(plan.mapping).toEqual({
      defaultId: 'leader',
      exception: { cardId: 'second', keys: [dining] },
    })
    expect(plan.earned).toBeCloseTo(60 + 110.13 * 12 * 0.02, 10)
    const swapped = compare(source, wallet('second', 'third', 'leader'), [
      category('dining', 60),
      category('other', 110.13),
      named('Chipotle', 40),
    ])
    expect(swapped.mapping).toEqual({
      defaultId: 'second',
      exception: { cardId: 'leader', keys: [dining] },
    })
  })

  test('keeps two groups on one shared cap through a midyear split and reset', () => {
    const bonus = flat('bonus', 1, {
      caps: [
        { id: 'both', amount: 2400, period: 'calendar_year', then_rate: 1 },
      ],
      rules: ['gas', 'dining'].map((id) =>
        RuleSchema.parse({
          id,
          match: { categories: [id] },
          cap: 'both',
          rate: 5,
        }),
      ),
    })
    const source = {
      ...catalog,
      cards: [bonus, flat('general', 2), flat('lower', 1)],
    }
    const lines = [
      category('gas', 110),
      named('Bellagio'),
      category('dining', 80),
      category('travel'),
      named('Chipotle', 30),
      named('Netflix'),
    ]
    const plan = compare(source, wallet('lower', 'general', 'bonus'), lines)
    expect(plan.mapping).toEqual({
      defaultId: 'general',
      exception: { cardId: 'bonus', keys: [dining, gas] },
    })
    expect(
      plan.allocations.filter(
        (a) => a.date === '2026-12-15' && a.lineIndex === 0,
      ),
    ).toMatchObject([
      { amount: 100, best: { rate: 5 } },
      { amount: 10, best: { rate: 1 } },
    ])
    expect(plan.earned).toBeCloseTo(2400 * 0.05 + 240 * 0.01 + 3600 * 0.02, 9)
  })

  test.each([0, EPSILON / 2, 2 * EPSILON])(
    'breaks raw ties at an annual difference of %d',
    (delta) => {
      const cards = [
        flat('alpha', 2 + delta / 12, { network: 'amex' }),
        flat('zulu', 2),
        flat('beta', 2, { annual_fee: 1000 }),
      ]
      const lines = [category('dining', 50), category('other', 50)]
      for (const order of [cards, [...cards].reverse()]) {
        const best = compare(
          { ...catalog, cards: order },
          wallet(...order.map((c) => c.id)),
          lines,
        )
        expect(best.mapping).toEqual({
          defaultId: delta > EPSILON ? 'alpha' : 'beta',
        })
      }
    },
  )

  test('prefers fewer keys before networks and stable IDs, without inventing an unfunded default', () => {
    const source = {
      ...catalog,
      cards: [
        flat('a', 3, { network: 'amex' }),
        flat('b', 3),
        flat('c', 1, {
          rules: [
            RuleSchema.parse({
              id: 'food',
              rate: 4,
              match: { categories: ['dining', 'gas'] },
            }),
          ],
        }),
      ],
    }
    const owner = wallet('a', 'b', 'c')
    expect(
      compare(source, owner, [
        category('gas'),
        category('dining'),
        named('Amazon'),
      ]).mapping,
    ).toEqual({
      defaultId: 'c',
      exception: { cardId: 'b', keys: ['merchant:amazon'] },
    })
    expect(compare(source, owner, [category('gas')]).mapping).toEqual({
      defaultId: 'c',
    })
  })

  test('breaks a tie between three equally valuable groups by stable key order', () => {
    const source = {
      ...catalog,
      cards: [
        flat('general', 2),
        flat('special', 1, {
          rules: [
            RuleSchema.parse({
              id: 'bonus',
              match: { categories: ['dining', 'gas', 'drugstore'] },
              rate: 4,
            }),
          ],
        }),
      ],
    }
    const lines = [
      category('gas'),
      category('drugstore'),
      category('dining'),
      category('other', 1000),
    ]
    expect(
      compare(source, wallet('special', 'general'), lines).mapping,
    ).toEqual({
      defaultId: 'general',
      exception: { cardId: 'special', keys: [dining, 'category:drugstore'] },
    })
  })

  test.each([9, 24])(
    'considers all %i holdings regardless of order',
    (count) => {
      const cards = Array.from({ length: count }, (_, i) =>
        flat('card-' + String(i), i + 1),
      )
      const owner = wallet(...cards.map((c) => c.id))
      const source = { ...catalog, cards }
      const options = {
        start,
        basis,
        lines: [category('gas'), category('other')],
      }
      const result = easyMode(source, owner, options)
      expect(result.best?.mapping).toEqual({ defaultId: cards.at(-1)?.id })
      expect(
        easyMode(
          source,
          { ...owner, cards: [...owner.cards].reverse() },
          options,
        ),
      ).toEqual(result)
    },
  )
})

describe('held scope and evidence', () => {
  const lines = [category('other')]
  test.each([
    [wallet(), [visa], 'empty-wallet'],
    [wallet(visa), [], 'empty-restriction'],
    [wallet(visa), [flex], 'missing-products'],
    [wallet('missing'), ['missing'], 'missing-products'],
    [wallet(store), [store], 'no-feasible-plan'],
    [
      wallet('capital-one-rei-co-op-mastercard'),
      ['capital-one-rei-co-op-mastercard'],
      'no-feasible-plan',
    ],
  ] as const)(
    'never widens an unavailable scope (%j, %j)',
    (owner, ids, reason) => {
      expect(
        easyMode(catalog, owner, { lines, start, basis, ids }),
      ).toMatchObject({
        best: null,
        unavailable: reason,
      })
    },
  )

  test('separates skipped inputs from fully covered zero rewards', () => {
    const source = { ...catalog, cards: [flat('zero', 0)] }
    const owner = wallet('zero')
    const skipped = [
      category('gas', 0),
      category('housing'),
      named('Dining abroad'),
      named('Unknown Xyz12345'),
    ]
    const empty = easyMode(source, owner, { start, basis, lines: skipped })
    expect(empty.unavailable).toBe('no-counted-spend')
    expect(empty.skipped.map((s) => [s.index, s.reason])).toEqual([
      [0, 'unfunded'],
      [1, 'unranked'],
      [2, 'abroad'],
      [3, 'unresolved'],
    ])
    const plan = compare(source, owner, [...skipped, ...lines])
    expect(plan.earned).toBe(0)
    expect(plan.allocations).toHaveLength(12)
  })

  test('uses full-owner membership and pooling before restricting candidates', () => {
    const member = flat('member', 1, {
      rules: [
        RuleSchema.parse({
          id: 'member',
          match: { categories: ['gas'] },
          requires: { membership: 'costco' },
          rate: 4,
        }),
      ],
    })
    const source = { ...catalog, cards: [...catalog.cards, member] }
    const owner = wallet('member', flex, 'citi-costco-anywhere-visa', sapphire)
    owner.valuations.UR = 1.5
    const options = {
      start,
      basis,
      ids: [flex, 'member', visa],
      lines: [category('gas'), ...lines],
    }
    const before = structuredClone({ owner, options, source })
    const result = easyMode(source, owner, options)
    expect(result.best?.mapping).toEqual({
      defaultId: flex,
      exception: { cardId: 'member', keys: [gas] },
    })
    expect(result.best?.earned).toBeCloseTo(66, 10)
    expect(result.memberships).toContain('costco')
    expect(
      result.best?.assumptions.find((a) => a.cardId === flex)?.valuation,
    ).toMatchObject({ currency: 'UR', centsPerUnit: 1.5, pooledFrom: 'cash' })
    expect({ owner, options, source }).toEqual(before)
  })

  test('projects real activation, opening and anniversary dates, fresh caps and rotation gaps', () => {
    const source = {
      ...catalog,
      cards: [
        {
          ...product(flex),
          rules: product(flex).rules.filter(
            (r) => !r.valid_from || r.valid_from < '2027-01-01',
          ),
        },
      ],
    }
    const owner = WalletSchema.parse({
      cards: [
        {
          id: flex,
          activated: ['q4-2026-dining'],
          anniversary: '05-01',
          opened: '2024-05-01',
          cap_usage: {
            'five-percent-quarterly': { period: '2026-Q4', spent: 1500 },
          },
        },
      ],
    })
    const options = { start: '2026-10-01', basis, lines: [category('dining')] }
    const { best } = easyMode(source, owner, options)
    expect(best?.allocations[0]?.best.rule?.id).toBe('q4-2026-dining')
    expect(best?.assumptions[0]).toMatchObject({
      opened: '2024-05-01',
      anniversary: '05-01',
      assumedAnniversary: false,
      rotationGaps: ['2027-Q1', '2027-Q2', '2027-Q3'],
    })
    expect(
      easyMode(source, wallet(flex), options).best?.allocations[0]?.best.rule
        ?.id,
    ).toBe('dining')
    expect(
      easyMode(catalog, wallet('pnc-cash-rewards-visa'), options).best
        ?.assumptions[0],
    ).toMatchObject({
      anniversary: '10-01',
      assumedAnniversary: true,
    })
  })

  test('carries actual choices and keeps generic travel direct and named bookings intact', () => {
    const owner = WalletSchema.parse({
      cards: [
        {
          id: 'usbank-cash-plus',
          chosen: {
            period: '2026-Q1',
            picks: { 'two-percent': ['gas-ev-charging'] },
          },
        },
      ],
    })
    const options = {
      start,
      basis,
      lines: [category('gas'), category('travel.flights'), named('Delta')],
    }
    expect(
      easyMode(catalog, owner, options).best?.allocations.at(-3)?.best.picks,
    ).toEqual(['gas-ev-charging'])
    const result = easyMode(catalog, wallet(sapphire), options)
    expect(result.lines[1]?.line.direct).toBe(true)
    expect(result.lines[2]?.line.merchant.merchantId).toBe('delta')
    expect(result.best?.allocations.every((a) => a.through === null)).toBe(true)
  })

  test('ignores fees, credits, nights, welcome bonuses, milestones and yearly grants', () => {
    const extras = flat('extras', 1, {
      milestones: [
        { id: 'bonus', period: 'calendar_year', points: 50000, spend: 100 },
      ],
      yearly_points: [{ id: 'annual', points: 50000 }],
      credits: [
        {
          id: 'credit',
          period: 'month',
          amount: 50,
          match: { categories: ['other'] },
        },
      ],
      free_nights: [{ id: 'night', points: 50000 }],
    })
    const source = {
      ...catalog,
      cards: [extras, flat('winner', 2, { annual_fee: 1000 })],
    }
    const owner = WalletSchema.parse({
      cards: [
        {
          id: 'extras',
          enrolled: ['credit', 'night'],
          bonus: { opened: start, dollars: 1000, spend: 100, by: '2026-10-01' },
        },
        { id: 'winner' },
      ],
    })
    const result = easyMode(source, owner, {
      start,
      lines,
      basis,
      accepted: { defaultId: 'extras' },
    })
    expect(result.best).toMatchObject({
      mapping: { defaultId: 'winner' },
      earned: 24,
    })
    expect(result.accepted).toMatchObject({
      status: 'valid',
      plan: { earned: 12 },
    })
  })
})

describe('accepted assignments', () => {
  const owner = wallet(flex, visa, store)
  const accepted = {
    defaultId: flex,
    exception: { cardId: visa, keys: [gas, dining] },
  }

  test('requires spend on the default even when all spending matches a saved store exception', () => {
    const mapping = {
      defaultId: visa,
      exception: { cardId: store, keys: ['merchant:amazon'] },
    }
    const result = easyMode(catalog, wallet(visa, store), {
      start,
      basis,
      lines: [named('Amazon')],
      accepted: mapping,
    })
    expect(result.best?.mapping).toEqual({ defaultId: visa })
    expect(result.accepted?.status).toBe('invalid')
    const mixed = [named('Amazon'), named('Netflix')]
    const active = easyMode(catalog, wallet(visa, store), {
      start,
      basis,
      lines: mixed,
      accepted: mapping,
    })
    expect(active.accepted).toMatchObject({
      status: 'valid',
      plan: { mapping },
    })
  })

  test('rejects an accepted default when no spending is counted', () => {
    for (const lines of [[], [category('gas', 0)]]) {
      expect(
        easyMode(catalog, owner, {
          start,
          basis,
          lines,
          accepted: { defaultId: visa },
        }),
      ).toMatchObject({
        unavailable: 'no-counted-spend',
        accepted: { status: 'invalid', reason: 'unfunded-default' },
      })
    }
  })

  test('replays a losing choice through dormant, partial and restored spending without rewriting its keys', () => {
    const original = structuredClone(accepted)
    for (const amount of [100, 0, 50]) {
      const lines = [
        category('other'),
        category('gas', amount),
        category('dining', amount === 50 ? 100 : 0),
      ]
      const options = { start, basis, accepted, lines }
      const result = easyMode(catalog, owner, options)
      if (result.accepted?.status !== 'valid')
        throw new Error('Expected valid choice')
      const { plan } = result.accepted
      expect(plan.mapping).toEqual(original)
      expect(result.best?.earned).toBeGreaterThan(plan.earned)
      checkReplay(easyProjection(catalog, owner, options), plan)
    }
    expect(accepted).toEqual(original)
  })

  test('rejects missing products, duplicate roles and unsupported dormant keys separately from the replacement', () => {
    const lines = [category('other')]
    for (const mapping of [
      { defaultId: sapphire },
      { defaultId: store },
      { defaultId: visa, exception: { cardId: visa, keys: [gas] } },
      { defaultId: visa, exception: { cardId: store, keys: [gas] } },
      ...[[], ['unknown'], [gas, gas], [gas, dining, 'merchant:amazon']].map(
        (keys) => ({
          defaultId: visa,
          exception: { cardId: flex, keys },
        }),
      ),
    ]) {
      const result = easyMode(catalog, owner, {
        start,
        basis,
        lines,
        accepted: mapping,
      })
      expect(result.accepted?.status).toBe('invalid')
      expect(result.best?.mapping).toEqual({ defaultId: visa })
    }
    expect(
      easyMode(catalog, owner, { start, basis, lines, ids: [flex], accepted })
        .accepted?.status,
    ).toBe('invalid')
  })

  test('refuses network rejection and unallocated residual spend', () => {
    const options = {
      start,
      basis,
      lines: [named('Costco')],
      accepted: { defaultId: flex },
    }
    const result = easyMode(catalog, owner, options)
    expect(result.accepted?.status).toBe('invalid')
    expect(result.best?.mapping).toEqual({ defaultId: visa })
    const blue = product('amex-blue-cash-preferred')
    const rule = blue.rules.find((r) => r.id === 'us-supermarkets')
    if (!rule) throw new Error(blue.id)
    const source = {
      ...catalog,
      cards: [
        { ...blue, rules: [...blue.rules, { ...rule, id: 'second-cap' }] },
      ],
    }
    const residual = easyMode(source, wallet(blue.id), {
      start,
      basis,
      lines: [category('grocery.supermarket', 200000)],
      accepted: { defaultId: blue.id },
    })
    expect(residual.unavailable).toBe('no-feasible-plan')
    expect(residual.accepted?.status).toBe('invalid')
  })
})
