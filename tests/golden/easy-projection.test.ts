import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import {
  easyChoice,
  easyGroups,
  easySupports,
} from '../../src/engine/easy-groups.ts'
import {
  easyAllocations,
  easyProjection,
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
import { WalletSchema } from '../../src/schema/wallet.ts'

const catalog = await loadCatalog()
const start = '2026-10-01'
const flex = 'chase-freedom-flex'
const visa = 'wells-fargo-active-cash'
const sapphire = 'chase-sapphire-preferred'
const store = 'amazon-store-card'
const rei = 'capital-one-rei-co-op-mastercard'
const costco = 'citi-costco-anywhere-visa'
const wallet = (...ids: string[]) =>
  WalletSchema.parse({ cards: ids.map((id) => ({ id })) })

function category(id: string, monthly = 100): ResolvedLine {
  return {
    label: 'Amazon',
    monthly,
    merchant: categoryResolution(catalog, id, null),
  }
}

function named(name: string): ResolvedLine {
  return {
    label: 'Dining',
    monthly: 100,
    merchant: resolvePlace(catalog, name, null),
  }
}

describe('Easy purchase groups', () => {
  test('matches the typical month by identity and keeps the default remainder', () => {
    const lines = typicalSpendLines(catalog).reverse()
    const groups = easyGroups(catalog, lines)
    expect(groups.lines.map((l) => l.key)).toEqual([
      'category:other',
      'category:drugstore',
      null,
      null,
      null,
      null,
      'category:travel.hotels',
      'category:travel.flights',
      'merchant:netflix',
      'merchant:amazon',
      'category:gas',
      'category:dining',
      'category:grocery.supermarket',
    ])
    expect(groups.exceptions).toHaveLength(8)
    expect(
      groups.exceptions.find((g) => g.key === 'category:travel.flights')?.label,
    ).toBe('Flights')
    expect(groups.skipped).toEqual([])
  })

  test('combines descendants and repeated references at original positions, skipping unfunded and unresolved inputs', () => {
    const dining = category('dining.fast_food')
    const groups = easyGroups(catalog, [
      category('housing'),
      dining,
      category('gas', 0),
      named('Never Known ZXY413'),
      named('Chipotle'),
      dining,
      category('dining.bars'),
      named('Dining abroad'),
    ])
    expect(groups.exceptions).toEqual([
      { key: 'category:dining', label: 'Dining', indexes: [1, 4, 5, 6] },
    ])
    expect(groups.skipped.map((s) => [s.index, s.reason])).toEqual([
      [0, 'unranked'],
      [2, 'unfunded'],
      [3, 'unresolved'],
      [7, 'abroad'],
    ])
  })

  test('keeps conflicting categories and generic streaming, retail and travel in the default', () => {
    const groups = easyGroups(catalog, [
      named('Bellagio'),
      category('streaming'),
      category('online_retail'),
      category('travel'),
      category('other'),
    ])
    expect(groups.exceptions).toEqual([])
    expect(groups.lines.map((l) => l.index)).toEqual([0, 1, 2, 3, 4])
    expect(groups.lines[0]).toMatchObject({ key: null, ambiguous: true })
  })

  test('merchant identity takes precedence over a category match', () => {
    const amazon = named('Amazon')
    amazon.merchant.category = 'dining'
    expect(easyGroups(catalog, [amazon]).exceptions[0]?.key).toBe(
      'merchant:amazon',
    )
  })
})

describe('Easy projection', () => {
  test('freezes memberships and pooled point values before restricting a held wallet', () => {
    const owner = wallet(flex, sapphire, costco, visa)
    owner.valuations.UR = 1.5
    const lines = [category('other')]
    const snapshot = structuredClone({ owner, lines })
    const p = easyProjection(catalog, owner, {
      lines,
      start,
      ids: [flex, store, visa],
    })
    expect(p.scope).toBe('held')
    expect(p.wallet.memberships).toContain('costco')
    expect(p.wallet.cards.map((c) => c.id)).toEqual([flex, visa])
    const events = easyAllocations(p, flex, 'default')
    expect(events?.[0]).toMatchObject({ earned: 1.5 })
    expect(easyAllocations(p, visa, 'default')?.[0]).toMatchObject({
      earned: 2,
    })
    expect(easyAllocations(p, store, 'default')).toBeNull()
    expect({ owner, lines }).toEqual(snapshot)
    expect(catalog.cards.find((c) => c.id === flex)?.currency).toBe('cash')
  })

  test('empty and disjoint restrictions never widen or turn a held run into a catalog run', () => {
    const lines = [category('dining')]
    for (const owner of [wallet(visa), wallet()]) {
      const p = easyProjection(catalog, owner, { start, lines, ids: [] })
      expect(p.candidates).toEqual([])
      expect(p.scope).toBe(owner.cards.length ? 'held' : 'catalog')
    }
    expect(
      easyProjection(catalog, wallet(visa), { start, lines, ids: [flex] })
        .candidates,
    ).toEqual([])
  })

  test('a catalog preview retains saved settings without treating products as held or enrolling them', () => {
    const owner = WalletSchema.parse({
      memberships: ['amazon-prime'],
      valuations: { UR: 1.5 },
    })
    const p = easyProjection(catalog, owner, {
      start,
      lines: [category('dining')],
      ids: [flex, sapphire, costco],
    })
    expect(p.scope).toBe('catalog')
    expect(p.wallet).toEqual(owner)
    expect(p.candidates.map((c) => c.card.id)).toEqual([flex, sapphire])
    expect(p.candidates[0]?.holding).toEqual({
      id: flex,
      activated: [],
      cap_usage: {},
    })
    expect(easyAllocations(p, flex, 'default')?.[0]).toMatchObject({
      best: { rule: { id: 'dining' } },
    })
    expect(
      easyChoice({ defaultId: flex }, p, category('dining').merchant),
    ).toBeNull()
  })

  test('keeps named bookings and original indexes while generic travel books direct', () => {
    const lines = [
      category('housing'),
      category('travel.flights'),
      named('Delta'),
      category('travel'),
      named('Chase Travel'),
    ]
    const p = easyProjection(catalog, wallet(sapphire), { start, lines })
    expect(p.lines.map((l) => l.line.merchant.merchantId)).toEqual([
      null,
      'delta',
      null,
      'chase-travel',
    ])
    expect(p.lines.map((l) => l.line.direct)).toEqual([
      true,
      undefined,
      true,
      undefined,
    ])
    expect(easyAllocations(p, sapphire, 'default')?.slice(0, 4)).toMatchObject([
      { lineIndex: 1, through: null, best: { rule: { id: 'travel' } } },
      { lineIndex: 2, through: null },
      { lineIndex: 3, through: null },
      { lineIndex: 4, through: null },
    ])
    expect(lines[1]?.direct).toBeUndefined()
  })

  test('counts one cardmember-year cap even without a saved anniversary', () => {
    const id = 'pnc-cash-rewards-visa'
    const options = {
      start: '2027-01-01',
      lines: [category('gas', 800)],
      ids: [id],
    }
    const dated = WalletSchema.parse({ cards: [{ id, anniversary: '01-01' }] })
    const expected = easyAllocations(
      easyProjection(catalog, dated, options),
      id,
      'default',
    )
    expect(expected?.at(-1)).toMatchObject({
      best: { rule: null },
      booking: { period: '2027' },
    })
    for (const owner of [wallet(id), wallet()]) {
      const p = easyProjection(catalog, owner, options)
      expect(p.candidates[0]?.assumedAnniversary).toBe(true)
      expect(easyAllocations(p, id, 'default')).toEqual(expected)
      expect(owner.cards[0]?.anniversary).toBeUndefined()
    }
  })

  test('uses only actual activations, resets cap usage and flags missing quarters', async () => {
    const partial = await loadCatalog()
    const card = partial.cards.find((c) => c.id === flex)
    if (!card) throw new Error(flex)
    card.rules = card.rules.filter(
      (r) => !r.valid_from || r.valid_from < '2027-04-01',
    )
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
    const original = structuredClone(owner)
    const p = easyProjection(partial, owner, {
      start,
      lines: [category('dining'), category('grocery.supermarket')],
    })
    expect(p.wallet.cards[0]).toEqual({ ...owner.cards[0], cap_usage: {} })
    expect(p.candidates[0]?.rotationGaps).toContain('2027-Q2')
    expect(p.candidates[0]?.rotationGaps).not.toContain('2026-Q4')
    const events = easyAllocations(p, flex, 'default')
    expect(events?.slice(0, 2)).toMatchObject([
      { best: { rule: { id: 'q4-2026-dining' } } },
      { best: { rule: { id: 'q4-2026-grocery' } } },
    ])
    expect(
      events?.find((e) => e.date === '2027-01-15' && e.lineIndex === 1),
    ).toMatchObject({ best: { rule: null } })
    expect(owner).toEqual(original)
  })

  test('carries saved choices across quarters without switching to the largest line', () => {
    const id = 'usbank-cash-plus'
    const owner = WalletSchema.parse({
      cards: [
        {
          id,
          chosen: {
            period: '2026-Q3',
            picks: { 'two-percent': ['gas-ev-charging'] },
          },
        },
      ],
    })
    const p = easyProjection(catalog, owner, {
      start,
      lines: [category('gas'), category('dining', 1000)],
    })
    expect(p.wallet.cards[0]?.chosen?.period).toBe('2026-Q4')
    expect(easyAllocations(p, id, 'default')?.slice(-2)).toMatchObject([
      { best: { picks: ['gas-ev-charging'] } },
      { best: { rule: null } },
    ])
    expect(owner.cards[0]?.chosen?.period).toBe('2026-Q3')
  })
})

describe('Easy eligibility and fixed replay', () => {
  test('honors even a dormant choice and refuses unsupported widget purchases and removed cards', () => {
    const p = easyProjection(catalog, wallet(flex, visa, store), {
      start,
      lines: [category('gas')],
    })
    const mapping = {
      defaultId: visa,
      exception: { cardId: store, keys: ['merchant:amazon'] },
    }
    expect(easyChoice(mapping, p, named('Amazon').merchant)).toBe(store)
    expect(easyChoice(mapping, p, category('dining.fast_food').merchant)).toBe(
      visa,
    )
    expect(easyChoice(mapping, p, category('other').merchant)).toBe(visa)
    for (const purchase of [
      null,
      category('travel').merchant,
      named('Bellagio').merchant,
      named('Not A Known Place XQZ').merchant,
    ])
      expect(easyChoice(mapping, p, purchase)).toBeNull()
    expect(easyChoice(mapping, p, category('other').merchant, 'CA')).toBeNull()
    const restricted = easyProjection(catalog, wallet(flex, visa, store), {
      start,
      lines: [],
      ids: [visa],
    })
    expect(easyChoice(mapping, restricted, named('Amazon').merchant)).toBeNull()
    expect(
      easyChoice(
        {
          defaultId: visa,
          exception: { cardId: flex, keys: ['merchant:costco'] },
        },
        p,
        named('Costco').merchant,
      ),
    ).toBeNull()
    expect(
      easyChoice({ defaultId: flex }, p, named('Costco').merchant),
    ).toBeNull()
  })

  test('only funded exception lines qualify and repeated entries retain their trace indexes', () => {
    const line = category('dining')
    const p = easyProjection(catalog, wallet(visa), {
      start,
      lines: [line, category('housing'), category('travel'), line],
    })
    expect(easyAllocations(p, visa, 'exception')).toBeNull()
    expect(easyAllocations(p, visa, 'exception', ['category:gas'])).toBeNull()
    const dining = ['category:dining']
    expect(
      easyAllocations(p, visa, 'default', dining)?.map((e) => e.lineIndex),
    ).toEqual(Array<number>(12).fill(2))
    expect(
      easyAllocations(p, visa, 'exception', dining)?.slice(0, 2),
    ).toMatchObject([{ lineIndex: 0 }, { lineIndex: 3 }])
  })

  test.each([
    ['category:dining', 'category:dining'],
    ['category:dining', 'category:gas', 'merchant:amazon'],
  ])(
    'rejects invalid funded exception keys for a default allocation: %j',
    (...keys) => {
      const p = easyProjection(catalog, wallet(visa), {
        start,
        lines: [category('dining'), category('gas'), named('Amazon')],
      })
      expect(easyAllocations(p, visa, 'default', keys)).toBeNull()
    },
  )

  test('replays both keys without broadening a merchant to its category or falling back on an unknown key', () => {
    const p = easyProjection(catalog, wallet(flex, visa), { start, lines: [] })
    const exception = {
      cardId: visa,
      keys: ['category:dining', 'merchant:netflix'],
    }
    const mapping = { defaultId: flex, exception }
    expect(easyChoice(mapping, p, category('dining.bars').merchant)).toBe(visa)
    expect(easyChoice(mapping, p, named('Netflix').merchant)).toBe(visa)
    expect(easyChoice(mapping, p, category('streaming').merchant)).toBeNull()
    expect(easyChoice(mapping, p, named('Amazon').merchant)).toBe(flex)
    expect(
      easyChoice(
        { ...mapping, exception: { ...exception, keys: ['unknown'] } },
        p,
        named('Amazon').merchant,
      ),
    ).toBeNull()
  })

  test('rejects uncovered allocations even when the simulation reports the full spend', () => {
    const owner = wallet(store)
    const lines = [named('Amazon'), named('Netflix')]
    const p = easyProjection(catalog, owner, { start, lines })
    expect(simulateWallet(catalog, owner, lines, start).lines[1]?.spend).toBe(
      1200,
    )
    expect(
      easyAllocations(p, store, 'exception', [
        'merchant:amazon',
        'merchant:netflix',
      ]),
    ).toBeNull()
    expect(
      easyAllocations(p, store, 'default', ['merchant:netflix']),
    ).toBeNull()
    expect(
      easyAllocations(p, store, 'exception', ['merchant:amazon']),
    ).toHaveLength(12)
  })

  test('rejects residual spend even when the assigned card is accepted', async () => {
    const overlapping = await loadCatalog()
    const id = 'amex-blue-cash-preferred'
    const card = overlapping.cards.find((c) => c.id === id)
    const rule = card?.rules.find((r) => r.id === 'us-supermarkets')
    if (!card || !rule) throw new Error(id)
    card.rules.push({ ...rule, id: 'second-cap' })
    const lines = [category('grocery.supermarket', 200000)]
    const p = easyProjection(overlapping, wallet(id), { start, lines })
    expect(easyAllocations(p, id, 'default')).toBeNull()
  })

  test('brand rewards only count at the resolved brand and cannot cover a general default', () => {
    const p = easyProjection(catalog, wallet(rei), {
      start,
      lines: [named('REI'), category('dining')],
    })
    expect(easyAllocations(p, rei, 'default', ['category:dining'])).toBeNull()
    const card = p.candidates[0]?.card
    if (!card) throw new Error(rei)
    expect(easySupports(catalog, card, named('REI').merchant)).toBe(true)
    expect(easySupports(catalog, card, category('dining').merchant)).toBe(false)
    expect(easyAllocations(p, rei, 'exception', ['category:dining'])).toBeNull()
  })
})
