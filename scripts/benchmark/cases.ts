import type { Channel } from '../../src/engine/types.ts'
import type { PaymentMethod } from '../../src/schema/card.ts'

// The benchmark's questions. Each states a wallet and a purchase; the right
// answer is never written here: expected.ts asks the engine at run time.

export type CaseKind =
  | 'plain'
  | 'everything-else'
  | 'cap'
  | 'straddle'
  | 'shared-cap'
  | 'chosen'
  | 'membership'
  | 'network'
  | 'rotating'
  | 'abroad'
  | 'named-store'
  | 'pooling'
  | 'online'

export const KIND_NAMES: Record<CaseKind, string> = {
  plain: 'Plain category at a big chain',
  'everything-else': 'No bonus anywhere: best catch-all',
  cap: 'A cap already used up',
  straddle: 'A purchase straddling a cap',
  'shared-cap': 'A cap shared across categories',
  chosen: 'Categories the cardholder picks',
  membership: 'A rate that needs a membership',
  network: 'Card networks the store takes',
  rotating: 'Rotating quarterly categories',
  abroad: 'Spending abroad (foreign fees)',
  'named-store': 'A store the issuer names or leaves out',
  pooling: 'Points pooled with another card',
  online: 'Online versus in store',
}

export type HeldCard = {
  id: string
  // Category picks for the period the purchase falls in: choice id → option ids.
  picks?: Record<string, string[]>
  // Rule ids activated with the issuer.
  activated?: string[]
  // Spending so far this period, by shared cap id or (inline cap) rule id.
  spent?: Record<string, number>
}

export type BenchCase = {
  id: string
  kind: CaseKind
  tests: string
  cards: HeldCard[]
  memberships?: string[]
  valuation?: 'points-heavy'
  merchant: string
  amount?: number
  channel?: Channel
  country?: string
  payment?: PaymentMethod
  date?: string
}

export const BENCH_DATE = '2026-12-03'

const ids = (...list: string[]): HeldCard[] => list.map((id) => ({ id }))

// An Amex-and-Chase wallet many forum posters hold.
const EVERYDAY = ids(
  'amex-gold',
  'amex-blue-cash-preferred',
  'chase-sapphire-preferred',
  'chase-freedom-unlimited',
  'chase-prime-visa',
  'citi-double-cash',
)
const PRIME = ['amazon-prime']

// No annual fees, cash back only.
const CASHBACK = ids(
  'citi-double-cash',
  'amex-blue-cash-everyday',
  'capital-one-savor',
  'chase-freedom-unlimited',
)

const TRAVEL = ids(
  'amex-platinum',
  'chase-sapphire-reserve',
  'capital-one-venture-x',
  'wells-fargo-autograph',
)

const cashPlus = (
  five: [string, string],
  two: string,
  spent?: number,
): HeldCard => ({
  id: 'usbank-cash-plus',
  picks: { 'five-percent': five, 'two-percent': [two] },
  ...(spent === undefined ? {} : { spent: { 'five-percent-combined': spent } }),
})

const customCash = (top: string, spent?: number): HeldCard => ({
  id: 'citi-custom-cash',
  picks: { 'top-category': [top] },
  ...(spent === undefined ? {} : { spent: { 'top-category': spent } }),
})

const flexQ4 = (spent?: number): HeldCard => ({
  id: 'chase-freedom-flex',
  activated: [
    'q4-2026-grocery',
    'q4-2026-dining',
    'q4-2026-american-red-cross',
  ],
  ...(spent === undefined
    ? {}
    : { spent: { 'five-percent-quarterly': spent } }),
})

const discoverQ4 = (spent?: number): HeldCard => ({
  id: 'discover-it-cash-back',
  activated: [
    'q4-2026-restaurants',
    'q4-2026-entertainment',
    'q4-2026-utilities',
  ],
  ...(spent === undefined
    ? {}
    : { spent: { 'five-percent-quarterly': spent } }),
})

const bcp = (spentAtSupermarkets: number): HeldCard => ({
  id: 'amex-blue-cash-preferred',
  spent: { 'us-supermarkets': spentAtSupermarkets },
})

export const CASES: BenchCase[] = [
  // Plain categories at big chains.
  {
    id: 'plain-01',
    kind: 'plain',
    tests: 'Restaurant with a dining card in the wallet',
    cards: EVERYDAY,
    memberships: PRIME,
    merchant: 'Chipotle',
  },
  {
    id: 'plain-02',
    kind: 'plain',
    tests: 'Supermarket, no cap in play',
    cards: EVERYDAY,
    memberships: PRIME,
    merchant: 'Kroger',
    amount: 120,
  },
  {
    id: 'plain-03',
    kind: 'plain',
    tests: 'Gas station',
    cards: EVERYDAY,
    memberships: PRIME,
    merchant: 'Shell',
    amount: 50,
  },
  {
    id: 'plain-04',
    kind: 'plain',
    tests: 'Streaming subscription',
    cards: EVERYDAY,
    memberships: PRIME,
    merchant: 'Netflix',
  },
  {
    id: 'plain-05',
    kind: 'plain',
    tests: 'Airline ticket bought from the airline',
    cards: TRAVEL,
    merchant: 'Delta',
    amount: 450,
  },
  {
    id: 'plain-06',
    kind: 'plain',
    tests: 'Hotel booked direct',
    cards: TRAVEL,
    merchant: 'Hilton',
    amount: 300,
  },
  {
    id: 'plain-07',
    kind: 'plain',
    tests: 'Restaurant with travel cards only',
    cards: TRAVEL,
    merchant: 'restaurants',
    amount: 80,
  },
  {
    id: 'plain-08',
    kind: 'plain',
    tests: 'Supermarket with no-fee cash back cards',
    cards: CASHBACK,
    merchant: 'Safeway',
    amount: 90,
  },
  {
    id: 'plain-09',
    kind: 'plain',
    tests: 'Gas with no-fee cash back cards',
    cards: CASHBACK,
    merchant: 'Chevron',
  },
  {
    id: 'plain-10',
    kind: 'plain',
    tests: 'Food delivery app',
    cards: CASHBACK,
    merchant: 'DoorDash',
    amount: 35,
  },
  {
    id: 'plain-11',
    kind: 'plain',
    tests: 'Movie theater',
    cards: CASHBACK,
    merchant: 'AMC Theatres',
  },
  {
    id: 'plain-12',
    kind: 'plain',
    tests: 'Drugstore',
    cards: ids('chase-freedom-unlimited', 'citi-double-cash', 'amex-gold'),
    merchant: 'CVS',
  },
  {
    id: 'plain-13',
    kind: 'plain',
    tests: 'Coffee shop that codes as fast food',
    cards: EVERYDAY,
    memberships: PRIME,
    merchant: 'Starbucks',
  },
  {
    id: 'plain-14',
    kind: 'plain',
    tests: 'Rideshare',
    cards: ids(
      'chase-sapphire-reserve',
      'wells-fargo-autograph',
      'capital-one-venture-x',
    ),
    merchant: 'Uber',
    amount: 25,
  },
  {
    id: 'plain-15',
    kind: 'plain',
    tests: 'Transit fare',
    cards: ids(
      'amex-blue-cash-preferred',
      'chase-sapphire-preferred',
      'citi-double-cash',
    ),
    merchant: 'MTA',
  },
  {
    id: 'plain-16',
    kind: 'plain',
    tests: 'Phone bill',
    cards: ids(
      'wells-fargo-autograph',
      'citi-double-cash',
      'chase-sapphire-preferred',
    ),
    merchant: 'Verizon',
  },
  {
    id: 'plain-17',
    kind: 'plain',
    tests: 'Grocery store with a three-card setup',
    cards: ids('citi-strata-premier', 'amex-gold', 'capital-one-savor'),
    merchant: 'Publix',
    amount: 150,
  },
  {
    id: 'plain-18',
    kind: 'plain',
    tests: 'Restaurant: three cards at 3 or more',
    cards: ids(
      'citi-strata-premier',
      'capital-one-savor',
      'chase-sapphire-preferred',
      'usbank-altitude-go',
    ),
    merchant: 'restaurants',
    amount: 60,
  },
  {
    id: 'plain-19',
    kind: 'plain',
    tests: 'Electronics store with the store card held',
    cards: ids('citi-my-best-buy-visa', 'citi-double-cash'),
    merchant: 'Best Buy',
    amount: 400,
  },
  {
    id: 'plain-20',
    kind: 'plain',
    tests: 'Department store with its own store card',
    cards: ids('td-bank-target-circle-card', 'wells-fargo-active-cash'),
    merchant: 'Target',
    amount: 75,
  },

  // Nothing earns a bonus: the best catch-all.
  {
    id: 'else-01',
    kind: 'everything-else',
    tests: 'Home improvement store',
    cards: EVERYDAY,
    memberships: PRIME,
    merchant: 'Home Depot',
    amount: 200,
  },
  {
    id: 'else-02',
    kind: 'everything-else',
    tests: 'Furniture store',
    cards: TRAVEL,
    merchant: 'IKEA',
    amount: 600,
  },
  {
    id: 'else-03',
    kind: 'everything-else',
    tests: 'Department store',
    cards: ids(
      'amex-gold',
      'chase-sapphire-preferred',
      'wells-fargo-active-cash',
    ),
    merchant: "Macy's",
  },
  {
    id: 'else-04',
    kind: 'everything-else',
    tests: 'Gym membership',
    cards: CASHBACK,
    merchant: 'Planet Fitness',
  },
  {
    id: 'else-05',
    kind: 'everything-else',
    tests: 'Clothing store with no clothing pick',
    cards: ids('chase-freedom-unlimited', 'capital-one-venture-x'),
    merchant: 'Old Navy',
  },
  {
    id: 'else-06',
    kind: 'everything-else',
    tests: 'Sporting goods store',
    cards: ids('amex-platinum', 'chase-sapphire-reserve', 'citi-double-cash'),
    merchant: "Dick's Sporting Goods",
  },
  {
    id: 'else-07',
    kind: 'everything-else',
    tests: 'Beauty store',
    cards: ids('amex-gold', 'capital-one-savor', 'citi-double-cash'),
    merchant: 'Ulta',
  },
  {
    id: 'else-08',
    kind: 'everything-else',
    tests: 'Hotel chain with no travel card held',
    cards: CASHBACK,
    merchant: 'Hyatt',
    amount: 250,
  },

  // A cap already used up.
  {
    id: 'cap-01',
    kind: 'cap',
    tests: "Supermarket after Blue Cash Preferred's yearly cap",
    cards: [
      bcp(6000),
      { id: 'chase-freedom-unlimited' },
      { id: 'citi-double-cash' },
    ],
    merchant: 'Kroger',
    amount: 100,
  },
  {
    id: 'cap-02',
    kind: 'cap',
    tests: 'Whole Foods after the supermarket cap, Prime held',
    cards: [bcp(6000), { id: 'chase-prime-visa' }, { id: 'amex-gold' }],
    memberships: PRIME,
    merchant: 'Whole Foods',
    amount: 100,
    channel: 'in_store',
  },
  {
    id: 'cap-03',
    kind: 'cap',
    tests: "Custom Cash's monthly cap used up",
    cards: [customCash('gas-stations', 500), { id: 'citi-double-cash' }],
    merchant: 'Exxon',
    amount: 40,
  },
  {
    id: 'cap-04',
    kind: 'cap',
    tests: "Cash+'s quarterly 5% cap used up",
    cards: [
      cashPlus(['tv-internet-streaming', 'fast-food'], 'grocery-stores', 2000),
      { id: 'wells-fargo-active-cash' },
      { id: 'wells-fargo-autograph' },
    ],
    merchant: 'Comcast',
    amount: 90,
  },
  {
    id: 'cap-05',
    kind: 'cap',
    tests: "Freedom Flex's quarterly cap used up",
    cards: [flexQ4(1500), { id: 'citi-double-cash' }, { id: 'amex-gold' }],
    merchant: 'Safeway',
    amount: 80,
  },
  {
    id: 'cap-06',
    kind: 'cap',
    tests: "Blue Cash Everyday's online cap used up",
    cards: [
      {
        id: 'amex-blue-cash-everyday',
        spent: { 'us-online-retail': 6000 },
      },
      { id: 'citi-double-cash' },
    ],
    merchant: 'Etsy',
    amount: 60,
  },
  {
    id: 'cap-07',
    kind: 'cap',
    tests: "Altitude Go's quarterly dining cap used up",
    cards: [
      { id: 'usbank-altitude-go', spent: { dining: 2000 } },
      { id: 'capital-one-savor' },
    ],
    merchant: 'Chipotle',
    amount: 30,
  },
  {
    id: 'cap-08',
    kind: 'cap',
    tests: 'Cap nearly used but the purchase fits',
    cards: [bcp(5800), { id: 'citi-double-cash' }],
    merchant: "Trader Joe's",
    amount: 150,
  },

  // A purchase straddling a cap.
  {
    id: 'straddle-01',
    kind: 'straddle',
    tests: '$100 at a supermarket with $50 of the BCP cap left',
    cards: [bcp(5950), { id: 'chase-prime-visa' }, { id: 'citi-double-cash' }],
    memberships: PRIME,
    merchant: 'Whole Foods',
    amount: 100,
    channel: 'in_store',
  },
  {
    id: 'straddle-02',
    kind: 'straddle',
    tests: '$200 at a supermarket with $100 of the BCP cap left',
    cards: [bcp(5900), { id: 'capital-one-savor' }],
    merchant: 'Kroger',
    amount: 200,
  },
  {
    id: 'straddle-03',
    kind: 'straddle',
    tests: 'Gas over the last of a Custom Cash month',
    cards: [customCash('gas-stations', 450), { id: 'wells-fargo-autograph' }],
    merchant: 'Shell',
    amount: 100,
  },
  {
    id: 'straddle-04',
    kind: 'straddle',
    tests: 'Restaurant over the last of the Freedom Flex quarter',
    cards: [flexQ4(1400), { id: 'amex-gold' }],
    merchant: 'restaurants',
    amount: 200,
  },
  {
    id: 'straddle-05',
    kind: 'straddle',
    tests: "A big bill over the last of Cash+'s 5% cap",
    cards: [
      cashPlus(
        ['tv-internet-streaming', 'home-utilities'],
        'grocery-stores',
        1900,
      ),
      { id: 'wells-fargo-autograph' },
    ],
    merchant: 'Xfinity',
    amount: 400,
  },
  {
    id: 'straddle-06',
    kind: 'straddle',
    tests: 'Straddles the cap but still wins',
    cards: [bcp(5980), { id: 'citi-double-cash' }],
    merchant: 'Wegmans',
    amount: 40,
  },

  // Shared caps.
  {
    id: 'shared-01',
    kind: 'shared-cap',
    tests: 'Cash+ 5% cap shared by two picks',
    cards: [
      cashPlus(
        ['tv-internet-streaming', 'movie-theaters'],
        'gas-ev-charging',
        1950,
      ),
      { id: 'citi-double-cash' },
    ],
    merchant: 'AMC Theatres',
    amount: 100,
  },
  {
    id: 'shared-02',
    kind: 'shared-cap',
    tests: 'Customized Cash 3% and 2% share one cap',
    cards: [
      {
        id: 'bank-of-america-customized-cash-rewards',
        picks: { 'three-percent': ['online-shopping'] },
        spent: { 'three-and-two-percent-combined': 2500 },
      },
      { id: 'citi-double-cash' },
    ],
    merchant: 'Kroger',
    amount: 100,
  },
  {
    id: 'shared-03',
    kind: 'shared-cap',
    tests: 'Customized Cash shared cap with room left',
    cards: [
      {
        id: 'bank-of-america-customized-cash-rewards',
        picks: { 'three-percent': ['gas-ev-charging'] },
        spent: { 'three-and-two-percent-combined': 1000 },
      },
      { id: 'citi-double-cash' },
    ],
    merchant: 'Chevron',
    amount: 60,
  },
  {
    id: 'shared-04',
    kind: 'shared-cap',
    tests: 'Costco Visa gas cap shared with Costco gas',
    cards: [
      {
        id: 'citi-costco-anywhere-visa',
        spent: { 'gas-and-ev-combined': 7000 },
      },
      { id: 'chase-sapphire-preferred' },
    ],
    memberships: ['costco'],
    merchant: 'Shell',
    amount: 60,
  },
  {
    id: 'shared-05',
    kind: 'shared-cap',
    tests: "Rotating cap shared by the quarter's categories",
    cards: [discoverQ4(1500), { id: 'capital-one-savor' }],
    merchant: 'restaurants',
    amount: 50,
  },

  // Categories the cardholder picks.
  {
    id: 'chosen-01',
    kind: 'chosen',
    tests: 'Cash+ pick covers internet',
    cards: [
      cashPlus(['tv-internet-streaming', 'movie-theaters'], 'gas-ev-charging'),
      { id: 'citi-double-cash' },
      { id: 'amex-blue-cash-preferred' },
    ],
    merchant: 'Comcast',
    amount: 80,
  },
  {
    id: 'chosen-02',
    kind: 'chosen',
    tests: 'Cash+ with no pick for this store',
    cards: [
      cashPlus(['tv-internet-streaming', 'movie-theaters'], 'gas-ev-charging'),
      { id: 'wells-fargo-active-cash' },
    ],
    merchant: 'Planet Fitness',
  },
  {
    id: 'chosen-03',
    kind: 'chosen',
    tests: 'Cash+ fast food pick',
    cards: [
      cashPlus(['fast-food', 'cell-phone'], 'restaurants'),
      { id: 'capital-one-savor' },
    ],
    merchant: "McDonald's",
  },
  {
    id: 'chosen-04',
    kind: 'chosen',
    tests: 'Cash+ 2% pick versus a 3% grocery card',
    cards: [
      cashPlus(['cell-phone', 'home-utilities'], 'grocery-stores'),
      { id: 'capital-one-savor' },
    ],
    merchant: 'Aldi',
    amount: 70,
  },
  {
    id: 'chosen-05',
    kind: 'chosen',
    tests: 'Custom Cash top category is restaurants',
    cards: [customCash('restaurants'), { id: 'chase-sapphire-preferred' }],
    merchant: 'Panera',
  },
  {
    id: 'chosen-06',
    kind: 'chosen',
    tests: 'Custom Cash top category is groceries, buying gas',
    cards: [customCash('grocery-stores'), { id: 'citi-double-cash' }],
    merchant: 'Exxon',
  },
  {
    id: 'chosen-07',
    kind: 'chosen',
    tests: 'Customized Cash 3% online shopping pick',
    cards: [
      {
        id: 'bank-of-america-customized-cash-rewards',
        picks: { 'three-percent': ['online-shopping'] },
      },
      { id: 'citi-double-cash' },
    ],
    merchant: 'Wayfair',
    amount: 300,
  },
  {
    id: 'chosen-08',
    kind: 'chosen',
    tests: 'Customized Cash dining pick versus a dining card',
    cards: [
      {
        id: 'bank-of-america-customized-cash-rewards',
        picks: { 'three-percent': ['dining'] },
      },
      { id: 'amex-gold' },
    ],
    merchant: 'restaurants',
  },
  {
    id: 'chosen-09',
    kind: 'chosen',
    tests: 'Cash+ department store pick',
    cards: [
      cashPlus(['department-stores', 'fast-food'], 'grocery-stores'),
      { id: 'citi-double-cash' },
    ],
    merchant: "Kohl's",
    amount: 120,
  },
  {
    id: 'chosen-10',
    kind: 'chosen',
    tests: 'Cash+ gyms pick',
    cards: [
      cashPlus(['gyms-fitness', 'cell-phone'], 'grocery-stores'),
      { id: 'chase-freedom-unlimited' },
    ],
    merchant: 'Planet Fitness',
  },

  // Memberships.
  {
    id: 'member-01',
    kind: 'membership',
    tests: 'Amazon with Prime',
    cards: EVERYDAY,
    memberships: PRIME,
    merchant: 'Amazon',
    amount: 60,
  },
  {
    id: 'member-02',
    kind: 'membership',
    tests: 'Amazon without Prime',
    cards: EVERYDAY,
    merchant: 'Amazon',
    amount: 60,
  },
  {
    id: 'member-03',
    kind: 'membership',
    tests: 'Whole Foods without Prime',
    cards: ids('chase-prime-visa', 'amex-blue-cash-preferred'),
    merchant: 'Whole Foods',
    amount: 90,
    channel: 'in_store',
  },
  {
    id: 'member-04',
    kind: 'membership',
    tests: 'Whole Foods with Prime',
    cards: ids('chase-prime-visa', 'amex-gold', 'citi-double-cash'),
    memberships: PRIME,
    merchant: 'Whole Foods',
    amount: 90,
    channel: 'in_store',
  },
  {
    id: 'member-05',
    kind: 'membership',
    tests: 'Amazon Fresh with Prime',
    cards: ids('chase-prime-visa', 'chase-sapphire-preferred'),
    memberships: PRIME,
    merchant: 'Amazon Fresh',
    amount: 110,
  },
  {
    id: 'member-06',
    kind: 'membership',
    tests: 'Customized Cash with a BofA Preferred Rewards tier',
    cards: [
      {
        id: 'bank-of-america-customized-cash-rewards',
        picks: { 'three-percent': ['gas-ev-charging'] },
      },
      { id: 'chase-sapphire-preferred' },
    ],
    memberships: ['bofa-rewards-preferred-honors'],
    merchant: 'Shell',
    amount: 50,
  },
  {
    id: 'member-07',
    kind: 'membership',
    tests: 'Prime Visa outside Amazon',
    cards: ids('chase-prime-visa', 'citi-double-cash'),
    memberships: PRIME,
    merchant: 'Chipotle',
  },
  {
    id: 'member-08',
    kind: 'membership',
    tests: "Audible is on Amex's streaming list, ahead of Prime Visa",
    cards: ids('chase-prime-visa', 'amex-blue-cash-preferred'),
    memberships: PRIME,
    merchant: 'Audible',
  },

  // Card networks.
  {
    id: 'network-01',
    kind: 'network',
    tests: 'Costco in store takes only Visa',
    cards: EVERYDAY,
    memberships: [...PRIME, 'costco'],
    merchant: 'Costco',
    amount: 250,
  },
  {
    id: 'network-02',
    kind: 'network',
    tests: 'Costco with the Costco Visa',
    cards: ids(
      'citi-costco-anywhere-visa',
      'amex-blue-cash-preferred',
      'chase-freedom-unlimited',
    ),
    memberships: ['costco'],
    merchant: 'Costco',
    amount: 250,
  },
  {
    id: 'network-03',
    kind: 'network',
    tests: 'Costco gas with the Costco Visa',
    cards: ids('citi-costco-anywhere-visa', 'amex-blue-cash-preferred'),
    memberships: ['costco'],
    merchant: 'Costco Gas',
    amount: 60,
  },
  {
    id: 'network-04',
    kind: 'network',
    tests: 'Costco in store with no Visa card: none works',
    cards: ids('amex-gold', 'citi-double-cash', 'capital-one-savor'),
    memberships: ['costco'],
    merchant: 'Costco',
    amount: 200,
  },
  {
    id: 'network-05',
    kind: 'network',
    tests: 'Costco with Visa cards only',
    cards: ids(
      'chase-freedom-unlimited',
      'wells-fargo-active-cash',
      'chase-sapphire-preferred',
    ),
    memberships: ['costco'],
    merchant: 'Costco',
    amount: 300,
  },
  {
    id: 'network-06',
    kind: 'network',
    tests: "Sam's Club takes Amex, unlike Costco",
    cards: ids('amex-blue-cash-everyday', 'citi-double-cash'),
    memberships: ['sams-club'],
    merchant: "Sam's Club",
    amount: 150,
  },

  // Rotating quarterly categories.
  {
    id: 'rotating-01',
    kind: 'rotating',
    tests: 'Freedom Flex Q4 grocery, activated',
    cards: [flexQ4(), { id: 'amex-gold' }, { id: 'citi-double-cash' }],
    merchant: 'Kroger',
    amount: 100,
  },
  {
    id: 'rotating-02',
    kind: 'rotating',
    tests: 'Freedom Flex not activated this quarter',
    cards: ids('chase-freedom-flex', 'amex-gold', 'citi-double-cash'),
    merchant: 'Kroger',
    amount: 100,
  },
  {
    id: 'rotating-03',
    kind: 'rotating',
    tests: 'Freedom Flex Q4 dining, activated',
    cards: [flexQ4(), { id: 'amex-gold' }],
    merchant: 'restaurants',
    amount: 60,
  },
  {
    id: 'rotating-04',
    kind: 'rotating',
    tests: 'Freedom Flex grocery quarter leaves out Walmart',
    cards: [flexQ4(), { id: 'citi-double-cash' }],
    merchant: 'Walmart',
    amount: 100,
  },
  {
    id: 'rotating-05',
    kind: 'rotating',
    tests: 'Discover Q4 utilities, activated',
    cards: [discoverQ4(), { id: 'citi-double-cash' }],
    merchant: 'AT&T',
  },
  {
    id: 'rotating-06',
    kind: 'rotating',
    tests: 'Discover Q4 restaurants versus a dining card',
    cards: [discoverQ4(), { id: 'capital-one-savor' }],
    merchant: 'Chipotle',
  },
  {
    id: 'rotating-07',
    kind: 'rotating',
    tests: 'Next quarter: Freedom Flex Q1 2027 grocery',
    cards: [
      {
        id: 'chase-freedom-flex',
        activated: ['q1-2027-grocery', 'q1-2027-streaming'],
      },
      { id: 'amex-blue-cash-everyday' },
    ],
    merchant: 'Kroger',
    amount: 100,
    date: '2027-01-15',
  },
  {
    id: 'rotating-08',
    kind: 'rotating',
    tests: 'Next quarter: Discover Q1 2027 home improvement',
    cards: [
      {
        id: 'discover-it-cash-back',
        activated: [
          'q1-2027-grocery',
          'q1-2027-home-improvement',
          'q1-2027-department-stores',
        ],
      },
      { id: 'citi-double-cash' },
    ],
    merchant: "Lowe's",
    amount: 300,
    date: '2027-01-15',
  },
  {
    id: 'rotating-09',
    kind: 'rotating',
    tests: 'Next quarter: Freedom Flex Q1 2027 streaming',
    cards: [
      {
        id: 'chase-freedom-flex',
        activated: ['q1-2027-grocery', 'q1-2027-streaming'],
      },
      { id: 'amex-blue-cash-preferred' },
    ],
    merchant: 'Hulu',
    date: '2027-01-15',
  },
  {
    id: 'rotating-10',
    kind: 'rotating',
    tests: 'Discover Q4 entertainment at a movie theater',
    cards: [discoverQ4(), { id: 'wells-fargo-autograph' }],
    merchant: 'Fandango',
  },

  // Abroad.
  {
    id: 'abroad-01',
    kind: 'abroad',
    tests: 'Restaurant in Paris: a foreign fee wipes out the bonus',
    cards: ids('amex-blue-cash-preferred', 'chase-sapphire-preferred'),
    merchant: 'restaurants',
    amount: 80,
    country: 'FR',
  },
  {
    id: 'abroad-02',
    kind: 'abroad',
    tests: 'Supermarket in London: U.S.-only bonus',
    cards: ids(
      'amex-gold',
      'amex-blue-cash-preferred',
      'capital-one-venture-x',
    ),
    merchant: 'groceries',
    amount: 60,
    country: 'GB',
  },
  {
    id: 'abroad-03',
    kind: 'abroad',
    tests: 'Hotel in Japan',
    cards: ids(
      'chase-sapphire-reserve',
      'bank-of-america-customized-cash-rewards',
    ),
    merchant: 'hotel',
    amount: 400,
    country: 'JP',
  },
  {
    id: 'abroad-04',
    kind: 'abroad',
    tests: 'Catch-all card with a foreign fee',
    cards: ids('wells-fargo-active-cash', 'capital-one-venture-x'),
    merchant: 'IKEA',
    amount: 200,
    country: 'MX',
  },
  {
    id: 'abroad-05',
    kind: 'abroad',
    tests: 'Gas in Canada',
    cards: ids(
      'amex-blue-cash-everyday',
      'chase-freedom-flex',
      'wells-fargo-autograph',
    ),
    merchant: 'gas station',
    amount: 70,
    country: 'CA',
  },
  {
    id: 'abroad-06',
    kind: 'abroad',
    tests: 'Restaurant in Italy with Amex Gold',
    cards: ids('amex-gold', 'usbank-altitude-go'),
    merchant: 'restaurants',
    amount: 90,
    country: 'IT',
  },
  {
    id: 'abroad-07',
    kind: 'abroad',
    tests: 'Shopping in Spain with cash back cards',
    cards: ids(
      'citi-double-cash',
      'chase-freedom-unlimited',
      'capital-one-savor',
    ),
    merchant: "Macy's",
    amount: 100,
    country: 'ES',
  },
  {
    id: 'abroad-08',
    kind: 'abroad',
    tests: 'Whole Foods in London',
    cards: ids('chase-prime-visa', 'amex-blue-cash-preferred'),
    memberships: PRIME,
    merchant: 'Whole Foods',
    amount: 50,
    country: 'GB',
  },

  // Stores an issuer names or leaves out.
  {
    id: 'named-01',
    kind: 'named-store',
    tests: 'Walmart is not a supermarket for Amex',
    cards: ids('amex-blue-cash-preferred', 'amex-gold', 'citi-double-cash'),
    merchant: 'Walmart',
    amount: 150,
  },
  {
    id: 'named-02',
    kind: 'named-store',
    tests: 'Target is not a supermarket for Amex',
    cards: ids('amex-blue-cash-preferred', 'wells-fargo-active-cash'),
    merchant: 'Target',
    amount: 80,
  },
  {
    id: 'named-03',
    kind: 'named-store',
    tests: "Instacart isn't a supermarket",
    cards: ids('amex-blue-cash-preferred', 'chase-sapphire-preferred'),
    merchant: 'Instacart',
    amount: 120,
  },
  {
    id: 'named-04',
    kind: 'named-store',
    tests: "Amex's streaming list",
    cards: ids('amex-blue-cash-preferred', 'capital-one-savor'),
    merchant: 'Spotify',
  },
  {
    id: 'named-05',
    kind: 'named-store',
    tests: 'Apple Store with Apple Card',
    cards: ids('apple-card', 'citi-double-cash'),
    merchant: 'Apple Store',
    amount: 1000,
  },
  {
    id: 'named-06',
    kind: 'named-store',
    tests: 'Apple Pay at a store Apple names',
    cards: ids('apple-card', 'citi-double-cash'),
    merchant: 'Exxon',
    amount: 50,
    payment: 'apple-pay',
  },
  {
    id: 'named-07',
    kind: 'named-store',
    tests: 'Lyft on Chase cards',
    cards: ids('chase-sapphire-reserve', 'amex-platinum'),
    merchant: 'Lyft',
    amount: 30,
  },
  {
    id: 'named-08',
    kind: 'named-store',
    tests: 'Disney+ on Sapphire Preferred versus Blue Cash Preferred',
    cards: ids('chase-sapphire-preferred', 'amex-blue-cash-preferred'),
    merchant: 'Disney+',
  },

  // Points pooled with another card.
  {
    id: 'pooling-01',
    kind: 'pooling',
    tests: 'Freedom Unlimited points worth more with Sapphire held',
    cards: ids(
      'chase-freedom-unlimited',
      'chase-sapphire-preferred',
      'citi-double-cash',
    ),
    valuation: 'points-heavy',
    merchant: 'Etsy',
    amount: 50,
  },
  {
    id: 'pooling-02',
    kind: 'pooling',
    tests: 'Freedom Unlimited without a Sapphire card',
    cards: ids('chase-freedom-unlimited', 'citi-double-cash'),
    valuation: 'points-heavy',
    merchant: 'Etsy',
    amount: 50,
  },
  {
    id: 'pooling-03',
    kind: 'pooling',
    tests: 'Gold at a supermarket when points are worth more',
    cards: ids('amex-gold', 'amex-blue-cash-preferred'),
    valuation: 'points-heavy',
    merchant: 'Kroger',
    amount: 100,
  },
  {
    id: 'pooling-04',
    kind: 'pooling',
    tests: 'Freedom Flex pooled with Sapphire Reserve, no bonus here',
    cards: ids(
      'chase-freedom-flex',
      'chase-sapphire-reserve',
      'citi-double-cash',
    ),
    valuation: 'points-heavy',
    merchant: 'Home Depot',
    amount: 100,
  },

  // Online versus in store.
  {
    id: 'online-01',
    kind: 'online',
    tests: 'Walmart.com counts as online retail on Blue Cash Everyday',
    cards: ids('amex-blue-cash-everyday', 'citi-double-cash'),
    merchant: 'Walmart',
    amount: 80,
    channel: 'online',
  },
  {
    id: 'online-02',
    kind: 'online',
    tests: 'Walmart in store on Blue Cash Everyday',
    cards: ids('amex-blue-cash-everyday', 'citi-double-cash'),
    merchant: 'Walmart',
    amount: 80,
    channel: 'in_store',
  },
  {
    id: 'online-03',
    kind: 'online',
    tests: 'An online-only store',
    cards: ids('amex-blue-cash-everyday', 'chase-freedom-unlimited'),
    merchant: 'Chewy',
    amount: 45,
  },
  {
    id: 'online-04',
    kind: 'online',
    tests: 'Costco.com takes Mastercard but not Amex',
    cards: ids(
      'amex-blue-cash-everyday',
      'citi-double-cash',
      'chase-freedom-unlimited',
    ),
    memberships: ['costco'],
    merchant: 'Costco',
    amount: 200,
    channel: 'online',
  },
  {
    id: 'online-05',
    kind: 'online',
    tests: 'Grocery delivery ordered online',
    cards: ids(
      'chase-sapphire-preferred',
      'amex-blue-cash-preferred',
      'citi-double-cash',
    ),
    merchant: 'Amazon Fresh',
    amount: 90,
  },
]
