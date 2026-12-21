import { beforeAll, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { loadCatalog } from '../src/data/load.ts'
import { answer, useCatalog } from '../ios/engine/entry.ts'

beforeAll(async () => useCatalog(await loadCatalog()))

function call(name: string, input: unknown) {
  const engine = (
    globalThis as unknown as {
      earnrate: Record<string, (json: string) => string>
    }
  ).earnrate
  const method = engine[name]
  if (!method) throw new Error(`Missing engine method: ${name}`)
  return JSON.parse(method(JSON.stringify(input))) as unknown
}

const today = '2026-12-01'
const wallet = {
  version: 1,
  cards: [{ id: 'apple-card' }, { id: 'chase-freedom-unlimited' }],
  memberships: [],
  valuations: {},
}
const request = {
  wallet,
  cardId: 'apple-card',
  amount: 100.004,
  today,
  capturedDay: '2026-11-30',
}

test('bonus and payment-dependent picks keep the held card as the recording target', () => {
  const bonusWallet = {
    cards: [
      {
        id: 'chase-sapphire-preferred',
        bonus: { opened: '2026-11-01', spent: 0 },
      },
      { id: 'amex-blue-cash-preferred' },
    ],
  }
  const bonus = answer({ query: 'Whole Foods', today, wallet: bonusWallet })
  expect(bonus.pick?.cardId).toBe('chase-sapphire-preferred')
  expect(bonus.record?.cards).toContain(bonus.pick?.cardId)
  const base = answer({ query: 'Target', today, wallet })
  expect(base.pick?.cardId).toBe('chase-freedom-unlimited')
  expect(base.purchase.hints).toContainEqual(
    expect.objectContaining({ payment: 'apple-pay' }),
  )
  const tap = answer({ query: 'Target', today, wallet, payment: 'apple-pay' })
  expect(tap.pick?.cardId).toBe('apple-card')
  expect(tap.record?.cards).toEqual(base.record?.cards)
})

test('empty and unresolved answers offer no recording, and a no-pick answer has no hero target', () => {
  expect(answer({ query: 'Whole Foods', today }).record).toBeNull()
  expect(
    answer({ query: 'Juniper Room', today, wallet, whole: true }).record,
  ).toBeNull()
  const noPick = answer({
    query: 'Costco',
    today,
    wallet: { cards: [{ id: 'amex-gold' }] },
  })
  expect(noPick.pick).toBeNull()
  expect(noPick.rows).toEqual([])
  expect(noPick.verdict).toBeTruthy()
})

test('Both stays read-only and the hero and row buttons book their own displayed cards', () => {
  const screen = readFileSync(
    new URL('../ios/earnrate/earnrate/AnswerScreen.swift', import.meta.url),
    'utf8',
  )
  const hero = readFileSync(
    new URL('../ios/earnrate/earnrate/Deck.swift', import.meta.url),
    'utf8',
  )
  expect(screen).toContain(
    '!pairing && answer.record?.cards.contains(id) == true',
  )
  expect(screen).toMatch(
    /if pairing \{\s*pairSections\s*\} else \{\s*personalSections/,
  )
  expect(screen).toMatch(
    /usedLabel: canRecord\(pick.cardId\) \? answer.record\?\.label : nil/,
  )
  expect(screen).toContain(
    'used(RecordTarget(cardId: row.card.id, name: row.card.shortName, art: row.card.art))',
  )
  expect(hero).toContain(
    'used(RecordTarget(cardId: pick.cardId, name: pick.name, art: pick.art, beatsEveryday: pick.beatsEveryday))',
  )
})
test('manual and tap receipts keep their payment context and local capture day', () => {
  expect(call('recordPurchase', { ...request, query: 'Target' })).toMatchObject(
    {
      ok: true,
      recorded: false,
      undo: null,
      tally: { day: '2026-11-30', spentCents: 10000, earnedCents: 100 },
    },
  )
  expect(call('logPurchase', { ...request, merchant: 'Target' })).toMatchObject(
    {
      status: 'nothing',
      undo: null,
      tally: { day: '2026-11-30', earnedCents: 200 },
    },
  )
  expect(
    call('recordPurchase', {
      ...request,
      query: 'Zyxwv Qrst',
      kind: 'grocery.supermarket',
    }),
  ).toMatchObject({ tally: { kind: 'grocery.supermarket' } })
})

test('PayPal exclusions apply to both the recorded earnings and the card cap', () => {
  const cardId = 'credit-one-platinum-x5'
  const purchase = {
    ...request,
    wallet: { ...wallet, cards: [{ id: cardId }] },
    cardId,
    query: 'Whole Foods',
    amount: 20,
  }
  expect(call('recordPurchase', purchase)).toMatchObject({
    recorded: true,
    tally: { earnedCents: 100 },
  })
  expect(
    call('recordPurchase', { ...purchase, payment: 'paypal' }),
  ).toMatchObject({
    recorded: false,
    undo: null,
    tally: { earnedCents: 20 },
  })
})

test('a matched tap can be recounted from the stored online channel', () => {
  const cardId = 'amex-blue-cash-everyday'
  const input = {
    ...request,
    wallet: { ...wallet, cards: [{ id: cardId }] },
    cardId,
    merchant: 'Target',
    amount: 20,
  }
  expect(
    call('logPurchase', { ...input, merchantId: 'target', channel: 'online' }),
  ).toEqual(call('logPurchase', { ...input, merchant: 'Target in app' }))
})

test.each([
  ['Target', 'apple-pay', null, 40],
  ['Target', 'paypal', null, 20],
  ['Target in store', 'paypal', 'in_store', 20],
] as const)(
  'recording %s with %s preserves payment on replay',
  (query, payment, channel, earnedCents) => {
    const input = { ...request, amount: 20, payment }
    const first = call('recordPurchase', { ...input, query })
    expect(first).toMatchObject({
      merchantId: 'target',
      channel,
      abroad: false,
      tally: { spentCents: 2000, earnedCents },
    })
    expect(
      call('recordPurchase', {
        ...input,
        query: 'Target',
        whole: true,
        merchantId: 'target',
        channel,
        abroad: false,
      }),
    ).toEqual(first)
  },
)

test.each([
  ['Target', null, false],
  ['Target in store', 'in_store', false],
  ['Target in app', 'online', false],
  ['Target abroad', null, true],
] as const)(
  'tap at %s carries the resolved checkout into matching',
  (merchant, channel, abroad) => {
    expect(call('logPurchase', { ...request, merchant })).toMatchObject({
      merchantId: 'target',
      store: 'Target',
      channel,
      abroad,
    })
  },
)

test('manual guesses only suppress comparisons when the supplied kind was used', () => {
  const guessed = { ...request, whole: true, kind: 'dining', kindFrom: 'guess' }
  expect(
    call('recordPurchase', { ...guessed, query: 'Joe’s Bar & Grill' }),
  ).toMatchObject({ tally: { skip: 'guess' } })
  expect(call('recordPurchase', { ...guessed, query: 'Target' })).toMatchObject(
    { tally: { skip: null } },
  )
})

test('manual category corrections use the kinds the engine actually applied', () => {
  const manual = { ...request, whole: true, kind: 'dining', kindFrom: 'apple' }
  const saved = call('recordPurchase', { ...manual, query: 'Zyxwv Qrst' })
  expect(saved).toHaveProperty('kinds.quick.0.key')
  expect(saved).toHaveProperty('kinds.more.0.key')
  expect(saved).toMatchObject({
    kinds: { other: { key: 'other' } },
    tally: { kind: 'dining', skip: null },
  })
  expect(
    call('recordPurchase', { ...manual, query: 'Target' }),
  ).not.toHaveProperty('kinds')
})

const totals = {
  version: 2,
  generation: 0,
  coverageStart: null,
  migrationComplete: false,
  clearedAtMs: null,
  monthly: [],
  daily: [],
}
test('historical contributions round trip separately from totals and reverse by value', () => {
  const entry = {
    id: 'entry1',
    state: 'nothing',
    merchant: 'Target',
    cardId: 'apple-card',
    amount: 10,
    day: today,
    capturedAtMs: 123,
    sequence: 2,
    kind: 'dining',
  }
  const entries = [
    entry,
    ...['undone', 'failed', 'notMine', 'needsCard'].map((state) => ({
      ...entry,
      state,
    })),
    { ...entry, day: '2026-01-01' },
    { ...entry, amount: 0 },
    { ...entry, cardId: 'missing-card' },
  ]
  const result = call('backfillSpending', { today, totals, entries }) as {
    totals: unknown
    contributions: { id: string; contribution: unknown }[]
  }
  expect(result.contributions).toHaveLength(1)
  expect(result.contributions[0]).toMatchObject({
    id: 'entry1',
    contribution: {
      kind: 'dining',
      earnedCents: null,
      capturedAtMs: 123,
      sequence: 2,
      generation: 0,
    },
  })
  expect(JSON.stringify(result.totals)).not.toMatch(/entry1|Target/)
  const prior = result.contributions.map((e) => e.contribution)
  expect(
    call('foldSpending', {
      today,
      totals: result.totals,
      prior,
      replacement: prior,
    }),
  ).toMatchObject({ ok: true, totals: result.totals })
  expect(
    call('foldSpending', { today, totals: result.totals, prior }),
  ).toMatchObject({ ok: true, totals: { monthly: [], daily: [] } })
  expect(call('foldSpending', { today, totals, prior })).toMatchObject({
    ok: false,
    problem: 'underflow',
  })
})

test('checkout uses the charged tap amount and the manual gross or explicit net amount', () => {
  const ride = {
    ...request,
    cardId: 'amex-gold',
    wallet: { ...wallet, cards: [{ id: 'amex-gold' }] },
    amount: 20,
  }
  expect(call('logPurchase', { ...ride, merchant: 'Uber' })).toMatchObject({
    tally: { spentCents: 2000 },
  })
  expect(call('recordPurchase', { ...ride, query: 'Uber' })).toMatchObject({
    tally: { spentCents: 1000 },
  })
  expect(
    call('recordPurchase', { ...ride, query: 'Uber', amountKind: 'net' }),
  ).toMatchObject({ tally: { spentCents: 2000 } })
  expect(
    call('logPurchase', { ...ride, merchant: 'Uber abroad' }),
  ).toMatchObject({ tally: { spentCents: 2000, credits: {} } })
  expect(
    call('logPurchase', {
      ...ride,
      merchant: 'lululemon',
      cardId: 'amex-platinum',
      wallet: {
        ...wallet,
        cards: [{ id: 'amex-platinum', enrolled: ['lululemon'] }],
      },
    }),
  ).toMatchObject({
    tally: { spentCents: 2000, credits: { 'amex-platinum': 2000 } },
  })
})
test('failed recording has no receipt', () => {
  for (const invalid of [
    { merchant: '' },
    { amount: 0 },
    { cardId: 'unknown' },
  ]) {
    const result = call('logPurchase', {
      ...request,
      merchant: 'Target',
      ...invalid,
    })
    expect(result).toMatchObject({ status: 'failed', undo: null })
    expect(result).not.toHaveProperty('tally')
  }
  expect(
    call('recordPurchase', { ...request, query: 'Zyxwv Qrst' }),
  ).not.toHaveProperty('tally')
})

test.each([
  ['Uber abroad', 'Uber', 'uber', null, true, 'amex-gold', 2000, false],
  [
    'Hilton through Chase Travel',
    'Hilton through Chase Travel',
    'chase-travel-hotels',
    null,
    false,
    'apple-card',
    2000,
    false,
  ],
  ['Uber', 'Uber', 'uber', null, false, 'amex-gold', 1000, true],
  [
    'Target in app',
    'Target',
    'target',
    'online',
    false,
    'amex-blue-cash-everyday',
    2000,
    true,
  ],
  [
    'Target in store',
    'Target',
    'target',
    'in_store',
    false,
    'amex-blue-cash-everyday',
    2000,
    false,
  ],
  [
    'Seasons 52',
    'Seasons 52',
    'seasons-52',
    null,
    false,
    'apple-card',
    2000,
    false,
  ],
] as const)(
  'reviewing %s separately replays the resolved booking',
  (query, store, merchantId, channel, abroad, cardId, spentCents, recorded) => {
    const input = {
      ...request,
      cardId,
      wallet: { cards: [{ id: cardId }] },
      amount: 20,
    }
    const first = call('recordPurchase', {
      ...input,
      query,
      whole: query === 'Seasons 52',
    })
    expect(first).toMatchObject({
      store,
      merchantId,
      channel,
      abroad,
      recorded,
      tally: { spentCents, day: request.capturedDay },
    })
    const replay = call('recordPurchase', {
      ...input,
      query: store,
      whole: true,
      merchantId,
      channel,
      abroad,
    })
    expect(replay).toEqual(first)
    if (query === 'Uber')
      expect(replay).toMatchObject({
        undo: { credits: [{ period: '2026-12' }] },
      })
    if (query === 'Target in app')
      expect(replay).toMatchObject({
        wallet: {
          cards: [{ cap_usage: { 'us-online-retail': { spent: 20 } } }],
        },
      })
  },
)

test('only resolved stores provide a pairing identity', () => {
  for (const [merchant, merchantId] of [
    ['Target', 'target'],
    ['Restaurants', null],
    ['Zyxwv 22', null],
  ]) {
    const input = { ...request, kind: 'dining', whole: true }
    expect(call('logPurchase', { ...input, merchant })).toMatchObject({
      merchantId,
    })
    expect(call('recordPurchase', { ...input, query: merchant })).toMatchObject(
      { merchantId, ...(merchant === 'Zyxwv 22' ? { store: merchant } : {}) },
    )
  }
})
