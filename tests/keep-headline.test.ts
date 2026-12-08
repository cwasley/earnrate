import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import {
  keepOrReplace,
  keepOrReplaceHeadline,
  type KeepOrReplace,
} from '../src/engine/keep-or-replace.ts'
import { wholeDollars } from '../src/engine/text.ts'
import type { Wallet } from '../src/schema/wallet.ts'
import { TODAY } from './golden/fixtures.ts'

const catalog = await loadCatalog()

const wallet = (ids: string[]): Wallet => ({
  cards: ids.map((id) => ({ id, cap_usage: {}, activated: [] })),
  memberships: [],
  valuations: {},
})

function ask(ids: string[], cardId: string): KeepOrReplace {
  const k = keepOrReplace(catalog, wallet(ids), cardId, TODAY)
  if (!k) throw new Error(`no answer for ${cardId}`)
  return k
}

const base = ask(['chase-sapphire-preferred'], 'chase-sapphire-preferred')

describe("Keep or replace's headline", () => {
  test('a card that pays its way says to keep it, with what it adds', () => {
    for (const outcome of ['keeps', 'none-close'] as const)
      expect(
        keepOrReplaceHeadline(catalog, { ...base, outcome, added: 2099.4 }),
      ).toBe('Keep it. It adds about $2,099 a year after its fee.')
  })

  test('a card that falls short of its fee says by how much, with no minus', () => {
    expect(
      keepOrReplaceHeadline(catalog, {
        ...base,
        outcome: 'none-close',
        added: -107.2,
      }),
    ).toBe('It falls $107 short of its fee.')
  })

  test('a cheaper card ahead names it and the fee it saves', () => {
    const [best] = base.replacements
    if (!best) throw new Error('no replacement')
    const k = {
      ...base,
      outcome: 'ahead' as const,
      added: 50,
      replacements: [{ ...best, net: 200, feeSaved: 895 }],
    }
    expect(keepOrReplaceHeadline(catalog, k)).toMatch(
      /^The .+ adds more, for \$895 less\.$/,
    )
    expect(
      keepOrReplaceHeadline(catalog, {
        ...k,
        replacements: [{ ...best, net: 50, feeSaved: 895 }],
      }),
    ).toMatch(/^The .+ adds as much, for \$895 less\.$/)
  })

  test('a card the other cards already cover says so', () => {
    expect(
      keepOrReplaceHeadline(catalog, {
        ...base,
        outcome: 'not-needed',
        added: -base.fee,
      }),
    ).toBe(
      `Your other cards earn what it does, so it falls ${wholeDollars(base.fee)} short of its fee.`,
    )
  })

  test('a card the others cover that still earns something says how far short of its fee it falls', () => {
    const gold = ask(['amex-gold', 'citi-double-cash'], 'amex-gold')
    expect(gold.outcome).toBe('not-needed')
    expect(keepOrReplaceHeadline(catalog, gold)).toBe(
      `It falls ${wholeDollars(-gold.added)} short of its fee.`,
    )
    const csr = ask(
      ['chase-sapphire-reserve', 'citi-double-cash'],
      'chase-sapphire-reserve',
    )
    expect(csr.outcome).toBe('not-needed')
    expect(keepOrReplaceHeadline(catalog, csr)).toBe(
      `It falls ${wholeDollars(-csr.added)} short of its fee.`,
    )
  })

  test('a real card that adds nothing beyond the others says they earn what it does', () => {
    const k = ask(
      ['capital-one-quicksilverone', 'citi-double-cash'],
      'capital-one-quicksilverone',
    )
    expect(k.outcome).toBe('not-needed')
    expect(keepOrReplaceHeadline(catalog, k)).toBe(
      `Your other cards earn what it does, so it falls ${wholeDollars(k.fee)} short of its fee.`,
    )
  })

  test('real answers never lead with a minus sign', () => {
    for (const [ids, cardId] of [
      [['amex-platinum', 'citi-double-cash'], 'amex-platinum'],
      [['amex-platinum'], 'amex-platinum'],
      [['capital-one-venture-x', 'amex-gold'], 'capital-one-venture-x'],
      [
        ['chase-sapphire-reserve', 'chase-freedom-unlimited'],
        'chase-sapphire-reserve',
      ],
      [['amex-gold', 'citi-double-cash'], 'amex-gold'],
    ] as const)
      expect(
        keepOrReplaceHeadline(catalog, ask([...ids], cardId)),
        cardId,
      ).not.toMatch(/[−-]\$/)
  })
})
