import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { creditWhere } from '../src/engine/rule-text.ts'
import { cardInfo } from '../src/engine/setup.ts'
import { formatCardInfo } from '../src/format/cards.ts'
import { creditTerms, pairCreditsUsedText } from '../src/engine/text.ts'

const catalog = await loadCatalog()
const card = (id: string) => {
  const found = catalog.cards.find((c) => c.id === id)
  if (!found) throw new Error(id)
  return found
}
const credit = (cardId: string, creditId: string) => {
  const found = card(cardId).credits.find((c) => c.id === creditId)
  if (!found) throw new Error(creditId)
  return found
}

describe('merchant credit wording', () => {
  test('a membership reads "on", a store "at"', () => {
    expect(creditWhere(catalog, credit('amex-platinum', 'walmart-plus'))).toBe(
      'on Walmart+ membership',
    )
    expect(creditWhere(catalog, credit('amex-platinum', 'lululemon'))).toBe(
      'at Lululemon',
    )
  })

  test('bookings through a travel site the credit names go without saying', () => {
    expect(
      creditWhere(
        catalog,
        credit('capital-one-venture-x', 'capital-one-travel'),
      ),
    ).toBe('at Capital One Travel')
  })

  test('card search lists credits and names memberships', () => {
    const platinum = formatCardInfo(
      catalog,
      cardInfo(catalog, card('amex-platinum'), null, '2026-11-05'),
    )
    expect(platinum).toMatch(/statement credit: .* at Lululemon/)
    expect(platinum).toMatch(
      /\n {4}ids: spend bonuses spend-75k; credits lululemon, /,
    )
    const deltaGold = formatCardInfo(
      catalog,
      cardInfo(catalog, card('amex-delta-skymiles-gold'), null, '2026-11-05'),
    )
    expect(deltaGold).toMatch(
      /: American Express, \$150 a year, waived the first year\n/,
    )
    const penfed = formatCardInfo(
      catalog,
      cardInfo(catalog, card('penfed-power-cash-rewards'), null, '2026-11-05'),
    )
    expect(penfed).toMatch(
      /rates that need a membership: PenFed Honors Advantage\n[^]*\n {4}ids: memberships penfed-honors-advantage/,
    )
  })

  test("card search says when next quarter's activation opens", () => {
    const flex = card('chase-freedom-flex')
    const opens = flex.rules.find((r) => r.activate_from !== undefined)
    if (!opens?.activate_from) return
    const before = formatCardInfo(
      catalog,
      cardInfo(catalog, flex, null, '2026-12-01'),
    )
    expect(before).toMatch(
      new RegExp(
        `Q1 2027 \\([^)]+\\), opens Dec 15, 2026[^]*\\n    ids: activations [^\\n]*${opens.id}`,
      ),
    )
    const after = formatCardInfo(
      catalog,
      cardInfo(catalog, flex, null, '2026-12-20'),
    )
    expect(after).not.toContain(', opens ')
  })
})

describe('possessive', () => {
  test('a name ending in s takes only an apostrophe', async () => {
    const { possessive } = await import('../src/engine/text.ts')
    expect(possessive('Capital One Savor Rewards')).toBe(
      "Capital One Savor Rewards'",
    )
    expect(possessive('Amex Platinum')).toBe("Amex Platinum's")
  })
})

describe('withArticle', () => {
  test('goes by sound, not the first letter', async () => {
    const { withArticle } = await import('../src/engine/text.ts')
    const cases: [string, string][] = [
      ['Air Canada credit', 'an'],
      ['Instacart credit', 'an'],
      ['Uber and Uber Eats credit', 'a'],
      ['U.S. Bank card', 'a'],
      ['One Key membership', 'a'],
      ['IHG card', 'an'],
      ['REI Co-op membership', 'an'],
      ['CLEAR credit', 'a'],
      ['Costco membership', 'a'],
      ['Equinox credit', 'an'],
    ]
    for (const [name, article] of cases)
      expect(withArticle(name), name).toBe(`${article} ${name}`)
  })
})

describe('aMoney', () => {
  test('takes "an" where the amount starts with eight, eleven or eighteen aloud', async () => {
    const { aMoney } = await import('../src/engine/text.ts')
    const cases: [number, string][] = [
      [0, 'a $0'],
      [7, 'a $7'],
      [8, 'an $8'],
      [9, 'a $9'],
      [10, 'a $10'],
      [11, 'an $11'],
      [12, 'a $12'],
      [17, 'a $17'],
      [18, 'an $18'],
      [19, 'a $19'],
      [79, 'a $79'],
      [80, 'an $80'],
      [89, 'an $89'],
      [90, 'a $90'],
      [95, 'a $95'],
      [110, 'a $110'],
      [118, 'a $118'],
      [180, 'a $180'],
      [799, 'a $799'],
      [800, 'an $800'],
      [895, 'an $895'],
      [899, 'an $899'],
      [900, 'a $900'],
      [1100, 'a $1,100'],
      [1800, 'a $1,800'],
      [7999, 'a $7,999'],
      [8000, 'an $8,000'],
      [8999, 'an $8,999'],
      [9000, 'a $9,000'],
      [10_000, 'a $10,000'],
      [11_000, 'an $11,000'],
      [11_999, 'an $11,999'],
      [12_000, 'a $12,000'],
      [18_000, 'an $18,000'],
      [80_000, 'an $80,000'],
      [110_000, 'a $110,000'],
      [800_000, 'an $800,000'],
      [1_800_000, 'a $1,800,000'],
      [8_000_000, 'an $8,000,000'],
      [8.5, 'an $8.50'],
      [7.999, 'an $8.00'],
      [0.8, 'an $0.80'],
      [0.4, 'a $0.40'],
      [-8, 'a −$8'],
    ]
    for (const [amount, text] of cases)
      expect(aMoney(amount), String(amount)).toBe(text)
  })
})

describe('rule wording', () => {
  test('one rule picks "on" or "at" for every surface', async () => {
    const { rulePreposition } = await import('../src/engine/rule-text.ts')
    const rule = (cardId: string, ruleId: string) => {
      const found = card(cardId).rules.find((r) => r.id === ruleId)
      if (!found) throw new Error(ruleId)
      return found
    }
    expect(rulePreposition(catalog, [rule('amex-gold', 'restaurants')])).toBe(
      'at',
    )
    expect(
      rulePreposition(catalog, [
        rule('amex-blue-cash-preferred', 'us-streaming'),
      ]),
    ).toBe('on')
    expect(
      rulePreposition(catalog, [rule('usbank-cash-plus', 'five-percent')]),
    ).toBe('on')
  })

  test('pages name every store a rule covers; answers may shorten', async () => {
    const { ruleWhat } = await import('../src/engine/rule-text.ts')
    const bcp = card('amex-blue-cash-preferred')
    const streaming = bcp.rules.find((r) => r.id === 'us-streaming')
    if (!streaming) throw new Error('streaming')
    expect(ruleWhat(catalog, streaming, bcp)).toBe('select streaming services')
    expect(ruleWhat(catalog, streaming, bcp, { everyStore: true })).toMatch(
      /Netflix/,
    )
  })
})

describe('credit limits and pairs', () => {
  test('a minimum purchase and an end date follow the store', () => {
    expect(creditTerms({ min_amount: 500, valid_to: '2027-12-31' })).toBe(
      ' with a purchase of $500 or more through Dec 31, 2027',
    )
    expect(creditTerms({})).toBe('')
  })

  test('a pair names the cards whose credits it would add', () => {
    expect(
      pairCreditsUsedText(['Amex Gold', 'Sapphire Reserve'], 724, 1310),
    ).toBe(
      "If you'd use all the statement credits on Amex Gold and Sapphire Reserve ($724 a year), the pair nets $1,310 a year.",
    )
  })
})

describe('renewalNoticeText', () => {
  test('takes "an" before a fee that starts with an eight', async () => {
    const { renewalNoticeText } = await import('../src/engine/text.ts')
    const due = '2027-01-10'
    expect(
      renewalNoticeText('Amex Platinum', { due, fee: 895, firstYearFee: null }),
    ).toBe('Amex Platinum renews around Jan 10 with an $895 fee.')
    expect(
      renewalNoticeText('Amex Gold', { due, fee: 325, firstYearFee: null }),
    ).toBe('Amex Gold renews around Jan 10 with a $325 fee.')
  })
})
