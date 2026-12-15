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
  ['APPLE.COM/BILL', 'other', 'apple-services'],
  ['apple.com/bill 866-712-7753 CA', 'other', 'apple-services'],
  ['Apple App Store', 'other', 'apple-services'],
  ['App Store', 'other', 'apple-services'],
  ['iCloud', 'other', 'apple-services'],
  ['iCloud+', 'other', 'apple-services'],
  ['Apple iCloud', 'other', 'apple-services'],
  ['iTunes.com/bill', 'other', 'apple-services'],
  ['Apple One', 'other', 'apple-services'],
  ['apple.com', 'electronics', 'apple-store'],
  ['Apple Store', 'electronics', 'apple-store'],
  ['apple.com/shop', 'electronics', 'apple-store'],
  ['Apple Music', 'streaming'],
  ['California DMV', 'government', 'california-dmv'],
  ['CA DMV', 'government', 'california-dmv'],
  ['Cloudflare', 'software', 'cloudflare'],
  ['Namecheap', 'software', 'namecheap'],
  ['Replicate', 'software', 'replicate'],
  ['dbrand', 'online_retail', 'dbrand'],
  ['Nomad Goods', 'online_retail', 'nomad-goods'],
  ['nomadgoods.com', 'online_retail', 'nomad-goods'],
  ['B&H Photo', 'electronics', 'bh-photo'],
  ['B&H', 'electronics', 'bh-photo'],
  ['bhphotovideo.com', 'electronics', 'bh-photo'],
  ['Dansko', 'clothing', 'dansko'],
  ['Bonobos', 'clothing', 'bonobos'],
  ['TikTok Shop', 'online_retail', 'tiktok-shop'],
  ['Joe & The Juice', 'dining', 'joe-and-the-juice'],
  ['Joe and the Juice', 'dining', 'joe-and-the-juice'],
  ['Eventbrite', 'entertainment', 'eventbrite'],
]

describe('store names earnrate knows', () => {
  test.each(known)('%s -> %s', (input, category, id) => {
    const r = resolve(input)
    expect(r.category).toBe(category)
    if (id) expect(r.merchantId).toBe(id)
  })

  test.each(['dbrand', 'Nomad Goods'])('%s may post as electronics', (input) => {
    expect(resolve(input)).toMatchObject({
      channel: 'online',
      ambiguity: { mayCodeAs: ['electronics'] },
    })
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

  // Not in the data yet: digital game stores (category still to decide),
  // PayPal and bare "Tesla".
  test.fails.each([
    'Steam',
    'Nintendo eShop',
    'Battle.net',
    'PayPal',
    'Tesla',
  ])('%s is a known store', (input) => {
    expect(resolve(input).source).not.toBe('none')
  })
})
