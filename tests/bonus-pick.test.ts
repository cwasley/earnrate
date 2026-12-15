import { expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { resolveMerchant, resolvePlace } from '../src/merchants/resolve.ts'
import { cheatSheet } from '../src/engine/cheat-sheet.ts'
import { compareOffers } from '../src/engine/offers.ts'
import { answerWording, recommend } from '../src/engine/recommend.ts'
import { formatRecommendation } from '../src/format/recommendation.ts'
import { walletYaml } from '../src/format/wallet-yaml.ts'
import { WalletSchema } from '../src/schema/wallet.ts'

const catalog = await loadCatalog()

const wallet = WalletSchema.parse({
  cards: [
    { id: 'citi-double-cash' },
    { id: 'sofi-unlimited-2' },
    {
      id: 'capital-one-savor',
      anniversary: '03-14',
      bonus: { opened: '2026-10-15', spent: 50, spend: 500, by: '2027-01-15' },
    },
  ],
})

test('a welcome-bonus pick is marked in the ranking, with no tie note', () => {
  const purchase = {
    merchant: 'Home Depot',
    amount: 50,
    channel: null,
    date: '2026-11-01',
    country: 'US',
  }
  const merchant = resolveMerchant(catalog, 'Home Depot', null)
  const rec = recommend(catalog, wallet, purchase, merchant)
  expect(rec.decision?.cardId).toBe('capital-one-savor')
  const text = formatRecommendation(rec, purchase, catalog)
  expect(text).toMatch(/Use .*Savor.* for its welcome bonus/)
  expect(text).toMatch(/3\. .*Savor.*← the pick, for its welcome bonus/)
  expect(text).not.toMatch(/wins the tie/)
})

test('an exported wallet quotes dates, periods and anniversaries', () => {
  const yaml = walletYaml(wallet)
  expect(yaml).toContain('anniversary: "03-14"')
  expect(yaml).toContain('opened: "2026-10-15"')
  expect(yaml).toContain('by: "2027-01-15"')
})

const onPace = WalletSchema.parse({
  cards: [
    { id: 'chase-sapphire-preferred' },
    { id: 'citi-double-cash' },
    {
      id: 'capital-one-savor',
      bonus: { opened: '2026-10-15', spent: 200, spend: 500, by: '2027-01-15' },
    },
  ],
})
const at = (merchant: string) =>
  recommend(
    catalog,
    onPace,
    { merchant, amount: 50, channel: null, date: '2026-11-01', country: 'US' },
    resolveMerchant(catalog, merchant, null),
  )

test('on pace, a bonus card that ties the best card takes the pick', () => {
  const rec = at('Chipotle')
  expect(rec.decision?.cardId).toBe('capital-one-savor')
  expect(rec.notes[0]).toMatch(/earns as much here as any of your cards/)
})

test('on pace, a bonus card close to the best is mentioned, not picked', () => {
  const withGold = WalletSchema.parse({
    cards: [{ id: 'amex-gold' }, ...onPace.cards.slice(1)],
  })
  const rec = recommend(
    catalog,
    withGold,
    {
      merchant: 'Chipotle',
      amount: 50,
      channel: null,
      date: '2026-11-01',
      country: 'US',
    },
    resolveMerchant(catalog, 'Chipotle', null),
  )
  expect(rec.decision?.cardId).toBe('amex-gold')
  expect(rec.notes.join(' ')).toMatch(
    /Savor.* earns 3% here, 1 percentage point less than 4%.*There's time to reach it with your usual spending, so this uses the higher rate\./,
  )
})

test("on pace, a bonus card that trails by half isn't mentioned", () => {
  const rec = at('Home Depot')
  expect(rec.decision?.cardId).toBe('citi-double-cash')
  expect(rec.notes.join(' ')).not.toMatch(/welcome bonus/)
})

test('on a bill with a card fee, the fee note stands alone: a close bonus card on pace is not mentioned', () => {
  const withGold = WalletSchema.parse({
    valuations: { MR: 1.5 },
    cards: [
      { id: 'citi-double-cash' },
      {
        id: 'amex-gold',
        bonus: { opened: '2026-10-15', spent: 3000, spend: 8000 },
      },
    ],
  })
  for (const merchant of ['IRS', 'Tuition']) {
    const rec = recommend(
      catalog,
      withGold,
      {
        merchant,
        amount: 2000,
        channel: null,
        date: '2026-12-07',
        country: 'US',
      },
      resolvePlace(catalog, merchant, null),
    )
    expect(rec.decision?.cardId, merchant).toBe('citi-double-cash')
    expect(
      [rec.categoryNote ?? '', ...rec.warnings].join(' '),
      merchant,
    ).toMatch(/fee/)
    expect(rec.notes.join(' '), merchant).not.toMatch(/welcome bonus/)
  }
})

test("a cheat sheet keeps each row's best card and names where the bonus card fits", () => {
  const sheet = cheatSheet(catalog, onPace, '2026-11-01')
  expect(sheet.rows.find((r) => r.label === 'Gas')?.cardId).toBe(
    'chase-sapphire-preferred',
  )
  expect(sheet.notes[0]).toMatch(
    /Savor.*welcome bonus: \$300 more by Jan 15, 2027\. It is the listed card on .*dining/,
  )
  expect(sheet.notes.join(' ')).not.toMatch(/within a point/)
  const one = cheatSheet(
    catalog,
    WalletSchema.parse({
      cards: [
        { id: 'amex-blue-cash-preferred' },
        { id: 'wells-fargo-active-cash' },
        {
          id: 'capital-one-savor',
          bonus: {
            opened: '2026-10-15',
            spent: 200,
            spend: 500,
            by: '2027-01-15',
          },
        },
      ],
    }),
    '2026-11-01',
  )
  expect(one.notes.find((n) => /Savor/.test(n))).toMatch(
    /on dining, hotels and spending abroad, so those are the places to use it\./,
  )
})

test("the cheat sheet's bonus line names the rows in the table's order, Abroad included, and the few it isn't on when it's on most", () => {
  const sheet = cheatSheet(
    catalog,
    WalletSchema.parse({
      cards: [
        { id: 'us-bank-cash-plus' },
        {
          id: 'chase-freedom-flex',
          bonus: {
            opened: '2026-11-01',
            spent: 400,
            spend: 500,
            by: '2027-01-15',
          },
        },
      ],
    }),
    '2026-12-12',
  )
  expect(sheet.rows.find((r) => r.label === 'Abroad')?.cardId).toBe(
    'chase-freedom-flex',
  )
  expect(sheet.notes[0]).toBe(
    "Working on Chase Freedom Flex's welcome bonus: $100 more by Jan 15, 2027. It is the listed card on every row but Costco, so use it everywhere else.",
  )
})

test('an offer the issuer rules out for a held card is marked and listed last', () => {
  const holder = WalletSchema.parse({
    cards: [{ id: 'amex-blue-cash-preferred' }],
  })
  const { offers } = compareOffers(
    catalog,
    holder,
    {
      kind: 'cash',
      noAnnualFee: true,
      business: false,
      includeHeld: false,
    },
    '2026-11-01',
  )
  const bce = offers.find((o) => o.cardId === 'amex-blue-cash-everyday')
  expect(bce?.ineligible).toMatch(
    /Likely not eligible: you hold American Express Blue Cash Preferred Card/,
  )
  expect(offers.at(-1)?.cardId).toBe('amex-blue-cash-everyday')
})

test('a bonus card that is already the best card says so plainly', () => {
  const plain = WalletSchema.parse({ cards: onPace.cards.slice(1) })
  const rec = recommend(
    catalog,
    plain,
    {
      merchant: 'Netflix',
      amount: 20,
      channel: null,
      date: '2026-11-01',
      country: 'US',
    },
    resolveMerchant(catalog, 'Netflix', null),
  )
  expect(rec.decision?.cardId).toBe('capital-one-savor')
  const notes = rec.notes.join(' ')
  expect(notes).toMatch(
    /Savor.* is the best card here anyway, and this counts toward its welcome bonus \(\$300 more by/,
  )
  expect(notes).not.toMatch(/less than/)
  const sheet = cheatSheet(catalog, plain, '2026-11-01')
  expect(sheet.notes[0]).toMatch(/streaming \(Netflix\)/)
})

test('the compact bonus names the regular winner and folds pace without promising a gain', () => {
  const home = (amount: number | null, date = '2026-11-01') =>
    recommend(catalog, wallet, {
      merchant: 'Home Depot',
      amount,
      channel: null,
      date,
      country: 'US',
    })
  const rec = home(50)
  const view = answerWording(catalog, rec)
  expect(view.details.rule).toEqual(rec.ranked[2]?.reasoning)
  expect(view.compact.join(' ')).toMatch(
    /\$450.*Jan 15.*\$200.*Citi Double Cash.*\$0.50/,
  )
  expect(view.compact.join(' ')).not.toMatch(/week|outweighs/)
  expect(view.details.bonus).toMatch(/week/)
  expect(view.details.bonus).not.toContain('outweighs')
  expect(answerWording(catalog, home(null)).compact.join(' ')).toMatch(
    /Citi Double Cash.*2%.*1%/,
  )
  expect(
    answerWording(catalog, home(null, '2027-01-16')).details.bonus,
  ).toBeNull()
  const tie = answerWording(catalog, at('Chipotle')).compact.join(' ')
  expect(tie).toContain('same')
  expect(tie).not.toMatch(/less|give up|outweighs/)
})
