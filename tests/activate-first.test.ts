import { afterEach, describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { recommend } from '../src/engine/recommend.ts'
import { formatRecommendation } from '../src/format/recommendation.ts'
import { resolvePlace } from '../src/merchants/resolve.ts'
import type { Wallet } from '../src/schema/wallet.ts'
import { closeClients, connect, walletCopy } from './mcp-helpers.ts'

const catalog = await loadCatalog()

afterEach(closeClients)

const wallet = (ids: string[], activated: string[] = []): Wallet => ({
  cards: ids.map((id) => ({ id, cap_usage: {}, activated })),
  memberships: [],
  valuations: {},
})

const ask = (
  w: Wallet,
  merchant: string,
  date: string,
  today = date,
  amount: number | null = 60,
) =>
  recommend(
    catalog,
    w,
    { merchant, amount, channel: null, date, country: 'US' },
    resolvePlace(catalog, merchant, null),
    { today },
  )

const GOLD_AND_FLEX = ['amex-gold', 'chase-freedom-flex']
const DINING_LINE = "Activate Freedom Flex's bonus by Dec 14 to earn 7% here."

describe('an activation that would beat the pick', () => {
  test('is said under the headline at a restaurant, and the pick stays', () => {
    const r = ask(wallet(GOLD_AND_FLEX), 'restaurants', '2026-12-08')
    expect(r.decision?.cardId).toBe('amex-gold')
    expect(r.activateFirst?.text).toBe(DINING_LINE)
    expect(r.activateFirst?.cardId).toBe('chase-freedom-flex')
    expect(r.notes[0]).toBe(DINING_LINE)
    expect(
      r.ranked.find((c) => c.cardId === 'chase-freedom-flex')?.warnings,
    ).toContain(
      "Activate this bonus with Chase (it's free) by Dec 14, 2026 to earn 7% cash back here through Dec 31, 2026.",
    )
    const text = formatRecommendation(
      r,
      {
        merchant: 'restaurants',
        amount: 60,
        channel: null,
        date: '2026-12-08',
        country: 'US',
      },
      catalog,
    ).split('\n')
    expect(text[2]).toMatch(/^Use American Express Gold Card/)
    expect(text[3]).toBe(DINING_LINE)
    expect(text.filter((l) => l === DINING_LINE)).toHaveLength(1)
  })

  test('is said at a supermarket for the grocery quarter', () => {
    const r = ask(wallet(GOLD_AND_FLEX), 'whole foods', '2026-12-08')
    expect(r.activateFirst?.text).toBe(
      "Activate Freedom Flex's bonus by Dec 14 to earn 5% here.",
    )
  })

  test('keeps the year of a deadline in another year', () => {
    const r = ask(
      wallet(GOLD_AND_FLEX),
      'whole foods',
      '2027-01-05',
      '2026-12-20',
    )
    expect(r.activateFirst?.text).toBe(
      "Activate Freedom Flex's bonus by Mar 14, 2027 to earn 5% here.",
    )
  })

  test('waits for activation to open before suggesting the next quarter', () => {
    const nextBonus = (today: string) =>
      ask(
        wallet(['chase-freedom-flex']),
        'groceries',
        '2026-12-20',
        today,
      ).ranked[0]?.warnings.some((line) => line.includes('next bonus'))
    expect(nextBonus('2026-12-14')).toBe(false)
    expect(nextBonus('2026-12-15')).toBe(true)
  })

  test('is not said once the bonus is activated', () => {
    const r = ask(
      wallet(GOLD_AND_FLEX, ['q4-2026-dining']),
      'restaurants',
      '2026-12-08',
    )
    expect(r.decision?.cardId).toBe('chase-freedom-flex')
    expect(r.activateFirst).toBeUndefined()
  })

  test("is not said for next quarter's bonus, open for activation but not running", () => {
    const now = ask(wallet(GOLD_AND_FLEX), 'whole foods', '2026-12-20')
    expect(now.activateFirst).toBeUndefined()
    expect(now.notes.some((n) => n.startsWith('Activate'))).toBe(false)
    const ahead = ask(
      wallet(GOLD_AND_FLEX),
      'whole foods',
      '2027-01-05',
      '2026-12-08',
    )
    expect(ahead.activateFirst).toBeUndefined()
  })

  test.each([
    ['past purchase before the deadline', '2026-12-10', '2026-12-17', true],
    ['past purchase after the deadline', '2026-12-16', '2026-12-17', false],
    [
      'future purchase while activation is open',
      '2026-12-20',
      '2026-12-10',
      true,
    ],
    [
      'future purchase after activation closes',
      '2026-12-20',
      '2026-12-17',
      false,
    ],
    ['same-day purchase after the deadline', '2026-12-17', '2026-12-17', false],
  ])('checks activation for a %s', (_name, date, today, open) => {
    const r = ask(wallet(GOLD_AND_FLEX), 'restaurants', date, today)
    expect(r.activateFirst?.text).toBe(open ? DINING_LINE : undefined)
    const flex = r.ranked.find((c) => c.cardId === 'chase-freedom-flex')
    expect(flex?.warnings).toContain(
      open
        ? "Activate this bonus with Chase (it's free) by Dec 14, 2026 to earn 7% cash back here through Dec 31, 2026."
        : 'The bonus here (7% cash back) needed activating by Dec 14, 2026.',
    )
  })

  test('best_card_for_purchase says it with named cards, in notes and under the headline', async () => {
    const client = await connect(await walletCopy('version: 1\ncards: []\n'))
    const result = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: {
        merchant: 'restaurants',
        amount: 60,
        cards: GOLD_AND_FLEX.map((cardId) => ({ cardId })),
      },
    })
    expect(result.isError ?? false, JSON.stringify(result.content)).toBe(false)
    const out = result.structuredContent as {
      decision: { cardId: string }
      notes: string[]
      activateFirst?: { cardId: string; ruleId: string; text: string }
    }
    expect(out.decision.cardId).toBe('amex-gold')
    expect(out.activateFirst).toEqual({
      cardId: 'chase-freedom-flex',
      ruleId: 'q4-2026-dining',
      text: "Activate Freedom Flex's bonus by Dec 14 to earn 7% here.",
    })
    expect(out.notes).toContain(out.activateFirst?.text)
    const text = (result.content as { text: string }[])[0]?.text ?? ''
    const lines = text.split('\n')
    const headline = lines.findIndex((l) =>
      l.startsWith('Use American Express Gold Card'),
    )
    expect(lines[headline + 1]).toBe(out.activateFirst?.text)
  })
})

describe('a category choice with nothing picked that would beat the pick', () => {
  test('Custom Cash with no top category is said under the headline at a restaurant', () => {
    const r = ask(
      wallet(['amex-gold', 'citi-custom-cash']),
      'restaurants',
      '2026-12-08',
    )
    expect(r.decision?.cardId).toBe('amex-gold')
    expect(r.pickFirst).toEqual({
      cardId: 'citi-custom-cash',
      choiceId: 'top-category',
      option: 'restaurants',
      text: 'Custom Cash earns 5% here if restaurants is your 5% category.',
    })
    expect(r.notes[0]).toBe(r.pickFirst?.text)
  })

  test('Cash+ with no picks names one of its picks', () => {
    const r = ask(
      wallet(['amex-gold', 'usbank-cash-plus']),
      'best buy',
      '2026-12-08',
    )
    expect(r.pickFirst?.text).toBe(
      'Cash+ earns 5% here if electronics stores is one of your 5% picks.',
    )
  })

  test('a pick whose name is a list reads the same way', () => {
    const r = ask(
      wallet(['amex-gold', 'usbank-cash-plus']),
      'netflix',
      '2026-12-08',
    )
    expect(r.pickFirst?.text).toBe(
      'Cash+ earns 5% here if TV, internet & streaming is one of your 5% picks.',
    )
  })

  test('says it of the pick itself', () => {
    const r = ask(wallet(['usbank-cash-plus']), 'netflix', '2026-12-08')
    expect(r.decision?.cardId).toBe('usbank-cash-plus')
    expect(r.pickFirst?.text).toBe(
      'Cash+ earns 5% here if TV, internet & streaming is one of your 5% picks.',
    )
    expect(r.notes[0]).toBe(r.pickFirst?.text)
  })

  test('names the card by its saved checkout label', () => {
    const w = wallet(['amex-gold', 'citi-custom-cash'])
    const custom = w.cards[1]
    if (custom) custom.checkout_label = 'Citi CC'
    expect(ask(w, 'restaurants', '2026-12-08').pickFirst?.text).toBe(
      'Citi CC earns 5% here if restaurants is your 5% category.',
    )
  })

  test('is not said once a category is set', () => {
    const w = wallet(['amex-gold', 'citi-custom-cash'])
    const custom = w.cards[1]
    if (custom)
      custom.chosen = {
        period: '2026-12',
        picks: { 'top-category': ['gas-stations'] },
      }
    expect(ask(w, 'restaurants', '2026-12-08').pickFirst).toBeUndefined()
  })
})

describe('the lines under the headline only offer a card that earns more', () => {
  const abroad = (ids: string[]) =>
    recommend(
      catalog,
      wallet(ids),
      {
        merchant: 'restaurants in paris',
        amount: 60,
        channel: null,
        date: '2026-12-08',
        country: 'FR',
      },
      resolvePlace(catalog, 'restaurants in paris', null),
      { today: '2026-12-08' },
    )

  test('not a card that costs after its foreign fee', () => {
    const r = abroad(['usbank-cash-plus', 'amex-blue-cash-preferred'])
    expect(r.pickFirst).toBeUndefined()
    expect(r.activateFirst).toBeUndefined()
    for (const note of r.notes) expect(note).not.toMatch(/[−-]\d/)
  })

  test('a card that still earns after its fee, over a pick that costs, with no minus', () => {
    const r = abroad(['citi-custom-cash', 'citi-double-cash'])
    expect(r.pickFirst?.text).toBe(
      'Custom Cash earns 2% here if restaurants is your 5% category.',
    )
    for (const note of r.notes) expect(note).not.toMatch(/[−-]\d/)
  })

  test('not when the pick leads on a credit', () => {
    const r = ask(
      wallet(['citi-custom-cash', 'amex-gold']),
      'uber',
      '2026-12-08',
      '2026-12-08',
      null,
    )
    expect(r.decision?.cardId).toBe('amex-gold')
    expect(r.pickFirst).toBeUndefined()
  })
})
