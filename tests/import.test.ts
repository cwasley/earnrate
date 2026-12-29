import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { WALLET_ENV_VAR } from '../src/brand.ts'
import { run } from '../src/cli/run.ts'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import { mapAmexCategory } from '../src/import/amex.ts'
import { analyzeStatement, resolveLine } from '../src/import/analyze.ts'
import { mapChaseCategory } from '../src/import/chase.ts'
import { withCallerCategory } from '../src/merchants/resolve.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { parseCsv } from '../src/import/csv.ts'
import {
  cleanDescriptor,
  descriptorNames,
  parseStatement,
} from '../src/import/statement.ts'
import { TODAY } from './golden/fixtures.ts'

const HEADER =
  'Date,Description,Amount,Extended Details,Appears On Your Statement As,Address,City/State,Zip Code,Country,Reference,Category'

const row = (
  date: string,
  description: string,
  amount: string,
  category: string,
  details = '',
) =>
  `${date},${description},${amount},"${details}",${description},"100 MAIN ST","SANTA MONICA\nCA",90401,UNITED STATES,'320260150000000001',${category}`

const STATEMENT = [
  HEADER,
  row(
    '01/15/2026',
    'WHOLEFDS SMO 10',
    '100.00',
    'Merchandise & Supplies-Groceries',
    'WHOLEFDS SMO 10, ""SANTA MONICA""\nGROCERY STORE',
  ),
  row('01/20/2026', 'ONLINE PAYMENT - THANK YOU', '-500.00', ''),
  row(
    '02/01/2026',
    'Annual Membership Fee',
    '325.00',
    'Fees & Adjustments-Fees & Adjustments',
  ),
  row('03/01/2026', 'AplPay TST* SLIPPERY', '40.00', 'Restaurant-Restaurant'),
  row(
    '03/05/2026',
    'WHOLEFDS SMO 10',
    '-20.00',
    'Merchandise & Supplies-Groceries',
  ),
  row(
    '12/10/2025',
    'WHOLEFDS SMO 10',
    '50.00',
    'Merchandise & Supplies-Groceries',
  ),
  row(
    '04/01/2026',
    'APPLE STORE R050',
    '200.00',
    'Merchandise & Supplies-Internet Purchase',
  ),
].join('\r\n')

const CHASE_STATEMENT = [
  'Transaction Date,Post Date,Description,Category,Type,Amount,Memo',
  '01/10/2026,01/11/2026,DD *DOORDASH TACOSHOP 855-431-0459 CA,Food & Drink,Sale,-30.00,',
  '01/12/2026,01/12/2026,AUTOMATIC PAYMENT - THANK YOU,,Payment,500.00,',
  '01/13/2026,01/13/2026,ANNUAL MEMBERSHIP FEE,Fees & Adjustments,Fee,-95.00,',
  '01/14/2026,01/15/2026,CORNER MARKET #123,Groceries,Sale,-50.00,',
  '01/15/2026,01/16/2026,AMZN Mktp US*AB12CD34,Shopping,Sale,-20.00,',
  '01/16/2026,01/17/2026,DD *DOORDASH TACOSHOP 855-431-0459 CA,Food & Drink,Return,10.00,',
  '01/17/2026,01/17/2026,REDEMPTION CREDIT,,Adjustment,25.00,',
].join('\n')

const WALLET = `cards:
  - id: amex-gold
    checkout_label: Gold
  - id: amex-blue-cash-preferred
    checkout_label: BCP
  - id: chase-sapphire-preferred
    checkout_label: Sapphire Preferred
`

async function setup(statement = STATEMENT) {
  const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-import-'))
  const wallet = path.join(dir, 'wallet.yaml')
  const csv = path.join(dir, 'activity.csv')
  const chase = path.join(dir, 'Chase_Activity.CSV')
  await writeFile(wallet, WALLET)
  await writeFile(csv, statement)
  await writeFile(chase, CHASE_STATEMENT)
  return { dir, wallet, csv, chase }
}

const amexLines = () => parseStatement(STATEMENT).lines
const chaseLines = () => parseStatement(CHASE_STATEMENT).lines

async function cli(argv: string[], wallet: string) {
  let stdout = ''
  let stderr = ''
  const code = await run(['import', ...argv], {
    env: { EARNRATE_MISSED_MERCHANTS: 'off', [WALLET_ENV_VAR]: wallet },
    today: TODAY,
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
  })
  return { code, stdout, stderr }
}

describe('parseCsv', () => {
  test('handles quoted commas, doubled quotes and line breaks', () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi""\nthere"\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"\nthere'],
    ])
  })

  test('skips blank lines and keeps a last row with no newline', () => {
    expect(parseCsv('a,b\n\n1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ])
  })
})

describe('parseStatement', () => {
  test('reads an Amex CSV, dropping payments and fees', () => {
    const { issuer, lines } = parseStatement(STATEMENT)
    expect(issuer).toBe('amex')
    expect(lines).toEqual([
      {
        date: '2026-01-15',
        description: 'WHOLEFDS SMO 10',
        amount: 100,
        issuerCategory: 'Merchandise & Supplies-Groceries',
        category: 'grocery.supermarket',
      },
      {
        date: '2026-03-01',
        description: 'AplPay TST* SLIPPERY',
        amount: 40,
        issuerCategory: 'Restaurant-Restaurant',
        category: 'dining',
      },
      {
        date: '2026-03-05',
        description: 'WHOLEFDS SMO 10',
        amount: -20,
        issuerCategory: 'Merchandise & Supplies-Groceries',
        category: 'grocery.supermarket',
      },
      {
        date: '2025-12-10',
        description: 'WHOLEFDS SMO 10',
        amount: 50,
        issuerCategory: 'Merchandise & Supplies-Groceries',
        category: 'grocery.supermarket',
      },
      {
        date: '2026-04-01',
        description: 'APPLE STORE R050',
        amount: 200,
        issuerCategory: 'Merchandise & Supplies-Internet Purchase',
        category: 'online_retail',
      },
    ])
  })

  test('reads a Chase CSV, flipping its signs and keeping only sales and returns', () => {
    const { issuer, lines } = parseStatement(CHASE_STATEMENT)
    expect(issuer).toBe('chase')
    expect(lines.map((l) => [l.date, l.amount, l.category])).toEqual([
      ['2026-01-10', 30, 'dining'],
      ['2026-01-14', 50, 'grocery.supermarket'],
      ['2026-01-15', 20, 'other'],
      ['2026-01-16', -10, 'dining'],
    ])
  })

  test('rejects a file it does not recognize', () => {
    expect(() => parseStatement('Posted Date,Payee,Amount\n')).toThrow(
      /reads Amex and Chase activity CSVs/,
    )
  })
})

test.each([
  ['AplPay TACO BELL 728LOS ANGELES CA', 'TACO BELL 728LOS ANGELES CA'],
  ['AplPay TST* SLIPPERY', 'SLIPPERY'],
  ['SQ *BLUE BOTTLE', 'BLUE BOTTLE'],
  ['BT*WAYMO', 'WAYMO'],
  ['SP LEGO BRAND', 'LEGO BRAND'],
  ['GOOGLE *YouTube', 'YouTube'],
  ['WHOLEFDS SMO 10', 'WHOLEFDS SMO 10'],
  ['DD *DOORDASH TACOSHOP 855-431-0459 CA', 'DOORDASH TACOSHOP'],
  ['DD *DOORDASH ROCK &amp; ROLL', 'DOORDASH ROCK & ROLL'],
])('cleanDescriptor(%j)', (input, expected) => {
  expect(cleanDescriptor(input)).toBe(expected)
})

test("a statement line's issuer category is applied as an answer's caller category is, with the catalog", async () => {
  const catalog = await loadCatalog()
  for (const [description, category] of [
    ['CAFE', 'dining'],
    ['TRADER JOE S #552', 'dining'],
    ['NETFLIX.COM', 'grocery'],
    ['SOME UNKNOWN SHOP 12', 'gas'],
  ] as const) {
    const { merchant, known } = resolveLine(catalog, {
      date: '2026-01-15',
      description,
      amount: 10,
      issuerCategory: null,
      category,
    })
    expect(merchant).toEqual(withCallerCategory(known, category, catalog))
  }
})

describe('a statement line names its store', () => {
  const store = async (description: string) => {
    const { known } = resolveLine(await loadCatalog(), {
      date: '2026-01-15',
      description,
      amount: 10,
      issuerCategory: null,
      category: null,
    })
    return known.source === 'none' ? null : known.resolvedName
  }

  test.each([
    // A dropped apostrophe, with a store number and location after it
    ['TRADER JOE S #552', "Trader Joe's"],
    ['TRADER JOE S #552 LOS ANGELES CA', "Trader Joe's"],
    ['KOHL S #0123', "Kohl's"],
    ['DICK S SPORTING GOODS 123', "Dick's Sporting Goods"],
    ['MCDONALD S F1234', "McDonald's"],
    // A web ending glued to the name
    ['NETFLIX.COM', 'Netflix'],
    ['NETFLIX.COM LOS GATOS CA', 'Netflix'],
    ['HULU.COM', 'Hulu'],
    // A name that is a web address keeps it
    ['HOTELS.COM 1234', 'Hotels.com'],
    ['BOOKING.COM', 'Booking.com'],
    // Store numbers and locations
    ['CHEVRON 0204567 HOUSTON TX', 'Chevron'],
    ['7-ELEVEN 12345', '7-Eleven'],
    ['WALGREENS #1234', 'Walgreens'],
    // Payment processors and order numbers
    ['TST* CHIPOTLE 1234', 'Chipotle'],
    ['AMAZON.COM*AB12CD34', 'Amazon'],
    ['UBER *EATS', 'Uber Eats'],
    ['GOOGLE*Fiber', 'Google Fiber'],
    ['GOOGLE*ADS 123', 'Google Ads'],
  ])('%j is %j', async (description, name) => {
    expect(await store(description)).toBe(name)
  })

  test.each([
    'TST* SHELLS SEAFOOD SHACK',
    'SQ *JOE S DINER #12',
    'THE TARGET ROOM BAR',
    'PIZZA HUTCH BBQ',
    'SUBWAYSIDE GRILL',
    'NETFLIXANDCHILL CAFE',
  ])('%j only contains a chain name, so it is no known store', async (d) => {
    expect(await store(d)).toBeNull()
  })

  test('the names tried, in order', () => {
    expect(descriptorNames('TRADER JOE S #552 LOS ANGELES CA')).toEqual([
      'TRADER JOE S #552 LOS ANGELES CA',
      'TRADER JOES #552 LOS ANGELES CA',
      'TRADER JOES',
    ])
    expect(descriptorNames('AMAZON.COM*AB12CD34').slice(0, 2)).toEqual([
      'AMAZON.COM*AB12CD34',
      'AMAZON.COM',
    ])
  })
})

test.each([
  ['Merchandise & Supplies-Groceries', 'grocery.supermarket'],
  ['Restaurant-Bar & Café', 'dining'],
  ['Transportation-Taxis & Coach', 'transit'],
  ['Merchandise & Supplies-Wholesale Stores', 'warehouse_club'],
  ['Business Services-Other Services', 'other'],
  [null, null],
])('mapAmexCategory(%j)', (input, expected) => {
  expect(mapAmexCategory(input)).toBe(expected)
})

test.each([
  ['Food & Drink', 'dining'],
  ['Groceries', 'grocery.supermarket'],
  ['Shopping', 'other'],
  [null, null],
])('mapChaseCategory(%j)', (input, expected) => {
  expect(mapChaseCategory(input)).toBe(expected)
})

describe('analyzeStatement', () => {
  test('only purchases outside REI count toward its welcome bonus', async () => {
    const cardId = 'capital-one-rei-co-op-mastercard'
    const wallet = WalletSchema.parse({
      cards: [{ id: cardId, bonus: { opened: '2026-10-01' } }],
    })
    const { lines } = parseStatement(
      [
        HEADER,
        row('10/02/2026', 'REI #123', '15.00', ''),
        row('10/03/2026', 'SHELL', '1.25', ''),
      ].join('\r\n'),
    )
    const result = analyzeStatement(
      await loadCatalog(),
      wallet,
      lines.map((line) => ({ cardId, line })),
      TODAY,
    )
    expect(result.bonuses).toEqual([
      expect.objectContaining({ cardId, after: 1.25, met: '2026-10' }),
    ])
  })

  test("the first purchase meets Verizon's welcome bonus", async () => {
    const cardId = 'verizon-visa-card'
    const wallet = WalletSchema.parse({
      cards: [{ id: cardId, bonus: { opened: '2026-10-01' } }],
    })
    const { lines } = parseStatement(
      [
        HEADER,
        row('10/02/2026', 'SHELL', '0.50', ''),
        row('10/03/2026', 'SHELL', '20.00', ''),
      ].join('\r\n'),
    )
    const result = analyzeStatement(
      await loadCatalog(),
      wallet,
      lines.map((line) => ({ cardId, line })),
      TODAY,
    )
    expect(result.bonuses).toEqual([
      expect.objectContaining({ cardId, after: 0.5, met: '2026-10' }),
    ])
  })

  test.each([
    ['amex-gold', 40],
    ['chase-sapphire-preferred', 115],
  ])(
    "a line that says it's a gift card counts toward %s's bonus as its terms say",
    async (cardId, after) => {
      const wallet = WalletSchema.parse({
        cards: [{ id: cardId, bonus: { opened: '2026-09-01' } }],
      })
      const { lines } = parseStatement(
        [
          HEADER,
          row('10/02/2026', 'TARGET GIFT CARD 800-544-2943', '50.00', ''),
          row('10/03/2026', 'STARBUCKS EGIFT', '25.00', ''),
          row('10/04/2026', 'TARGET #1234', '40.00', ''),
        ].join('\r\n'),
      )
      const result = analyzeStatement(
        await loadCatalog(),
        wallet,
        lines.map((line) => ({ cardId, line })),
        TODAY,
      )
      expect(result.bonuses[0]?.after).toBe(after)
    },
  )

  async function analyze() {
    const { wallet } = await setup()
    return analyzeStatement(
      await loadCatalog(),
      await loadWallet(wallet),
      amexLines().map((line) => ({ cardId: 'amex-gold', line })),
      TODAY,
    )
  }

  test('totals purchases and refunds over the whole statement', async () => {
    const a = await analyze()
    expect(a).toMatchObject({
      from: '2025-12-10',
      to: '2026-04-01',
      purchases: 4,
      spend: 390,
      refunds: 20,
    })
    expect(a.best).toBeGreaterThan(a.earned)
  })

  test('reports where another card would have earned more', async () => {
    const { missed } = await analyze()
    expect(missed.find((m) => m.merchant === 'Whole Foods Market')).toEqual({
      merchant: 'Whole Foods Market',
      usedCardId: 'amex-gold',
      categoryFromStatement: false,
      count: 2,
      spend: 150,
      earned: 6,
      best: 9,
      bestCardId: 'amex-blue-cash-preferred',
      bestCard: 'BCP',
    })
  })

  test('flags a merchant the issuer codes differently', async () => {
    const { coding } = await analyze()
    expect(coding).toEqual([
      {
        merchant: 'Apple Store',
        earnrateCategory: 'electronics',
        issuerCategory: 'Merchandise & Supplies-Internet Purchase',
        count: 1,
      },
    ])
  })

  test('books only the current period, and refunds lower the total', async () => {
    const a = await analyze()
    expect(
      a.bookings.map(({ booking }) => [
        booking.capKey,
        booking.period,
        booking.after,
      ]),
    ).toEqual([
      ['us-supermarkets', '2026', 100],
      ['restaurants', '2026', 40],
      ['us-supermarkets', '2026', 80],
    ])
    expect(a.outsideCurrentPeriod).toBe(1)
  })

  test('replays several cards together and marks guessed categories', async () => {
    const { wallet } = await setup()
    const a = analyzeStatement(
      await loadCatalog(),
      await loadWallet(wallet),
      [
        ...amexLines().map((line) => ({ cardId: 'amex-gold', line })),
        ...chaseLines().map((line) => ({
          cardId: 'chase-sapphire-preferred',
          line,
        })),
      ],
      TODAY,
    )
    expect(a.byCard.map((t) => [t.cardId, t.purchases, t.spend])).toEqual([
      ['amex-gold', 4, 390],
      ['chase-sapphire-preferred', 3, 100],
    ])
    expect(
      a.missed
        .filter((m) => m.usedCardId === 'chase-sapphire-preferred')
        .map((m) => [m.merchant, m.bestCardId, m.categoryFromStatement]),
    ).toEqual([
      ['CORNER MARKET', 'amex-blue-cash-preferred', true],
      ['DoorDash', 'amex-gold', false],
    ])
  })
})

describe('a purchase at a store that earnrate has not taking the card', () => {
  const costco = (amount: number) => ({
    date: '2026-01-20',
    description: 'COSTCO WHSE #0123',
    amount,
    issuerCategory: 'Merchandise & Supplies-Wholesale Stores',
    category: 'warehouse_club',
  })

  test('counts what it earned on both sides and is listed', async () => {
    const { wallet } = await setup()
    const a = analyzeStatement(
      await loadCatalog(),
      await loadWallet(wallet),
      [
        { cardId: 'amex-gold', line: costco(100) },
        { cardId: 'amex-gold', line: costco(50) },
      ],
      TODAY,
    )
    expect(a.purchases).toBe(2)
    expect(a.earned).toBeGreaterThan(0)
    expect(a.best).toBeGreaterThanOrEqual(a.earned)
    expect(a.notTaken).toEqual([
      { merchant: 'Costco', cardId: 'amex-gold', count: 2, spend: 150 },
    ])
  })
})

describe('earnrate import', () => {
  test('is a dry run by default', async () => {
    const { wallet, csv } = await setup()
    const { code, stdout, stderr } = await cli(
      [csv, '--card', 'amex-gold'],
      wallet,
    )
    expect(stderr).toBe('')
    expect(code).toBe(0)
    expect(stdout).toMatch(/^Gold statement · 2025-12-10 to 2026-04-01\n/)
    expect(stdout).toMatch(
      /Apple Store: earnrate assumes electronics stores; the statement says Merchandise & Supplies-Internet Purchase \(1×\)/,
    )
    expect(stdout).toMatch(/Run again with --apply to record 3 purchases/)
    expect(await readFile(wallet, 'utf8')).toBe(WALLET)
  })

  test('--apply records cap usage once, however often it runs', async () => {
    const { wallet, csv } = await setup()
    const first = await cli([csv, '--card', 'amex-gold', '--apply'], wallet)
    expect(first.code).toBe(0)
    expect(first.stdout).toMatch(
      /\nCap usage for the current period: supermarkets \$80\.00, restaurants \$40\.00\.\n/,
    )
    const after = await readFile(wallet, 'utf8')
    expect(after).toMatch(/us-supermarkets: \{ period: "2026", spent: 80 \}/)
    expect(after).toMatch(/restaurants: \{ period: "2026", spent: 40 \}/)

    const again = await cli([csv, '--card', 'amex-gold', '--apply'], wallet)
    expect(again.stdout).toMatch(
      /Caps: nothing new to record\. 3 purchases were recorded by an earlier import\.\nNothing was written\.\n$/,
    )
    expect(await readFile(wallet, 'utf8')).toBe(after)
  })

  test('writes nothing from the statement but cap totals and hashes', async () => {
    const { dir, wallet, csv } = await setup()
    await cli([csv, '--card', 'amex-gold', '--apply'], wallet)
    const written = (await readdir(dir)).filter((f) => !/\.csv$/i.test(f))
    expect(written.sort()).toEqual(['imported.json', 'wallet.yaml'])
    const ledger = JSON.parse(
      await readFile(path.join(dir, 'imported.json'), 'utf8'),
    ) as { recorded: string[] }
    expect(ledger.recorded).toHaveLength(3)
    for (const h of ledger.recorded) expect(h).toMatch(/^[0-9a-f]{64}$/)
    for (const f of written) {
      const text = await readFile(path.join(dir, f), 'utf8')
      for (const secret of [
        '320260150000000001',
        '100 MAIN ST',
        'WHOLEFDS',
        'SLIPPERY',
        '90401',
      ])
        expect(text).not.toContain(secret)
    }
  })

  test.each([
    [
      'a card from another issuer',
      ['--card', 'chase-sapphire-preferred'],
      /looks like an Amex statement, but you named Chase Sapphire Preferred/,
    ],
    [
      'a card not in the wallet',
      ['--card', 'amex-platinum'],
      /"amex-platinum" isn't in your wallet/,
    ],
    ['no --card', [], /Name a statement file and its card/],
    [
      'an unknown valuation',
      ['--card', 'amex-gold', '--valuation', 'max'],
      /Unknown valuation "max"/,
    ],
  ])('refuses %s', async (_name, args, message) => {
    const { wallet, csv } = await setup()
    const { code, stderr } = await cli([csv, ...args], wallet)
    expect(code).toBe(2)
    expect(stderr).toMatch(message)
  })

  test('reports several statements together', async () => {
    const { wallet, csv, chase } = await setup()
    const { code, stdout, stderr } = await cli(
      [`${csv}:amex-gold`, `${chase}:chase-sapphire-preferred`],
      wallet,
    )
    expect(stderr).toBe('')
    expect(code).toBe(0)
    expect(stdout).toMatch(
      /^2 statements \(Gold, Sapphire Preferred\) · 2025-12-10 to 2026-04-01\n/,
    )
    expect(stdout).toMatch(
      /DoorDash\s+Sapphire Preferred\s+1 ×\s+\$30\.00\s+\$0\.90 → Gold \$1\.20/,
    )
    expect(stdout).toMatch(/CORNER MARKET\*/)
    expect(stdout).toMatch(/\* earnrate doesn't know this store/)
  })

  test('counts purchases toward an open welcome bonus once', async () => {
    const { wallet, csv } = await setup()
    await cli([csv, '--card', 'amex-gold', '--apply'], wallet)
    await writeFile(
      wallet,
      (await readFile(wallet, 'utf8')).replace(
        '    checkout_label: Gold\n',
        '    checkout_label: Gold\n    bonus: { opened: 2026-01-01, spend: 6000, by: 2026-06-30, points: 60000 }\n',
      ),
    )
    const dry = await cli([csv, '--card', 'amex-gold'], wallet)
    expect(dry.stdout).toMatch(
      /Welcome bonus on Gold: \$0\.00 → \$320\.00 of \$6,000\.00 by Jun 30, 2026\./,
    )
    expect(dry.stdout).toMatch(/record 4 toward welcome bonuses/)

    await cli([csv, '--card', 'amex-gold', '--apply'], wallet)
    expect(await readFile(wallet, 'utf8')).toMatch(/spent: 320 \}/)
    const again = await cli([csv, '--card', 'amex-gold', '--apply'], wallet)
    expect(again.stdout).not.toMatch(/Welcome bonus on Gold/)
    expect(again.stdout).toMatch(/Nothing was written/)
  })

  test('counts every purchase toward a spend milestone once, refunds lowering it', async () => {
    const { wallet, chase } = await setup()
    await writeFile(
      wallet,
      `${WALLET}  - id: chase-ihg-one-rewards
    milestone_usage:
      spend-15k: { period: "2026", spent: 14950 }
`,
    )
    const dry = await cli([chase, '--card', 'chase-ihg-one-rewards'], wallet)
    expect(dry.stdout).toMatch(
      /Spend bonus on IHG One Rewards Credit Card: \$14,950\.00 → \$15,040\.00 of \$15,000\.00 for 2026, reached\./,
    )
    expect(dry.stdout).toMatch(/4 toward spend bonuses/)

    await cli([chase, '--card', 'chase-ihg-one-rewards', '--apply'], wallet)
    const after = await readFile(wallet, 'utf8')
    expect(after).toMatch(/spend-15k: \{ period: "2026", spent: 15040 \}/)
    const again = await cli(
      [chase, '--card', 'chase-ihg-one-rewards', '--apply'],
      wallet,
    )
    expect(again.stdout).not.toMatch(/Spend bonus on/)
    expect(await readFile(wallet, 'utf8')).toBe(after)
  })

  test('uses up an enrolled statement credit in its current period, once', async () => {
    const statement = [
      HEADER,
      row(
        '07/02/2026',
        'LULULEMON SANTA MONICA',
        '60.00',
        'Merchandise & Supplies-Clothing Stores',
      ),
      row(
        '10/05/2026',
        'LULULEMON SANTA MONICA',
        '50.00',
        'Merchandise & Supplies-Clothing Stores',
      ),
      row(
        '10/12/2026',
        'LULULEMON SANTA MONICA',
        '40.00',
        'Merchandise & Supplies-Clothing Stores',
      ),
    ].join('\n')
    const { wallet, csv } = await setup(statement)
    await writeFile(
      wallet,
      `${WALLET}  - id: amex-platinum
    enrolled: [lululemon]
`,
    )
    const dry = await cli([csv, '--card', 'amex-platinum'], wallet)
    expect(dry.stdout).toMatch(/2 against statement credits/)

    await cli([csv, '--card', 'amex-platinum', '--apply'], wallet)
    const after = await readFile(wallet, 'utf8')
    expect(after).toMatch(/lululemon: \{ period: 2026-Q4, used: 75 \}/)
    const again = await cli([csv, '--card', 'amex-platinum', '--apply'], wallet)
    expect(again.stdout).not.toMatch(/statement credits/)
    expect(await readFile(wallet, 'utf8')).toBe(after)
  })

  test('says so when the file is missing', async () => {
    const { dir, wallet } = await setup()
    const { code, stderr } = await cli(
      [path.join(dir, 'nope.csv'), '--card', 'amex-gold'],
      wallet,
    )
    expect(code).toBe(1)
    expect(stderr).toBe(
      `Couldn't read ${path.join(dir, 'nope.csv')}: no such file or folder.\n`,
    )
  })

  test('says so when the statement is a folder', async () => {
    const { dir, wallet } = await setup()
    const { code, stderr } = await cli([dir, '--card', 'amex-gold'], wallet)
    expect(code).toBe(1)
    expect(stderr).toBe(`Couldn't read ${dir}: it's a folder, not a file.\n`)
  })

  test.each([
    ['only a header', ''],
    ['rows it cannot read', 'someday,,lots,\n'],
  ])('says no purchases were found in %s', async (_, rows) => {
    const { dir, wallet, csv } = await setup()
    const empty = path.join(dir, 'empty.csv')
    await writeFile(empty, `Date,Description,Amount,Category\n${rows}`)
    const found = `No purchases found in ${empty}.\n`
    expect(
      await cli([empty, '--card', 'amex-gold', '--apply'], wallet),
    ).toEqual({
      code: 0,
      stdout: `${found}Nothing was written.\n`,
      stderr: '',
    })
    const both = await cli([empty, csv, '--card', 'amex-gold'], wallet)
    const alone = await cli([csv, '--card', 'amex-gold'], wallet)
    expect(both.stdout).toBe(`${found}${alone.stdout}`)
  })

  test('says so when a statement has only refunds', async () => {
    const { wallet, csv } = await setup(
      `Date,Description,Amount,Category\n${TODAY.replace(/(\d+)-(\d+)-(\d+)/, '$2/$3/$1')},WHOLE FOODS,-20.00,Groceries\n`,
    )
    const { code, stdout } = await cli([csv, '--card', 'amex-gold'], wallet)
    expect(code).toBe(0)
    expect(stdout).toMatch(
      /^No purchases found, only \$20\.00 in refunds and credits\.\n/,
    )
    expect(stdout).not.toMatch(/Earned on|earnrate's picks/)
  })

  test('refuses to run on a ledger it cannot read', async () => {
    const { dir, wallet, csv } = await setup()
    await writeFile(path.join(dir, 'imported.json'), '{ not json')
    const { code, stderr } = await cli(
      [csv, '--card', 'amex-gold', '--apply'],
      wallet,
    )
    expect(code).toBe(1)
    expect(stderr).toMatch(/not importing so nothing gets counted twice/)
    expect(await readFile(wallet, 'utf8')).toBe(WALLET)
  })
})
