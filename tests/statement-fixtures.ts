// Synthetic activity files for the statement check: made-up purchases in
// the issuers' column layouts, never copied from a real statement.
const AMEX_HEADER =
  'Date,Description,Amount,Extended Details,Appears On Your Statement As,Address,City/State,Zip Code,Country,Reference,Category'

const amexRow = (
  date: string,
  description: string,
  amount: string,
  category: string,
) =>
  `${date},${description},${amount},"",${description},"100 SAMPLE ST","SAMPLETOWN\nCA",00000,UNITED STATES,'000000000000000000',${category}`

export const AMEX_CSV = [
  AMEX_HEADER,
  amexRow(
    '10/02/2026',
    'WHOLEFDS MKT 10234',
    '84.12',
    'Merchandise & Supplies-Groceries',
  ),
  amexRow('10/04/2026', 'SHELL OIL 57444', '41.30', 'Transportation-Fuel'),
  amexRow(
    '10/05/2026',
    'TST* HARBOR NOODLE BAR',
    '38.75',
    'Restaurant-Restaurant',
  ),
  amexRow(
    '10/09/2026',
    'TARGET 00012345',
    '62.18',
    'Merchandise & Supplies-Groceries',
  ),
  amexRow(
    '10/11/2026',
    'WHOLEFDS MKT 10234',
    '120.40',
    'Merchandise & Supplies-Groceries',
  ),
  amexRow('10/14/2026', 'ONLINE PAYMENT - THANK YOU', '-500.00', ''),
  amexRow(
    '10/16/2026',
    'NETFLIX.COM',
    '15.49',
    'Merchandise & Supplies-Internet Purchase',
  ),
  amexRow(
    '10/18/2026',
    'SQ *MAPLE AND OAK GOODS',
    '24.00',
    'Merchandise & Supplies-General Retail',
  ),
  amexRow(
    '10/20/2026',
    'WHOLEFDS MKT 10234',
    '-12.00',
    'Merchandise & Supplies-Groceries',
  ),
  amexRow(
    '10/22/2026',
    'Annual Membership Fee',
    '325.00',
    'Fees & Adjustments-Fees & Adjustments',
  ),
  amexRow('10/25/2026', 'DELTA AIR LINES', '312.60', 'Travel-Airline'),
  amexRow(
    '10/26/2026',
    'COSTCO WHSE #0123',
    '88.40',
    'Merchandise & Supplies-Wholesale Stores',
  ),
].join('\r\n')

export const CHASE_CSV = [
  'Transaction Date,Post Date,Description,Category,Type,Amount,Memo',
  '10/03/2026,10/04/2026,STARBUCKS STORE 01234,Food & Drink,Sale,-6.45,',
  '10/06/2026,10/07/2026,TRADER JOE S #552,Groceries,Sale,-73.20,',
  '10/08/2026,10/08/2026,AUTOMATIC PAYMENT - THANK YOU,,Payment,400.00,',
  '10/12/2026,10/13/2026,CVS/PHARMACY #01234,Health & Wellness,Sale,-18.99,',
  '10/15/2026,10/16/2026,AMAZON.COM*AB12CD34,Shopping,Sale,-45.00,',
  '10/19/2026,10/20/2026,TST* BLUE HERON CAFE,Food & Drink,Sale,-27.80,',
  '10/21/2026,10/21/2026,ANNUAL MEMBERSHIP FEE,Fees & Adjustments,Fee,-95.00,',
  '10/23/2026,10/24/2026,SHELL OIL 57444,Gas,Sale,-38.10,',
  '10/26/2026,10/27/2026,AMAZON.COM*AB12CD34,Shopping,Return,12.00,',
  '11/01/2026,11/02/2026,TRADER JOE S #552,Groceries,Sale,-51.75,',
].join('\n')

export const OTHER_CSV = 'Posted,Payee,Debit,Credit\n10/02/2026,SAMPLE,10.00,\n'

const pad = (n: number) => String(n).padStart(2, '0')
const usDate = (month: number, day: number) => `${pad(month)}/${pad(day)}/2026`
const cents = (n: number) => n.toFixed(2)

// A made-up year of 2026 on one Amex card, month by month: groceries,
// dining, gas, streaming, a warehouse club, a superstore, two flights, a
// monthly payment and one refund.
function amexYear(months: number[]): string {
  return [
    AMEX_HEADER,
    ...months.flatMap((m) => [
      amexRow(
        usDate(m, 3),
        'WHOLEFDS MKT 10234',
        cents(92.4 + m * 3.15),
        'Merchandise & Supplies-Groceries',
      ),
      amexRow(
        usDate(m, 9),
        'TST* HARBOR NOODLE BAR',
        cents(46.85 + m * 1.1),
        'Restaurant-Restaurant',
      ),
      amexRow(
        usDate(m, 12),
        'SHELL OIL 57444',
        cents(39.7 + m * 0.35),
        'Transportation-Fuel',
      ),
      amexRow(
        usDate(m, 16),
        'NETFLIX.COM',
        '15.49',
        'Merchandise & Supplies-Internet Purchase',
      ),
      amexRow(usDate(m, 18), 'ONLINE PAYMENT - THANK YOU', '-650.00', ''),
      amexRow(
        usDate(m, 19),
        'WHOLEFDS MKT 10234',
        cents(71.35 + m * 2.4),
        'Merchandise & Supplies-Groceries',
      ),
      amexRow(
        usDate(m, 22),
        'COSTCO WHSE #0123',
        cents(133.6 + m * 4.05),
        'Merchandise & Supplies-Wholesale Stores',
      ),
      amexRow(
        usDate(m, 25),
        'TARGET 00012345',
        cents(58.3 + m * 1.7),
        'Merchandise & Supplies-Groceries',
      ),
      ...(m === 3 || m === 8
        ? [
            amexRow(
              usDate(m, 27),
              'DELTA AIR LINES',
              cents(m === 3 ? 418.6 : 386.9),
              'Travel-Airline',
            ),
          ]
        : []),
      ...(m === 5
        ? [
            amexRow(
              usDate(m, 28),
              'TARGET 00012345',
              '-21.15',
              'Merchandise & Supplies-Groceries',
            ),
          ]
        : []),
    ]),
  ].join('\r\n')
}

const ALL_MONTHS = Array.from({ length: 12 }, (_, i) => i + 1)

export const YEAR_AMEX_CSV = amexYear(ALL_MONTHS)
// The same card's year as two files that leave out May and June.
export const YEAR_AMEX_EARLY_CSV = amexYear([1, 2, 3, 4])
export const YEAR_AMEX_LATE_CSV = amexYear([7, 8, 9, 10, 11, 12])
// One purchase from June 2025, so with the year's file the purchases run
// longer than a year.
export const OLDER_AMEX_CSV = [
  AMEX_HEADER,
  amexRow(
    '06/03/2025',
    'WHOLEFDS MKT 10234',
    '88.20',
    'Merchandise & Supplies-Groceries',
  ),
].join('\r\n')

export const YEAR_CHASE_CSV = [
  'Transaction Date,Post Date,Description,Category,Type,Amount,Memo',
  ...ALL_MONTHS.flatMap((m) => [
    `${usDate(m, 6)},${usDate(m, 7)},STARBUCKS STORE 01234,Food & Drink,Sale,-${cents(6.35 + m * 0.1)},`,
    `${usDate(m, 14)},${usDate(m, 15)},TRADER JOE S #552,Groceries,Sale,-${cents(64.15 + m * 2.2)},`,
    `${usDate(m, 20)},${usDate(m, 21)},AMAZON.COM*AB12CD34,Shopping,Sale,-${cents(38.45 + m * 3.3)},`,
    `${usDate(m, 24)},${usDate(m, 24)},AUTOMATIC PAYMENT - THANK YOU,,Payment,300.00,`,
    `${usDate(m, 27)},${usDate(m, 28)},CVS/PHARMACY #01234,Health & Wellness,Sale,-${cents(17.85 + m * 0.6)},`,
  ]),
].join('\n')
