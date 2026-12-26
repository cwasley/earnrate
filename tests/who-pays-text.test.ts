import { expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { supportingQuote } from '../src/engine/quotes.ts'
import type { Purchase } from '../src/engine/types.ts'
import { whoPays } from '../src/engine/who-pays.ts'
import {
  otherName,
  personName,
  whoPaysView,
  whoseCards,
} from '../src/engine/who-pays-text.ts'
import { resolvePlace } from '../src/merchants/resolve.ts'
import { WalletSchema, type Wallet } from '../src/schema/wallet.ts'

const catalog = await loadCatalog()
const today = '2026-12-08'
const savor = 'capital-one-savor'
const active = 'wells-fargo-active-cash'
const blue = 'amex-blue-cash-preferred'
const preferred = 'chase-sapphire-preferred'

function compare(
  merchant: string,
  local: Wallet | string[],
  other: string[] = [active],
  options: Partial<Purchase> = {},
  role: 'guest' | 'saved' = 'guest',
  travelSites = false,
) {
  const purchase = {
    merchant,
    date: today,
    amount: 80,
    country: 'US',
    channel: null,
    ...options,
  }
  const bill = {
    purchase,
    merchant: resolvePlace(catalog, merchant, purchase.channel),
    travelSites,
  }
  const result = whoPays(catalog, bill, local, other, today)
  const before = structuredClone({ bill, result })
  const view = whoPaysView(catalog, bill, result, role)
  expect({ bill, result }).toEqual(before)
  expect(view.disclosure).toMatchObject({
    title: 'How this is worked out',
    expanded: false,
  })
  for (const row of view.rows) {
    for (const part of [row.owner, row.product, row.rule, row.figure])
      expect(row.spoken).toContain(part)
  }
  for (const part of [
    view.headline,
    view.difference,
    ...view.rows.map((r) => r.spoken),
    ...view.conditions,
    ...view.protections,
  ])
    if (part) expect(view.spoken).toContain(part)
  for (const line of [
    ...view.conditions,
    ...view.protections,
    ...view.rows.flatMap((r) => r.notes),
  ])
    expect(line).not.toContain(' — ')
  if (result.outcome === 'undecided') {
    expect(view.headline).not.toMatch(/\bpay[s]?\b|Either of you/)
    expect(view.difference).toBeNull()
  }
  expect(JSON.stringify(view)).not.toMatch(
    /−|-(?:\$|\d+(?:\.\d+)?%)|base_rate|us-supermarkets|q4-2026-dining|PRIVATE|Invalid Date|undefined|NaN/,
  )
  for (const row of result.rows)
    if (row.pick) expect(JSON.stringify(view)).not.toContain(row.pick.cardId)
  return { bill, result, view }
}

test.each(['guest', 'saved'] as const)(
  'the %s comparison gives both sides of dinner',
  (role) => {
    const owner = role === 'guest' ? 'Friend' : 'Partner'
    const { view } = compare('Dining', [active], [savor], {}, role)
    expect(view.headline).toBe(owner + ' pays')
    expect(view.rows).toMatchObject([
      {
        owner: 'You',
        product: 'Wells Fargo Active Cash',
        rule: 'Base rate',
        figure: '$1.60',
      },
      {
        owner,
        product: 'Capital One Savor',
        rule: 'Restaurants and bakeries',
        figure: '$2.40',
      },
    ])
    expect(view.difference).toBe('$0.80 more in rewards')
    expect(view.conditions).toEqual([])
    const rates = compare(
      'Dining',
      [savor],
      [active],
      { amount: null },
      role,
    ).view
    expect(rates.headline).toBe('You pay')
    expect(rates.rows.map((r) => r.figure)).toEqual(['3%', '2%'])
    expect(rates.difference).toBeNull()
  },
)

test('identical products keep separate owners and rates beyond two decimals', () => {
  const wallet = WalletSchema.parse({
    cards: [{ id: active }],
    valuations: { cash: 1.0005 },
  })
  const { view } = compare('Dining', wallet, [active], { amount: null })
  expect(view.rows.map((r) => [r.owner, r.figure])).toEqual([
    ['You', '2.001%'],
    ['Friend', '2%'],
  ])
  expect(view.headline).toBe('You pay')
  for (const tie of [
    compare('Dining', [active]),
    compare('Dining', [savor], [active], { amount: 0.01 }),
  ]) {
    expect(tie.view.headline).toBe('Either of you')
    expect(tie.view.difference).toBeNull()
  }
})

test('one side, empty lists, invalid cards and an invalid bill cannot produce a verdict', () => {
  for (const local of [[], ['missing-product'], ['amazon-store-card']]) {
    const { view } = compare('Dining', local)
    expect(view.rows.map((r) => r.owner)).toEqual(['Friend'])
    expect(view.spoken).not.toMatch(/refused|not accepted|doesn't take/i)
  }
  expect(compare('Dining', [], []).view.rows).toEqual([])
  expect(
    compare('Dining', [active], [savor], { date: 'bad' }).view.rows,
  ).toEqual([])
  const { view } = compare('Costco in store', [blue])
  expect(view.spoken).toContain('Costco takes only Visa in-store.')
  expect(view.disclosure.lines.join(' ')).toContain('Blue Cash Preferred')
  const brand = compare('Dining', ['capital-one-rei-co-op-mastercard']).view
  expect(brand.rows).toHaveLength(1)
  expect(brand.spoken).toContain('REI only')
})

test('note-only and guessed answers keep the right kind of confidence', () => {
  const { result, view } = compare('rent', [active])
  expect(view.rows).toEqual([])
  expect(view.conditions).toEqual([result.rows[0].recommendation?.categoryNote])
  expect(view.disclosure.confidence).toBe(
    'High confidence in the category match.',
  )
  const guess = compare('Unlisted cafe xyz', [savor]).view
  expect(guess.spoken).toMatch(/kind of place|category/i)
  expect(guess.disclosure.confidence).toBe(
    'Low confidence in the recommendation.',
  )
  expect(guess.spoken).not.toMatch(/confidence/i)
})

test('cap room is assumed, and a cap or a different card at the floor that could reverse it is noted', () => {
  const { view } = compare('Kroger', [active], [blue])
  expect(view.headline).toBe('Friend pays')
  expect(view.rows[1]?.figure).toBe('$4.80')
  expect(view.rows[1]?.notes).toEqual([
    'Assumes room under Amex Blue Cash Preferred’s $6,000 calendar-year cap. Once it’s used up, Amex Blue Cash Preferred earns $0.80. This could change who pays.',
  ])
  expect(view.spoken).toContain('$0.80')
  expect(view.spoken).toContain('Friend')
  expect(view.disclosure.lines.join(' ')).toContain('$6,000')
  expect(view.disclosure.confidence).toMatch(/^Medium/)
  const alt = compare('Kroger', [
    blue,
    'amex-blue-cash-everyday',
    'capital-one-quicksilver',
  ]).view
  expect(alt.spoken).toMatch(/Quicksilver.*\$1\.20/)
  expect(alt.spoken).toContain('Blue Cash Everyday')
  const points = compare('Kroger', [blue, 'amex-gold']).view
  expect(points.headline).toBe('You pay')
  expect(points.spoken).toMatch(/Amex Gold earns \$0\.80/)
  expect(points.spoken).not.toMatch(/point value|up to/i)
  const after = compare('Kroger', [blue, 'citi-custom-cash']).view
  expect(after.spoken).toMatch(/Custom Cash.*categor/i)
  expect(after.spoken).not.toContain('$0.80')
})

test('unknown activation and choice show the ordinary rate and visible risk', () => {
  const activation = compare('Dining', [active], ['chase-freedom-flex'], {
    amount: null,
  }).view
  expect(activation.rows[1]?.figure).toBe('3%')
  expect(activation.spoken).toMatch(/activat.*Dec 14, 2026/i)
  const choice = compare('Dining', [
    'bank-of-america-customized-cash-rewards',
  ]).view
  expect(choice.spoken).toMatch(/categor.*restaurant|dining/i)
  expect(choice.spoken).toMatch(/first year/i)
})

test('personal exceptions offer Your cards without leaking spending, balances or custom names', () => {
  const local = WalletSchema.parse({
    cards: [
      {
        id: active,
        checkout_label: 'PRIVATE',
        bonus: { opened: '2026-10-01', spent: 423 },
      },
    ],
  })
  const { view } = compare('Dining', local, [savor])
  expect(view.yourCards).toBe('Your cards')
  expect(view.spoken).toContain('Your cards')
  expect(JSON.stringify(view)).not.toMatch(/423|\$77|Oct 1/)
  const credit = WalletSchema.parse({
    valuations: { MR: 1 },
    cards: [
      {
        id: 'amex-platinum',
        enrolled: ['lululemon'],
        credit_usage: { lululemon: { period: '2026-Q4', used: 52.49 } },
      },
    ],
  })
  const ready = compare('Lululemon', credit).view
  expect(ready.spoken).toContain('Your cards')
  expect(JSON.stringify(ready)).not.toMatch(/52\.49|22\.51/)
  const partial = WalletSchema.parse({
    cards: [
      {
        id: blue,
        cap_usage: { 'us-supermarkets': { period: '2026', spent: 5960 } },
      },
    ],
  })
  expect(JSON.stringify(compare('Kroger', partial).view)).not.toMatch(
    /5,960|\$40\b/,
  )
})

test('protection stays separate and tax notes keep the processor terms without checkout labels', () => {
  const wallet = WalletSchema.parse({
    cards: [{ id: active, checkout_label: 'PRIVATE' }],
  })
  const phone = compare('Verizon', wallet, ['citi-double-cash']).view
  expect(phone.headline).toBe('Either of you')
  expect(phone.protections.join(' ')).toContain('cell phone protection')
  const { view, result } = compare(
    'taxes',
    wallet,
    ['capital-one-spark-cash-plus'],
    { amount: 1000 },
  )
  expect(view.rows.map((r) => r.figure)).toEqual(
    result.taxNet?.map((t) => t?.headline),
  )
  expect(view.spoken).toContain(result.taxNet?.[1]?.note)
  expect(view.spoken).toContain('Wells Fargo Active Cash')
})

test("a state's tax gives each card's rate and no fee figure", () => {
  const taxes = (typed: string) =>
    compare(typed, [active], ['capital-one-spark-cash-plus'], { amount: 1000 })
  expect(taxes('taxes').view.headline).toBe('Depends on IRS fees')
  const { view, result } = taxes('state income tax')
  expect(view.headline).toBe('Depends on the card fee')
  expect(result.taxNet).toBeNull()
  expect(view.rows.map((r) => r.figure)).toEqual(
    taxes('dmv').view.rows.map((r) => r.figure),
  )
  expect(view.rows.map((r) => r.notes)).toEqual(
    taxes('dmv').view.rows.map((r) => r.notes),
  )
  expect(JSON.stringify(view)).not.toMatch(/IRS|1\.75|Nets/)
})

test('foreign costs, payment methods and booking restrictions survive speech', () => {
  for (const amount of [80, null]) {
    const { view } = compare('Chipotle', [active], [savor], {
      amount,
      country: 'FR',
    })
    expect(view.rows[0]?.figure).toBe(amount ? 'Costs $0.80' : 'Costs 1%')
    expect(view.spoken).toContain('3% foreign transaction fee')
    expect(view.difference).toBe(amount ? '$3.20 more after fees' : null)
  }
  const apple = WalletSchema.parse({
    cards: [{ id: 'apple-card', checkout_label: 'PRIVATE' }],
  })
  expect(compare('Dining', apple).view.spoken).toContain('Apple Pay')
  expect(
    compare('Etsy.com', ['paypal-cashback-mastercard'], [active], {
      payment: 'paypal',
    }).view.spoken,
  ).toContain('PayPal')
  const sites = compare(
    'hotels',
    [preferred],
    ['capital-one-venture-x'],
    {},
    'saved',
    true,
  ).view
  expect(sites.spoken).toMatch(/prepaid hotels booked through Chase Travel/i)
  expect(sites.spoken).toContain('Capital One Travel')
  expect(
    compare('Hilton', [preferred], [active], {}, 'guest', true).view.spoken,
  ).toMatch(/direct.*Chase Travel/i)
})

test('disclosure uses the matched and base quotes, merchant context and original date', () => {
  const { view, bill, result } = compare('Chipotle', [savor], [active], {
    date: '2026-12-01',
  })
  const text = view.disclosure.lines.join(' ')
  expect(text).toMatch(/Dec 1, 2026/)
  expect(text).toContain('Chipotle')
  expect(text).toMatch(/merchant/i)
  for (const row of result.rows) {
    const card = catalog.cards.find((c) => c.id === row.pick?.cardId)
    if (!card) throw new Error('Expected the recommended card in the catalog')
    const source = supportingQuote(
      catalog,
      card,
      row.pick?.matchedRule ?? 'base_rate',
      bill.merchant,
    )
    expect(source).toBeTruthy()
    expect(text).toContain(source?.quote)
    expect(view.spoken).not.toContain(source?.quote)
  }
  const noEvidence = {
    ...catalog,
    cards: catalog.cards.map((c) => ({ ...c, evidence: [] })),
  }
  const without = whoPaysView(noEvidence, bill, result, 'guest')
  expect(without.disclosure.lines.join(' ')).not.toContain('“')
  const points = compare('hotels', [preferred]).view
  expect(points.disclosure.lines.join(' ')).toMatch(
    /1¢.*Chase Ultimate Rewards/,
  )
})

test('a checkout label that also appears in the fee wording cannot corrupt the terms', () => {
  const label = WalletSchema.parse({
    cards: [{ id: active, checkout_label: 'a' }],
  })
  const actual = compare('taxes', label).view
  const expected = compare('taxes', [active]).view
  expect(actual.spoken).toBe(expected.spoken)
})

test('a fee-avoiding pick abroad still names the only place its rewards can be used', () => {
  const { view } = compare(
    'Dining',
    ['capital-one-rei-co-op-mastercard', active],
    [savor],
    { country: 'FR' },
  )
  expect(view.rows[0]?.figure).toBe('1.5% · REI only')
  expect(view.spoken).toMatch(/spendable only at REI/i)
})

test('private labels cannot replace the other owner’s settings or the merchant assumption', () => {
  const wallet = WalletSchema.parse({
    cards: [{ id: active, checkout_label: 'a' }],
  })
  const { view } = compare('Chipotle', wallet, [])
  expect(view.disclosure.lines.join(' ')).toContain('Chipotle')
})

test.each([
  ['usbank-smartly', 'usbank-smartly-100'],
  ['bank-of-america-unlimited-cash-rewards', 'bofa-rewards-premier'],
])(
  '%s keeps saved account tiers and qualifying balances out of the explanation',
  (id, membership) => {
    const wallet = WalletSchema.parse({
      cards: [{ id }],
      memberships: [membership],
    })
    const { view } = compare('Dining', wallet, [id])
    expect(view.spoken).toMatch(/membership/i)
    expect(JSON.stringify(view)).not.toMatch(
      /tier|100,000|Premier|qualifying balance/i,
    )
  },
)

test('an introductory bonus and cap apply together without disclosing the account opening date', () => {
  const wallet = WalletSchema.parse({
    cards: [
      {
        id: 'discover-it-cash-back',
        opened: '2026-11-01',
        activated: ['q4-2026-restaurants'],
        cap_usage: {
          'five-percent-quarterly': { period: '2026-Q4', spent: 0 },
        },
      },
    ],
  })
  const { view } = compare('Dining', wallet)
  const text = view.disclosure.lines.join(' ')
  expect(text).toMatch(/introductory rate.*10%/)
  expect(text).not.toMatch(/Nov 1|Oct 31/)
})

test('rental protection includes limits even with a checkout label', () => {
  const wallet = WalletSchema.parse({
    cards: [{ id: preferred, checkout_label: 'PRIVATE' }],
  })
  expect(compare('Hertz', wallet).view.spoken).toContain('New York residents')
})

test("a rental's left-out countries are said before the waiver", () => {
  const [text] = compare('Hertz', [active], []).view.protections
  expect(text).toContain(
    'Not for rentals in Ireland, Northern Ireland, Israel or Jamaica. It pays after',
  )
})

test('tax net estimates say they assume cap room', () => {
  const { view, result } = compare(
    'taxes',
    ['amex-blue-business-cash'],
    [active],
    { amount: 1000 },
  )
  expect(view.rows[0]?.figure).toContain(result.taxNet?.[0]?.headline)
  expect(view.rows[0]?.figure).toContain('cap room')
  expect(view.rows[0]?.notes.join(' ')).toContain(result.taxNet?.[0]?.note)
})

test('a typed name is trimmed, capped and given a typographic apostrophe', () => {
  expect(personName('  Sam   Lee \n')).toBe('Sam Lee')
  expect(personName("O'Brien")).toBe('O’Brien')
  expect(personName('Maximiliana Alexandra Fitzgerald')).toBe(
    'Maximiliana Alexandr',
  )
  expect(personName('👩‍👩‍👧'.repeat(25))).toBe('👩‍👩‍👧'.repeat(20))
  for (const none of [null, undefined, '', '   ', 'you', 'You'])
    expect(personName(none)).toBeNull()
  expect([otherName('guest'), otherName('saved', ' ')]).toEqual([
    'Friend',
    'Partner',
  ])
  expect(otherName('saved', 'Sam')).toBe('Sam')
  expect(['Sam', 'James', 'Partner'].map(whoseCards)).toEqual([
    'Sam’s cards',
    'James’s cards',
    'Partner’s cards',
  ])
})

test('a named partner heads the answer, its rows and what VoiceOver reads', () => {
  const { bill, result } = compare('Dining', [active], [savor], {}, 'saved')
  const view = whoPaysView(catalog, bill, result, 'saved', 'Sam')
  expect(view.headline).toBe('Sam pays')
  expect(view.winner).toBe('Sam')
  expect(view.rows.map((r) => r.owner)).toEqual(['You', 'Sam'])
  expect(view.spoken).toContain('Sam. Capital One Savor.')
  expect(JSON.stringify(view)).not.toContain('Partner')
  const plain = whoPaysView(catalog, bill, result, 'saved')
  expect(plain.headline).toBe('Partner pays')
})

test('Amex Gold at a restaurant shows its dollar figure, with the cap as a note', () => {
  const { view } = compare('Chipotle', ['amex-gold'], [savor], {}, 'saved')
  expect(view.headline).toBe('You pay')
  expect(view.difference).toBe('$0.80 more in rewards')
  expect(view.rows.map((r) => r.figure)).toEqual(['$3.20', '$2.40'])
  expect(view.rows[0]?.notes).toEqual([
    'Assumes room under Amex Gold’s $50,000 calendar-year cap. Once it’s used up, Amex Gold earns $0.80. This could change who pays.',
  ])
  expect(JSON.stringify(view)).not.toMatch(/Depends|Up to/)
})

test('a point value that would change who pays is named under its card', () => {
  const wallet = WalletSchema.parse({
    valuations: { UR: { value: 1, range: [1, 2.004] } },
    cards: [{ id: preferred }],
  })
  const { view } = compare('Ulta', wallet, [active], { amount: 1000 }, 'saved')
  expect(view.headline).toBe('Partner pays')
  expect(view.rows[0]?.notes[0]).toBe(
    'At 2.004¢ for Chase Ultimate Rewards, you pay.',
  )
  const dinner = compare('Chipotle', ['amex-gold'], [savor]).view
  expect(dinner.spoken).not.toMatch(/point value|Membership Rewards/)
})

test('a point value that changes the payer only on both sides is one note for both', () => {
  const both = [preferred, 'chase-freedom-unlimited']
  const { view } = compare('Ulta', [preferred, active], both)
  expect(view.headline).toBe('You pay')
  expect(view.rows.map((r) => r.notes)).toEqual([[], []])
  const note = 'If you both value Chase Ultimate Rewards at 2.1¢, Friend pays.'
  expect(view.conditions).toEqual([note])
  expect(view.disclosure.lines.filter((l) => l.includes('2.1¢'))).toEqual([
    note,
  ])
  expect(view.spoken.split(note)).toHaveLength(2)
})

test('cards a store refuses leave the other side paying, said once', () => {
  const visa = 'citi-costco-anywhere-visa'
  const { view } = compare(
    'Costco',
    [visa, 'amex-gold'],
    [savor, 'chase-freedom-flex'],
    {},
    'saved',
  )
  expect(view.headline).toBe('You pay')
  expect(view.winner).toBe('You')
  expect(view.conditions).toEqual([
    'Costco takes only Visa in-store.',
    'Partner has no card Costco takes.',
  ])
  expect(view.rows[0]?.notes).toEqual(['Requires Costco membership.'])
  const mine = compare('Costco in store', [savor], [visa], {}, 'guest', false)
  expect(mine.view.headline).toBe('Friend pays')
  expect(mine.view.conditions).toContain('You have no card Costco takes.')
})

test('lines about one side read as plain sentences', () => {
  expect(compare('Dining', [], [savor]).view.conditions).toEqual([
    'Add your cards to compare.',
  ])
  expect(compare('Dining', [savor], []).view.conditions).toEqual([
    'Add Friend’s cards to compare.',
  ])
  const flex = compare('Dining', ['amex-gold', 'chase-freedom-flex'], [savor])
  expect(flex.view.rows[0]?.notes[0]).toBe(
    'Check whether the Freedom Flex bonus was activated by Dec 14, 2026.',
  )
  const phone = compare('Verizon', [active], ['citi-double-cash']).view
  expect(phone.protections[0]).toMatch(
    /^Your Wells Fargo Active Cash comes with cell phone protection/,
  )
})

test('a checkout that could change the payer heads the answer', () => {
  const { view } = compare('etsy.com', ['paypal-cashback-mastercard'])
  expect(view.headline).toBe('Depends on checkout')
})

test('a cap that changes the card or figure stays noted when the payer holds', () => {
  const { result, view } = compare('Kroger', [blue, savor])
  expect(result.capBounds[0]?.mayChangePayer).toBe(false)
  expect(view.headline).toBe('You pay')
  expect(view.rows[0]?.figure).toBe('$4.80')
  expect(view.rows[0]?.notes).toEqual([
    'Assumes room under Amex Blue Cash Preferred’s $6,000 calendar-year cap. Once it’s used up, Capital One Savor earns $2.40.',
  ])
})

test('Costco abroad ranks both networks and mentions unchecked acceptance once', () => {
  const { view } = compare('Costco', ['amex-gold'], ['citi-double-cash'], {
    country: 'JP',
  })
  expect(view.rows).toHaveLength(2)
  expect(view.conditions).toEqual(['Check which cards it takes.'])
})

test('when paying online could change who pays, the answer asks which it is', () => {
  const { result, view } = compare('Costco', [active], ['citi-double-cash'])
  expect(result).toMatchObject({ outcome: 'undecided', delta: null })
  expect(view.conditions).toContain(
    'Check whether the purchase is online or in store.',
  )
  const instore = compare('Costco in store', [active], ['citi-double-cash'])
  expect(instore.result.outcome).toBe('local')
  expect(instore.view.conditions).not.toContain(
    'Check whether the purchase is online or in store.',
  )
})

test('a side with no cards says so before what could change a comparison', () => {
  const paypal = 'paypal-cashback-mastercard'
  const etsy = compare('Etsy', [paypal], []).view
  expect(etsy.headline).toBe('No comparison yet')
  expect(etsy.conditions).toContain('Add Friend’s cards to compare.')
  const gold = WalletSchema.parse({
    cards: [
      {
        id: 'amex-gold',
        cap_usage: { restaurants: { period: '2026', spent: 49990 } },
      },
    ],
  })
  const dinner = compare('Chipotle', gold, [], { amount: null }).view
  expect(dinner.headline).toBe('No comparison yet')
})

test("a rental abroad that a card's guide may leave out says to check the guide, for either person", () => {
  const { view } = compare('Hertz', [active], [active], { country: 'GB' })
  expect(view.protections[0]).toBe(
    "Check the bank's guide before relying on your Wells Fargo Active Cash for rental car coverage there.",
  )
  expect(view.protections.join(' ')).not.toMatch(/declin|comes with/)
  expect(
    compare('Hertz', [active], [active], { country: 'IE' }).view.protections,
  ).toEqual([
    "Your Wells Fargo Active Cash doesn't cover rental cars there.",
    "Friend’s Wells Fargo Active Cash doesn't cover rental cars there.",
  ])
})

test('cards that earn nothing on a purchase are said in a whole sentence', () => {
  const { view } = compare(
    'draftkings',
    ['chase-freedom-unlimited', 'citi-double-cash'],
    ['chase-freedom-unlimited'],
  )
  expect(view.conditions).toEqual([
    'None of your cards earn on this.',
    'None of Friend’s cards earn on this.',
  ])
})

test('a side that earns nothing has no card, and the other side still pays', () => {
  const { result, view } = compare(
    'california dmv',
    ['robinhood-gold-card'],
    [active],
  )
  expect(result.outcome).toBe('undecided')
  expect(view.rows.map((r) => r.owner)).toEqual(['Friend'])
  expect(view.conditions).toContain('None of your cards earn on this.')
  const coffee = compare('starbucks', ['caltech-efcu-platinum-mastercard'])
  expect(coffee.result).toMatchObject({ outcome: 'other', delta: 1.6 })
  expect(coffee.view.headline).toBe('Friend pays')
  expect(coffee.view.rows).toHaveLength(1)
})

test('a foreign fee that takes back all a card earns still shows the card and its fee', () => {
  const unlimited = 'chase-freedom-unlimited'
  const { result, view } = compare(
    'restaurants',
    [unlimited],
    ['capital-one-quicksilver'],
    { country: 'FR' },
  )
  expect(result.outcome).toBe('other')
  expect(result.rows[0].pick?.cardId).toBe(unlimited)
  expect(view.rows).toHaveLength(2)
  expect(JSON.stringify(view)).toContain('3% foreign transaction fee')
  expect(JSON.stringify(view)).not.toContain('cards earn on this')
})

test("gift cards that neither side's cards earn on don't promise everyday rates", () => {
  const { view } = compare('gift cards', ['amex-gold'], ['amex-gold'])
  expect(view.conditions).toContain('None of your cards earn on this.')
  expect(JSON.stringify(view)).not.toContain('everyday rates')
  const { view: one } = compare('gift cards', ['amex-gold'])
  expect(JSON.stringify(one)).toContain('Only everyday rates are shown.')
})
