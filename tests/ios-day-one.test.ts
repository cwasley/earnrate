import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { dayOne } from '../src/engine/day-one.ts'
import { WalletSchema, type Wallet } from '../src/schema/wallet.ts'
import {
  DAY_ONE,
  dayOneCreditEdit,
  dayOneScreen,
  type DayOneCreditEdit,
} from '../ios/engine/day-one.ts'
import { kinds, sweep } from './ios-app-text-helpers.ts'
import { scan, type Finding } from './no-minus-helpers.ts'

const catalog = await loadCatalog()
const today = '2026-12-15'
const gold = 'amex-gold'
const wallet = (id = gold, fields: object = {}): Wallet =>
  WalletSchema.parse({ cards: [{ id, added: today, ...fields }] })
const cardOf = (id: string) => ({ id })
const screen = (
  w: Wallet | null,
  id = gold,
  extra: { preview?: boolean; icloud?: boolean } = {},
) => dayOneScreen(catalog, w, { id, today, ...extra }, cardOf)
const edit = (w: Wallet | null, e: Omit<DayOneCreditEdit, 'id'>, id = gold) =>
  dayOneCreditEdit(catalog, w, { id, ...e }, today)
const saved = (change: ReturnType<typeof edit>) => {
  if (!change.ok) throw new Error(change.error)
  return change.wallet
}

describe('the Day one screen', () => {
  test('a new Gold lists four credits to review, the bonus and the ceiling', () => {
    const s = screen(wallet())
    expect(s).toMatchObject({
      state: 'held',
      card: { id: gold },
      title: 'Day one',
      preview: null,
      message: null,
      headline: 'Up to $424 a year in credits',
      progress: { done: 0, total: 5, text: '0 of 5 reviewed' },
      footnote: 'U.S. only · Tap a credit for terms and setup.',
      bonus: {
        title: 'Welcome bonus',
        line: 'Check your offer and plan spending',
        done: false,
      },
      reviewed: [],
      add: null,
      privacy: DAY_ONE.icloudOn,
    })
    expect(
      s.pending.map((c) => [c.id, c.amount, c.term, c.yearly, c.action]),
    ).toEqual([
      ['uber-cash', '$10', 'A month', 'Up to $120 a year', 'Do you use it?'],
      [
        'dining',
        '$10',
        'A month',
        'Up to $120 a year',
        'Enroll with American Express',
      ],
      [
        'resy',
        '$50',
        'Twice a year',
        'Up to $100 a year',
        'Enroll with American Express',
      ],
      [
        'dunkin',
        '$7',
        'A month',
        'Up to $84 a year',
        'Enroll with American Express',
      ],
    ])
    expect(s.pending.find((c) => c.id === 'resy')).toMatchObject({
      yes: "I've enrolled",
      no: 'I skip this credit',
      later: 'Decide later',
      undo: null,
      setup: 'Enroll with American Express first',
      spoken:
        'Resy, $50 twice a year, enroll with American Express, not reviewed',
    })
    expect(s.how?.lines.at(-1)).toBe(DAY_ONE.limits)
    expect(screen(wallet(), gold, { icloud: false }).privacy).toBe(
      DAY_ONE.icloudOff,
    )
  })

  test('a partial review puts open credits first and keeps answers editable under Reviewed', () => {
    const s = screen(
      wallet(gold, {
        enrolled: ['resy'],
        skipped_credits: ['dining'],
        bonus: { opened: today },
      }),
    )
    expect(s.pending.map((c) => c.id)).toEqual(['uber-cash', 'dunkin'])
    expect(s.reviewed.map((c) => [c.id, c.state, c.undo])).toEqual([
      ['dining', 'Skipped', 'Undo'],
      ['resy', 'Enrolled', 'Undo'],
    ])
    expect(s.progress).toEqual({ done: 3, total: 5, text: '3 of 5 reviewed' })
    expect(s.bonus).toMatchObject({ line: 'Tracking your offer', done: true })
  })

  test('the preview saves nothing and asks to add only a card not held', () => {
    const w = wallet(gold, { enrolled: ['resy'] })
    const before = structuredClone({ catalog, w })
    const s = screen(w, 'amex-platinum', { preview: true })
    expect({ catalog, w }).toEqual(before)
    expect(s).toMatchObject({
      state: 'preview',
      title: 'Day one preview',
      preview: 'Preview only · Nothing is saved',
      privacy: DAY_ONE.previewPrivacy,
      add: 'Add to My wallet',
      reviewed: [],
    })
    expect(s.progress?.done).toBe(0)
    const held = screen(w, gold, { preview: true })
    expect(held).toMatchObject({ add: null, reviewed: [] })
    expect(held.pending.map((c) => c.id)).toContain('resy')
    expect(held.pending.every((c) => c.undo === null)).toBe(true)
  })

  test('unknown cards, lost holdings and empty setups each say so', () => {
    expect(screen(wallet(), 'no-such-card')).toMatchObject({
      state: 'unknown',
      card: null,
      message: DAY_ONE.unknown,
      pending: [],
    })
    expect(screen(wallet(), 'amex-platinum')).toMatchObject({
      state: 'gone',
      card: { id: 'amex-platinum' },
      message: DAY_ONE.gone,
    })
    expect(screen(null)).toMatchObject({ state: 'gone' })
    const plain = 'alliant-cashback-visa-signature'
    expect(screen(wallet(plain), plain)).toMatchObject({
      state: 'held',
      message: DAY_ONE.empty,
      headline: null,
      progress: null,
      pending: [],
      how: null,
    })
  })

  test('free nights never become tasks or dollars', () => {
    const id = 'amex-marriott-bonvoy-business'
    const s = screen(wallet(id), id)
    expect(s.pending).toEqual([])
    expect(s.headline).toBeNull()
  })

  test("December's larger Uber Cash says its own month beside the usual amount", () => {
    const uber = screen(wallet('amex-platinum'), 'amex-platinum').pending.find(
      (c) => c.id === 'uber-cash',
    )
    expect(uber).toMatchObject({ amount: '$15', yearly: 'Up to $200 a year' })
    expect(uber?.lines).toContain('$35 this month.')
  })

  test('every card, held or previewed, reads without ids, placeholders or minus signs', () => {
    const ids: Finding[] = []
    const minus: Finding[] = []
    for (const card of catalog.cards)
      for (const preview of [false, true]) {
        const where = `day one ${card.id}${preview ? ' preview' : ''}`
        const s = screen(wallet(card.id), card.id, { preview })
        sweep(where, { ...s, card: null }, ids)
        scan(where, s, minus)
      }
    expect(kinds(ids)).toEqual([])
    expect(kinds(minus)).toEqual([])
  })
})

describe('one credit at a time', () => {
  const busy = wallet(gold, {
    enrolled: ['resy'],
    skipped_credits: ['dining'],
    credit_usage: { resy: { period: '2026-H2', used: 20 } },
    bonus: { opened: '2026-12-01', spent: 640 },
    anniversary: '12-01',
  })

  test('using one credit changes only its mark', () => {
    const after = saved(edit(busy, { credit: 'dunkin', answer: 'use' }))
    const [was] = busy.cards
    const [now] = after.cards
    expect(now?.enrolled).toEqual(['resy', 'dunkin'])
    expect(now?.skipped_credits).toEqual(['dining'])
    expect({ ...now, enrolled: was?.enrolled }).toEqual(was)
    expect(
      dayOne(catalog, after, gold, today).tiles.find((t) => t.id === 'dunkin'),
    ).toMatchObject({ answer: 'enrolled', used: 0 })
  })

  test('skip, and undo a skip back to undecided', () => {
    const skipped = saved(edit(busy, { credit: 'uber-cash', answer: 'skip' }))
    expect(skipped.cards[0]?.skipped_credits).toEqual(['dining', 'uber-cash'])
    const undone = saved(edit(busy, { credit: 'dining', answer: 'clear' }))
    expect(undone.cards[0]?.skipped_credits).toEqual([])
    expect(undone.cards[0]?.enrolled).toEqual(['resy'])
    expect(dayOne(catalog, undone, gold, today).pendingIds).toContain('dining')
  })

  test('a repeated tap writes nothing', () => {
    const change = edit(busy, { credit: 'resy', answer: 'use' })
    expect(change).toEqual({ ok: true, wallet: busy, fields: {}, notes: [] })
  })

  test('stale, preview and lost edits are refused without a write', () => {
    const before = structuredClone(busy)
    expect(edit(busy, { credit: 'no-such', answer: 'use' })).toEqual({
      ok: false,
      error: DAY_ONE.staleCredit,
    })
    expect(edit(busy, { credit: 'resy', answer: 'skip', was: null })).toEqual({
      ok: false,
      error: DAY_ONE.staleCredit,
    })
    expect(
      edit(busy, { credit: 'dunkin', answer: 'use', preview: true }),
    ).toEqual({ ok: false, error: DAY_ONE.previewEdit })
    expect(
      edit(busy, { credit: 'hotel', answer: 'use' }, 'amex-platinum'),
    ).toEqual({ ok: false, error: DAY_ONE.gone })
    expect(edit(null, { credit: 'resy', answer: 'use' })).toEqual({
      ok: false,
      error: DAY_ONE.gone,
    })
    const nights = 'amex-marriott-bonvoy-business'
    const night = catalog.cards.find((c) => c.id === nights)?.free_nights[0]
    expect(
      edit(wallet(nights), { credit: night?.id ?? '', answer: 'use' }, nights),
    ).toEqual({ ok: false, error: DAY_ONE.staleCredit })
    expect(busy).toEqual(before)
  })

  test('a credit that has paid out stays counted', () => {
    const paid = wallet(gold, {
      credit_usage: { 'uber-cash': { period: '2026-12', used: 10 } },
    })
    expect(edit(paid, { credit: 'uber-cash', answer: 'clear' })).toEqual({
      ok: false,
      error: DAY_ONE.paidOut,
    })
    const skipped = saved(edit(paid, { credit: 'uber-cash', answer: 'skip' }))
    expect(skipped.cards[0]?.skipped_credits).toEqual(['uber-cash'])
  })

  test('the matching answer follows each edit on the screen', () => {
    let w = wallet()
    for (const credit of ['uber-cash', 'dining', 'resy', 'dunkin'])
      w = saved(edit(w, { credit, answer: credit === 'resy' ? 'skip' : 'use' }))
    const s = screen(w)
    expect(s.pending).toEqual([])
    expect(s.progress).toMatchObject({ done: 4, total: 5 })
    expect(s.reviewed.map((c) => c.state)).toEqual([
      'Using it',
      'Enrolled',
      'Skipped',
      'Enrolled',
    ])
  })
})
