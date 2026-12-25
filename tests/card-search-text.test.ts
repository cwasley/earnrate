import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { cardDetails } from '../src/engine/card-details.ts'
import { cardInfo } from '../src/engine/setup.ts'
import { formatCardInfo } from '../src/format/cards.ts'
import { formatBooking, formatWalletSummary } from '../src/format/wallet.ts'
import { walletSummary } from '../src/engine/wallet-summary.ts'
import { capNamed } from '../src/engine/text.ts'
import { WalletSchema } from '../src/schema/wallet.ts'

const catalog = await loadCatalog()
const TODAY = '2026-11-09'

const search = (id: string, from = catalog) => {
  const card = from.cards.find((c) => c.id === id)
  if (!card) throw new Error(id)
  const [details] = cardDetails(from, [id], null, TODAY) ?? []
  return formatCardInfo(from, cardInfo(from, card, null, TODAY), details)
}

test('a card with no annual fee on file says so', () => {
  expect(search('citi-custom-cash')).toMatch(
    /^Citi Custom Cash Card \(citi-custom-cash\): Mastercard, no annual fee\n/,
  )
  const unknown = {
    ...catalog,
    cards: catalog.cards.map((c) =>
      c.id === 'citi-custom-cash' ? { ...c, annual_fee: undefined } : c,
    ),
  }
  expect(search('citi-custom-cash', unknown)).toMatch(
    /^Citi Custom Cash Card \(citi-custom-cash\): Mastercard, annual fee not on file\n/,
  )
})

test('a category the issuer applies itself is described as such', () => {
  expect(search('citi-custom-cash')).toMatch(
    /\n {4}top category: Citi pays it on the one you spend the most on, and the wallet can save the one you expect\. Options: restaurants; gas stations; supermarkets, convenience stores and bakeries; [^\n]*\n[^]*\n {4}ids: top-category options restaurants, gas-stations,/,
  )
})

test("search shows a card's recent issuer changes and earnrate's corrections", () => {
  const text = search('chase-prime-visa')
  expect(text).toMatch(
    /recent change: Nov 7, 2026, Chase changed it: Prime Visa's welcome offer: \$150 → \$200/,
  )
  expect(text).toMatch(
    /recent change: Nov 2, 2026, earnrate corrected its own data \(Chase didn't change anything\): 5% at Whole Foods applies in the U\.S\. only/,
  )
})

test('one correction to several rules is said once', () => {
  const [details] =
    cardDetails(catalog, ['usbank-smartly'], null, '2026-12-08') ?? []
  expect(
    details?.changes.filter((c) => c.includes('Education and tax earn')),
  ).toHaveLength(1)
})

const earning = (id: string) =>
  /\n {4}earns: ([^\n]*)\n/
    .exec(search(id))?.[1]
    ?.split('; ')
    .map(
      (l) =>
        `${/^\S+/.exec(l)?.[0] ?? ''}${/ with [^(]*?(?= \(|$)/.exec(l)?.[0] ?? ''}`,
    )

test("a rate that needs a membership sits right above the card's own rate it improves", () => {
  expect(earning('bank-of-america-customized-cash-rewards')).toEqual([
    '5.25% with BofA Rewards Premier',
    '3%',
    '3.5% with BofA Rewards Premier',
    '2%',
    '1.75% with BofA Rewards Premier',
    '1%',
  ])
  expect(earning('chase-prime-visa')).toEqual([
    '5% with Amazon Prime',
    '3%',
    '2%',
    '1%',
  ])
  expect(earning('bank-of-america-atmos-rewards-ascent')).toEqual([
    '3.3x with Bank of America checking or savings',
    '3x',
    '2.2x with Bank of America checking or savings',
    '2x',
    '1.1x with Bank of America checking or savings',
    '1x',
  ])
  expect(earning('usbank-smartly')).toEqual([
    '6%',
    '4% with U.S. Bank Smartly Earning Bonus, 100% tier',
    '2%',
  ])
})

describe('a rate a saved membership gives', () => {
  const saved = WalletSchema.parse({
    memberships: ['bofa-rewards-preferred-plus', 'amazon-prime'],
    cards: [
      {
        id: 'bank-of-america-customized-cash-rewards',
        chosen: { period: '2026-11', picks: { 'three-percent': ['dining'] } },
      },
      { id: 'chase-prime-visa' },
    ],
  })
  const searched = (id: string) => {
    const card = catalog.cards.find((c) => c.id === id)
    if (!card) throw new Error(id)
    const [details] = cardDetails(catalog, [id], saved, TODAY) ?? []
    return formatCardInfo(
      catalog,
      cardInfo(catalog, card, saved, TODAY),
      details,
      { memberships: saved.memberships, today: TODAY },
    )
  }

  test('names the membership beside each rate in a search', () => {
    const text = searched('bank-of-america-customized-cash-rewards')
    expect(/\n {4}earns: ([^\n]*)\n/.exec(text)?.[1]).toBe(
      '3.75% cash back on the category you pick with your BofA Rewards Preferred Plus tier (first $2,500 a quarter, combined); 2.5% cash back at supermarkets, warehouse clubs and bakeries with your BofA Rewards Preferred Plus tier (first $2,500 a quarter, combined); 1.25% cash back on everything else with your BofA Rewards Preferred Plus tier',
    )
    expect(searched('chase-prime-visa')).toMatch(
      /earns: 5% cash back at Amazon, [^;]+ with your Amazon Prime; 2% /,
    )
  })

  test("the pick line gives the tier's rate, not the card's own", () => {
    expect(searched('bank-of-america-customized-cash-rewards')).toMatch(
      /\n {4}3\.75% with your BofA Rewards Preferred Plus tier: pick 1 of gas stations and EV charging; /,
    )
    expect(search('bank-of-america-customized-cash-rewards')).toMatch(
      /\n {4}3%: pick 1 of gas stations and EV charging; /,
    )
  })

  test('the wallet list says it on the rates and the picks', () => {
    const text = formatWalletSummary(walletSummary(catalog, saved, TODAY))
    expect(text).toContain(
      '  Earns: 3.75% cash back on the category you pick with your BofA Rewards Preferred Plus tier (first $2,500 a quarter, combined);',
    )
    expect(text).toContain(
      '  Picks: 3.75% with your BofA Rewards Preferred Plus tier: restaurants.',
    )
    expect(text).toMatch(/with your Amazon Prime; 2% cash back at gas/)
  })
})

test('a cap named by a phrase reads after "its cap on"', () => {
  const booking = {
    cardId: 'citi-custom-cash',
    capKey: 'top-category',
    ruleId: 'top-category-restaurants',
    period: '2026-11',
    periodKind: 'month' as const,
    capAmount: 500,
    before: 0,
    after: 40,
  }
  expect(
    formatBooking(
      40,
      'Citi Custom Cash',
      booking,
      null,
      [],
      [],
      'the category you spend the most in each month',
    ),
  ).toMatch(
    /^Recorded \$40 on Citi Custom Cash toward its cap on the category you spend the most in each month: \$0 → \$40 of \$500 for November 2026, \$460 left\./,
  )
  expect(
    formatBooking(
      40,
      'Amex Blue Cash Preferred',
      booking,
      null,
      [],
      [],
      'supermarkets',
    ),
  ).toMatch(/toward its supermarkets cap:/)
})

test("the wallet's activation line names the issuer", () => {
  const wallet = WalletSchema.parse({ cards: [{ id: 'chase-freedom-flex' }] })
  const text = formatWalletSummary(walletSummary(catalog, wallet, TODAY))
  expect(text).toMatch(
    /\n {2}Not activated yet: [^\n]+\. Activating once with Chase covers each group\.\n/,
  )
  expect(text).not.toContain('the issuer')
})

test('picks the issuer applies itself read as expected, by month name', () => {
  const wallet = WalletSchema.parse({
    cards: [
      {
        id: 'citi-custom-cash',
        chosen: {
          period: '2026-11',
          picks: { 'top-category': ['restaurants'] },
        },
      },
    ],
  })
  expect(formatWalletSummary(walletSummary(catalog, wallet, TODAY))).toMatch(
    /Expected for November 2026, through Nov 30, 2026: top category: restaurants\. Citi applies the bonus where the most is spent; set the expected category again after that\./,
  )
})

test('search shows the published welcome offer with its fine print', () => {
  expect(search('td-bank-nordstrom-visa')).toMatch(
    /welcome offer \(published\): \$40 with no minimum spend\. A \$40 Nordstrom Note for applying/,
  )
})

test('a zero-minimum offer that needs a purchase says no minimum spend, not no spending', () => {
  const text = search('capital-one-rei-co-op-mastercard')
  expect(text).toMatch(/with no minimum spend/)
  expect(text).not.toMatch(/spending required/)
})

test('rules matched only by store codes are named, not read out as codes', () => {
  const text = search('td-bank-nordstrom-visa')
  expect(text).not.toMatch(/MCC/)
  expect(text).toMatch(
    /at .*caterers, meat markets, candy and nut stores, dairy stores, bakeries and liquor stores/,
  )
})

test('whether the fee is worth it is weighed against a no-fee 2% card, never a named one', () => {
  for (const id of ['bilt-obsidian', 'amex-blue-cash-preferred'])
    expect(search(id)).toMatch(
      /is the fee worth it\? At typical spending the .+ covers (?:its|none of its|\$\d+ of its) \$\d+ fee next to a no-fee 2% card, /,
    )
}, 20_000)

test("the person's own value for the card's points is in what it counts", () => {
  const card = catalog.cards.find((c) => c.id === 'amex-gold')
  if (!card) throw new Error('no Amex Gold')
  const wallet = WalletSchema.parse({ valuations: { MR: 1.7 }, cards: [] })
  const [details] = cardDetails(catalog, [card.id], wallet, TODAY) ?? []
  const text = formatCardInfo(
    catalog,
    cardInfo(catalog, card, null, TODAY),
    details,
  )
  expect(text).toContain(
    'Amex Membership Rewards at 1.7¢ each, your saved value.',
  )
  expect(search(card.id)).toContain("at 1¢ each, earnrate's default.")
}, 20_000)

test("a card's note on how its rates count comes with them", () => {
  expect(search('td-bank-nordstrom-visa')).toMatch(
    /about these rates: At Nordstrom, these rates are what the card adds on top of the 1 point per dollar every Nordy Club member earns paying any way/,
  )
  expect(search('amex-gold')).not.toMatch(/about these rates/)
})

test('a cap past its limit says so, and cap names read in a sentence', () => {
  const booking = {
    cardId: 'usbank-cash-plus',
    capKey: 'five-percent',
    ruleId: 'five-percent',
    period: '2026-Q4',
    periodKind: 'quarter' as const,
    capAmount: 2000,
    before: 1950,
    after: 2050,
  }
  expect(
    formatBooking(
      100,
      'Cash+',
      booking,
      null,
      [],
      [],
      'the 2 categories you pick each quarter',
    ),
  ).toMatch(
    /^Recorded \$100 on Cash\+ toward its cap on the 2 categories you pick each quarter: \$1,950 → \$2,000 of \$2,000 for Q4 2026, \$0 left; the \$50 past the cap earns the card's rate after it\./,
  )
  expect(capNamed("Cash+'s", 'the 2 categories you pick each quarter')).toBe(
    "Cash+'s cap on the 2 categories you pick each quarter",
  )
  expect(capNamed("Blue Cash Preferred's", 'supermarkets')).toBe(
    "Blue Cash Preferred's supermarkets cap",
  )
  const platinum = walletSummary(
    catalog,
    WalletSchema.parse({ cards: [{ id: 'amex-platinum' }] }),
    TODAY,
  ).cards[0]
  expect(platinum?.caps.map((c) => c.label)).toContain(
    'flights booked directly or through Amex Travel',
  )
})

test('"cash+" finds only the card with a + in its name', async () => {
  const { searchCards } = await import('../src/engine/setup.ts')
  expect(
    searchCards(catalog, 'cash+', null, TODAY).cards.map((c) => c.id),
  ).toEqual(['usbank-cash-plus'])
  expect(
    searchCards(catalog, 'cash plus', null, TODAY).cards.length,
  ).toBeGreaterThan(1)
})

test("a members-only card's rates share one line on the cheat sheet", async () => {
  const { catalogCheatSheet, EVERYDAY_PURCHASES } =
    await import('../src/engine/cheat-sheet.ts')
  const { ALL_PERSONAL_CARDS } = await import('../src/engine/explore.ts')
  // Without Credit One Wander, whose 5% on gas, dining and travel would
  // leave Costco Anywhere no line to share.
  const sheet = catalogCheatSheet(
    {
      ...catalog,
      cards: catalog.cards.filter((c) => c.id !== 'credit-one-wander-amex'),
    },
    TODAY,
    {
      filters: { ...ALL_PERSONAL_CARDS, kind: 'cash' },
      memberships: [],
      valuations: {},
    },
    [
      ...EVERYDAY_PURCHASES.filter(
        (i) => !('category' in i && i.travel !== undefined),
      ),
      { label: 'Travel', category: 'travel' },
    ],
  )
  const costco = sheet.membersOnly.filter((l) => l.includes('Costco Anywhere'))
  expect(costco).toHaveLength(1)
  expect(costco[0]).toMatch(
    /Costco Anywhere Visa Card by Citi earns 3% for travel\./,
  )
})

test('a credit the user says they use gets its use-by reminder', async () => {
  const { checklist } = await import('../src/engine/checklist.ts')
  const items = (enrolled: string[]) =>
    checklist(
      catalog,
      WalletSchema.parse({ cards: [{ id: 'amex-gold', enrolled }] }),
      TODAY,
    ).filter((i) => i.kind === 'credit')
  expect(items([]).map((i) => i.ref)).not.toContain('uber-cash')
  expect(items(['uber-cash']).map((i) => i.ref)).toContain('uber-cash')
})

test('search names each pick in words, with the ids on their own line', () => {
  const text = search('usbank-cash-plus')
  expect(text).toContain('gyms and fitness; home utilities; movie theaters')
  expect(text).toContain('sporting goods stores; TV, internet & streaming\n')
  expect(text).toMatch(
    /\n {4}ids: five-percent options cell-phone, [^\n]*gyms-fitness, [^\n]*tv-internet-streaming; two-percent options /,
  )
  expect(search('bank-of-america-customized-cash-rewards')).toMatch(
    /3%: pick 1 of gas stations and EV charging; online shopping; restaurants;[^\n]* \(default gas stations and EV charging\)\n[^]*ids: three-percent options gas-ev-charging, online-shopping, dining,/,
  )
})
