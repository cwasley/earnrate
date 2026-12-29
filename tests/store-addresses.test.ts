import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { resolvePlace } from '../src/merchants/resolve.ts'

const catalog = await loadCatalog()
const stores = [...catalog.merchants.overrides, ...catalog.merchants.seed]
const find = (typed: string) => resolvePlace(catalog, typed, null)

describe('a web address finds its store', () => {
  test.each([
    ['netflix.com', 'netflix'],
    ['walgreens.com', 'walgreens'],
    ['chipotle.com', 'chipotle'],
    ['aldi.us', 'aldi'],
    ['7-eleven.com', 'seven-eleven'],
    ['amctheatres.com', 'amc'],
    ['youtube.com', 'youtube-premium'],
  ])('%s -> %s', (address, id) => {
    expect(find(address)).toMatchObject({
      merchantId: id,
      resolvedName: stores.find((m) => m.id === id)?.name,
    })
  })

  test.each([
    ['Macy’s.com', 'macys'],
    ["Macy's.com", 'macys'],
    ['Kohl’s.com', 'kohls'],
    ['Lowe’s.com', 'lowes'],
    ['https://www.McDonald’s.com/menu', 'mcdonalds'],
  ])('%s, typed with an apostrophe -> %s', (address, id) => {
    expect(find(address).merchantId).toBe(id)
  })

  test.each([
    'www.netflix.com',
    'https://www.netflix.com',
    'http://netflix.com/',
    'HTTPS://WWW.Netflix.COM/browse/genre?x=1#top',
    'netflix.com?ref=a',
    'netflix.com:443/browse',
    'https://me@netflix.com',
    'netflix.com/@me',
  ])('%s is Netflix', (address) => {
    expect(find(address).merchantId).toBe('netflix')
  })

  test('every address on file finds only its own store, however typed', () => {
    const wrong = stores.flatMap((m) =>
      m.domains.flatMap((d) =>
        [d, `https://www.${d}/a/b?c=d`, d.toUpperCase()]
          .filter((typed) => find(typed).merchantId !== m.id)
          .map((typed) => `${typed} -> ${find(typed).merchantId ?? 'none'}`),
      ),
    )
    expect(wrong).toEqual([])
  })
})

describe('an address that belongs to someone else', () => {
  test.each([
    'amc.com',
    'sonic.com',
    'bart.com',
    'path.com',
    'marathon.com',
    'sinclair.com',
    'netflix.co.uk',
    'amazon.de',
    'mcdonalds.com.au',
    'netflix-billing.com',
    'net-flix.com',
    'netflix.com.example.com',
    'example.com/netflix.com',
    'https://netflix.com@example.com',
    'netflix.com@example.com',
    'www.netflix.com@example.com/login',
    'netflix.com:pass@example.com',
    'netflix.com@example.com los angeles',
    'https://example.com#@target.com',
    'https://example.com?@target.com',
    'https://example.com?x=@target.com',
    'https://example.com\\@target.com',
    'https://netflix.com%2eexample.com/login',
    'netflix.com_example.com',
    'netflix_login.com',
    'netflix-login.com.',
    "macy's-sale.com",
    'macy’s-sale.com',
    'nétflix.com los angeles',
    'nétflix.com',
    'https://tаrget.com',
    'pharmacy.example.com',
    'travel.walgreens.com',
  ])('%s stays unknown', (address) => {
    expect(find(address).source).toBe('none')
  })
})

// A store found by name should be found by its address too. These have none
// of their own, or share one that sells more than they do.
const NO_ADDRESS = [
  'allstate-arena',
  'amazon-fresh',
  'bargain-hunt',
  'bjs-gas',
  'costco-gas',
  'cox-mobile',
  'delta-stays',
  'directv-stream',
  'dodger-stadium',
  'duane-reade',
  'enterprise-rideshare',
  'fanatics-sportsbook',
  'fanduel-sports-network',
  'fas-mart',
  'fenway-park',
  'flamingo-las-vegas',
  'flying-j',
  'godaddy-ads',
  'grand-hyatt',
  'h-e-b-pharmacy',
  'hampton-inn',
  'harrahs',
  'hilton-resorts',
  'hyatt-house',
  'kindle-unlimited',
  'king-county-metro',
  'kroger-pharmacy',
  'linkedin-ads',
  'little-caesars-arena',
  'marathon',
  'mercedes-benz-charging',
  'microsoft-365',
  'nba-league-pass',
  'nfl-plus',
  'pacific-kitchen-home',
  'paris-las-vegas',
  'path-train',
  'peloton-membership',
  'publix-pharmacy',
  'rivian-adventure-network',
  'sams-club-gas',
  'shell-recharge',
  'showtime',
  'sixt-share',
  'spectrum-mobile',
  't-mobile-home-internet',
  't-mobile-park',
  'target-field',
  'tesla-supercharger',
  'uber-one',
  'usaa-insurance',
  'verizon-fios',
  'verizon-store',
  'walmart-gas',
  'walmart-pharmacy',
  'walmart-plus',
  'washington-state-ferries',
  'wrigley-field',
  'yankee-stadium',
  'yellow-cab',
  'youtube-premium',
]

test('a store without an address on file is a known one', () => {
  const missing = stores
    .filter((m) => m.kind === undefined && m.domains.length === 0)
    .map((m) => m.id)
  expect(missing.sort()).toEqual(NO_ADDRESS)
})
