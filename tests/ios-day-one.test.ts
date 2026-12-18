import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { bonusStatus } from '../src/engine/bonus.ts'
import { dayOne } from '../src/engine/day-one.ts'
import { bookPurchase } from '../src/engine/record.ts'
import { resolveSpendLines } from '../src/engine/simulate.ts'
import type { Card } from '../src/schema/card.ts'
import { WalletSchema, type Wallet } from '../src/schema/wallet.ts'
import {
  DAY_ONE,
  DAY_ONE_OFFER,
  dayOneCreditEdit,
  dayOneOffer,
  dayOneOfferSave,
  dayOneScreen,
  type DayOneCreditEdit,
  type OfferDraft,
} from '../ios/engine/day-one.ts'
import * as bridge from '../ios/engine/entry.ts'
import { useCatalog } from '../ios/engine/entry.ts'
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

  test('a credit opted in to every year says so, and keeps its answer', () => {
    const explorer = 'chase-united-explorer'
    const ride = (w: Wallet) =>
      [...screen(w, explorer).pending, ...screen(w, explorer).reviewed].find(
        (c) => c.id === 'rideshare',
      )
    expect(ride(wallet(explorer))).toMatchObject({
      action: 'Opt in with Chase each year',
      setup: 'Opt in with Chase each year',
      answer: null,
    })
    expect(ride(wallet(explorer, { enrolled: ['rideshare'] }))).toMatchObject({
      action: 'Opt in with Chase each year',
      state: 'Opted in',
      answer: 'enrolled',
    })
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

  test('a credit with an end date says when it ends', () => {
    const csr = 'chase-sapphire-reserve'
    const s = dayOneScreen(
      catalog,
      null,
      { id: csr, today: '2027-01-15', preview: true },
      cardOf,
    )
    const lyft = s.pending.find((c) => c.id === 'lyft-credit')
    expect(lyft).toMatchObject({ yearly: 'Up to $90 a year' })
    expect(lyft?.lines).toContain('Through Sep 30, 2027.')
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

  test("one credit's answer writes no inferred mark for another", () => {
    const w = wallet(gold, {
      credit_usage: { 'uber-cash': { period: '2026-12', used: 10 } },
    })
    const after = saved(edit(w, { credit: 'resy', answer: 'use' }))
    expect(after.cards[0]?.enrolled).toEqual(['resy'])
    expect(after.cards[0]?.skipped_credits ?? []).toEqual([])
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

  test('a retired mark stays put while another credit is answered', () => {
    const old = wallet(gold, {
      enrolled: ['old-credit', 'resy'],
      skipped_credits: ['gone-credit'],
    })
    const used = saved(edit(old, { credit: 'dunkin', answer: 'use' }))
    expect(used.cards[0]?.enrolled).toEqual(['old-credit', 'resy', 'dunkin'])
    expect(used.cards[0]?.skipped_credits).toEqual(['gone-credit'])
    const skipped = saved(edit(old, { credit: 'resy', answer: 'skip' }))
    expect(skipped.cards[0]?.enrolled).toEqual(['old-credit'])
    expect(skipped.cards[0]?.skipped_credits).toEqual(['gone-credit', 'resy'])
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

  test('undo on a skipped credit that has paid out counts it again', () => {
    const paid = wallet(gold, {
      skipped_credits: ['uber-cash'],
      credit_usage: { 'uber-cash': { period: '2026-12', used: 10 } },
    })
    expect(
      screen(paid).reviewed.find((c) => c.id === 'uber-cash'),
    ).toMatchObject({ state: 'Skipped', undo: DAY_ONE.undo })
    const undone = saved(
      edit(paid, { credit: 'uber-cash', answer: 'clear', was: 'skipped' }),
    )
    expect(undone.cards[0]?.skipped_credits ?? []).toEqual([])
    expect(undone.cards[0]?.credit_usage).toEqual(paid.cards[0]?.credit_usage)
    expect(
      dayOne(catalog, undone, gold, today).tiles.find(
        (t) => t.id === 'uber-cash',
      )?.answer,
    ).toBe('used')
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

const spending = {
  lines: resolveSpendLines(catalog, [
    {
      merchant: null,
      category: 'grocery.supermarket',
      monthly: 500,
      label: 'Groceries',
    },
    { merchant: null, category: 'dining', monthly: 250, label: 'Dining' },
    { merchant: null, category: 'phone', monthly: 115, label: 'Cell phone' },
    {
      merchant: null,
      category: 'other',
      monthly: 1135,
      label: 'Everything else',
    },
  ]),
  typical: false,
}
const withOffer = (offer?: Card['welcome_offer']) => ({
  ...catalog,
  cards: catalog.cards.map((card) =>
    card.id === gold ? { ...card, welcome_offer: offer } : card,
  ),
})
const offerScreen = (
  w: Wallet | null,
  extra: {
    preview?: boolean
    opened?: string | null
    draft?: OfferDraft | null
    today?: string
  } = {},
  source = catalog,
) => dayOneOffer(source, w, { id: gold, today, spending, ...extra }, cardOf)
const mine = {
  opened: today,
  spend: 6000,
  by: '2027-06-15',
  points: 75000,
}
const tracked = (bonus: object = mine, fields: object = {}) =>
  wallet(gold, { opened: today, bonus, ...fields })
const draft = (over: Partial<OfferDraft> = {}): OfferDraft => ({
  opened: today,
  unit: 'points',
  reward: 75000,
  spend: 6000,
  by: '2027-06-15',
  spent: 0,
  ...over,
})
const save = (
  w: Wallet | null,
  d: OfferDraft,
  extra: { moveDeadline?: boolean; preview?: boolean } = {},
  source = catalog,
) =>
  dayOneOfferSave(source, w, {
    id: gold,
    today,
    draft: d,
    savedBonus: w?.cards.find((c) => c.id === gold)?.bonus ?? null,
    ...extra,
  })
const kept = (change: ReturnType<typeof save>) => {
  if (!change.ok) throw new Error(change.error)
  return change.wallet
}

describe('the welcome bonus', () => {
  test('a preview plans from a hypothetical opening day and saves nothing', () => {
    const w = wallet('amex-platinum')
    const before = structuredClone(w)
    const o = offerScreen(w, { preview: true })
    expect(w).toEqual(before)
    expect(o).toMatchObject({
      state: 'preview',
      preview: DAY_ONE.preview,
      published: {
        reward: 'Up to 100,000 points',
        terms: 'After $8,000 in 6 months',
        varies: DAY_ONE_OFFER.varies,
      },
      saved: null,
      opened: { label: 'If opened', value: 'Dec 15, 2026' },
      status: null,
      question: 'Could I reach $8,000 by Jun 15, 2027?',
      plan: { pace: '$1,333.34 a month', line: 'For 6 months to reach $8,000' },
      bills: {
        title: 'Bills I could move',
        line: 'Already included in the estimate',
        rows: [{ label: 'Cell phone', value: '$115' }],
      },
      confirm: null,
      enter: null,
      editor: null,
    })
    expect(o.scenarios).toEqual([
      {
        title: 'All eligible purchases',
        monthly: '$2,000 a month',
        result: 'About 4 months',
        fraction: 1,
        reaches: true,
      },
      {
        title: 'Groceries and dining only',
        monthly: '$750 a month',
        result: '$4,500 of $8,000',
        fraction: 0.5625,
        reaches: false,
      },
    ])
    const eligibility = o.how.sections.find((x) => x.title === 'Eligibility')
    expect(eligibility?.text).toContain('Platinum')
    expect(o.how.sections.find((x) => x.title === 'Estimate')?.text).toBe(
      'At $2,000 a month, $8,000 takes about 4 months. Groceries and dining alone reach $4,500 by Jun 15, 2027. Only American Express can confirm what counts.',
    )
  })

  test('a held card waits for its opening day and never takes the maximum as its offer', () => {
    const o = offerScreen(wallet())
    expect(o).toMatchObject({
      state: 'held',
      opened: { label: 'Opened', value: null },
      scenarios: [],
      plan: null,
      confirm: 'Confirm my offer',
      enter: 'Enter my own offer',
      editor: {
        draft: { opened: null, reward: null, spend: 8000, by: null, spent: 0 },
        rewardNeeded: DAY_ONE_OFFER.rewardNeeded,
        savedBonus: null,
        units: [
          { unit: 'points', label: 'Points' },
          { unit: 'credit', label: 'Statement credit' },
        ],
      },
    })
    const picked = offerScreen(wallet(), { opened: today })
    expect(picked.editor?.draft).toMatchObject({
      opened: today,
      by: '2027-06-15',
      reward: null,
    })
    expect(picked.scenarios).toHaveLength(2)
  })

  test('saved terms stand apart from the published offer and outlive its changes', () => {
    const changed = withOffer({ points: 50000, spend: 3000, months: 3 })
    const o = offerScreen(tracked(), {}, changed)
    expect(o).toMatchObject({
      published: {
        reward: '50,000 points',
        terms: 'After $3,000 in 3 months',
        varies: null,
      },
      saved: { reward: '75,000 points', terms: 'After $6,000 in 6 months' },
      status: '$6,000 left by Jun 15, 2027',
      plan: { pace: '$1,000 a month', line: 'For 6 months to reach $6,000' },
      editor: { draft: draft(), savedBonus: { ...mine, spent: 0 } },
    })
    expect(o.how.sections[0]).toEqual({
      title: 'Your offer',
      text: 'You entered 75,000 points for $6,000 by Jun 15, 2027.',
    })
  })

  test('an offer past its last day is never shown, planned or filled in, but saved terms stay', () => {
    const hilton = 'amex-hilton-honors'
    const after = '2027-01-14'
    const view = (w: Wallet | null, preview: boolean) =>
      dayOneOffer(
        catalog,
        w,
        { id: hilton, today: after, preview, spending },
        cardOf,
      )
    const p = view(null, true)
    expect(p).toMatchObject({
      published: null,
      noPublished: DAY_ONE_OFFER.noPublished,
      question: null,
      plan: null,
      scenarios: [],
    })
    const held = view(wallet(hilton, { opened: after }), false)
    expect(held).toMatchObject({
      published: null,
      confirm: null,
      editor: { draft: { reward: null, spend: null, by: null } },
    })
    const kept = view(
      wallet(hilton, {
        opened: '2026-12-01',
        bonus: { opened: '2026-12-01', points: 70000, spend: 2000 },
      }),
      false,
    )
    expect(kept).toMatchObject({
      saved: { reward: '70,000 points', terms: 'After $2,000 in 6 months' },
      editor: { draft: { reward: 70000, spend: 2000, by: '2027-06-01' } },
    })
  })

  test('Delta SkyMiles offers are in miles', () => {
    const delta = 'amex-delta-skymiles-gold'
    const o = dayOneOffer(
      catalog,
      wallet(delta),
      { id: delta, today, spending },
      cardOf,
    )
    expect(o.published?.reward).toMatch(/ miles$/)
    expect(o.editor?.units[0]).toEqual({ unit: 'points', label: 'Miles' })
  })

  test('the saved offer row keeps the saved terms while the draft changes', () => {
    const o = offerScreen(tracked(), {
      draft: draft({ spend: 4000, by: '2027-04-15' }),
    })
    expect(o.saved).toEqual({
      reward: '75,000 points',
      terms: 'After $6,000 in 6 months',
    })
  })

  test('a draft missing its spend or spend-by day shows no forecast, not the saved one', () => {
    for (const over of [{ spend: null }, { by: null }]) {
      const o = offerScreen(tracked(), { draft: draft(over) })
      expect(o).toMatchObject({
        question: null,
        scenarios: [],
        plan: null,
        bills: null,
      })
      expect(o.how.sections.map((x) => x.title)).not.toContain('Estimate')
    }
  })

  test("an offer the issuer gives in days ends on its exact day, not a month's", () => {
    const go = 'usbank-altitude-go'
    const opened = '2026-10-17'
    const o = dayOneOffer(
      catalog,
      wallet(go, { opened }),
      { id: go, today, spending },
      cardOf,
    )
    expect(o).toMatchObject({
      published: { terms: 'After $1,000 in 90 days' },
      editor: { draft: { opened, spend: 1000, by: '2027-01-15' } },
    })
    const saved = dayOneOffer(
      catalog,
      wallet(go, { opened, bonus: { opened, points: 20000 } }),
      { id: go, today, spending },
      cardOf,
    )
    expect(saved.editor?.draft.by).toBe('2027-01-15')
  })

  test("an opening day picked on the offer screen replaces the wallet's, and dates the window", () => {
    const go = 'usbank-altitude-go'
    const view = (w: Wallet, extra: object) =>
      dayOneOffer(catalog, w, { id: go, today, spending, ...extra }, cardOf)
    const picked = view(wallet(go, { opened: '2026-12-01' }), {
      opened: '2026-10-17',
    })
    expect(picked).toMatchObject({
      opened: { value: 'Oct 17, 2026' },
      editor: {
        draft: { opened: '2026-10-17', by: '2027-01-15' },
        offerBy: '2027-01-15',
      },
    })
    const moved = view(wallet(go, { opened: '2026-12-01' }), {
      draft: draft({
        opened: '2026-11-01',
        reward: 20000,
        spend: 1000,
        by: '2027-01-15',
      }),
    })
    expect(moved.editor).toMatchObject({
      draft: { by: '2027-01-15' },
      offerBy: '2027-01-30',
    })
  })

  test('a dollar offer on a points card shows its conditions and asks for the reward', () => {
    const disney = 'chase-disney-premier-visa'
    const o = dayOneOffer(
      catalog,
      wallet(disney, { opened: today }),
      { id: disney, today, spending },
      cardOf,
    )
    expect(o).toMatchObject({
      published: { varies: DAY_ONE_OFFER.varies },
      confirm: 'Confirm my offer',
      editor: {
        draft: { reward: null, spend: 500, by: '2027-03-15' },
        rewardNeeded: DAY_ONE_OFFER.rewardNeeded,
      },
    })
    expect(o.how.sections.find((x) => x.title === 'Offer')?.text).toContain(
      'Disney Gift Card eGift on approval',
    )
  })

  test('an offer with no spending to track shows its terms without a task', () => {
    for (const [id, window] of [
      ['chase-prime-visa', ''],
      [
        'capital-one-rei-co-op-mastercard',
        ', a purchase outside REI within 60 days',
      ],
      ['verizon-visa-card', ', a purchase within 90 days'],
    ] as const) {
      const w = wallet(id, { opened: today })
      const s = screen(w, id)
      expect(s.progress?.total ?? 0).toBe(
        dayOne(catalog, w, id, today).tiles.length,
      )
      expect(s.bonus?.line).toMatch(
        new RegExp(`with no minimum spend${window}$`),
      )
      const o = dayOneOffer(catalog, w, { id, today, spending }, cardOf)
      expect(o).toMatchObject({
        published: { terms: `No minimum spend${window}` },
        confirm: null,
        status: null,
        question: null,
        scenarios: [],
        plan: null,
        editor: { draft: { reward: null, spend: null, by: null } },
      })
      const offer = o.how.sections.find((x) => x.title === 'Offer')?.text
      expect(offer).toContain('with no minimum spend')
      if (window) expect(offer).toContain(window.split('within ')[1])
    }
  })

  test("REI Co-op's tile, offer and Offer section all say the purchase is outside REI", () => {
    const id = 'capital-one-rei-co-op-mastercard'
    const w = wallet(id, { opened: today })
    const o = dayOneOffer(catalog, w, { id, today, spending }, cardOf)
    expect([
      screen(w, id).bonus?.line,
      o.published?.terms,
      o.how.sections.find((x) => x.title === 'Offer')?.text,
    ]).toEqual([
      expect.stringContaining('a purchase outside REI within 60 days'),
      expect.stringContaining('a purchase outside REI within 60 days'),
      expect.stringContaining('outside REI'),
    ])
  })

  test('a draft with its reward cleared shows no forecast, beside the public offer', () => {
    for (const w of [wallet(gold, { opened: today }), tracked()]) {
      const o = offerScreen(w, { draft: draft({ reward: null }) })
      expect(o).toMatchObject({
        published: { terms: 'After $8,000 in 6 months' },
        status: null,
        question: null,
        scenarios: [],
        plan: null,
        bills: null,
      })
      expect(o.how.sections.map((x) => x.title)).not.toContain('Estimate')
    }
  })

  test('with no public offer the card page still takes complete personal terms', () => {
    const none = withOffer(undefined)
    const o = offerScreen(wallet(), { opened: today }, none)
    expect(o).toMatchObject({
      published: null,
      noPublished: DAY_ONE_OFFER.noPublished,
      confirm: null,
      enter: 'Enter my own offer',
      editor: { draft: { spend: null, by: null, reward: null } },
    })
    const w = kept(save(wallet(), draft(), {}, none))
    expect(w.cards[0]).toMatchObject({
      opened: today,
      bonus: { ...mine, spent: 0 },
    })
  })

  test('due today, met and expired say where things stand without a forecast', () => {
    const last = '2027-06-15'
    expect(
      offerScreen(tracked({ ...mine, spent: 5000 }), { today: last }),
    ).toMatchObject({ status: 'Due today · $1,000 left' })
    const met = offerScreen(tracked({ ...mine, spent: 6000, met: '2026-12' }))
    expect(met).toMatchObject({
      status: DAY_ONE_OFFER.met,
      scenarios: [],
      plan: null,
    })
    expect(offerScreen(tracked(), { today: '2027-06-16' })).toMatchObject({
      status: DAY_ONE_OFFER.expired,
      scenarios: [],
    })
  })

  test('the estimate names what is left when part is already spent', () => {
    const o = offerScreen(tracked({ ...mine, spent: 5000 }))
    expect(o.how.sections.find((x) => x.title === 'Estimate')?.text).toMatch(
      /^At \$2,000 a month, the \$1,000 left takes about 1 month\./,
    )
  })

  test('a short window gives the finish date, never a month past the deadline', () => {
    const o = offerScreen(
      tracked({
        ...mine,
        opened: '2026-06-22',
        by: '2026-12-22',
        spent: 5600,
      }),
    )
    expect(o.scenarios[0]).toMatchObject({
      result: 'By Dec 22',
      reaches: true,
    })
    expect(o.how.sections.find((x) => x.title === 'Estimate')?.text).toMatch(
      /^At \$2,000 a month, the \$400 left takes until about Dec 22\./,
    )
  })

  test('a narrow miss keeps its cents', () => {
    const thin = {
      lines: resolveSpendLines(catalog, [
        {
          merchant: null,
          category: 'other',
          monthly: 1333.33,
          label: 'Everything else',
        },
      ]),
      typical: false,
    }
    const o = dayOneOffer(
      catalog,
      tracked(),
      { id: gold, today, spending: thin, draft: draft({ spend: 8000 }) },
      cardOf,
    )
    expect(o.scenarios[0]).toMatchObject({
      result: '$7,999.98 of $8,000',
      reaches: false,
    })
    expect(o.how.sections.find((x) => x.title === 'Estimate')?.text).toMatch(
      /^At \$1,333\.33 a month, you'd reach \$7,999\.98 by Jun 15, 2027\./,
    )
  })

  test('a miss by less than a cent still shows short of the goal', () => {
    const steady = {
      lines: resolveSpendLines(catalog, [
        {
          merchant: null,
          category: 'other',
          monthly: 1999.99,
          label: 'Everything else',
        },
      ]),
      typical: false,
    }
    const o = dayOneOffer(
      catalog,
      tracked(),
      {
        id: gold,
        today,
        spending: steady,
        draft: draft({ spend: 1000, by: '2026-12-30', spent: 32.26 }),
      },
      cardOf,
    )
    expect(o.scenarios[0]).toMatchObject({
      result: '$999.99 of $1,000',
      reaches: false,
    })
    expect(o.how.sections.find((x) => x.title === 'Estimate')?.text).toMatch(
      /^At \$1,999\.99 a month, you'd reach \$999\.99 by Dec 30\./,
    )
  })

  test('typical, applied and mixed spending are told apart', () => {
    const text = (s: typeof spending & { source?: 'applied' | 'mixed' }) =>
      dayOneOffer(
        catalog,
        tracked(),
        { id: gold, today, spending: s },
        cardOf,
      ).how.sections.find((x) => x.title === 'Spending')?.text
    expect(text({ ...spending, source: 'applied' })).toContain(
      'with purchases you added',
    )
    expect(text({ ...spending, source: 'mixed' })).toContain(
      'Unchanged rows use typical amounts.',
    )
    expect(text({ lines: [], typical: true })).toMatch(/^Typical amounts/)
  })

  test('saving tracks the offer, opens the card on the same day and keeps credit answers', () => {
    const w = wallet(gold, { enrolled: ['resy'], skipped_credits: ['dining'] })
    const after = kept(save(w, draft()))
    expect(after.cards[0]).toMatchObject({
      opened: today,
      enrolled: ['resy'],
      skipped_credits: ['dining'],
      bonus: { ...mine, spent: 0 },
    })
    const credit = kept(
      save(after, draft({ unit: 'credit', reward: 250 }), {
        moveDeadline: true,
      }),
    )
    expect(credit.cards[0]?.bonus).toEqual({
      opened: today,
      spend: 6000,
      by: '2027-06-15',
      spent: 0,
      dollars: 250,
      statement_credit: true,
    })
    const back = kept(save(credit, draft()))
    expect(back.cards[0]?.bonus).toEqual({ ...mine, spent: 0 })
  })

  test("a cash card's fixed statement credit keeps its worth through a progress edit", () => {
    const fu = 'chase-freedom-unlimited'
    const bonus = {
      opened: today,
      spend: 500,
      by: '2027-03-15',
      dollars: 100,
      statement_credit: true,
    }
    const w = WalletSchema.parse({
      cards: [
        { id: fu, added: today, opened: today, bonus },
        { id: 'chase-sapphire-preferred', added: today },
      ],
      valuations: { UR: 2 },
    })
    const o = dayOneOffer(catalog, w, { id: fu, today, spending }, cardOf)
    const opened = o.editor?.draft
    if (!opened) throw new Error('no editor')
    const change = dayOneOfferSave(catalog, w, {
      id: fu,
      today,
      draft: { ...opened, spent: 200 },
      savedBonus: o.editor?.savedBonus ?? null,
    })
    if (!change.ok) throw new Error(change.error)
    const after = change.wallet.cards.find((c) => c.id === fu)?.bonus
    expect(after).toMatchObject({ dollars: 100, statement_credit: true })
    const now = change.wallet.cards.find((c) => c.id === fu)
    if (!now) throw new Error('no card')
    expect(bonusStatus(catalog, change.wallet, now, today)?.value).toBe(100)
  })

  test('a purchase recorded while the editor was open sends it back to reload', () => {
    const w = tracked()
    const savedBonus = w.cards[0]?.bonus ?? null
    const booked = bookPurchase(catalog, w, {
      cardId: gold,
      date: today,
      merchant: 'Whole Foods',
      amount: 120,
      channel: null,
    }).wallet
    expect(booked.cards[0]?.bonus?.spent).toBe(120)
    expect(
      dayOneOfferSave(catalog, booked, {
        id: gold,
        today,
        draft: draft({ spend: 5000 }),
        savedBonus,
      }),
    ).toEqual({ ok: false, error: DAY_ONE_OFFER.stale })
    const after = kept(save(booked, draft({ spend: 5000, spent: 120 })))
    expect(after.cards[0]?.bonus).toMatchObject({ spend: 5000, spent: 120 })
  })

  test('a new spend-by day is confirmed first, and met terms stay put', () => {
    const w = tracked()
    const later = draft({ by: '2027-07-15' })
    expect(save(w, later)).toEqual({
      ok: false,
      error: 'This moves your spend-by day from Jun 15, 2027 to Jul 15, 2027.',
      confirm: true,
    })
    expect(
      kept(save(w, later, { moveDeadline: true })).cards[0]?.bonus?.by,
    ).toBe('2027-07-15')
    const met = tracked({ ...mine, spent: 6000, met: '2026-12' })
    expect(save(met, draft({ spend: 7000, spent: 6000 }))).toEqual({
      ok: false,
      error: DAY_ONE_OFFER.keepMet,
    })
    expect(
      kept(save(met, draft({ reward: 80000, spent: 6000 }))).cards[0]?.bonus,
    ).toMatchObject({ points: 80000, met: '2026-12' })
  })

  test('incomplete or impossible terms are refused before any write', () => {
    const w = wallet()
    const cases: [Partial<OfferDraft>, string][] = [
      [{ opened: null }, DAY_ONE_OFFER.noOpened],
      [{ opened: '2026-12-16' }, DAY_ONE_OFFER.futureOpened],
      [{ by: null }, DAY_ONE_OFFER.noBy],
      [{ by: '2026-12-14' }, DAY_ONE_OFFER.early],
      [{ reward: null }, DAY_ONE_OFFER.noReward],
      [{ reward: 0 }, DAY_ONE_OFFER.noReward],
      [{ reward: 1.5 }, DAY_ONE_OFFER.noReward],
      [{ spend: 0 }, DAY_ONE_OFFER.noSpend],
      [{ spent: -1 }, DAY_ONE_OFFER.badSpent],
    ]
    for (const [over, error] of cases)
      expect(save(w, draft(over))).toEqual({ ok: false, error })
    expect(save(w, draft(), { preview: true })).toEqual({
      ok: false,
      error: DAY_ONE_OFFER.previewSave,
    })
    expect(save(null, draft())).toEqual({ ok: false, error: DAY_ONE.gone })
    const cash = 'citi-double-cash'
    expect(
      dayOneOfferSave(catalog, wallet(cash), {
        id: cash,
        today,
        draft: draft(),
        savedBonus: null,
      }),
    ).toEqual({ ok: false, error: DAY_ONE_OFFER.pointsOnCash })
  })

  test("every card's offer, held or previewed, reads without ids, placeholders or minus signs", () => {
    const ids: Finding[] = []
    const minus: Finding[] = []
    for (const card of catalog.cards)
      for (const preview of [false, true]) {
        const where = `offer ${card.id}${preview ? ' preview' : ''}`
        const o = dayOneOffer(
          catalog,
          wallet(card.id),
          { id: card.id, today, preview, opened: today, spending },
          cardOf,
        )
        sweep(
          where,
          {
            ...o,
            card: null,
            editor: o.editor && { ...o.editor, draft: null, savedBonus: null },
          },
          ids,
        )
        scan(where, o, minus)
      }
    expect(kinds(ids)).toEqual([])
    expect(kinds(minus)).toEqual([])
  })
})

describe('only terms the issuer or the person gave', () => {
  const offerFor = (
    id: string,
    w: Wallet | null,
    extra: { preview?: boolean; draft?: OfferDraft } = {},
  ) =>
    dayOneOffer(
      catalog,
      w,
      { id, today, opened: today, spending, ...extra },
      cardOf,
    )
  const section = (o: ReturnType<typeof offerFor>, title: string) =>
    o.how.sections.find((x) => x.title === title)?.text

  test("a fixed offer keeps the issuer's conditions", () => {
    const id = 'barclays-jetblue-plus'
    const note = catalog.cards.find((c) => c.id === id)?.welcome_offer?.note
    if (!note) throw new Error('no note')
    for (const preview of [false, true])
      expect(
        section(
          offerFor(id, wallet(id, { opened: today }), { preview }),
          'Offer',
        ),
      ).toContain(note)
  })

  test("an offer whose issuer note gives a window in days states only the issuer's window", () => {
    const id = 'barclays-jetblue-plus'
    const july = '2026-07-01'
    const note = catalog.cards.find((c) => c.id === id)?.welcome_offer?.note
    if (!note) throw new Error('no note')
    for (const preview of [false, true]) {
      const text = section(
        dayOneOffer(
          catalog,
          wallet(id, { opened: july }),
          { id, today: july, opened: july, spending, preview },
          cardOf,
        ),
        'Offer',
      )
      expect(text).toContain(note)
      expect(text).toContain('$1,000 in eligible purchases.')
      expect(text).not.toMatch(/\d+ months?\b/)
    }
    for (const card of catalog.cards) {
      const o = card.welcome_offer
      if (
        !o?.note ||
        o.spend === 0 ||
        !/\b(?:within|window is) \d+ days\b/i.test(o.note)
      )
        continue
      const text = section(offerFor(card.id, null, { preview: true }), 'Offer')
      expect([card.id, text]).not.toEqual([
        card.id,
        expect.stringMatching(/in eligible purchases in \d+ months?\./),
      ])
    }
  })

  test('a listed credit set up with someone other than the issuer never names the issuer', () => {
    for (const id of [
      'chase-ihg-one-rewards-premier',
      'chase-ihg-one-rewards-premier-select',
    ]) {
      const tb = screen(wallet(id), id).pending.find(
        (c) => c.id === 'united-travelbank',
      )
      expect(tb).toMatchObject({ action: 'Set up', setup: 'Set up first' })
      expect(JSON.stringify(tb)).not.toMatch(/with Chase/)
    }
  })

  test('an offer that needs a purchase never says no spending is required', () => {
    for (const id of [
      'capital-one-rei-co-op-mastercard',
      'verizon-visa-card',
    ]) {
      const w = wallet(id, { opened: today })
      const o = offerFor(id, w)
      const note = catalog.cards.find((c) => c.id === id)?.welcome_offer?.note
      if (!note) throw new Error('no note')
      expect(JSON.stringify([screen(w, id).bonus, o])).not.toMatch(
        /no spending required/i,
      )
      expect(section(o, 'Offer')).toContain(note)
      expect(o.scenarios).toEqual([])
    }
  })

  test('public terms are never shown as ones the person entered', () => {
    const flex = 'chase-freedom-flex'
    const titles = (o: ReturnType<typeof offerFor>) =>
      o.how.sections.map((x) => x.title)
    expect(
      titles(offerFor(flex, wallet(flex), { preview: true })),
    ).not.toContain('Your offer')
    expect(
      titles(offerFor(flex, wallet(flex, { opened: today }))),
    ).not.toContain('Your offer')
    expect(
      titles(
        offerFor(
          flex,
          wallet(flex, { opened: today, bonus: { opened: today, spent: 100 } }),
        ),
      ),
    ).not.toContain('Your offer')
    expect(section(offerFor(gold, tracked()), 'Your offer')).toMatch(
      /^You entered 75,000 points/,
    )
    expect(
      section(offerFor(gold, wallet(gold), { draft: draft() }), 'Your offer'),
    ).toMatch(/^You entered 75,000 points/)
  })

  test('a saved spending target or deadline shows as theirs without the public reward, after the public offer ends too', () => {
    const flex = 'chase-freedom-flex'
    const ended = structuredClone(catalog)
    const card = ended.cards.find((c) => c.id === flex)
    if (!card?.welcome_offer) throw new Error('no offer')
    card.welcome_offer.valid_to = '2026-12-01'
    const own = (bonus: object, source = catalog) =>
      dayOneOffer(
        source,
        wallet(flex, { opened: today, bonus: { opened: today, ...bonus } }),
        { id: flex, today, spending },
        cardOf,
      )
    const yours = (o: ReturnType<typeof own>) => section(o, 'Your offer')
    expect(yours(own({ spend: 600, by: '2027-06-15' }))).toBe(
      'You entered $600 to spend by Jun 15, 2027.',
    )
    expect(yours(own({ spend: 600 }))).toBe('You entered $600 to spend.')
    expect(yours(own({ by: '2027-06-15' }))).toBe(
      'You entered a spend-by day of Jun 15, 2027.',
    )
    const after = own({ spend: 600, by: '2027-06-15' }, ended)
    expect(section(after, 'Offer')).toBe(DAY_ONE_OFFER.noPublished)
    expect(yours(after)).toBe('You entered $600 to spend by Jun 15, 2027.')
    expect(after.scenarios).toHaveLength(2)
    expect(after.status).toBe('$600 left by Jun 15, 2027')
  })
})

describe('the app bridge', () => {
  beforeAll(() => {
    useCatalog(catalog)
  })
  const raw = { version: 1, cards: [{ id: gold, added: today }] }

  test('the screen comes with the card row, and a lost holding says so', () => {
    const held = bridge.dayOneScreen({ wallet: raw, id: gold, today })
    expect(held.state).toBe('held')
    expect(held.card?.id).toBe(gold)
    expect(held.card?.shortName).toBe('Amex Gold')
    expect(
      bridge.dayOneScreen({
        wallet: { version: 1, cards: [] },
        id: gold,
        today,
      }),
    ).toMatchObject({ state: 'gone', message: DAY_ONE.gone })
    expect(
      bridge.dayOneScreen({ id: gold, today, preview: true }),
    ).toMatchObject({ state: 'preview', add: DAY_ONE.add })
    expect(bridge.dayOneScreen({ id: 'no-such-card', today })).toMatchObject({
      state: 'unknown',
      card: null,
    })
  })

  test('a credit edit hands back the wallet, and a preview edit is refused', () => {
    const used = bridge.dayOneCredit({
      wallet: raw,
      today,
      edit: { id: gold, credit: 'resy', answer: 'use', was: null },
    })
    expect(used.ok).toBe(true)
    if (!used.ok) return
    expect(
      bridge.dayOneScreen({ wallet: used.wallet, id: gold, today }).reviewed,
    ).toEqual([expect.objectContaining({ id: 'resy' })])
    expect(
      bridge.dayOneCredit({
        wallet: raw,
        today,
        edit: { id: gold, credit: 'resy', answer: 'use', preview: true },
      }),
    ).toEqual({ ok: false, error: DAY_ONE.previewEdit })
  })

  test('the offer plans on My spending, and a moved deadline asks first', () => {
    const offer = bridge.dayOneOffer({
      wallet: raw,
      id: gold,
      today,
      opened: today,
      spending: { Groceries: 900 },
    })
    expect(
      offer.how.sections.find((x) => x.title === 'Spending')?.text,
    ).toContain('Unchanged rows use typical amounts.')
    const editor = offer.editor
    if (!editor) throw new Error('no editor')
    const draft = { ...editor.draft, reward: 60_000 }
    const first = bridge.dayOneOfferSave({
      wallet: raw,
      id: gold,
      today,
      draft,
      savedBonus: editor.savedBonus,
    })
    expect(first.ok).toBe(true)
    if (!first.ok) return
    const moved = bridge.dayOneOfferSave({
      wallet: first.wallet,
      id: gold,
      today,
      draft: { ...draft, by: '2027-07-01' },
      savedBonus: first.wallet?.cards[0]?.bonus ?? null,
    })
    expect(moved).toMatchObject({ ok: false, confirm: true })
  })

  test('a picker add joins the morning digest the day after', () => {
    const { mornings } = bridge.reminders({
      wallet: raw,
      today,
      adds: [{ cardId: gold, added: today }, { cardId: 7 }],
    })
    expect(mornings).toContainEqual(
      expect.objectContaining({
        on: '2026-12-16',
        items: [`enroll-${gold}-2026-12-16`],
        opens: 'day-one',
        cardId: gold,
      }),
    )
    expect(
      bridge
        .reminders({
          wallet: raw,
          today,
          adds: [{ cardId: gold, added: today }],
          deadlines: false,
        })
        .mornings.some((m) => m.opens === 'day-one'),
    ).toBe(false)
  })
})
