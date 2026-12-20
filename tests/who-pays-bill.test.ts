import { assert, expect, test } from 'vitest'
import { answer, useCatalog } from '../ios/engine/entry.ts'
import { loadCatalog } from '../src/data/load.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../src/engine/explore.ts'
import { recommend } from '../src/engine/recommend.ts'
import {
  WHO_PAYS_QUICK,
  whoPaysAnswer,
  whoPaysBill,
  whoPaysEvery,
  type WhoPaysBillRequest,
} from '../src/engine/who-pays-bill.ts'
import { decodeWhoPays, encodeWhoPays } from '../src/engine/who-pays-link.ts'
import { whoPaysView } from '../src/engine/who-pays-text.ts'
import { whoPays } from '../src/engine/who-pays.ts'
import { WalletSchema } from '../src/schema/wallet.ts'

const catalog = await loadCatalog()
useCatalog(catalog)
const today = '2026-12-08'
const savor = 'capital-one-savor'
const active = 'wells-fargo-active-cash'
const everyday = 'amex-blue-cash-everyday'
const preferred = 'chase-sapphire-preferred'

function bill(query: string, options: Omit<WhoPaysBillRequest, 'query'> = {}) {
  const result = whoPaysBill(catalog, { query, ...options }, today)
  assert(result)
  return result
}

test('Who pays does not use the REI welcome bonus to break a tie at REI', () => {
  const id = 'capital-one-rei-co-op-mastercard'
  const wallet = WalletSchema.parse({
    cards: [{ id, bonus: { opened: '2026-11-01' } }],
  })
  const result = whoPays(
    catalog,
    bill('REI', { amount: 80 }),
    wallet,
    [id],
    today,
  )
  expect(result.personal).toBeNull()
  expect(result.outcome).toBe('either')
})

test('no purchase until a query or quick pick, no assumed amount', () => {
  expect(whoPaysBill(catalog, { query: ' ', amount: 80 }, today)).toBeNull()
  expect(WHO_PAYS_QUICK).toEqual(['Dining', 'Groceries', 'Gas'])
  expect(WHO_PAYS_QUICK.map((query) => bill(query))).toMatchObject(
    ['dining', 'grocery.supermarket', 'gas'].map((category) => ({
      merchant: { category, source: 'category' },
      purchase: { amount: null },
    })),
  )
})

test('typed amount, explicit cents, clearing and whole place names', () => {
  expect(bill('$1,234.56 at Costco').purchase).toMatchObject({
    merchant: 'Costco',
    amount: 1234.56,
  })
  expect(bill('Costco 80', { amount: 14.237 }).purchase.amount).toBe(14.24)
  expect(bill('Costco 80', { amount: 0 }).purchase.amount).toBeNull()
  expect(bill('Costco 80', { amount: null }).purchase.amount).toBe(80)
  expect(bill('76').purchase).toMatchObject({ merchant: '76', amount: null })
  expect(bill(' Pier 39 ', { whole: true })).toMatchObject({
    purchase: { merchant: 'Pier 39', amount: null },
    travelSites: false,
  })
})

test('one purchase supplies both owners and the spoken result', () => {
  const request = {
    query: 'Chipotle $80',
    country: 'FR',
    channel: 'in_store',
    payment: 'apple-pay',
  } as const
  const input = whoPaysBill(catalog, request, today)
  assert(input)
  expect(input.purchase).toEqual({
    merchant: 'Chipotle',
    amount: 80,
    country: 'FR',
    channel: 'in_store',
    payment: 'apple-pay',
    date: today,
  })
  expect(input.merchant.channel).toBe('in_store')
  const context = { local: [active], other: [savor], role: 'saved' } as const
  const before = structuredClone({ request, input, context })
  const result = whoPaysAnswer(catalog, input, context)
  const comparison = whoPays(catalog, input, [active], [savor], today)
  expect(result.view).toEqual(whoPaysView(catalog, input, comparison, 'saved'))
  expect(result.view?.spoken).toMatch(/Partner pays.*Costs \$0.80.*Apple Pay/)
  expect(result.every).toBeNull()
  expect({ request, input, context }).toEqual(before)
})

test('the kind applies to an unknown place, only an applied guess lowers confidence', () => {
  const query = 'Unlisted cafe xyz'
  const context = { local: [savor], other: [active] }
  const unknown = whoPaysAnswer(catalog, bill(query), context)
  expect(unknown.needsCategory).toBe(true)
  expect(unknown.view?.headline).toBe('No clear winner')
  const stale = bill(query, { category: 'missing-category', kindFrom: 'guess' })
  expect(stale.merchant).toEqual(bill(query).merchant)
  expect(whoPaysAnswer(catalog, stale, {}).every).not.toBeNull()
  const picked = bill(query, { category: 'dining', kindFrom: 'picked' })
  expect(picked.merchant).toMatchObject({
    source: 'caller',
    confidence: 'medium',
    category: 'dining',
  })
  const guess = { category: 'dining', kindFrom: 'guess' } as const
  const guessed = bill(query, guess)
  expect(guessed.merchant.confidence).toBe('low')
  const result = whoPaysAnswer(catalog, guessed, context)
  expect(result.view?.disclosure.confidence).toMatch(/^Low/)
  expect(result.view?.difference).toBeNull()
  expect(bill('Costco', guess).merchant).toEqual(bill('Costco').merchant)
  expect(
    bill('Cafe', { category: 'grocery.supermarket' }).merchant.category,
  ).toBe('grocery.supermarket')
})

test.each(['online', 'in_store'] as const)(
  'the %s channel survives a correction to an online-only category word',
  (channel) => {
    const input = bill('Online retail 80', { category: 'dining', channel })
    expect(input.purchase.channel).toBe(channel)
    expect(input.merchant).toMatchObject({ category: 'dining', channel })
    const empty = whoPaysAnswer(catalog, input, {})
    expect(empty.every?.merchant).toMatchObject({ category: 'dining', channel })
    const both = whoPaysAnswer(catalog, input, {
      local: [active],
      other: [savor],
    })
    expect(both.view?.headline).toBe('Friend pays')
    const whole = bill('Pier 39', { category: 'dining', channel, whole: true })
    expect(whole.purchase.merchant).toBe('Pier 39')
  },
)

test('the ordinary personal answer keeps typed abroad after a category correction', () => {
  const wallet = WalletSchema.parse({ cards: [{ id: active }] })
  for (const [query, abroad, detail] of [
    ['Online retail abroad 80', false, /Costs .*0\.80/],
    ['Online retail 80', true, /Costs .*0\.80/],
    ['Online retail 80', false, /1\.60/],
  ] as const) {
    const result = answer({ query, kind: 'dining', wallet, today, abroad })
    expect(result.scopeChip?.category).toBe('dining')
    expect(result.pick?.cardId).toBe(active)
    expect(result.pick?.detail).toMatch(detail)
  }
})

test.each([
  ['Online retail abroad 80', 'US', null, -0.8],
  ['Online retail abroad 80', 'US', 'in_store', -0.8],
  ['Online retail abroad 80', 'US', 'online', -0.8],
  ['Online retail 80', 'FR', 'in_store', -0.8],
  ['Online retail 80', 'US', null, 1.6],
] as const)(
  '%s corrected to dining in %s with channel %s keeps matching owner and Every card fees',
  (query, country, channel, earned) => {
    const input = bill(query, { category: 'dining', country, channel })
    expect(input.purchase.merchant).toBe(query.replace(/ 80$/, ''))
    expect(input.merchant).toMatchObject({ category: 'dining', channel })
    const owners = whoPays(catalog, input, [active], [savor], today)
    expect(owners.rows.map((r) => r.pick?.earned)).toEqual([earned, 2.4])
    const { every } = whoPaysAnswer(catalog, input, {})
    expect(every?.ranked.find((r) => r.cardId === active)?.earned).toBe(earned)
  },
)

test.each([
  ['Online retail in app 80', 'online', 'in app', '$2.40', everyday],
  ['Online retail in store 80', 'in_store', 'in store', '$0.80', active],
  ['Online retail 80', null, undefined, '$0.80', active],
] as const)(
  '%s keeps the explicit channel when corrected to electronics',
  (query, channel, channelWords, figure, picked) => {
    const wallet = WalletSchema.parse({
      cards: [{ id: active }, { id: everyday }],
    })
    const personal = answer({ query, kind: 'electronics', wallet, today })
    expect(personal.scopeChip?.category).toBe('electronics')
    expect(personal.pick?.cardId).toBe(picked)

    const input = bill(query, { category: 'electronics' })
    expect(input.merchant.channel).toBe(channel)
    expect(input.merchant.channelWords).toBe(channelWords)
    const { view, every } = whoPaysAnswer(catalog, input, { other: [everyday] })
    expect(view?.rows[0]?.figure).toBe(figure)
    expect(every?.ranked.find((r) => r.cardId === everyday)?.earned).toBe(
      channel === 'online' ? 2.4 : 0.8,
    )
  },
)

test('corrected channel wording coexists with typed abroad and yields to an explicit channel', () => {
  const query = 'Online retail abroad in app 80'
  const typed = bill(query, { category: 'dining' })
  const explicit = bill(query, { category: 'dining', channel: 'in_store' })
  for (const [input, channel] of [
    [typed, 'online'],
    [explicit, 'in_store'],
  ] as const) {
    expect(input.merchant).toMatchObject({
      channel,
      channelWords: 'in app',
      place: { abroad: true },
    })
    const result = whoPays(catalog, input, [active], [savor], today)
    expect(result.rows.map((r) => r.pick?.earned)).toEqual([-0.8, 2.4])
  }

  for (const merchant of [
    { ...typed.merchant, channel: 'in_store' as const },
    { ...typed.merchant, channelWords: 'in store' },
  ]) {
    const result = whoPays(
      catalog,
      { ...typed, merchant },
      [active],
      [savor],
      today,
    )
    expect(result.rows.map((r) => r.status)).toEqual([
      'invalid-bill',
      'invalid-bill',
    ])
  }
})

test('a corrected bill with mismatched typed abroad context is invalid', () => {
  const input = bill('Online retail abroad 80', {
    category: 'dining',
    channel: 'in_store',
  })
  const stale = {
    ...input,
    merchant: bill('Online retail 80', {
      category: 'dining',
      channel: 'in_store',
    }).merchant,
  }
  const result = whoPays(catalog, stale, [active], [savor], today)
  expect(result.rows.map((r) => r.status)).toEqual([
    'invalid-bill',
    'invalid-bill',
  ])
})

test('Maps and kinds chosen for a place stay direct, different site bookings have no winner', () => {
  const context = { local: [preferred], other: ['capital-one-venture-x'] }
  for (const direct of [
    bill('Hotels', { whole: true }),
    bill('Unlisted Inn xyz', { category: 'travel.hotels' }),
  ]) {
    expect(direct.travelSites).toBe(false)
    expect(whoPaysAnswer(catalog, direct, context).view?.spoken).not.toMatch(
      /Chase Travel|Capital One Travel/,
    )
  }
  const sites = bill('Hotels 200')
  expect(sites.travelSites).toBe(true)
  const result = whoPaysAnswer(catalog, sites, context)
  expect(result.view).toMatchObject({
    headline: 'No clear winner',
    difference: null,
  })
  expect(result.view?.spoken).toMatch(/Chase Travel.*Capital One Travel/)
})

test.each(['Hotels 200', 'Amazon', 'Costco in app', 'Gas', 'rent'])(
  '%s keeps the full ordinary Every card ranking and conditions',
  (query) => {
    const local = WalletSchema.parse({
      memberships: ['amazon-prime'],
      valuations: { UR: 1.5 },
    })
    const input = bill(query)
    const before = structuredClone({ local, input })
    const { every, view } = whoPaysAnswer(catalog, input, { local })
    expect(view).toBeNull()
    assert(every)
    expect(every).toEqual(
      exploreCards(
        catalog,
        { ...input.purchase, category: null },
        {
          filters: ALL_PERSONAL_CARDS,
          memberships: local.memberships,
          valuations: local.valuations,
          savedValues: ['UR'],
          travelSites: true,
        },
        input.merchant,
      ),
    )
    const phone = answer({
      query,
      wallet: local,
      today,
      scope: 'every',
      all: true,
    })
    expect(every.ranked.map((r) => r.cardId)).toEqual([
      ...(phone.pick ? [phone.pick.cardId] : []),
      ...phone.rows.map((r) => r.card.id),
    ])
    expect(every).not.toHaveProperty('confidence')
    expect({ local, input }).toEqual(before)
  },
)

test('abroad, Maps, kind and payment options agree with the phone without a wallet', () => {
  for (const request of [
    { query: 'Hotels 200', abroad: true },
    { query: 'Hotels', whole: true, amount: 120 },
    { query: 'Pier 39', whole: true, category: 'dining', kindFrom: 'guess' },
    { query: 'Costco 80', payment: 'paypal', amount: 0 },
  ] as const) {
    const input = bill(request.query, request)
    const result = whoPaysAnswer(catalog, input, {})
    expect(result).toMatchObject({ local: 'empty', other: 'empty', view: null })
    const phone = answer({
      ...request,
      kind: 'category' in request ? request.category : null,
      today,
      all: true,
    })
    expect(result.every?.ranked.map((r) => r.cardId)).toEqual([
      phone.pick?.cardId,
      ...phone.rows.map((r) => r.card.id),
    ])
  }
})

test('Costco through PayPal ranks the online purchase in every answer', () => {
  const paypal = 'paypal-cashback-mastercard'
  const wallet = WalletSchema.parse({ cards: [{ id: paypal }] })
  const input = bill('Costco 80', { payment: 'paypal' })
  const personal = recommend(catalog, wallet, input.purchase)
  expect(personal.merchant.channel).toBe('online')
  expect(personal.ranked[0]).toMatchObject({ cardId: paypal, earned: 2.4 })
  const assumedOnline =
    'Assumes an online purchase, since PayPal checkout is online.'
  expect(personal.assumptions).toContain(assumedOnline)
  const phone = answer({ query: 'Costco 80', payment: 'paypal', wallet, today })
  expect(phone.pick?.cardId).toBe(paypal)
  expect(phone.pick?.detail).toContain('$2.40')

  const owners = whoPays(catalog, input, wallet, [active], today)
  expect(owners.rows.map((r) => r.pick?.earned)).toEqual([2.4, 1.6])
  expect(owners.outcome).toBe('local')
  for (const row of owners.rows)
    expect(
      row.recommendation?.assumptions.filter((line) => line === assumedOnline),
    ).toEqual([assumedOnline])

  const fallback = whoPaysAnswer(catalog, input, {}).every
  expect(fallback?.merchant.channel).toBe('online')
  expect(fallback?.ranked[0]).toMatchObject({ cardId: paypal, earned: 2.4 })
  expect(fallback?.assumptions).toContain(assumedOnline)
})

test.each([
  ['Costco', 'in_store', 'paypal', 'in_store', null],
  ['Costco in store', null, 'paypal', 'in_store', null],
  ['Costco in app', null, 'paypal', 'online', 2.4],
  ['Costco Gas', null, 'paypal', 'in_store', null],
  ['Costco', null, 'apple-pay', 'in_store', null],
  ['Costco abroad', null, 'paypal', 'online', 0],
] as const)(
  '%s with channel %s and payment %s retains the expected checkout context',
  (query, channel, payment, expectedChannel, earned) => {
    const paypal = 'paypal-cashback-mastercard'
    const wallet = WalletSchema.parse({ cards: [{ id: paypal }] })
    const input = bill(query, { amount: 80, channel, payment })
    const personal = recommend(catalog, wallet, input.purchase, input.merchant)
    const owners = whoPays(catalog, input, wallet, [active], today)
    const every = whoPaysEvery(catalog, input, { local: wallet })
    expect(personal.merchant.channel).toBe(expectedChannel)
    expect(owners.rows[0].recommendation?.merchant.channel).toBe(
      expectedChannel,
    )
    expect(every.merchant.channel).toBe(expectedChannel)
    expect(personal.ranked[0]?.earned ?? null).toBe(earned)
    expect(owners.rows[0].recommendation?.ranked[0]?.earned ?? null).toBe(
      earned,
    )
    expect(every.ranked.find((r) => r.cardId === paypal)?.earned ?? null).toBe(
      earned,
    )
  },
)

test.each([
  ['Costco in store abroad', null, 'paypal', 'in_store', null],
  ['Costco abroad in store', null, 'paypal', 'in_store', null],
  ['Costco in app abroad', null, 'paypal', 'online', 0],
  ['Costco abroad in app', null, 'paypal', 'online', 0],
  ['Costco in store abroad', 'online', 'paypal', 'online', 0],
  ['Costco in app abroad', 'in_store', 'paypal', 'in_store', null],
  ['Costco in app abroad', null, 'apple-pay', 'online', -1.2],
] as const)(
  '%s keeps the channel and foreign fees with explicit channel %s and payment %s',
  (query, channel, payment, expectedChannel, earned) => {
    const paypal = 'paypal-cashback-mastercard'
    const wallet = WalletSchema.parse({ cards: [{ id: paypal }] })
    const input = bill(query, { amount: 80, channel, payment })
    const personal = recommend(catalog, wallet, input.purchase, input.merchant)
    const owners = whoPays(catalog, input, wallet, [active], today)
    const every = whoPaysEvery(catalog, input, { local: wallet })
    for (const result of [personal, owners.rows[0].recommendation, every]) {
      expect(result?.merchant).toMatchObject({
        channel: expectedChannel,
        place: { words: 'abroad', abroad: true },
      })
      expect(result?.merchant.channelWords).toMatch(/^in (?:app|store)$/)
      expect(
        result?.ranked.find((r) => r.cardId === paypal)?.earned ?? null,
      ).toBe(earned)
      expect(result?.assumptions).not.toContain(
        'Assumes an online purchase, since PayPal checkout is online.',
      )
    }
  },
)

test('a catalog name ending in channel words stays the named merchant abroad', () => {
  const custom = structuredClone(catalog)
  const costco = custom.merchants.overrides.find((m) => m.id === 'costco')
  assert(costco)
  custom.merchants.overrides.unshift({
    ...costco,
    id: 'example-superstore',
    name: 'Example in Store',
    aliases: ['Example', 'Example in App'],
    domains: [],
  })
  const input = whoPaysBill(
    custom,
    {
      query: 'Example in Store abroad',
      payment: 'paypal',
      amount: 80,
    },
    today,
  )
  assert(input)
  expect(input.merchant).not.toHaveProperty('channelWords')
  const every = whoPaysEvery(custom, input, {})
  expect(every.merchant).toMatchObject({
    merchantId: 'example-superstore',
    channel: 'online',
    place: { words: 'abroad', abroad: true },
  })
  const alias = whoPaysBill(custom, { query: 'Example in App abroad' }, today)
  expect(alias?.merchant).toMatchObject({
    merchantId: 'example-superstore',
    channel: 'in_store',
  })
  expect(alias?.merchant).not.toHaveProperty('channelWords')
})

test('Every card uses only local memberships and stays separate from Friend', () => {
  const input = bill('Dining')
  const plain = whoPaysEvery(catalog, input, {})
  const member = { local: ['citi-costco-anywhere-visa'] }
  const mine = whoPaysEvery(catalog, input, member)
  expect(mine.ranked.map((r) => r.cardId)).toContain(member.local[0])
  expect(plain.ranked.map((r) => r.cardId)).not.toContain(member.local[0])
  const result = whoPaysAnswer(catalog, input, { other: member.local })
  expect(result.every).toEqual(plain)
  expect(result.view?.rows.map((r) => r.owner)).toEqual(['Friend'])
  expect(result.view?.headline).toBe('No comparison yet')
  const onlyMe = whoPaysAnswer(catalog, input, member)
  expect(onlyMe.every).toBeNull()
  expect(onlyMe.view?.rows.map((r) => r.owner)).toEqual(['You'])
  expect(onlyMe.view?.headline).toBe('No comparison yet')
})

test('temporary products are independent of saved settings even for identical cards', () => {
  const input = bill('Amazon 80')
  const id = 'chase-prime-visa'
  const local = WalletSchema.parse({
    cards: [{ id, checkout_label: 'PRIVATE' }],
    memberships: ['amazon-prime'],
  })
  const saved = whoPaysAnswer(catalog, input, { local, other: [id] })
  expect(saved.view?.rows.map((r) => r.figure)).toEqual(['$4.00', '$2.40'])
  expect(JSON.stringify(saved)).not.toContain('PRIVATE')
  const temporary = whoPaysAnswer(catalog, input, { local: [id], other: [id] })
  expect(temporary.view?.rows.map((r) => r.figure)).toEqual(['$2.40', '$2.40'])
  expect(temporary.view?.headline).toBe('Either of you')
})

test('an invalid wallet falls back to Every card without settings and offers repair', () => {
  const input = bill('Amazon 80')
  const local = WalletSchema.parse({
    cards: [{ id: active }, { id: 'unknown-card' }],
    memberships: ['amazon-prime'],
  })
  const result = whoPaysAnswer(catalog, input, { local, other: [savor] })
  expect(result.repairWallet).toBe(true)
  expect(result.every).toEqual(whoPaysEvery(catalog, input, {}))
  expect(result.view?.rows.map((r) => r.owner)).toEqual(['Friend'])
  expect(result.view?.difference).toBeNull()
  const badPick = whoPaysAnswer(catalog, input, { local: [active, active] })
  expect(badPick).toMatchObject({ local: 'invalid', repairWallet: false })
  expect(badPick.every).toEqual(result.every)
})

test('accept or reject the entire incoming list at the link boundary', () => {
  const input = bill('Dining 80')
  const local = [active]
  const encoded = encodeWhoPays(catalog, [savor])
  assert(encoded.ok)
  const shared = whoPaysAnswer(catalog, input, {
    local,
    shared: decodeWhoPays(catalog, encoded.fragment),
  })
  expect(shared.view?.headline).toBe('Friend pays')
  const bad = whoPaysAnswer(catalog, input, {
    local,
    shared: decodeWhoPays(
      catalog,
      encoded.fragment + '.' + encoded.fragment.slice(4),
    ),
  })
  expect(bad).toMatchObject({ linkError: 'duplicate', other: 'invalid' })
  expect(bad.view?.rows.map((r) => r.owner)).toEqual(['You'])
  expect(bad.view?.difference).toBeNull()
})
