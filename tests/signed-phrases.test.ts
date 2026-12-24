import { afterEach, describe, expect, test } from 'vitest'
import { closeClients, connect, walletCopy } from './mcp-helpers.ts'

afterEach(closeClients)

const MINUS_FIGURE = /[-−]\s*\$?\d/

type Result = {
  structuredContent?: unknown
  content: unknown
  isError?: boolean
}

async function call(
  name: string,
  args: Record<string, unknown>,
  wallet = 'version: 1\ncards: []\n',
) {
  const client = await connect(await walletCopy(wallet))
  const result = (await client.callTool({ name, arguments: args })) as Result
  expect(result.isError ?? false, JSON.stringify(result.content)).toBe(false)
  const text = (result.content as { text: string }[])
    .map((c) => c.text)
    .join('\n')
  return { out: result.structuredContent as Record<string, unknown>, text }
}

// Each phrase reads without a minus and is what the text answer says.
function said(phrase: unknown, text: string) {
  expect(typeof phrase).toBe('string')
  const p = phrase as string
  expect(p).not.toMatch(MINUS_FIGURE)
  expect(text.toLowerCase()).toContain(p.toLowerCase())
}

const DOUBLE_CASH = [{ cardId: 'citi-double-cash' }]

describe('a phrase beside each signed figure in structured content', () => {
  test('best_card_for_purchase: decision and ranked returnText', async () => {
    const { out, text } = await call('best_card_for_purchase', {
      merchant: 'restaurants',
      amount: 50,
      country: 'FR',
      cards: DOUBLE_CASH,
    })
    const decision = out.decision as {
      effectiveReturnPct: number
      returnText: string
    }
    expect(decision.effectiveReturnPct).toBeLessThan(0)
    expect(decision.returnText).toBe('Costs 1%')
    said(decision.returnText, text)
    const ranked = out.ranked as {
      effectiveReturnPct: number
      returnText: string
    }[]
    for (const r of ranked) said(r.returnText, text)
  })

  test('best_card_for_purchase with no cards: allCards ranked returnText', async () => {
    const client = await connect(await walletCopy('version: 1\ncards: []\n'))
    const result = (await client.callTool({
      name: 'best_card_for_purchase',
      arguments: { merchant: 'restaurants', country: 'FR' },
    })) as Result
    const text = (result.content as { text: string }[])[0]?.text ?? ''
    const all = (
      result.structuredContent as {
        allCards: { ranked: { returnText: string }[] }
      }
    ).allCards
    expect(all.ranked.length).toBeGreaterThan(0)
    for (const r of all.ranked) said(r.returnText, text)
  })

  test('best_cards_for: ranked and withMembership returnText', async () => {
    const { out, text } = await call('best_cards_for', {
      category: 'dining',
      country: 'FR',
      issuer: 'citi',
    })
    const ranked = out.ranked as {
      effectiveReturnPct: number
      returnText: string
      withMembership: { returnText: string }[]
    }[]
    expect(ranked.some((r) => r.effectiveReturnPct < 0)).toBe(true)
    for (const r of ranked) {
      said(r.returnText, text)
      for (const m of r.withMembership)
        expect(m.returnText).not.toMatch(MINUS_FIGURE)
    }
  })

  test('cheat_sheet: rows returnText', async () => {
    const { out, text } = await call('cheat_sheet', { cards: DOUBLE_CASH })
    const rows = out.rows as {
      effectiveReturnPct: number | null
      returnText: string | null
    }[]
    expect(rows.some((r) => (r.effectiveReturnPct ?? 0) < 0)).toBe(true)
    for (const r of rows)
      if (r.effectiveReturnPct === null) expect(r.returnText).toBeNull()
      else said(r.returnText, text)
  })

  test('simulate_spending: current netText, additions gainText and only what the text lists', async () => {
    const { out, text } = await call('simulate_spending', {
      spending: [{ category: 'other', monthly: 50 }],
      cards: [{ cardId: 'amex-platinum' }],
    })
    const current = out.current as { net: number; netText: string }
    expect(current.net).toBeLessThan(0)
    said(current.netText, text)
    const additions = out.additions as { gain: number; gainText: string }[]
    expect(additions.length).toBeLessThanOrEqual(5)
    for (const a of additions) {
      expect(a.gain).toBeGreaterThan(0)
      said(a.gainText, text)
    }
  })

  test('simulate_spending: singles and pairs netText', async () => {
    const { out, text } = await call('simulate_spending', {
      spending: [{ category: 'other', monthly: 20 }],
      issuer: 'amex',
    })
    const singles = out.singles as { net: number; netText: string }[]
    const pairs = out.pairs as { net: number; netText: string }[]
    expect([...singles, ...pairs].some((s) => s.net < 0)).toBe(true)
    for (const s of [...singles.slice(0, 5), ...pairs]) said(s.netText, text)
    for (const s of singles) expect(s.netText).not.toMatch(MINUS_FIGURE)
  })

  test('compare_welcome_offers: plan yearText', async () => {
    const { out, text } = await call('compare_welcome_offers', {
      spending: [{ category: 'other', monthly: 100 }],
      compare: ['amex-platinum', 'chase-sapphire-reserve', 'citi-double-cash'],
    })
    const plans = (
      out.offers as {
        ineligible: string | null
        plan: { yearTwo: number; yearText: string } | null
      }[]
    ).flatMap((o) => (o.plan && o.ineligible === null ? [o.plan] : []))
    expect(plans.some((p) => p.yearTwo < 0)).toBe(true)
    for (const p of plans) said(p.yearText, text)
  })

  test('search_cards: feeWorth headline', async () => {
    const { out, text } = await call(
      'search_cards',
      { query: 'amex gold' },
      'cards:\n  - id: amex-gold\n',
    )
    const worth = (
      out.cards as { feeWorth: { headline: string; result: string } | null }[]
    )[0]?.feeWorth
    expect(worth?.headline).toMatch(
      /^Covers (?:its|\$[\d,]+ of its) \$325 fee$/,
    )
    said(worth?.headline.replace(/^Covers /, 'covers '), text)
    said(worth?.result, text)
  })
})
