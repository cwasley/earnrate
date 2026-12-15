// Store names as they show on receipts and statements, read through
// resolveMerchant. `test.fails` cases are known gaps: when one is fixed,
// vitest reports it, and it moves to the passing list.

import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { resolveMerchant } from '../../src/merchants/resolve.ts'

const catalog = await loadCatalog()
const resolve = (name: string) => resolveMerchant(catalog, name, null)

type Case = [input: string, category: string, merchantId?: string]

const known: Case[] = [
  ['Amazon', 'online_retail', 'amazon'],
  ['AMZN Mktp US', 'online_retail', 'amazon'],
  ['Prime Video', 'streaming'],
  ['Tesla Supercharger', 'ev_charging', 'tesla-supercharger'],
  ['Tesla Supercharging', 'ev_charging', 'tesla-supercharger'],
  ["McDonald's", 'dining.fast_food'],
  ['Taco Bell', 'dining.fast_food'],
  ['DoorDash', 'dining', 'doordash'],
  ['Peacock', 'streaming'],
  ['Visible', 'phone'],
  ['Best Buy', 'electronics'],
  ['lululemon', 'clothing'],
  ['Uber Eats', 'dining'],
  ['UBER *EATS', 'dining'],
  ['Spectrum', 'tv_internet'],
  ['AMC Theatres', 'movie_theaters'],
  ['YouTube', 'streaming', 'youtube-premium'],
  ['YouTube Premium', 'streaming', 'youtube-premium'],
  ['YouTube Music', 'streaming', 'youtube-music'],
  ['YouTube TV', 'streaming', 'youtube-tv'],
  ['Apple Music', 'streaming'],
  ['California DMV', 'government', 'california-dmv'],
  ['CA DMV', 'government', 'california-dmv'],
  ['Cloudflare', 'software', 'cloudflare'],
  ['Namecheap', 'software', 'namecheap'],
  ['Replicate', 'software', 'replicate'],
  ['dbrand', 'electronics', 'dbrand'],
  ['Nomad Goods', 'electronics', 'nomad-goods'],
  ['nomadgoods.com', 'electronics', 'nomad-goods'],
  ['B&H Photo', 'electronics', 'bh-photo'],
  ['B&H', 'electronics', 'bh-photo'],
  ['bhphotovideo.com', 'electronics', 'bh-photo'],
  ['Dansko', 'clothing', 'dansko'],
  ['Bonobos', 'clothing', 'bonobos'],
  ['TikTok Shop', 'online_retail', 'tiktok-shop'],
  ['Joe & The Juice', 'dining.fast_food', 'joe-and-the-juice'],
  ['Joe and the Juice', 'dining.fast_food', 'joe-and-the-juice'],
  ['Eventbrite', 'entertainment', 'eventbrite'],
]

describe('store names earnrate knows', () => {
  test.each(known)('%s -> %s', (input, category, id) => {
    const r = resolve(input)
    expect(r.category).toBe(category)
    if (id) expect(r.merchantId).toBe(id)
  })

  // Names that start like a known store but are something else.
  test.each([
    'Nomad',
    'NoMad Hotel',
    'TikTok',
    'B&H Dairy',
    'YouTube Ads',
    'YouTube Movies',
    'YouTube Kids',
  ])('%s stays unknown', (input) => {
    expect(resolve(input).source).toBe('none')
  })
})

describe('known gaps', () => {
  // Card-processor prefixes ("DD *", "GOOGLE *", "PAYPAL *") aren't stripped
  // before the lookup.
  test.fails.each([
    ['DD *DOORDASH', 'dining', 'doordash'],
    ['GOOGLE *YouTube', 'streaming', 'youtube-premium'],
  ] as Case[])('%s -> %s', (input, category, id) => {
    const r = resolve(input)
    expect(r.category).toBe(category)
    if (id) expect(r.merchantId).toBe(id)
  })

  // The "apple" alias pulls Apple's digital billing (apps, iCloud,
  // subscriptions) to the Apple Store and electronics. Which category it
  // should be is still to decide.
  test.fails.each(['APPLE.COM/BILL', 'Apple App Store'])(
    '%s is not the Apple Store',
    (input) => {
      expect(resolve(input).merchantId).not.toBe('apple-store')
    },
  )

  // Not in the data yet: digital game stores (category still to decide),
  // PayPal, iCloud, the App Store and bare "Tesla".
  test.fails.each([
    'Steam',
    'Nintendo eShop',
    'Battle.net',
    'PayPal',
    'iCloud+',
    'App Store',
    'Tesla',
  ])('%s is a known store', (input) => {
    expect(resolve(input).source).not.toBe('none')
  })
})
