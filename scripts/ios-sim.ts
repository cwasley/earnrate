import { execFile, execFileSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { inflateSync } from 'node:zlib'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import { localToday } from '../src/engine/periods.ts'
import {
  appNewsProblems,
  currentNews,
  idsIn,
  type AppNews,
} from '../src/schema/app-news.ts'
import { WalletSchema, type Wallet } from '../src/schema/wallet.ts'
import { APP_NEWS_FILE, readAppNews, sitePathExists } from './app-news.ts'

// Drives the iPhone app in the Simulator: one Debug build reused by every
// step, the app's containers backed up and put back, appearance and text
// size, a debug screen opened with `-EarnrateOpen`, screenshots, and the
// launch-every-screen smoke run. `node scripts/ios-sim.ts help` lists it.

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const PROJECT = path.join(ROOT, 'ios', 'earnrate', 'earnrate.xcodeproj')
const DERIVED = path.join(ROOT, 'ios', 'earnrate', 'DerivedData')
const APP = path.join(
  DERIVED,
  'Build/Products/Debug-iphonesimulator/earnrate.app',
)
const WIDGETS = 'PlugIns/earnrateWidgets.appex'
// Written after each successful build: xcodebuild leaves files it didn't
// need to rebuild with their old times.
const STAMP = path.join(DERIVED, 'built-at')
const BUNDLE = 'dev.earnrate.app'
const GROUP = 'group.dev.earnrate.app'
const REPORTS = path.join(homedir(), 'Library/Logs/DiagnosticReports')
const REVIEW = path.join(homedir(), 'Desktop/earnrate_review/ios')

const run = promisify(execFile)

// Short names for the phones; any simulator name or UDID works too. The
// smoke run uses DEFAULT_PHONES unless `--phones` names others: the Duo is
// opt-in.
export const PHONES: Record<string, string> = {
  '17e': 'iPhone 17e',
  '18pm': 'iPhone 18 Pro Max',
  duo: 'iPhone Duo',
}
export const DEFAULT_PHONES = ['17e', '18pm']

const SIZES: Record<string, string> = {
  xs: 'extra-small',
  s: 'small',
  m: 'medium',
  default: 'large',
  xl: 'extra-large',
  xxl: 'extra-extra-large',
  xxxl: 'extra-extra-extra-large',
  ax1: 'accessibility-medium',
  ax2: 'accessibility-large',
  ax3: 'accessibility-extra-large',
  ax4: 'accessibility-extra-extra-large',
  ax5: 'accessibility-extra-extra-extra-large',
}

export type Screen = {
  name: string
  open: string | null
  wallet?: WalletName
  // Seconds to wait before the screenshot, for a screen that animates.
  wait?: number
  // More launch arguments, such as a trip saved for this launch.
  args?: string[]
}

// A trip saved for one launch (`-EarnrateTrip`), its days counted from
// today so it never goes stale: one ahead, and one under way.
function tripArgs(country: string, from: number, to: number): string[] {
  const day = (n: number) =>
    new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
  return ['-EarnrateTrip', `${country}:${day(from)}:${day(to)}:remind`]
}

// A cruise saved for one launch: its line (`-` for another), where it
// sails from and its ports (`+` between them).
function cruiseArgs(
  country: string,
  from: number,
  to: number,
  cruise: string,
): string[] {
  const [flag = '', trip = ''] = tripArgs(country, from, to)
  return [flag, `${trip}:cruise=${cruise}`]
}

// A trip saved before this launch whose back day was yesterday, as
// `TripStore` stores it (`savedTrip`, a launch argument as plist data), so
// the launch forgets it the way a phone does the day after a trip.
function endedTripArgs(): string[] {
  const day = (n: number) => {
    const d = new Date(Date.now() + n * 86_400_000)
    return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }
  const trip = { country: 'JP', from: day(-10), to: day(-1), remind: true }
  return [
    '-savedTrip',
    `<${Buffer.from(JSON.stringify(trip)).toString('hex')}>`,
  ]
}

type WalletName =
  | 'empty'
  | 'one'
  | 'nine'
  | 'smoke'
  | 'trip'
  | 'offers'
  | 'offers-todo'
  | 'deals'
  | 'deals-six'

// Partner's cards kept for one launch (`-EarnratePartner`).
const PARTNER = [
  '-EarnratePartner',
  'capital-one-savor,capital-one-quicksilver',
]
// The Who pays? mockups' Joe: Savor wins dining against no one in the smoke
// wallet, and the Costco Visa wins gas against the mockups' three cards.
const JOE = [
  '-EarnratePartner',
  'capital-one-savor,citi-costco-anywhere-visa',
  '-EarnratePartnerName',
  'Joe',
]

const STORE_ALERTS = ['-storeNudgesOn', 'YES']
const WATCH_BOOKING = ['-EarnrateWatchBooking', 'YES']

// A Deals screen from the made-up deals in DealsFixtures.swift.
const deals = (name: string, open: string, more: Partial<Screen> = {}) => ({
  name: `deals-${name}`,
  open: `deals:${open}`,
  wallet: 'deals' as const,
  wait: 6,
  ...more,
})

// Every screen `-EarnrateOpen` reaches (AppModel.openForScreenshot), with
// the welcome a fresh install shows.
export const SCREENS: Screen[] = [
  { name: 'welcome', open: null, wallet: 'empty' },
  { name: 'wallet-sheet', open: 'wallet:sheet' },
  { name: 'wallet-sheet-all', open: 'wallet:sheet-all' },
  { name: 'wallet-plans', open: 'wallet:plans' },
  { name: 'wallet-plans-empty', open: 'wallet:plans', wallet: 'empty' },
  { name: 'wallet-deck', open: 'wallet:deck', wait: 10 },
  {
    name: 'offer-store-alerts',
    open: 'wallet',
    wallet: 'offers',
    args: ['-EarnrateOfferDays', '1'],
  },
  {
    name: 'offer-card-changes',
    open: 'wallet',
    wallet: 'offers',
    args: ['-EarnrateOfferDays', '3', '-storeNudgesOfferDismissed', 'YES'],
  },
  {
    name: 'offer-big-card-news',
    open: 'cards',
    wallet: 'empty',
    args: ['-EarnrateOfferDays', '5', '-welcomed', 'YES'],
  },
  {
    name: 'offer-deadlines-todo',
    open: 'wallet:offer-todo',
    wallet: 'offers-todo',
    wait: 7,
    args: ['-EarnrateOfferDays', '1', '-storeNudgesOfferDismissed', 'YES'],
  },
  {
    name: 'offer-deadlines-day-one',
    open: 'day-one:amex-gold',
    wallet: 'offers',
    args: ['-EarnrateOfferDays', '1', '-EarnrateOfferDayOne', 'amex-gold'],
  },
  {
    name: 'offer-settings',
    open: 'settings:news',
    wallet: 'offers',
    wait: 6,
    args: ['-EarnrateOfferDays', '1'],
  },
  { name: 'settings', open: 'settings' },
  { name: 'settings-notify', open: 'settings:news', wait: 6 },
  { name: 'settings-notify-off', open: 'settings:notify-off', wait: 6 },
  { name: 'settings-apple-pay', open: 'settings:apple-pay', wait: 6 },
  {
    name: 'settings-apple-pay-status',
    open: 'settings:apple-pay-status',
    wait: 6,
  },
  { name: 'settings-icloud', open: 'settings:icloud', wait: 6 },
  {
    name: 'settings-watch-purchases',
    open: 'settings:watch-purchases',
    wait: 6,
    args: WATCH_BOOKING,
  },
  {
    name: 'settings-watch-purchases-end',
    open: 'settings:watch-purchases-end',
    wait: 6,
    args: WATCH_BOOKING,
  },
  {
    name: 'settings-store-alerts-off',
    open: 'settings:store-alerts-off',
    wait: 6,
  },
  {
    name: 'settings-store-alerts-on',
    open: 'settings:store-alerts-on',
    wait: 6,
    args: STORE_ALERTS,
  },
  {
    name: 'settings-store-alerts-active',
    open: 'settings:store-alerts-active',
    wait: 6,
    args: STORE_ALERTS,
  },
  { name: 'store-alerts-intro', open: 'wallet:nudge-intro', wait: 6 },
  { name: 'my-spending', open: 'my-spending', wait: 10 },
  { name: 'my-spending-logged', open: 'my-spending:logged', wait: 10 },
  { name: 'who-pays-plans', open: 'who-pays:plans', wait: 6 },
  {
    name: 'who-pays-plans-partner',
    open: 'who-pays:plans:Dining:80',
    wait: 8,
    args: JOE,
  },
  {
    name: 'who-pays-plans-partner-gas',
    open: 'who-pays:plans:Gas:50',
    wait: 8,
    args: JOE,
  },
  { name: 'who-pays-share', open: 'who-pays:share', wait: 6 },
  { name: 'who-pays-code', open: 'who-pays:code', wait: 6 },
  {
    name: 'who-pays-partner-kept',
    open: 'who-pays:share',
    wait: 6,
    args: PARTNER,
  },
  {
    name: 'who-pays-partner-details',
    open: 'who-pays:details',
    wait: 6,
    args: PARTNER,
  },
  { name: 'who-pays-keep', open: 'who-pays:keep:Dining:80', wait: 8 },
  {
    name: 'who-pays-replace',
    open: 'who-pays:keep:Dining:80',
    wait: 8,
    args: ['-EarnratePartner', 'chase-sapphire-preferred,amex-gold'],
  },
  { name: 'who-pays', open: 'who-pays:friend', wait: 6 },
  { name: 'who-pays-dining', open: 'who-pays:friend:Dining:80', wait: 8 },
  { name: 'who-pays-same', open: 'who-pays:same:Groceries:120', wait: 8 },
  { name: 'who-pays-empty', open: 'who-pays:empty:Gas:40', wait: 8 },
  { name: 'who-pays-invalid', open: 'who-pays:invalid:Dining', wait: 8 },
  {
    name: 'who-pays-partner',
    open: 'who-pays:partner:Costco:200',
    wait: 8,
    args: PARTNER,
  },
  {
    name: 'who-pays-partner-named',
    open: 'who-pays:partner:Dining:80',
    wait: 20,
    args: [...PARTNER, '-EarnratePartnerName', 'Sam'],
  },
  {
    name: 'who-pays-partner-details-named',
    open: 'who-pays:details',
    wait: 6,
    args: [...PARTNER, '-EarnratePartnerName', 'Sam'],
  },
  {
    name: 'who-pays-keep-named',
    open: 'who-pays:keep:Dining:80:Joe',
    wait: 8,
  },
  {
    name: 'who-pays-friend-named',
    open: 'who-pays:friend:Dining:80:Alex',
    wait: 8,
  },
  { name: 'who-pays-link', open: 'who-pays:link', wait: 6 },
  { name: 'who-pays-bad-link', open: 'who-pays:bad-link', wait: 6 },
  { name: 'easy', open: 'easy', wait: 8 },
  { name: 'easy-details', open: 'easy:details', wait: 8 },
  { name: 'easy-spending', open: 'easy:spending', wait: 10 },
  { name: 'easy-on', open: 'easy:on', wait: 10 },
  { name: 'easy-no-cards', open: 'easy', wallet: 'empty', wait: 20 },
  { name: 'easy-add', open: 'easy:add', wallet: 'empty', wait: 24 },
  { name: 'wallet-easy', open: 'easy:wallet', wait: 10 },
  { name: 'easy-full-sheet', open: 'easy:full', wait: 10 },
  { name: 'day-one', open: 'day-one:amex-gold', wallet: 'one', wait: 10 },
  {
    name: 'day-one-credit',
    open: 'day-one:amex-gold#credit=resy',
    wallet: 'one',
    wait: 6,
  },
  {
    name: 'day-one-preview',
    open: 'day-one:chase-sapphire-preferred#preview',
    wallet: 'one',
    wait: 6,
  },
  {
    name: 'day-one-offer',
    open: 'day-one:amex-gold#offer',
    wallet: 'one',
    wait: 8,
  },
  {
    name: 'day-one-editor',
    open: 'day-one:amex-gold#editor',
    wallet: 'one',
    wait: 8,
  },
  {
    name: 'day-one-invite',
    open: 'day-one-invite:amex-gold',
    wallet: 'one',
    wait: 6,
  },
  { name: 'welcome-back', open: 'welcome-back', wait: 6 },
  { name: 'welcome-back-add', open: 'welcome-back:add', wait: 6 },
  { name: 'welcome-back-same', open: 'welcome-back:same', wait: 6 },
  { name: 'welcome-back-keep', open: 'welcome-back:keep', wait: 6 },
  { name: 'welcome-back-spending', open: 'welcome-back:spending', wait: 6 },
  { name: 'purchases', open: 'purchases' },
  {
    name: 'card-marriott-business',
    open: 'card:amex-marriott-bonvoy-business',
  },
  { name: 'card-sapphire-preferred', open: 'card:chase-sapphire-preferred' },
  { name: 'card-platinum', open: 'card:amex-platinum' },
  { name: 'card-fee', open: 'card:amex-gold#fee' },
  {
    name: 'card-fee-more',
    open: 'card:amex-delta-skymiles-reserve#fee&more&at=perks',
  },
  {
    name: 'compare-marriott-delta',
    open: 'compare:amex-marriott-bonvoy-business,amex-delta-skymiles-platinum',
  },
  {
    name: 'compare-sapphire-gold',
    open: 'compare:chase-sapphire-preferred,amex-gold',
  },
  { name: 'answer-hertz-300', open: 'answer:Hertz 300' },
  { name: 'answer-restaurants', open: 'answer:Restaurants' },
  {
    name: 'answer-both',
    open: 'answer:Restaurants',
    wait: 8,
    args: PARTNER,
  },
  {
    name: 'answer-both-no-cards',
    open: 'answer:Gas',
    wallet: 'empty',
    wait: 8,
    args: PARTNER,
  },
  { name: 'answer-taxes-5000', open: 'answer:taxes 5000' },
  { name: 'answer-whole-foods', open: 'answer:Whole Foods' },
  { name: 'brief-whole-foods', open: 'brief:Whole Foods' },
  { name: 'next', open: 'next' },
  { name: 'next-plans', open: 'next:plans' },
  { name: 'next-offers', open: 'next:offers' },
  { name: 'setups', open: 'setups', wait: 12 },
  { name: 'setups-members', open: 'setups:members', wait: 12 },
  { name: 'setups-pairs', open: 'setups:pairs', wait: 12 },
  { name: 'big', open: 'big' },
  { name: 'travel', open: 'travel' },
  { name: 'trip-abroad', open: 'travel', wallet: 'trip', wait: 8 },
  { name: 'trip-us', open: 'travel:us', wallet: 'trip', wait: 8 },
  { name: 'trip-there', open: 'travel:there', wallet: 'trip', wait: 8 },
  { name: 'trip-none', open: 'travel', wallet: 'empty', wait: 12 },
  { name: 'trip-none-us', open: 'travel:us', wallet: 'empty', wait: 12 },
  { name: 'trip-dates', open: 'travel:dates', wallet: 'trip', wait: 8 },
  ...(
    [
      ['trip-cruise', 'travel'],
      ['trip-cruise-onboard', 'travel:cruise#onboard'],
      ['trip-cruise-port', 'travel:cruise#port'],
      ['trip-cruise-excursions', 'travel:cruise#excursions'],
      ['trip-cruise-book', 'travel:cruise#book'],
      ['trip-cruise-dates', 'travel:dates'],
      ['trip-cruise-line', 'travel:dates-line'],
    ] as const
  ).map(([name, open]) => ({
    name,
    open,
    wallet: 'trip' as const,
    wait: 8,
    args: cruiseArgs('BS', 10, 17, 'royal-caribbean/US/BS+MX'),
  })),
  {
    name: 'trip-cruise-alaska',
    open: 'travel:cruise#port',
    wallet: 'trip',
    wait: 8,
    args: cruiseArgs('CA', 10, 17, 'royal-caribbean/US/US+CA'),
  },
  {
    name: 'trip-cruise-there',
    open: 'travel',
    wallet: 'trip',
    wait: 8,
    args: cruiseArgs('IT', -2, 5, 'msc-cruises/IT/ES+FR'),
  },
  ...(
    [
      ['trip-cruise-onboard-ncl', 'norwegian-cruise-line/US/BS+MX', 'BS'],
      ['trip-cruise-onboard-msc', 'msc-cruises/IT/ES+FR', 'IT'],
    ] as const
  ).map(([name, cruise, country]) => ({
    name,
    open: 'travel:cruise#onboard',
    wallet: 'trip' as const,
    wait: 8,
    args: cruiseArgs(country, 10, 17, cruise),
  })),
  ...(
    [
      ['trip-cruise-mixed', 'travel', 10, 20],
      ['trip-cruise-mixed-dates', 'travel:dates', 10, 20],
      ['trip-cruise-mixed-there', 'travel', -1, 9],
    ] as const
  ).map(([name, open, from, to]) => ({
    name,
    open,
    wallet: 'trip' as const,
    wait: 8,
    args: cruiseArgs('IT', from, to, 'msc-cruises/IT/ES+FR/3'),
  })),
  {
    name: 'trip-cruise-none',
    open: 'travel',
    wallet: 'empty',
    wait: 12,
    args: cruiseArgs('BS', 10, 17, '-/US/BS+MX'),
  },
  {
    name: 'trip-dates-filled',
    open: 'travel:dates',
    wallet: 'trip',
    wait: 8,
    args: tripArgs('JP', 10, 20),
  },
  {
    name: 'trip-saved',
    open: 'travel',
    wallet: 'trip',
    wait: 8,
    args: tripArgs('JP', 10, 20),
  },
  {
    name: 'trip-saved-us',
    open: 'travel',
    wallet: 'trip',
    wait: 8,
    args: tripArgs('US', 10, 20),
  },
  {
    name: 'trip-there-dates',
    open: 'travel',
    wallet: 'trip',
    wait: 8,
    args: tripArgs('JP', -2, 5),
  },
  {
    name: 'wallet-trip-tile',
    open: 'wallet:plans',
    wallet: 'trip',
    wait: 8,
    args: tripArgs('JP', 10, 20),
  },
  {
    name: 'wallet-trip-tile-cruise',
    open: 'wallet:plans',
    wallet: 'trip',
    wait: 8,
    args: cruiseArgs('BS', 10, 17, 'royal-caribbean/US/BS+MX'),
  },
  {
    name: 'wallet-trip-tile-now',
    open: 'wallet:plans',
    wallet: 'trip',
    wait: 8,
    args: tripArgs('JP', -2, 5),
  },
  {
    name: 'trip-ended',
    open: 'travel',
    wallet: 'trip',
    wait: 8,
    args: endedTripArgs(),
  },
  { name: 'protection-phone', open: 'protection:phone' },
  { name: 'protection-rental', open: 'protection:rental' },
  { name: 'bills', open: 'bills' },
  { name: 'cards', open: 'cards' },
  { name: 'store', open: 'store' },
  { name: 'here', open: 'here', wait: 12 },
  { name: 'here-shopping', open: 'here:store-alerts-active' },
  { name: 'widgets-lock', open: 'widgets:lock' },
  { name: 'widgets-home', open: 'widgets:home' },
  { name: 'widgets-easy', open: 'widgets:easy', wait: 10 },
  { name: 'widgets-bonus', open: 'widgets:bonus' },
  { name: 'widgets-bonus-home', open: 'widgets:bonus-home' },
  { name: 'widgets-shopping', open: 'widgets:shopping' },
  { name: 'widgets-shopping-more', open: 'widgets:shopping-more' },
  { name: 'widgets-shopping-island', open: 'widgets:shopping-island' },
  {
    name: 'shopping-two-stores-lock',
    open: 'widgets:shopping-two-stores',
    args: ['-EarnrateShoppingDemo', 'two-stores'],
  },
  {
    name: 'shopping-two-stores-island',
    open: 'widgets:shopping-island-two-stores',
    args: ['-EarnrateShoppingDemo', 'two-stores'],
  },
  { name: 'badges', open: 'debug:badges' },
  { name: 'score', open: 'debug:score' },
  { name: 'score-credits', open: 'debug:score-credits' },
  { name: 'score-moved', open: 'debug:score-moved', wait: 10 },
  { name: 'score-picture', open: 'debug:score-picture', wait: 10 },
  { name: 'score-mint', open: 'debug:score-mint', wait: 10 },
  { name: 'score-minting', open: 'debug:score-minting', wait: 6 },
  { name: 'score-start-over', open: 'debug:score-start-over', wait: 6 },
  { name: 'score-recalc', open: 'debug:score-recalc', wait: 6 },
  { name: 'score-recalc-roll', open: 'debug:score-recalc-roll', wait: 10 },
  {
    name: 'score-recalc-quick-roll',
    open: 'debug:score-recalc-quick-roll',
    wait: 6,
  },
  { name: 'score-card-zero', open: 'debug:score-card-zero', wait: 6 },
  { name: 'credits-back', open: 'credits-back', wait: 10 },
  { name: 'wallet-worth', open: 'wallet:worth', wait: 8 },
  { name: 'raise-your-score', open: 'score:raise', wait: 10 },
  deals('wallet-add', 'none'),
  deals('wallet-add-six', 'none', { wallet: 'deals-six' }),
  deals('wallet', 'full'),
  deals('wallet-six', 'full', { wallet: 'deals-six' }),
  deals('wallet-month', 'month'),
  deals('wallet-damaged', 'damaged'),
  deals('list', 'full#list'),
  deals('list-added', 'full#list=added'),
  deals('list-search', 'full#list=?harb'),
  deals('list-hidden', 'full#list=hide'),
  deals('list-old', 'old#list'),
  deals('list-unclear', 'unclear#list'),
  deals('list-damaged', 'damaged#list'),
  deals('sheet-first', 'none#sheet'),
  deals('sheet-next', 'chase#sheet'),
  deals('sheet-done', 'full#sheet'),
  deals('sheet-month', 'month#sheet'),
  deals('sheet-unread', 'unread#sheet'),
  deals('sheet-damaged', 'damaged#sheet'),
  deals('settings', 'full#settings'),
  deals('answer-added', 'full#answer=Oak & Ember'),
  deals('answer-not-added', 'full#answer=Harbor Drug@drugstore'),
  deals('answer-lines', 'full#lines=Harbor Drug@drugstore'),
  deals('answer-other-card', 'full#answer=Northside Pets@'),
  deals('answer-old', 'old#answer=Bluebird Coffee@'),
  deals('answer-sure', 'full#answer=Little Fox Books@gas@62'),
  deals('answer-unclear', 'unclear#answer=Harbor Drug@drugstore'),
  deals('answer-worked', 'full#worked=Harbor Drug@drugstore'),
  deals('answer-just-added', 'full#added=Harbor Drug@drugstore'),
  deals('answer-just-hidden', 'full#hide=Harbor Drug@drugstore'),
  deals('siri-yes', 'full#siri=Harbor Drug'),
  deals('siri-none', 'full#siri=Fern Bakery'),
]

// --- simctl ---------------------------------------------------------------

async function simctl(args: string[], timeout = 60_000): Promise<string> {
  const { stdout } = await run('xcrun', ['simctl', ...args], {
    timeout,
    maxBuffer: 64 * 1024 * 1024,
  })
  return stdout
}

async function attempt(
  args: string[],
  timeout = 30_000,
): Promise<string | null> {
  try {
    return await simctl(args, timeout)
  } catch {
    return null
  }
}

type Device = {
  udid: string
  name: string
  state: string
  isAvailable: boolean
}

export async function device(given: string): Promise<Device> {
  const name = PHONES[given] ?? given
  const list = JSON.parse(await simctl(['list', 'devices', '-j'])) as {
    devices: Record<string, Device[]>
  }
  const all = Object.entries(list.devices)
    .sort(([a], [b]) => b.localeCompare(a, 'en', { numeric: true }))
    .flatMap(([, ds]) => ds)
    .filter((d) => d.isAvailable)
  const found =
    all.find((d) => d.udid === given) ?? all.find((d) => d.name === name)
  if (!found)
    throw new Error(`No available simulator named or numbered "${given}".`)
  return found
}

async function state(udid: string): Promise<string> {
  const list = JSON.parse(await simctl(['list', 'devices', '-j'])) as {
    devices: Record<string, Device[]>
  }
  return (
    Object.values(list.devices)
      .flat()
      .find((d) => d.udid === udid)?.state ?? 'Unknown'
  )
}

export async function boot(udid: string): Promise<boolean> {
  const was = await state(udid)
  if (was !== 'Booted') await attempt(['boot', udid], 120_000)
  await simctl(['bootstatus', udid, '-b'], 240_000)
  return was === 'Booted'
}

export async function shutdown(udid: string): Promise<void> {
  if ((await state(udid)) !== 'Shutdown')
    await attempt(['shutdown', udid], 120_000)
}

// simctl can name a data container that is no longer on disk after a reset.
async function container(udid: string, kind: string): Promise<string | null> {
  const dir =
    (await attempt(['get_app_container', udid, BUNDLE, kind]))?.trim() || null
  return dir !== null && existsSync(dir) ? dir : null
}

async function terminate(udid: string): Promise<void> {
  await attempt(['terminate', udid, BUNDLE])
}

// --- build and install ----------------------------------------------------

function newest(dir: string, skip: (p: string) => boolean): number {
  let latest = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name)
    if (skip(p)) continue
    latest = Math.max(
      latest,
      entry.isDirectory() ? newest(p, skip) : statSync(p).mtimeMs,
    )
  }
  return latest
}

export function buildInput(file: string): boolean {
  return !(
    file.includes('xcuserdata') ||
    file.endsWith('.DS_Store') ||
    file.endsWith('.md')
  )
}

// Without Metadata.appintents the system knows none of the bundle's intents:
// the Card for here control does nothing and the Lock Screen widget stays a
// placeholder.
export function missingIntents(app: string): string[] {
  return [app, path.join(app, WIDGETS)]
    .filter((bundle) => !existsSync(path.join(bundle, 'Metadata.appintents')))
    .map((bundle) => path.basename(bundle))
}

// The app is rebuilt when anything under ios/ or the engine's sources is
// newer than it; `force` rebuilds anyway.
export function stale(): boolean {
  if (!existsSync(APP) || !existsSync(STAMP)) return true
  const built = statSync(STAMP).mtimeMs
  const skip = (p: string) =>
    p.startsWith(DERIVED) ||
    !buildInput(p) ||
    p.startsWith(path.join(ROOT, 'ios', 'earnrate', 'earnrate', 'Engine'))
  return [
    path.join(ROOT, 'ios'),
    path.join(ROOT, 'src'),
    path.join(ROOT, 'data'),
  ].some((dir) => newest(dir, skip) > built)
}

export function build(force = false): void {
  if (!force && !stale() && missingIntents(APP).length === 0) {
    console.log(`Build is current: ${APP}`)
    return
  }
  console.log('Building the engine and the Debug app…')
  execFileSync('node', [path.join(ROOT, 'scripts', 'build-ios-engine.ts')], {
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  const began = new Date()
  const log = xcodebuild()
  const missing = missingIntents(APP)
  if (missing.length > 0) {
    console.log(
      `No App Intents metadata in ${missing.join(' or ')}: rebuilding clean…`,
    )
    rmSync(path.join(DERIVED, 'Build'), { recursive: true, force: true })
    xcodebuild()
    const still = missingIntents(APP)
    if (still.length > 0)
      throw new Error(
        `A clean Debug build still has no App Intents metadata (Metadata.appintents) in ${still.join(' or ')}, so the Card for here control and the Lock Screen widget won't work (log: ${log})`,
      )
  }
  writeFileSync(STAMP, `${began.toISOString()}\n`)
  utimesSync(STAMP, began, began)
  console.log(`Built ${APP}`)
}

// Signed as plain xcodebuild signs for the simulator (ad hoc, with the
// entitlements); never CODE_SIGNING_ALLOWED=NO, or WidgetKit stops the
// unsigned widget extension (ios/CLAUDE.md). ENABLE_DEBUG_DYLIB=NO: with it,
// the tiny __preview.dylib links last and overwrites the linker's dependency
// file, so a build with nothing to compile finds no AppIntents.framework and
// leaves out Metadata.appintents.
function xcodebuild(): string {
  const log = path.join(DERIVED, 'build.log')
  mkdirSync(DERIVED, { recursive: true })
  try {
    const out = execFileSync(
      'xcodebuild',
      [
        '-project',
        PROJECT,
        '-scheme',
        'earnrate',
        '-configuration',
        'Debug',
        '-destination',
        'generic/platform=iOS Simulator',
        '-derivedDataPath',
        DERIVED,
        'ENABLE_DEBUG_DYLIB=NO',
        'build',
      ],
      { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 20 * 60_000 },
    )
    writeFileSync(log, out)
  } catch (e) {
    const out = (e as { stdout?: string }).stdout ?? ''
    writeFileSync(log, out)
    const errors = out.split('\n').filter((l) => / error: /.test(l))
    throw new Error(
      `xcodebuild failed (log: ${log})\n${errors.slice(0, 20).join('\n')}`,
      { cause: e },
    )
  }
  return log
}

export async function install(udid: string): Promise<void> {
  if (!existsSync(APP))
    throw new Error('No build yet: run `node scripts/ios-sim.ts build`.')
  await terminate(udid)
  dataPaths.delete(udid)
  await simctl(['install', udid, APP], 180_000)
}

// --- app state --------------------------------------------------------------

const LOCATION_CLIENT = 'idev.earnrate.app:'

// Location access lives outside the app's containers, in locationd's
// clients.plist: 4 is Always, 2 While Using, 1 denied.
function locationLevel(udid: string): number | null {
  const file = path.join(
    homedir(),
    'Library/Developer/CoreSimulator/Devices',
    udid,
    'data/Library/Caches/locationd/clients.plist',
  )
  if (!existsSync(file)) return null
  try {
    const json = execFileSync('plutil', ['-convert', 'json', '-o', '-', file], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const client = (
      JSON.parse(json) as Record<string, { Authorization?: number }>
    )[LOCATION_CLIENT]
    return client?.Authorization ?? null
  } catch {
    return null
  }
}

async function setLocationLevel(
  udid: string,
  level: number | null,
): Promise<void> {
  if (level === 4)
    await attempt(['privacy', udid, 'grant', 'location-always', BUNDLE])
  else if (level === 2)
    await attempt(['privacy', udid, 'grant', 'location', BUNDLE])
  else if (level === 1)
    await attempt(['privacy', udid, 'revoke', 'location', BUNDLE])
  else await attempt(['privacy', udid, 'reset', 'location', BUNDLE])
}

type Saved = {
  appearance: string | null
  size: string | null
  location: number | null
  installed: boolean
}

async function current(
  udid: string,
  what: 'appearance' | 'content_size',
): Promise<string | null> {
  const out = (await attempt(['ui', udid, what]))?.trim()
  return out && !out.includes(' ') ? out : null
}

// Copies the app's data and app-group containers, and the settings this
// script changes, to `dir`.
export async function backup(udid: string, dir: string): Promise<void> {
  await boot(udid)
  await terminate(udid)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const data = await container(udid, 'data')
  const group = await container(udid, GROUP)
  if (data) cpSync(data, path.join(dir, 'data'), { recursive: true })
  if (group) cpSync(group, path.join(dir, 'group'), { recursive: true })
  const saved: Saved = {
    appearance: await current(udid, 'appearance'),
    size: await current(udid, 'content_size'),
    location: locationLevel(udid),
    installed: data !== null,
  }
  writeFileSync(
    path.join(dir, 'saved.json'),
    JSON.stringify(saved, null, 2) + '\n',
  )
  console.log(`Backed up ${udid} to ${dir}`)
}

const METADATA = '.com.apple.mobile_container_manager.metadata.plist'

function replaceContents(from: string, to: string): void {
  for (const entry of readdirSync(to)) {
    if (entry !== METADATA)
      rmSync(path.join(to, entry), { recursive: true, force: true })
  }
  for (const entry of readdirSync(from)) {
    if (entry !== METADATA)
      cpSync(path.join(from, entry), path.join(to, entry), { recursive: true })
  }
}

// Puts back what `backup` saved. The app's preferences are cached by the
// simulator's cfprefsd, so it's restarted after the files are back.
export async function restore(udid: string, dir: string): Promise<void> {
  const saved = JSON.parse(
    readFileSync(path.join(dir, 'saved.json'), 'utf8'),
  ) as Saved
  await boot(udid)
  await terminate(udid)
  if (!saved.installed) {
    await attempt(['uninstall', udid, BUNDLE], 120_000)
  } else {
    if (!(await container(udid, 'data'))) await install(udid)
    const data = await container(udid, 'data')
    const group = await container(udid, GROUP)
    if (data && existsSync(path.join(dir, 'data')))
      replaceContents(path.join(dir, 'data'), data)
    if (group && existsSync(path.join(dir, 'group')))
      replaceContents(path.join(dir, 'group'), group)
    await attempt(['spawn', udid, 'killall', 'cfprefsd'])
  }
  if (saved.appearance)
    await attempt(['ui', udid, 'appearance', saved.appearance])
  if (saved.size) await attempt(['ui', udid, 'content_size', saved.size])
  if (saved.installed) await setLocationLevel(udid, saved.location)
  await attempt(['location', udid, 'clear'])
  console.log(`Restored ${udid} from ${dir}`)
}

// A fresh install: new, empty containers, location allowed while using the
// app (so Card for here shows places, not a prompt), at a fixed spot.
export async function reset(udid: string): Promise<void> {
  await boot(udid)
  await terminate(udid)
  await attempt(['uninstall', udid, BUNDLE], 120_000)
  await install(udid)
  await simctl(['privacy', udid, 'grant', 'location', BUNDLE])
  await attempt(['location', udid, 'set', '37.7880,-122.4075'])
}

export async function look(
  udid: string,
  options: { appearance?: string | undefined; size?: string | undefined },
): Promise<void> {
  if (options.appearance) {
    if (!['light', 'dark'].includes(options.appearance))
      throw new Error(
        `Appearance is light or dark, not "${options.appearance}".`,
      )
    await simctl(['ui', udid, 'appearance', options.appearance])
  }
  if (options.size) {
    const size = SIZES[options.size] ?? options.size
    if (!Object.values(SIZES).includes(size))
      throw new Error(
        `Unknown text size "${options.size}": ${Object.keys(SIZES).join(', ')}.`,
      )
    await simctl(['ui', udid, 'content_size', size])
  }
}

// --- wallets ----------------------------------------------------------------

function quarter(day: Date): string {
  return `${String(day.getFullYear())}-Q${String(Math.floor(day.getMonth() / 3) + 1)}`
}

function daysAgo(n: number): string {
  return new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10)
}

// `nine` is wallet.example.yaml; `smoke` adds cards whose screens differ (a
// tracked welcome bonus, a hotel card's free night, a $695-fee card); `trip`
// is the trip page mockups' four cards. Any other name is a wallet JSON file.
export async function wallet(name: string): Promise<Wallet | null> {
  if (name === 'empty') return null
  if (name === 'one')
    return WalletSchema.parse({ cards: [{ id: 'amex-gold' }] })
  if (name === 'offers' || name === 'offers-todo')
    return WalletSchema.parse({
      cards: [
        {
          id: 'amex-gold',
          added: daysAgo(0),
          ...(name === 'offers-todo' && { anniversary: daysAgo(-10).slice(5) }),
        },
        { id: 'citi-double-cash' },
      ],
    })
  if (name === 'trip')
    return WalletSchema.parse({
      cards: [
        { id: 'sofi-unlimited-2' },
        { id: 'amex-gold' },
        { id: 'chase-sapphire-preferred' },
        { id: 'chase-freedom-flex' },
      ],
    })
  if (name === 'deals' || name === 'deals-six') {
    const cards = name === 'deals' ? 'three' : 'six'
    const file = `tests/fixtures/deals/wallet-${cards}.json`
    return WalletSchema.parse(
      JSON.parse(readFileSync(path.join(ROOT, file), 'utf8')),
    )
  }
  if (name !== 'nine' && name !== 'smoke')
    return WalletSchema.parse(JSON.parse(readFileSync(name, 'utf8')))
  const nine = await loadWallet(path.join(ROOT, 'wallet.example.yaml'))
  const cards = nine.cards.map((c) =>
    c.chosen
      ? { ...c, chosen: { ...c.chosen, period: quarter(new Date()) } }
      : c,
  )
  if (name === 'nine') return WalletSchema.parse({ ...nine, cards })
  return WalletSchema.parse({
    ...nine,
    cards: [
      ...cards.map((c) =>
        c.id === 'chase-sapphire-preferred'
          ? { ...c, bonus: { opened: daysAgo(20) } }
          : c,
      ),
      { id: 'amex-marriott-bonvoy-business' },
      { id: 'chase-southwest-performance-business' },
      { id: 'citi-costco-anywhere-visa' },
      { id: 'amex-platinum' },
    ],
  })
}

// The data container's path, asked once per install: the smoke run writes
// the wallet before every launch.
const dataPaths = new Map<string, string>()

async function putWallet(
  udid: string,
  w: Wallet | null,
  resetKept: boolean,
): Promise<void> {
  const data = dataPaths.get(udid) ?? (await container(udid, 'data'))
  if (!data) throw new Error('earnrate is not installed on this simulator.')
  dataPaths.set(udid, data)
  writeWallet(path.join(data, 'Library/Application Support'), w, resetKept)
}

export function writeWallet(
  support: string,
  w: Wallet | null,
  resetKept: boolean,
): void {
  if (resetKept)
    for (const kept of ['partner.json', 'easy-mode.json'])
      rmSync(path.join(support, kept), { force: true })
  const file = path.join(support, 'wallet.json')
  if (w === null) {
    rmSync(file, { force: true })
    return
  }
  mkdirSync(support, { recursive: true })
  writeFileSync(file, JSON.stringify(w))
}

// --- screens ----------------------------------------------------------------

export type Opened = { pid: number | null; error: string | null }

// Launches the app fresh on `open` (null: no debug screen), after putting
// the wallet in place when one is given; `args` are more launch arguments.
// The launch itself stops the app if it's running: one simctl call, not two.
export async function open(
  udid: string,
  screen: string | null,
  w?: Wallet | null,
  args: string[] = [],
  resetKept = false,
): Promise<Opened> {
  if (w !== undefined) await putWallet(udid, w, resetKept)
  try {
    const out = await simctl(
      [
        'launch',
        '--terminate-running-process',
        udid,
        BUNDLE,
        ...(screen === null ? [] : ['-EarnrateOpen', screen]),
        ...args,
      ],
      60_000,
    )
    const pid = Number(/:\s*(\d+)/.exec(out)?.[1])
    return { pid: Number.isFinite(pid) ? pid : null, error: null }
  } catch (e) {
    return {
      pid: null,
      error: (e as Error).message.split('\n')[0] ?? 'launch failed',
    }
  }
}

function alive(pid: number | null): boolean {
  if (pid === null) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const pause = (seconds: number) =>
  new Promise((resolve) => setTimeout(resolve, seconds * 1000))

export type Display = { id: string; label: string; pixels: number }

// The displays simctl lists when it refuses a screenshot without
// `--display`, as on the iPhone Duo: `--display=3  LCD-1 (primary-1) 2007x2853`.
export function displayChoices(message: string): Display[] {
  if (!message.includes('Cannot choose between')) return []
  return [...message.matchAll(/--display=(\S+)\s+(.*?)\s+(\d+)x(\d+)\s*$/gm)]
    .map((m) => ({
      id: m[1] ?? '',
      label: m[2] ?? '',
      pixels: Number(m[3]) * Number(m[4]),
    }))
    .filter((d) => d.id !== '')
}

// True when an 8-bit RGB or RGBA PNG is all black, as simctl draws a
// display that's off. Every PNG row filter leaves the color bytes of an
// all-black image at zero and turns anything else nonzero somewhere, so
// the filtered bytes are checked without undoing the filters.
export function blackPng(png: Buffer): boolean {
  const width = png.readUInt32BE(16)
  const depth = png[24]
  const channels = png[25] === 6 ? 4 : png[25] === 2 ? 3 : null
  if (depth !== 8 || channels === null) return false
  const parts: Buffer[] = []
  for (let at = 8; at + 8 <= png.length;) {
    const length = png.readUInt32BE(at)
    const kind = png.toString('ascii', at + 4, at + 8)
    if (kind === 'IDAT') parts.push(png.subarray(at + 8, at + 8 + length))
    if (kind === 'IEND') break
    at += 12 + length
  }
  const raw = inflateSync(Buffer.concat(parts))
  const row = 1 + width * channels
  for (let start = 0; start < raw.length; start += row)
    for (let i = start + 1; i < start + row; i += channels)
      if (raw[i] !== 0 || raw[i + 1] !== 0 || raw[i + 2] !== 0) return false
  return true
}

// On a foldable the largest display is the inner one, lit when the phone
// is open or half open.
export type Lit = { display: Display; all: Display[] }
export type Shot = (Lit & { side: 'inner' | 'outer' }) | null

function lit(display: Display, all: Display[]): Shot {
  const inner = all.every((d) => d.pixels <= display.pixels)
  return { display, all, side: inner ? 'inner' : 'outer' }
}

// simctl gives no posture and refuses a plain screenshot when a phone has
// more than one display, so each is captured and the one not black kept.
export async function shot(
  udid: string,
  file: string,
  on?: Lit,
): Promise<Shot> {
  mkdirSync(path.dirname(file), { recursive: true })
  if (on) {
    await simctl(
      ['io', udid, 'screenshot', `--display=${on.display.id}`, file],
      30_000,
    )
    return lit(on.display, on.all)
  }
  let choices: Display[]
  try {
    await simctl(['io', udid, 'screenshot', file], 30_000)
    return null
  } catch (e) {
    choices = displayChoices((e as Error).message)
    if (choices.length === 0) throw e
  }
  const each = (d: Display) => `${file}.display-${d.id}.png`
  try {
    // A display can take a moment to light after a fold or a boot.
    for (let tries = 0; tries < 6; tries++) {
      if (tries > 0) await pause(1)
      for (const d of choices)
        await simctl(
          ['io', udid, 'screenshot', `--display=${d.id}`, each(d)],
          30_000,
        )
      const on = choices.filter((d) => !blackPng(readFileSync(each(d))))
      const [only] = on
      if (only && on.length === 1) {
        renameSync(each(only), file)
        return lit(only, choices)
      }
    }
  } finally {
    for (const d of choices) rmSync(each(d), { force: true })
  }
  throw new Error(
    `Not one lit display on ${udid} to screenshot: ${choices.map((d) => `${d.id} ${d.label}`).join(', ')}.`,
  )
}

// --- announcements ------------------------------------------------------------

// Written by the Debug app when `-EarnrateNewsSoon`'s announcement shows
// (AppDelegate's willPresent), and when `news-clear` has taken back what
// the preview set.
const NEWS_SHOWN = 'Library/Caches/news-soon-shown'
const NEWS_CLEARED = 'Library/Caches/news-cleared'

// A pending notification lives outside the app's containers, so `restore`
// can't take back the 9 am announcement the preview booked: the app turns
// announcements off (removing it) first, then `restore` puts back the
// records that booked it.
async function clearNews(udid: string, base: string): Promise<void> {
  const data = await container(udid, 'data')
  if (!data) return
  const cleared = path.join(data, NEWS_CLEARED)
  rmSync(cleared, { force: true })
  const opened = await open(udid, 'news-clear', undefined, [
    '-EarnrateCardData',
    base,
  ])
  let waited = 0
  while (!opened.error && !existsSync(cleared) && waited < 30) {
    await pause(0.5)
    waited += 0.5
  }
  await terminate(udid)
  if (!existsSync(cleared))
    console.log(
      `The preview's announcement may still be waiting for 9 am on ${udid}: ${opened.error ?? 'the app did not confirm it was taken back'}. Turn News from earnrate off and on in Settings to clear it.`,
    )
}

// One entry of site/app-news.yaml (or a draft `file`), checked as the
// site build checks it: `id`, or the first still current.
export async function newsEntry(options: {
  file?: string | undefined
  id?: string | undefined
  anyCard?: boolean
}): Promise<AppNews[number]> {
  const news = await readAppNews(options.file)
  const today = localToday()
  const entry = options.id
    ? news.find((n) => n.id === options.id)
    : currentNews(news, today)[0]
  if (!entry)
    throw new Error(
      options.id
        ? `No entry ${options.id} in ${options.file ?? APP_NEWS_FILE}.`
        : `No entry in ${options.file ?? APP_NEWS_FILE} ends today or later: add one, or pass --file <draft.yaml>.`,
    )
  if (entry.ends < today)
    throw new Error(`${entry.id} ended on ${entry.ends}: nothing would show.`)
  const catalog = await loadCatalog()
  const out = path.join(ROOT, 'site-dist')
  if (!existsSync(out))
    console.log(
      'site-dist is not built: the page an entry links to is not checked.',
    )
  const problems = appNewsProblems(
    [entry],
    {
      cards: new Set(catalog.cards.map((c) => c.id)),
      ids: idsIn(catalog),
      hasPath: existsSync(out) ? sitePathExists(out) : () => true,
    },
    today,
  ).filter((p) => !(options.anyCard && p.includes('names an unknown card')))
  if (problems.length > 0) throw new Error(problems.join('\n'))
  return entry
}

// Shows one announcement on a simulator now, not at 9 am: serves a version
// file holding only it from this Mac, launches the Debug app on it with
// announcements on and the first morning ten seconds out, screenshots the
// start (the prompt to allow notifications, the first time), the
// notification, and where its tap lands, then takes the announcement back
// and puts the phone back.
export async function previewNews(
  udid: string,
  options: {
    entry: AppNews[number]
    out: string
    label: string
    appearance?: string | undefined
    size?: string | undefined
    wallet?: Wallet | null
  },
): Promise<boolean> {
  const bundled = JSON.parse(
    readFileSync(
      path.join(ROOT, 'ios/earnrate/earnrate/Engine/catalog-version.json'),
      'utf8',
    ),
  ) as { format: number; version: string }
  const body = JSON.stringify({ ...bundled, news: [options.entry] })
  const server = createServer((req, res) => {
    const found = req.url === '/app/catalog-version.json'
    res.writeHead(found ? 200 : 404, { 'content-type': 'application/json' })
    res.end(found ? body : '')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/`
  const wasBooted = await boot(udid)
  const saved = path.join(tmpdir(), `earnrate-news-${String(process.pid)}`)
  await backup(udid, saved)
  const file = (what: string) =>
    path.resolve(options.out, `${options.label}-${what}.png`)
  try {
    await install(udid)
    await look(udid, { appearance: options.appearance, size: options.size })
    const data = await container(udid, 'data')
    if (!data) throw new Error('earnrate is not installed on this simulator.')
    const shown = path.join(data, NEWS_SHOWN)
    rmSync(shown, { force: true })
    const opened = await open(udid, 'news-tap', options.wallet, [
      '-EarnrateCardData',
      base,
      '-EarnrateNewsOn',
      'YES',
      '-EarnrateNewsSoon',
      'YES',
    ])
    if (opened.error) throw new Error(opened.error)
    // Before the announcement's ten seconds are up.
    await pause(8)
    await shot(udid, file('start'))
    console.log(file('start'))
    let waited = 0
    while (!existsSync(shown) && waited < 60) {
      await pause(0.5)
      waited += 0.5
    }
    if (!existsSync(shown)) {
      console.log(
        `No announcement arrived. If ${file('start')} shows the prompt, allow notifications for earnrate on this simulator and run it again; otherwise the entry's "for" may leave out the cards in the wallet used.`,
      )
      return false
    }
    await pause(1.2)
    await shot(udid, file('arrived'))
    console.log(file('arrived'))
    // The app taps it 6 seconds after it arrives; a page takes a moment.
    await pause(11)
    await shot(udid, file('tap'))
    console.log(file('tap'))
    return true
  } finally {
    await clearNews(udid, base)
    server.close()
    await restore(udid, saved)
    rmSync(saved, { recursive: true, force: true })
    if (!wasBooted) await shutdown(udid)
  }
}

// --- crash reports ------------------------------------------------------------

function reports(): Map<string, number> {
  const found = new Map<string, number>()
  const walk = (dir: string) => {
    if (!existsSync(dir)) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(p)
      else if (
        /^earnrate/.test(entry.name) &&
        /\.(ips|crash)$/.test(entry.name)
      )
        found.set(p, statSync(p).mtimeMs)
    }
  }
  walk(REPORTS)
  return found
}

type Crash = {
  file: string
  mine: boolean
  summary: string
  udid: string | null
  at: number
}

function newCrashes(before: Map<string, number>, udids: string[]): Crash[] {
  const crashes: Crash[] = []
  for (const [file, at] of reports()) {
    if (before.get(file) === at) continue
    const text = readFileSync(file, 'utf8')
    const udid = udids.find((u) => text.includes(u)) ?? null
    const mine = udid !== null
    const exception = /"exception"\s*:\s*\{[^}]*\}/.exec(text)?.[0] ?? ''
    crashes.push({
      file,
      mine,
      summary: exception.replace(/\s+/g, ' ').slice(0, 200),
      udid,
      at,
    })
  }
  return crashes
}

// The screen launched last on the crash's phone before its report was
// written.
function launchedBefore(crash: Crash, results: Result[]): string {
  const last = results
    .filter((r) => r.udid === crash.udid && r.at <= crash.at)
    .reduce<Result | null>((a, r) => (a === null || r.at > a.at ? r : a), null)
  return last ? `${last.phone} ${last.size} ${last.screen}` : 'unknown screen'
}

// --- the smoke run ------------------------------------------------------------

type Result = {
  phone: string
  udid: string
  size: string
  screen: string
  ok: boolean
  note: string
  at: number
}

// Ctrl-C stops after the screen in hand, so the phones still get their
// state back.
let stopping = false

async function smokePhone(
  phone: string,
  udid: string,
  sizes: string[],
  appearance: string,
  screens: Screen[],
  out: string,
  results: Result[],
  on: Lit | undefined,
): Promise<void> {
  const wallets = new Map<string, Wallet | null>()
  for (const s of screens) {
    const name = s.wallet ?? 'smoke'
    if (!wallets.has(name)) wallets.set(name, await wallet(name))
  }
  await look(udid, { appearance })
  for (const size of sizes) {
    await look(udid, { size })
    for (const s of screens) {
      if (stopping) return
      const at = Date.now()
      const opened = await open(
        udid,
        s.open,
        wallets.get(s.wallet ?? 'smoke') ?? null,
        s.args ?? [],
        true,
      )
      let ok = opened.error === null
      let note = opened.error ?? ''
      if (ok) {
        await pause(s.wait ?? 4)
        ok = alive(opened.pid)
        if (!ok) note = 'the app was gone before the screenshot'
      }
      const file = path.join(out, phone, size, `${s.name}.png`)
      if (ok) await shot(udid, file, on).catch(() => undefined)
      results.push({ phone, udid, size, screen: s.name, ok, note, at })
      console.log(
        `${ok ? 'ok  ' : 'FAIL'} ${phone} ${size} ${s.name}${note ? `: ${note}` : ''}`,
      )
    }
  }
  await terminate(udid)
}

export async function smoke(options: {
  phones: string[]
  sizes: string[]
  screens: Screen[]
  out: string
  build: boolean
  keepBooted: boolean
  posture: Posture
}): Promise<boolean> {
  const started = Date.now()
  process.on('SIGINT', () => {
    stopping = true
    console.log('Stopping after this screen; putting the phones back…')
  })
  if (options.build) build()
  const devices = await Promise.all(options.phones.map((p) => device(p)))
  mkdirSync(options.out, { recursive: true })
  console.log(
    `Smoke run: ${String(options.screens.length)} screens × ${options.sizes.join(', ')} on ${options.phones.join(', ')}`,
  )
  console.log(`Screenshots and the backup go to ${options.out}`)
  const wasBooted = new Map<string, boolean>()
  const screens = new Map<string, Lit | undefined>()
  const wrong = await Promise.all(
    devices.map(async (d) => {
      wasBooted.set(d.udid, await boot(d.udid))
      const probe = path.join(options.out, `.posture-${d.udid}.png`)
      const found = await shot(d.udid, probe).catch(() => null)
      rmSync(probe, { force: true })
      screens.set(d.udid, found ?? undefined)
      return found && found.side !== POSTURE_SIDE[options.posture]
        ? `${d.name} is ${found.side === 'inner' ? 'open' : 'closed'}, and --posture is ${options.posture}`
        : null
    }),
  )
  if (wrong.some((w) => w !== null))
    throw new Error(
      `${wrong.filter((w) => w !== null).join('; ')}. simctl can't fold a phone: set its posture in Simulator or with the iOS Simulator tools, or pass the other --posture, then run again. It's left booted.`,
    )
  const before = reports()
  const results: Result[] = []
  await Promise.all(
    devices.map(async (d, i) => {
      const on = screens.get(d.udid)
      const given = options.phones[i] ?? d.name
      const phone = on ? `${given}-${options.posture}` : given
      await backup(d.udid, path.join(options.out, 'backup', phone))
      try {
        await reset(d.udid)
        // One phone light, the other dark: both appearances in one run.
        const appearance = i % 2 === 0 ? 'light' : 'dark'
        await smokePhone(
          phone,
          d.udid,
          options.sizes,
          appearance,
          options.screens,
          options.out,
          results,
          on,
        )
      } finally {
        await restore(d.udid, path.join(options.out, 'backup', phone))
        if (!wasBooted.get(d.udid) && !options.keepBooted)
          await shutdown(d.udid)
      }
    }),
  )
  await pause(3)
  const crashes = newCrashes(
    before,
    devices.map((d) => d.udid),
  )
  const failed = results.filter((r) => !r.ok)
  const mine = crashes.filter((c) => c.mine)
  const minutes = ((Date.now() - started) / 60_000).toFixed(1)
  const lines = [
    `Smoke run ${new Date().toISOString()}, ${minutes} minutes`,
    `${String(results.length)} launches, ${String(failed.length)} failed; ${String(mine.length)} new earnrate crash reports from these phones`,
    ...failed.map((r) => `FAIL ${r.phone} ${r.size} ${r.screen}: ${r.note}`),
    ...mine.map(
      (c) => `CRASH ${launchedBefore(c, results)}: ${c.file} ${c.summary}`,
    ),
    ...crashes
      .filter((c) => !c.mine)
      .map((c) => `(another simulator's report, not counted) ${c.file}`),
  ]
  writeFileSync(path.join(options.out, 'summary.txt'), lines.join('\n') + '\n')
  writeFileSync(
    path.join(options.out, 'results.json'),
    JSON.stringify(results, null, 2) + '\n',
  )
  console.log(lines.join('\n'))
  console.log(`Screenshots: ${options.out}`)
  return failed.length === 0 && mine.length === 0
}

export type Posture = 'open' | 'closed'

// Half open lights the inner display too, so `open` covers it.
const POSTURE_SIDE: Record<Posture, 'inner' | 'outer'> = {
  open: 'inner',
  closed: 'outer',
}

// --- command line -------------------------------------------------------------

function flags(args: string[]): {
  rest: string[]
  get: (name: string) => string | undefined
  has: (name: string) => boolean
} {
  const rest: string[] = []
  const values = new Map<string, string>()
  const set = new Set<string>()
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? ''
    if (!a.startsWith('--')) {
      rest.push(a)
      continue
    }
    const [key, inline] = a.slice(2).split('=', 2) as [
      string,
      string | undefined,
    ]
    const next = args[i + 1]
    if (inline !== undefined) values.set(key, inline)
    else if (next !== undefined && !next.startsWith('--') && VALUED.has(key)) {
      values.set(key, next)
      i++
    } else set.add(key)
  }
  return {
    rest,
    get: (n) => values.get(n),
    has: (n) => set.has(n) || values.has(n),
  }
}

const VALUED = new Set([
  'out',
  'size',
  'sizes',
  'appearance',
  'wallet',
  'phones',
  'screens',
  'wait',
  'file',
  'id',
  'label',
  'posture',
])

// A smoke-run screen by its name (`answer-whole-foods`) or its
// `-EarnrateOpen` value (`answer:Whole Foods`).
export function knownScreen(given: string): Screen | undefined {
  return SCREENS.find((s) => s.name === given || s.open === given)
}

function stamp(): string {
  const d = new Date()
  const two = (n: number) => String(n).padStart(2, '0')
  return `${String(d.getFullYear())}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}`
}

const HELP = `Usage: node scripts/ios-sim.ts <command> …   (<phone>: 17e, 18pm, duo, a simulator name or UDID)

  build [--force]                 yarn ios:engine + Debug build into ios/earnrate/DerivedData (skipped when current);
                                  a build missing App Intents metadata is rebuilt clean
  boot <phone>                    boot and wait until it's ready
  install <phone>                 install the build
  reset <phone>                   fresh install (empty containers), location allowed, a fixed spot
  backup <phone> <dir>            copy the app's data and app-group containers, appearance, text size, location access
  restore <phone> <dir>           put them back
  look <phone> [--appearance light|dark] [--size default|xxxl|ax1…ax5]
  open <phone> [<screen>] [--wallet empty|one|nine|smoke|trip|<file.json>]
                                  relaunch on a debug screen: a name from \`screens\` or any -EarnrateOpen value;
                                  no screen opens the app as it is
  shot <phone> <file.png>         screenshot of the lit display (the Duo's inner one open, its outer one closed)
  shutdown <phone>
  screens                         list the smoke run's screens
  shoot <phone> <screen…> --out <dir> [--size …] [--appearance …] [--wallet …] [--wait 4]
                                  all of it: build if stale, back up, reset, open each screen, screenshot, restore
  news <phone> [--file <draft.yaml>] [--id <entry>] [--any-card] [--out <dir>] [--label news] [--size …] [--appearance …] [--wallet …]
                                  an announcement now, not at 9 am: the first current entry of site/app-news.yaml (or --id,
                                  or a draft file), checked as the build checks it (--any-card: a card the phone's data
                                  hasn't got yet), shown and tapped; screenshots <label>-start, -arrived and -tap
  smoke [--out <dir>] [--phones 17e,18pm] [--sizes default,xxxl,ax5] [--screens a,b] [--no-build] [--keep-booted]
        [--posture open|closed]
                                  launch every screen at each size on each phone; exits 1 on a launch that
                                  dies or a new earnrate crash report from these phones. The Duo runs only when
                                  named (--phones duo or 17e,duo); --posture (default open) is the posture it
                                  must already be in, which simctl can't set
  <command> --help                this list`

async function main(): Promise<number> {
  const [command = 'help', ...args] = process.argv.slice(2)
  const f = flags(args)
  if (f.has('help')) {
    console.log(HELP)
    return 0
  }
  const phone = async () => {
    const given = f.rest[0]
    if (!given)
      throw new Error('Name a phone: 17e, 18pm, a simulator name or a UDID.')
    return (await device(given)).udid
  }
  switch (command) {
    case 'build':
      build(f.has('force'))
      return 0
    case 'boot':
      await boot(await phone())
      return 0
    case 'install': {
      const udid = await phone()
      await boot(udid)
      await install(udid)
      return 0
    }
    case 'reset':
      await reset(await phone())
      return 0
    case 'backup':
    case 'restore': {
      const dir = f.rest[1]
      if (!dir) throw new Error(`${command} needs a folder.`)
      await (command === 'backup' ? backup : restore)(
        await phone(),
        path.resolve(dir),
      )
      return 0
    }
    case 'look': {
      const udid = await phone()
      await boot(udid)
      await look(udid, { appearance: f.get('appearance'), size: f.get('size') })
      return 0
    }
    case 'open': {
      const udid = await phone()
      await boot(udid)
      const given = f.get('wallet')
      const screen = f.rest[1]
      const known = screen === undefined ? undefined : knownScreen(screen)
      const named = given
      const opened = await open(
        udid,
        known ? known.open : (screen ?? null),
        named ? await wallet(named) : undefined,
      )
      if (opened.error) throw new Error(opened.error)
      return 0
    }
    case 'shot': {
      const file = f.rest[1]
      if (!file) throw new Error('shot needs a file name.')
      const taken = await shot(await phone(), path.resolve(file))
      if (taken) console.log(`${taken.side} display (${taken.display.label})`)
      return 0
    }
    case 'shutdown':
      await shutdown(await phone())
      return 0
    case 'screens':
      for (const s of SCREENS)
        console.log(
          `${s.name.padEnd(26)} ${s.open ?? '(no screen)'}${s.wallet ? `  wallet: ${s.wallet}` : ''}`,
        )
      return 0
    case 'shoot': {
      const udid = await phone()
      const out = f.get('out')
      if (!out) throw new Error('shoot needs --out <dir>.')
      build()
      const wasBooted = await boot(udid)
      const saved = path.resolve(out, '.backup')
      await backup(udid, saved)
      try {
        await reset(udid)
        await look(udid, {
          appearance: f.get('appearance'),
          size: f.get('size'),
        })
        const w = await wallet(f.get('wallet') ?? 'smoke')
        for (const screen of f.rest.slice(1)) {
          const known = knownScreen(screen)
          const opened = await open(
            udid,
            known ? known.open : screen,
            known?.wallet ? await wallet(known.wallet) : w,
            known?.args ?? [],
            true,
          )
          if (opened.error) throw new Error(opened.error)
          await pause(Number(f.get('wait') ?? known?.wait ?? 4))
          const file = path.resolve(
            out,
            `${known?.name ?? screen.replace(/[^\w-]+/g, '_')}.png`,
          )
          await shot(udid, file)
          console.log(file)
        }
      } finally {
        await restore(udid, saved)
        rmSync(saved, { recursive: true, force: true })
        if (!wasBooted) await shutdown(udid)
      }
      return 0
    }
    case 'news': {
      const entry = await newsEntry({
        file: f.get('file'),
        id: f.get('id'),
        anyCard: f.has('any-card'),
      })
      const udid = await phone()
      build()
      const given = f.get('wallet')
      const ok = await previewNews(udid, {
        entry,
        out: path.resolve(f.get('out') ?? path.join(REVIEW, 'news', stamp())),
        label: f.get('label') ?? 'news',
        appearance: f.get('appearance'),
        size: f.get('size'),
        ...(given ? { wallet: await wallet(given) } : {}),
      })
      return ok ? 0 : 1
    }
    case 'smoke': {
      const pick = f.get('screens')?.split(',')
      const screens = pick
        ? SCREENS.filter((s) => pick.includes(s.name))
        : SCREENS
      const posture = f.get('posture') ?? 'open'
      if (posture !== 'open' && posture !== 'closed')
        throw new Error(`--posture is open or closed, not "${posture}".`)
      const ok = await smoke({
        phones: f.get('phones')?.split(',') ?? DEFAULT_PHONES,
        posture,
        sizes: (f.get('sizes') ?? 'default,xxxl,ax5')
          .split(',')
          .map((s) => SIZES[s] ?? s),
        screens,
        out: path.resolve(f.get('out') ?? path.join(REVIEW, 'smoke', stamp())),
        build: !f.has('no-build'),
        keepBooted: f.has('keep-booted'),
      })
      return ok ? 0 : 1
    }
    default:
      console.log(HELP)
      return command === 'help' ? 0 : 2
  }
}

if (import.meta.url === `file://${process.argv[1] ?? ''}`) {
  main().then(
    (code) => process.exit(code),
    (e: unknown) => {
      console.error(e instanceof Error ? e.message : e)
      process.exit(1)
    },
  )
}
