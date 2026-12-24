import { runInNewContext } from 'node:vm'
import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { cardWorthBasis, cardWorthView } from '../src/engine/offer-worth.ts'
import { ASK_FOR_LINK } from '../src/engine/offer-worth-text.ts'
import {
  SPENDING_RANGES,
  spendingAmounts,
  spendingLine,
} from '../src/engine/spending-range.ts'
import { EMPTY_WALLET } from '../src/engine/transient.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { pageContext } from '../scripts/pages/context.ts'
import {
  cardWorthSection,
  worthData,
  worthSection,
} from '../scripts/pages/worth.ts'
import { offerToday } from '../site/cards/offer.ts'
import { worthTopHtml } from '../site/cards/worth-html.ts'
import { steps, type Job } from '../site/rate/steps.ts'

const TODAY = '2026-12-23'
const catalog = await loadCatalog()
const ctx = pageContext(catalog, { today: TODAY, dataVersion: 'test' })
const cardOf = (id: string) => {
  const card = catalog.cards.find((c) => c.id === id)
  if (!card) throw new Error(id)
  return card
}
const LEVELS = [null, ...SPENDING_RANGES.map((r) => r.id)]
const plain = (html: string) =>
  html
    .replace(/<\/(p|li|dt|dd|div)>/g, ' ')
    .replace(/<[^>]+>/g, '')
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;', '&')
    .replace(/\s+/g, ' ')
    .trim()
const level = (html: string, id: string | null, what: string) =>
  html
    .split(`data-level="${id ?? 'typical'}"`)
    .find((p) => p.slice(0, 60).includes(what)) ?? ''

describe('a card page for a card the visitor does not have', () => {
  test("shows the engine's answer at every amount, no credit ticked", () => {
    for (const id of [
      'chase-freedom-flex',
      'amex-blue-cash-preferred',
      'amex-platinum',
      'robinhood-gold-card',
    ]) {
      const html = worthSection(ctx, cardOf(id))
      for (const range of LEVELS) {
        const spending = spendingAmounts(catalog, { range })
        const basis = cardWorthBasis(catalog, EMPTY_WALLET, id, TODAY, spending)
        if (basis === null) throw new Error(id)
        const v = cardWorthView(basis)
        const shown = plain(`<p ${level(html, range, 'data-worth-top')}`)
        for (const part of [v.title, v.amount, v.detail, v.membershipLine])
          if (part !== null) expect(shown, id).toContain(part)
        expect(shown).toContain(ASK_FOR_LINK)
        expect(shown.includes(spendingLine(spending))).toBe(range === null)
      }
      expect(html).not.toContain('aria-pressed="true"')
      expect(html).toContain(`href="/rate#fee=${id}"`)
    }
  })

  test('its answer stays short, and says one line about the bonus', () => {
    let feeLines = 0
    let notCounted = 0
    for (const card of catalog.cards) {
      const data = worthData(ctx, card)
      if (data === null) continue
      for (const basis of Object.values(data.levels)) {
        const v = cardWorthView(basis)
        const words = plain(
          worthTopHtml(v, {
            offer: data.offer,
            assumes:
              basis.spending.kind === 'typical'
                ? spendingLine(basis.spending)
                : null,
          }),
        )
        expect(words.split(' ').length, card.id).toBeLessThanOrEqual(62)
        if (v.bonusLine === null || data.offer === null) continue
        const counted = v.earns.some((e) => e.kind === 'bonus')
        if (v.feeLine !== null) {
          feeLines++
          expect(words).toContain(v.feeLine)
        }
        if (!counted) notCounted++
        expect(words.includes(v.bonusLine), card.id).toBe(
          !counted || v.feeLine === null,
        )
      }
    }
    expect(feeLines).toBeGreaterThan(0)
    expect(notCounted).toBeGreaterThan(50)
  })

  test('ticking a credit adds its value to every amount', () => {
    const data = worthData(ctx, cardOf('amex-platinum'))
    for (const basis of Object.values(data?.levels ?? {})) {
      const none = cardWorthView(basis)
      const [tile] = none.credits?.tiles ?? []
      if (!tile) throw new Error('no credits')
      const one = cardWorthView(basis, [tile.id])
      expect(one.twoYears - none.twoYears).toBe(tile.twoYears)
      expect(one.earns.find((e) => e.kind === 'credits')?.value).toBe(
        tile.twoYears,
      )
    }
  })

  test("a card the bank likely won't open leads with that, and isn't green", () => {
    const wallet = WalletSchema.parse({
      cards: [{ id: 'chase-freedom-unlimited' }],
      past_cards: [{ id: 'chase-freedom-flex', bonus_received: '2026-03' }],
    })
    const basis = cardWorthBasis(
      catalog,
      wallet,
      'chase-freedom-flex',
      TODAY,
      spendingAmounts(catalog, { range: '1000-to-2000' }),
    )
    if (basis === null) throw new Error('no answer')
    const v = cardWorthView(basis)
    const html = worthTopHtml(v, { offer: null, assumes: null })
    expect(html).not.toContain('data-verdict="keep"')
    expect(plain(html)).toMatch(
      /^Likely not eligible Chase likely won't open this card again before March 2028\. \+\$/,
    )
  })

  test('a held card keeps its yearly fee section, hidden until the wallet says so', () => {
    const html = cardWorthSection(ctx, cardOf('amex-gold'))
    expect(html).toMatch(/<div data-when="holds" hidden><h2>Is the fee/)
    expect(html.indexOf('data-when="none other"')).toBeLessThan(
      html.indexOf('data-when="holds"'),
    )
  })

  test('#annual-fee is on every such page once, around what each visitor sees', () => {
    for (const card of catalog.cards) {
      const html = cardWorthSection(ctx, card)
      if (html === '') continue
      const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1])
      expect(ids.filter((id) => id === 'annual-fee')).toHaveLength(1)
      expect(new Set(ids).size, card.id).toBe(ids.length)
      if (worthData(ctx, card) !== null)
        expect(html, card.id).toMatch(/^<div id="annual-fee" data-actions/)
    }
  })

  test('a closed card, or one whose fee is not on file, gets no such answer', () => {
    const without = catalog.cards.filter((c) => worthData(ctx, c) === null)
    expect(without.length).toBeGreaterThan(0)
    for (const c of without)
      expect(
        c.annual_fee === undefined || c.applications_closed !== undefined,
        c.id,
      ).toBe(true)
  })

  // The script in the page, against a stand-in for its question.
  test('the amount tapped is kept in its own entry, and nothing else is touched', () => {
    const html = worthSection(ctx, cardOf('chase-freedom-flex'))
    const script =
      [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)?.[1] ?? ''
    const store = new Map([['earnrate:spending', '[{"what":"x"}]']])
    const read: string[] = []
    const inputs = SPENDING_RANGES.map((r) => ({ value: r.id, checked: false }))
    const parts: Record<string, { hidden: boolean }> = {
      '[data-ask]': { hidden: false },
      '[data-said]': { hidden: true },
      '[data-worth-own]': { hidden: true },
    }
    const on: Record<string, (e: unknown) => void> = {}
    const spend = {
      open: true,
      hidden: false,
      querySelectorAll: () => inputs,
      querySelector: (q: string) => parts[q],
      addEventListener: (name: string, run: (e: unknown) => void) => {
        on[name] = run
      },
    }
    runInNewContext(script, {
      document: {
        currentScript: {
          previousElementSibling: {
            hasAttribute: () => true,
            querySelector: (q: string) => parts[q] ?? spend,
            addEventListener: () => undefined,
          },
        },
      },
      localStorage: {
        getItem: (k: string) => {
          read.push(k)
          return store.get(k) ?? null
        },
        setItem: (k: string, v: string) => store.set(k, v),
      },
      addEventListener: () => undefined,
      setTimeout: (run: () => void) => {
        run()
      },
    })
    expect(spend.open).toBe(true)
    on.change?.({ target: { value: '500-to-1000' } })
    expect(store).toEqual(
      new Map([
        ['earnrate:spending', '[{"what":"x"}]'],
        ['earnrate:spending-range', '"500-to-1000"'],
      ]),
    )
    expect(new Set(read)).toEqual(
      new Set(['earnrate:spending-range', 'earnrate:spending']),
    )
    expect(parts['[data-ask]']?.hidden).toBe(true)
    // Arrow keys pass through each choice, so only a pointer folds it.
    on.click?.({ detail: 0, target: { closest: () => ({}) } })
    expect(spend.open).toBe(true)
    on.click?.({ detail: 1, target: { closest: () => ({}) } })
    expect(spend.open).toBe(false)
  })
})

describe('/rate#fee= for a card not held', () => {
  const wallet = WalletSchema.parse({
    cards: [{ id: 'capital-one-quicksilver' }, { id: 'discover-it-cash-back' }],
  })
  const partOf = (check: string, range: (typeof LEVELS)[number]) => {
    const spending = spendingAmounts(catalog, { range })
    const job: Job = {
      input: {
        cards: wallet.cards.map((c) => ({ id: c.id, picks: {} })),
        memberships: [],
        valuations: {},
      },
      today: TODAY,
      spending: {
        lines: spending.middle.lines,
        typical: spending.kind === 'typical',
      },
      voice: 'you',
      score: null,
      check,
      worth: { wallet, spending },
    }
    return { part: steps(catalog, job)[0]?.(), spending }
  }

  test("is the engine's answer beside the saved wallet, as Next card's is", () => {
    for (const range of LEVELS) {
      const { part, spending } = partOf('amex-blue-cash-preferred', range)
      expect(part).toEqual({
        part: 'worth',
        value: cardWorthBasis(
          catalog,
          wallet,
          'amex-blue-cash-preferred',
          TODAY,
          spending,
        ),
      })
    }
  })

  test('a card nobody can apply for keeps its yearly fee section', () => {
    const closed = catalog.cards.find((c) => c.applications_closed)
    if (!closed) throw new Error('none closed')
    expect(partOf(closed.id, null).part?.part).toBe('fee')
  })
})

test('the offer line is the public offer in force that day', () => {
  expect(offerToday(catalog, cardOf('chase-freedom-flex'), TODAY)).toMatch(
    /^\$/,
  )
  const none = catalog.cards.find((c) => c.welcome_offer === undefined)
  if (none) expect(offerToday(catalog, none, TODAY)).toBeNull()
})
