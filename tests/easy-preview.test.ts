import { describe, expect, test, vi } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { EPSILON, takenFewerPlaces } from '../src/engine/compare.ts'
import type { EasyMapping } from '../src/engine/easy-groups.ts'
import { easyMode } from '../src/engine/easy-mode.ts'
import { easyPreview, type EasyBatch } from '../src/engine/easy-preview.ts'
import * as projection from '../src/engine/easy-projection.ts'
import { categoryResolution, resolvePlace } from '../src/merchants/resolve.ts'
import { RuleSchema, type Card } from '../src/schema/card.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { WalletSchema } from '../src/schema/wallet.ts'

const catalog = await loadCatalog()
const owner = WalletSchema.parse({})
const start = '2026-07-12'
const basis = 'edited' as const
const dining = 'category:dining'
const gas = 'category:gas'

function category(label: string, monthly = 100) {
  return { label, monthly, merchant: categoryResolution(catalog, label, null) }
}

const context = { basis, savedMemberships: owner.memberships }
const options = { start, basis, lines: [category('dining'), category('other')] }

function product(id: string) {
  const card = catalog.cards.find((c) => c.id === id)
  if (!card) throw new Error(id)
  return card
}

function flat(id: string, rate: number, extra: Partial<Card> = {}): Card {
  return {
    ...product('wells-fargo-active-cash'),
    id,
    base_rate: rate,
    annual_fee: 0,
    rules: [],
    ...extra,
  }
}

function fixture(...cards: Card[]): Catalog {
  return { ...catalog, cards }
}

function bonus(categories: string[], rate: number) {
  return RuleSchema.parse({ id: 'bonus', match: { categories }, rate })
}

function exhaustive(p: projection.EasyProjection) {
  const plans: {
    mapping: EasyMapping
    earned: number
    fees: number
    narrow: number
  }[] = []
  const sets: string[][] = [[]]
  for (const key of p.exceptions.map((g) => g.key).sort()) {
    sets.push(...sets.filter((s) => s.length < 2).map((s) => [...s, key]))
  }
  for (const { card: a } of p.candidates) {
    if (a.annual_fee === undefined) continue
    for (const { card: b } of [...p.candidates, { card: null }]) {
      if (b && (a.id === b.id || b.annual_fee === undefined)) continue
      const pair = projection.easyProjection(
        p.catalog,
        WalletSchema.parse({
          ...p.wallet,
          cards: b ? [{ id: a.id }, { id: b.id }] : [{ id: a.id }],
        }),
        { start: p.start, lines: p.lines.map(({ line }) => line) },
      )
      for (const keys of sets) {
        if (!!b !== !!keys.length) continue
        const ordinary = projection.easyAllocations(pair, a.id, 'default', keys)
        const special = b
          ? projection.easyAllocations(pair, b.id, 'exception', keys)
          : []
        if (!ordinary?.length || !special) continue
        const mapping: EasyMapping = { defaultId: a.id }
        if (b) mapping.exception = { cardId: b.id, keys }
        plans.push({
          mapping,
          earned: [...ordinary, ...special].reduce(
            (sum, e) => sum + e.earned,
            0,
          ),
          fees: a.annual_fee + (b?.annual_fee ?? 0),
          narrow:
            Number(takenFewerPlaces(a.network)) +
            Number(!!b && takenFewerPlaces(b.network)),
        })
      }
    }
  }
  const peak = Math.max(...plans.map((s) => s.earned - s.fees))
  return plans
    .filter((s) => peak - (s.earned - s.fees) <= EPSILON)
    .sort((a, b) => {
      const x = a.mapping.exception
      const y = b.mapping.exception
      return (
        a.fees - b.fees ||
        (x?.keys.length ?? 0) - (y?.keys.length ?? 0) ||
        a.narrow - b.narrow ||
        a.mapping.defaultId.localeCompare(b.mapping.defaultId) ||
        (x?.cardId ?? '').localeCompare(y?.cardId ?? '') ||
        (x?.keys.join() ?? '').localeCompare(y?.keys.join() ?? '')
      )
    })[0]
}

function compare(source: Catalog, input = options, wallet = owner) {
  const p = projection.easyProjection(source, wallet, input)
  const expected = exhaustive(p)
  const full = easyMode(source, wallet, input).preview
  if (!expected || full?.status !== 'complete')
    throw new Error('Expected a winner')
  const scored = easyPreview(p, {
    ...context,
    savedMemberships: wallet.memberships,
  })
  if (scored.status !== 'complete') throw new Error('Expected a complete score')
  expect(scored.mapping).toEqual(expected.mapping)
  expect(scored.earned).toBeCloseTo(expected.earned, 9)
  expect(full.plan.mapping).toEqual(expected.mapping)
  expect(full.plan.earned).toBeCloseTo(expected.earned, 9)
  expect(full.fees).toBe(expected.fees)
  expect(
    full.plan.allocations.reduce((sum, e) => sum + e.earned, 0),
  ).toBeCloseTo(expected.earned, 9)
  for (const size of [1, 2, 5]) {
    let batch: EasyBatch = { from: 0, to: size }
    for (;;) {
      const before = structuredClone(batch)
      const result = easyMode(source, wallet, input, batch).preview
      expect(batch).toEqual(before)
      if (result?.status !== 'partial') {
        expect(result).toEqual(full)
        break
      }
      expect(result).not.toHaveProperty('annualEstimate')
      expect(result).not.toHaveProperty('plan')
      expect(result.next).toBe(batch.to)
      expect(result.next).toBeLessThan(p.candidates.length)
      batch = {
        from: result.next,
        to: result.next + size,
        prior: structuredClone(result),
      }
    }
  }
  return full
}

describe('catalog fixed assignments', () => {
  test('pools only through the chosen partner and replays its valuation in every batch layout', () => {
    const freedom = product('chase-freedom-unlimited')
    const sapphire = product('chase-sapphire-preferred')
    const wallet = WalletSchema.parse({ valuations: { UR: 1.5 } })
    const input = {
      ...options,
      lines: [category('travel.hotels', 500), category('other', 1000)],
    }
    const result = compare(fixture(freedom, sapphire), input, wallet)
    expect(result.plan.mapping).toEqual({
      defaultId: freedom.id,
      exception: { cardId: sapphire.id, keys: ['category:travel.hotels'] },
    })
    expect(result.plan.earned).toBeCloseTo(450)
    expect(result.fees).toBe(95)
    expect(result.annualEstimate).toBeCloseTo(355)
    expect(
      result.plan.assumptions.find((a) => a.cardId === freedom.id)?.valuation,
    ).toMatchObject({
      currency: 'UR',
      centsPerUnit: 1.5,
      pooledFrom: 'cash',
    })
    const alone = easyMode(fixture(freedom, sapphire), wallet, {
      ...input,
      ids: [freedom.id],
    }).preview
    expect(alone).toMatchObject({ status: 'complete', annualEstimate: 270 })
  })

  test('keeps a pooling specialist and partner below the independent leaders in separate batches', () => {
    const source = fixture(
      flat('a', 2),
      flat('b', 2),
      flat('c', 2),
      flat('d', 1, {
        rules: [bonus(['dining'], 1.9)],
        pools_into: { currency: 'UR', when_wallet_has: ['z'] },
      }),
      flat('z', 1.9),
    )
    const wallet = WalletSchema.parse({ valuations: { UR: 1.5 } })
    expect(compare(source, options, wallet).plan.mapping).toEqual({
      defaultId: 'z',
      exception: { cardId: 'd', keys: [dining] },
    })
  })

  test('does not rank a pooled pair at a higher standalone value', () => {
    const source = fixture(
      flat('a', 2, { pools_into: { currency: 'UR', when_wallet_has: ['b'] } }),
      flat('b', 1, { rules: [bonus(['dining'], 4)] }),
      flat('c', 1.9),
    )
    const wallet = WalletSchema.parse({ valuations: { UR: 0.5 } })
    expect(compare(source, options, wallet).plan.mapping).toEqual({
      defaultId: 'c',
      exception: { cardId: 'b', keys: [dining] },
    })
  })

  test('finds a combined specialist outside the top eight singles and top two on either line', () => {
    const general = flat('general', 3)
    const specialist = flat('specialist', 0, {
      rules: [bonus(['gas', 'dining'], 5)],
    })
    const others = Array.from({ length: 8 }, (_, i) =>
      flat('other-' + String(i), 2, {
        rules: [bonus([i % 2 ? 'gas' : 'dining'], 6)],
      }),
    )
    const result = compare(fixture(specialist, ...others, general), {
      ...options,
      lines: [category('dining'), category('gas'), category('other', 1000)],
    })
    expect(result.plan.mapping).toEqual({
      defaultId: 'general',
      exception: { cardId: 'specialist', keys: [dining, gas] },
    })
    expect(result.annualEstimate).toBeCloseTo(480)
  })

  test('keeps runners-up across batches when a shared cap wins both sides alone', () => {
    const leader = flat('leader', 1, {
      rules: [
        RuleSchema.parse({
          id: 'shared',
          match: { any: true },
          rate: 5,
          cap: { amount: 1200, period: 'calendar_year', then_rate: 1 },
        }),
      ],
    })
    const source = fixture(
      flat('z', 2),
      leader,
      flat('a', 2),
      flat('b', 2, { network: 'amex' }),
    )
    for (const amount of [80, 100]) {
      const result = compare(source, {
        ...options,
        lines: [
          category('dining', 40),
          category('other', 90),
          category('dining', amount - 40),
        ],
      })
      expect(result.plan.mapping).toEqual({
        defaultId: amount < 100 ? 'leader' : 'a',
        exception: { cardId: amount < 100 ? 'a' : 'leader', keys: [dining] },
      })
    }
  })

  test('replays two keys in order across a midyear cap split and charges each recurring fee once', () => {
    const source = fixture(
      flat('general', 2, { annual_fee: 5 }),
      flat('special', 1, {
        annual_fee: 10,
        first_year_fee: 0,
        caps: [
          { id: 'both', amount: 2400, period: 'calendar_year', then_rate: 1 },
        ],
        rules: ['gas', 'dining'].map((id) => ({
          ...bonus([id], 5),
          id,
          cap: 'both',
        })),
      }),
    )
    const result = compare(source, {
      ...options,
      lines: [
        category('gas', 110),
        category('other', 200),
        category('dining', 110),
      ],
    })
    expect(result.plan.mapping.exception?.keys).toEqual([dining, gas])
    expect(
      result.plan.allocations.filter(
        (e) => e.date === '2026-12-15' && e.lineIndex === 0,
      ),
    ).toMatchObject([{ amount: 100 }, { amount: 10 }])
    expect(result.fees).toBe(15)
    expect(result.annualEstimate).toBeCloseTo(120 + 2.4 + 48 - 15)
  })

  test.each([0, EPSILON / 2, 2 * EPSILON])(
    'breaks net ties by cost, card count, network and ID at %d',
    (delta) => {
      const source = fixture(
        flat('a', 3 + delta / 24, { annual_fee: 24 }),
        flat('b', 2, { network: 'amex' }),
        flat('d', 2),
        flat('c', 2),
      )
      expect(compare(source).plan.mapping).toEqual({
        defaultId: delta > EPSILON ? 'a' : 'c',
      })
    },
  )

  test('excludes unknown fees, reverses a gross winner and keeps nonpositive evidence without a net headline', () => {
    const unknown = flat('unknown', 10, { annual_fee: undefined })
    const priced = flat('priced', 4, { annual_fee: 100 })
    const result = compare(fixture(unknown, priced, flat('free', 2)))
    expect(result.unknownFees).toEqual(['unknown'])
    expect(result.annualEstimate).toBe(48)
    expect(result.plan.mapping).toEqual({ defaultId: 'free' })
    for (const fee of [96, 100]) {
      const fallback = compare(fixture({ ...priced, annual_fee: fee }))
      expect(fallback.annualEstimate).toBeNull()
      expect(fallback.plan.earned).toBe(96)
      expect(fallback.fees).toBe(fee)
    }
    expect(easyMode(fixture(unknown), owner, options).preview).toMatchObject({
      status: 'unavailable',
      reason: 'unknown-fees',
      unknownFees: ['unknown'],
    })
  })
})

describe('catalog scope', () => {
  test('keeps a narrower selection on a resolved catalog and rejects unsupported networks', () => {
    const source = fixture(
      flat('wide', 2),
      flat('narrow', 5, { network: 'amex' }),
    )
    const resolved = projection.easyProjection(source, owner, options)
    expect(easyPreview(resolved, { ...context, ids: ['wide'] })).toMatchObject({
      status: 'complete',
      total: 1,
      mapping: { defaultId: 'wide' },
    })
    const costco = {
      label: 'Costco',
      monthly: 100,
      merchant: resolvePlace(catalog, 'Costco', null),
    }
    expect(
      easyMode(source, owner, { ...options, lines: [costco], ids: ['narrow'] })
        .preview,
    ).toMatchObject({ status: 'unavailable', reason: 'no-feasible-plan' })
  })

  test('applies personal, membership and explicit filters before slicing and honors settings without activation or picks', () => {
    const member = flat('member', 2, {
      requires_membership: 'costco',
      currency: 'UR',
      annual_fee: 4,
      rules: [{ ...bonus(['dining'], 20), requires: { activation: true } }],
    })
    const source = fixture(
      flat('business', 20, { business: true }),
      flat('closed', 20, { applications_closed: start }),
      flat('outside', 20),
      member,
      product('usbank-cash-plus'),
    )
    const wallet = WalletSchema.parse({
      memberships: ['costco'],
      valuations: { UR: 1.5 },
    })
    const input = {
      ...options,
      ids: source.cards.map((c) => c.id).filter((id) => id !== 'outside'),
      lines: [category('dining'), category('gas')],
      accepted: { defaultId: 'member' },
    }
    const before = structuredClone({ source, input, wallet })
    const first = easyMode(source, wallet, input, { from: 0, to: 1 })
    expect(first.preview).toMatchObject({ status: 'partial', total: 2 })
    const result = easyMode(source, wallet, input)
    expect(result.accepted?.status).toBe('invalid')
    expect(result.memberships).toEqual(['costco'])
    expect(result.preview).toMatchObject({
      status: 'complete',
      annualEstimate: 68,
      fees: 4,
      plan: {
        mapping: { defaultId: 'member' },
        assumptions: [{ activated: [], valuation: { centsPerUnit: 1.5 } }],
      },
    })
    const other = easyMode(source, owner, input).preview
    expect(other).toMatchObject({
      status: 'complete',
      total: 1,
      plan: { assumptions: [{ chosen: undefined }] },
    })
    const costco = {
      label: 'Costco',
      monthly: 100,
      merchant: resolvePlace(catalog, 'Costco', null),
    }
    expect(
      easyMode(source, owner, { ...input, lines: [costco] }).preview,
    ).toMatchObject({ status: 'complete', annualEstimate: 20 })
    expect({ source, input, wallet }).toEqual(before)
  })

  test('rejects duplicate currency IDs before scoring any batch', () => {
    const source = fixture(flat('a', 2), flat('b', 1))
    const cash = source.currencies.find((c) => c.id === 'cash')
    if (!cash) throw new Error('Expected cash')
    const duplicate = { ...cash, value_cents: 5 }
    for (const currencies of [
      [duplicate, ...source.currencies],
      [...source.currencies, duplicate],
    ]) {
      const broken = { ...source, currencies }
      const invalid = { status: 'unavailable', reason: 'invalid-data' }
      expect(easyMode(broken, owner, options).preview).toMatchObject(invalid)
      expect(
        easyMode(broken, owner, options, { from: 0, to: 1 }).preview,
      ).toMatchObject(invalid)
    }
  })

  test('does not widen restrictions, invent spending or treat a broken wallet as empty', () => {
    const source = fixture(flat('one', 2), {
      ...product('amazon-store-card'),
      annual_fee: 0,
    })
    for (const [ids, reason] of [
      [[], 'empty-restriction'],
      [['absent'], 'missing-products'],
      [['amazon-store-card'], 'no-feasible-plan'],
    ] as const) {
      expect(
        easyMode(source, owner, { ...options, ids }).preview,
      ).toMatchObject({ status: 'unavailable', reason })
    }
    expect(
      easyMode(source, owner, { ...options, lines: [category('gas', 0)] })
        .preview,
    ).toMatchObject({ status: 'unavailable', reason: 'no-counted-spend' })
    expect(
      easyMode(
        source,
        WalletSchema.parse({ cards: [{ id: 'absent' }] }),
        options,
      ).preview,
    ).toBeNull()
    for (const wallet of [
      { ...owner, version: 999 },
      { ...owner, valuations: { missing: 2 } },
      { ...owner, memberships: ['missing'] },
    ]) {
      expect(easyMode(source, wallet, options).preview).toMatchObject({
        status: 'unavailable',
        reason: 'invalid-data',
      })
    }
    for (const broken of [
      fixture(flat('a', 2), flat('a', 3)),
      fixture(flat('a', 1, { currency: 'missing' })),
      fixture(
        flat('a', 1, {
          pools_into: { currency: 'missing', when_wallet_has: ['b'] },
        }),
        flat('b', 2),
      ),
    ]) {
      expect(easyMode(broken, owner, options).preview).toMatchObject({
        status: 'unavailable',
        reason: 'invalid-data',
      })
    }
  })
})

describe('continuations', () => {
  const source = fixture(flat('c', 2), flat('a', 1), flat('b', 3))
  const p = projection.easyProjection(source, owner, options)
  function first() {
    const prior = easyPreview(p, context, { from: 0, to: 1 })
    if (prior.status !== 'partial') throw new Error('Expected another batch')
    return prior
  }

  test('scores both currencies in the pooling card’s batch without replaying prior products', () => {
    const freedom = product('chase-freedom-unlimited')
    const sapphire = product('chase-sapphire-preferred')
    const source = fixture(freedom, sapphire, flat('d', 2))
    const wallet = WalletSchema.parse({ valuations: { UR: 1.5 } })
    const p = projection.easyProjection(source, wallet, options)
    const calls = vi.spyOn(projection, 'easyAllocations')
    try {
      const prior = easyPreview(p, context, { from: 0, to: 1 })
      if (prior.status !== 'partial') throw new Error('Expected another batch')
      expect(calls.mock.calls.map(([, id]) => id)).toEqual(
        Array(5).fill(freedom.id),
      )
      calls.mockClear()
      const next = easyPreview(p, context, { from: 1, to: 2, prior })
      if (next.status !== 'partial') throw new Error('Expected another batch')
      expect(calls.mock.calls.map(([, id]) => id)).toEqual(
        Array(3).fill(sapphire.id),
      )
      calls.mockClear()
      expect(
        easyPreview(p, context, { from: 2, to: 3, prior: next }).status,
      ).toBe('complete')
      expect(calls.mock.calls.map(([, id]) => id)).toEqual(['d', 'd', 'd'])
    } finally {
      calls.mockRestore()
    }
  })

  test('keeps bounded evidence even when many products earn exactly the same', () => {
    const cards = Array.from({ length: 24 }, (_, i) =>
      flat('card-' + String(i), 2),
    )
    const source = fixture(...cards)
    const partial = easyMode(source, owner, options, {
      from: 0,
      to: 23,
    }).preview
    if (partial?.status !== 'partial') throw new Error('Expected another batch')
    for (const group of partial.groups) {
      expect(group.defaults).toHaveLength(2)
      expect(group.exceptions).toHaveLength(group.keys.length ? 2 : 0)
    }
    expect(
      easyMode(source, owner, options, { from: 23, to: 24, prior: partial })
        .preview,
    ).toEqual(easyMode(source, owner, options).preview)
  })

  test('scores only the requested products until the last batch, then replays only the winner', () => {
    const calls = vi.spyOn(projection, 'easyAllocations')
    try {
      const prior = first()
      expect(calls.mock.calls.map(([, id]) => id)).toEqual(['a', 'a', 'a'])
      calls.mockClear()
      const next = easyPreview(p, context, { from: 1, to: 2, prior })
      if (next.status !== 'partial') throw new Error('Expected another batch')
      expect(calls.mock.calls.map(([, id]) => id)).toEqual(['b', 'b', 'b'])
      calls.mockClear()
      const result = easyMode(source, owner, options, {
        from: 2,
        to: 3,
        prior: next,
      })
      expect(result.preview).toMatchObject({
        status: 'complete',
        plan: { mapping: { defaultId: 'b' } },
      })
      expect(calls.mock.calls.map(([, id]) => id)).toEqual(['c', 'c', 'c', 'b'])
    } finally {
      calls.mockRestore()
    }
  })

  test('rejects gaps, overlaps, invalid bounds and incomplete evidence without mutating a reusable prefix', () => {
    const prior = first()
    const before = structuredClone(prior)
    for (const batch of [
      { from: 1, to: 3 },
      { from: 2, to: 3, prior },
      { from: 0, to: 2, prior },
      { from: 1, to: 1, prior },
      { from: 1, to: 1.5, prior },
      { from: -1, to: 1 },
      { from: 2, to: 3, prior: { ...prior, next: 2 } },
      { from: 1, to: 3, prior: { ...prior, groups: prior.groups.slice(1) } },
      {
        from: 1,
        to: 3,
        prior: {
          ...prior,
          groups: prior.groups.map((g) => ({ ...g, defaults: [] })),
        },
      },
    ]) {
      expect(easyPreview(p, context, batch)).toMatchObject({
        status: 'unavailable',
        reason: 'invalid-batch',
      })
    }
    expect(easyPreview(p, context, { from: 1, to: 3, prior })).toEqual(
      easyPreview(p, context),
    )
    expect(prior).toEqual(before)
  })

  test('rejects newly saved memberships even if spending already implied them', () => {
    const input = {
      ...options,
      lines: [
        {
          label: 'Costco',
          monthly: 100,
          merchant: resolvePlace(catalog, 'Costco', null),
        },
      ],
    }
    const prior = easyMode(source, owner, input, { from: 0, to: 1 }).preview
    if (prior?.status !== 'partial') throw new Error('Expected another batch')
    const changed = { ...owner, memberships: ['costco'] }
    const updated = projection.easyProjection(source, changed, input)
    const batch = { from: 1, to: 3, prior }
    expect(
      easyPreview(
        updated,
        { basis, savedMemberships: changed.memberships },
        batch,
      ),
    ).toMatchObject({ status: 'unavailable', reason: 'invalid-batch' })
    const incomplete = { ...context }
    Reflect.deleteProperty(incomplete, 'savedMemberships')
    expect(easyPreview(updated, incomplete, { from: 0, to: 1 })).toMatchObject({
      status: 'unavailable',
      reason: 'invalid-data',
    })
    expect(
      easyMode(source, changed, input, { from: 1, to: 3, prior }).preview,
    ).toMatchObject({ status: 'unavailable', reason: 'invalid-batch' })
  })

  test('rejects changed settings, selection, day, basis, catalog and ordered spending', () => {
    const batch = { from: 1, to: 3, prior: first() }
    const invalid = { status: 'unavailable', reason: 'invalid-batch' }
    for (const changes of [
      { start: '2026-07-13' },
      { basis: 'typical' as const },
      { ids: ['a', 'b', 'c'] },
      { lines: options.lines.toReversed() },
      { lines: [category('dining', 101), category('other')] },
      { accepted: { defaultId: 'b' } },
      { selectionGeneration: 2 },
      { catalogVersion: 'new' },
      { walletRevision: 2 },
    ]) {
      expect(
        easyMode(source, owner, { ...options, ...changes }, batch).preview,
      ).toMatchObject(invalid)
    }
    for (const changes of [
      { memberships: ['costco'] },
      { valuations: { cash: 2 } },
    ]) {
      expect(
        easyMode(source, { ...owner, ...changes }, options, batch).preview,
      ).toMatchObject(invalid)
    }
    const changed = structuredClone(source)
    changed.cards.forEach((c) => {
      c.annual_fee = 1
    })
    expect(easyMode(changed, owner, options, batch).preview).toMatchObject(
      invalid,
    )
  })
})
