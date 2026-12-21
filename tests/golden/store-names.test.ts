import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import {
  findCategory,
  resolveMerchant,
  resolvePlace,
} from '../../src/merchants/resolve.ts'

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
  ['DD *DOORDASH', 'dining', 'doordash'],
  ['GOOGLE *ADS 123', 'online_advertising', 'google-ads'],
  ['GOOGLE *Fiber', 'tv_internet', 'google-fiber'],
  ['GOOGLE *YouTube', 'streaming', 'youtube-premium'],
  ['TST* Texas Roadhouse', 'dining', 'texas-roadhouse'],
  ['AplPay SQ *Apple Store', 'electronics', 'apple-store'],
  ['PAYPAL *APPLE.COM/BILL', 'other', 'apple-services'],
  ['SP *dbrand', 'online_retail', 'dbrand'],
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
  ['Department of Motor Vehicles', 'government'],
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

  test.each(['dbrand', 'Nomad Goods'])(
    '%s may post as electronics',
    (input) => {
      expect(resolve(input)).toMatchObject({
        channel: 'online',
        ambiguity: { mayCodeAs: ['electronics'] },
      })
    },
  )

  test.each(['Steam', 'Nintendo eShop', 'Battle.net', 'Blizzard'])(
    '%s stays in other',
    (input) => {
      expect(resolve(input).category).toBe('other')
    },
  )

  test.each([
    'PayPal',
    'PAYPAL *Unknown Merchant',
    'Tesla',
    'ZZ DMV',
    'DMV Driving School',
    'New York DMV Cafe',
    'Acme Department of Motor Vehicles',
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

describe('state motor vehicle offices', () => {
  test.each([
    ['AL', 'Alabama'],
    ['AK', 'Alaska'],
    ['AZ', 'Arizona'],
    ['AR', 'Arkansas'],
    ['CA', 'California'],
    ['CO', 'Colorado'],
    ['CT', 'Connecticut'],
    ['DE', 'Delaware'],
    ['FL', 'Florida'],
    ['GA', 'Georgia'],
    ['HI', 'Hawaii'],
    ['ID', 'Idaho'],
    ['IL', 'Illinois'],
    ['IN', 'Indiana'],
    ['IA', 'Iowa'],
    ['KS', 'Kansas'],
    ['KY', 'Kentucky'],
    ['LA', 'Louisiana'],
    ['ME', 'Maine'],
    ['MD', 'Maryland'],
    ['MA', 'Massachusetts'],
    ['MI', 'Michigan'],
    ['MN', 'Minnesota'],
    ['MS', 'Mississippi'],
    ['MO', 'Missouri'],
    ['MT', 'Montana'],
    ['NE', 'Nebraska'],
    ['NV', 'Nevada'],
    ['NH', 'New Hampshire'],
    ['NJ', 'New Jersey'],
    ['NM', 'New Mexico'],
    ['NY', 'New York'],
    ['NC', 'North Carolina'],
    ['ND', 'North Dakota'],
    ['OH', 'Ohio'],
    ['OK', 'Oklahoma'],
    ['OR', 'Oregon'],
    ['PA', 'Pennsylvania'],
    ['RI', 'Rhode Island'],
    ['SC', 'South Carolina'],
    ['SD', 'South Dakota'],
    ['TN', 'Tennessee'],
    ['TX', 'Texas'],
    ['UT', 'Utah'],
    ['VT', 'Vermont'],
    ['VA', 'Virginia'],
    ['WA', 'Washington'],
    ['WV', 'West Virginia'],
    ['WI', 'Wisconsin'],
    ['WY', 'Wyoming'],
  ])('%s and %s', (code, name) => {
    for (const state of [code, name]) {
      for (const office of ['DMV', 'Department of Motor Vehicles']) {
        expect(resolve(`${state} ${office}`).category).toBe('government')
      }
    }
  })
})

describe('cruise merchants', () => {
  test.each([
    ['Costa Cruises', 'costacruises.com', 'costa-cruises'],
    ['P&O Cruises', 'pocruises.com', 'po-cruises'],
    ['Explora Journeys', 'explorajourneys.com', 'explora-journeys'],
    ['Regent Seven Seas Cruises', 'rssc.com', 'regent-seven-seas'],
    ['Silversea', 'silversea.com', 'silversea'],
    ['Seabourn', 'seabourn.com', 'seabourn'],
    ['Windstar Cruises', 'windstarcruises.com', 'windstar'],
    ['Azamara', 'azamara.com', 'azamara'],
    ['AmaWaterways', 'amawaterways.com', 'amawaterways'],
    ['Uniworld', 'uniworld.com', 'uniworld'],
    [
      'Margaritaville at Sea',
      'margaritavilleatsea.com',
      'margaritaville-at-sea',
    ],
    [
      'American Cruise Lines',
      'americancruiselines.com',
      'american-cruise-lines',
    ],
    ['Hurtigruten', 'hurtigruten.com', 'hurtigruten'],
    ['Lindblad Expeditions', 'expeditions.com', 'lindblad'],
    ['Ponant', 'ponant.com', 'ponant'],
    ['Disney Cruise Line', 'disneycruise.disney.go.com', 'disney-cruise-line'],
    ['MSC Cruises', 'msccruisesusa.com', 'msc-cruises'],
  ])('%s resolves by name and domain', (name, domain, merchantId) => {
    for (const input of [name, domain]) {
      expect(resolve(input)).toMatchObject({
        category: 'travel.cruise',
        merchantId,
      })
    }
  })

  test.each(['cruise line', 'cruise lines', 'cruise ship'])(
    '%s resolves as a cruise category',
    (input) => {
      expect(findCategory(catalog, input)).toBe('travel.cruise')
    },
  )

  test.each(['RCCL', 'royal caribbean cruise'])(
    '%s resolves as Royal Caribbean',
    (input) => {
      expect(resolve(input)).toMatchObject({
        category: 'travel.cruise',
        merchantId: 'royal-caribbean',
      })
    },
  )

  test.each([
    ['Silversea onboard spa', 'silversea'],
    ['Silversea onboard bar', 'silversea'],
    ['Silversea spa ticket paid onboard', 'silversea'],
    ['Bar deposit paid onboard Silversea', 'silversea'],
    ['Spa ticket for our next cruise onboard Silversea', 'silversea'],
    ['Silversea onboard booking a spa', 'silversea'],
    ['Silversea onboard booking a spa for my next cruise', 'silversea'],
    ['Silversea onboard cruise spa booking', 'silversea'],
    ['Silversea onboard booking cruise spa', 'silversea'],
    ['Silversea onboard spa reservation for my next cruise', 'silversea'],
    ['Silversea onboard spa deposit for my next cruise', 'silversea'],
    ['Booking spa onboard Silversea', 'silversea'],
    ['Silversea onboard casino', 'silversea'],
    ['Silversea spa onboard', 'silversea'],
    ['Silversea spa onboard.', 'silversea'],
    ['Silversea (onboard casino)', 'silversea'],
    ['https://www.silversea.com/ onboard spa', 'silversea'],
    ['Spa on-board https://www.silversea.com/', 'silversea'],
    ['Spa on board Silversea', 'silversea'],
    ['Disney Cruise Line on-board purchases', 'disney-cruise-line'],
    ['HAL ONBOARD', 'holland-america'],
    ['HAL ONBOARD 0123', 'holland-america'],
    ['DCL ONBOARD', 'disney-cruise-line'],
    ['DCL ON BOARD SPA', 'disney-cruise-line'],
  ])(
    '%s keeps the line without matching cruise bookings',
    (input, merchantId) => {
      expect(resolve(input)).toMatchObject({
        category: 'cruise_onboard',
        merchantId,
        likelyMcc: null,
        bookedVia: [],
      })
    },
  )

  test.each([
    'HAL',
    'DCL',
    'HAL 9000',
    'DCL Logistics',
    'DCL Logistics onboard training',
    'HAL 9000 onboard computer',
  ])('%s without an adjacent onboard word is not a cruise line', (input) => {
    expect(resolve(input).merchantId).not.toBe('holland-america')
    expect(resolve(input).merchantId).not.toBe('disney-cruise-line')
  })

  test('keeps an exact configured merchant named like an onboard purchase', () => {
    const hertz = catalog.merchants.seed.find(
      (merchant) => merchant.id === 'hertz',
    )
    if (!hertz) throw new Error('missing Hertz fixture')
    const configured = {
      ...catalog,
      merchants: {
        ...catalog.merchants,
        overrides: [
          { ...hertz, aliases: ['Silversea onboard cafe'] },
          ...catalog.merchants.overrides,
        ],
      },
    }
    expect(
      resolveMerchant(configured, 'Silversea onboard cafe', null),
    ).toMatchObject({
      category: 'travel.car_rental',
      merchantId: 'hertz',
    })
  })

  test.each([
    'Silversea reservation',
    'Silversea onboard booking',
    'Silversea onboard future cruise booking',
    'Silversea onboard cruise fare',
    'Silversea next cruise deposit onboard',
    'Silversea cruise booked onboard',
    'Silversea cruise ticket paid onboard',
    'Silversea onboard paying for a cruise ticket',
    'Cruise ticket paid onboard Silversea',
    'Book a future cruise onboard Silversea',
    'Cruise fare paid on-board https://www.silversea.com/',
    'Silversea sailing paid onboard',
    'Sailing tickets purchased onboard Silversea',
    'Silversea booking my next cruise onboard',
    'Silversea booking my next cruise from Lisbon onboard',
    'Silversea reservation for our upcoming cruise onboard',
    'Silversea onboard deposit for our next cruise',
    'https://www.silversea.com/ onboard future cruise booking',
    'Silversea Caribbean sailing',
    'https://www.silversea.com/destinations',
  ])('%s stays a cruise booking', (input) => {
    expect(resolve(input)).toMatchObject({
      category: 'travel.cruise',
      merchantId: 'silversea',
    })
  })

  test.each([
    ['Royal Caribbean booking', 'royal-caribbean', 'travel.cruise'],
    ['Royal Caribbean booking online', 'royal-caribbean', 'travel.cruise'],
    ['Carnival sailing', 'carnival', 'travel.cruise'],
    ['Carnival sailings', 'carnival', 'travel.cruise'],
    ['Carnival cabin reservation', 'carnival', 'travel.cruise'],
    ['Viking booking a voyage', 'viking-cruises', 'travel.cruise'],
    ['Viking cruise', 'viking-cruises', 'travel.cruise'],
    ['Viking river cruise', 'viking-cruises', 'travel.cruise'],
    ['Royal Caribbean drinks onboard', 'royal-caribbean', 'cruise_onboard'],
    ['Carnival onboard cruise deposit', 'carnival', 'travel.cruise'],
    ['Viking spa on board', 'viking-cruises', 'cruise_onboard'],
  ])(
    '%s resolves by its explicit cruise purchase',
    (input, merchantId, category) => {
      expect(resolve(input)).toMatchObject({ category, merchantId })
    },
  )

  test('Royal Caribbean fare through Expedia keeps its travel agency', () => {
    expect(
      resolve('Royal Caribbean fare through Expedia').bookedThrough,
    ).toEqual({
      brand: 'Royal Caribbean',
      site: 'Expedia',
    })
  })

  test('Viking river cruise through Expedia keeps its travel agency', () => {
    expect(resolve('Viking river cruise through Expedia')).toMatchObject({
      merchantId: 'expedia',
      bookedThrough: { site: 'Expedia' },
    })
  })

  test.each([
    'Carnival booking onboard through Chase Travel',
    'Carnival onboard booking through Chase Travel',
    'Carnival fare onboard through Chase Travel',
    'Carnival onboard fare through Chase Travel',
  ])('%s keeps its booking portal', (input) => {
    expect(resolve(input)).toMatchObject({
      merchantId: 'chase-travel',
      bookedThrough: { brand: 'Carnival Cruise Line', site: 'Chase Travel' },
    })
  })

  test.each([
    ['Carnival cruise deposit onboard', 'carnival'],
    ['Carnival cruise fares onboard', 'carnival'],
    ['Carnival cruise tickets paid onboard', 'carnival'],
    ['Paid onboard Royal Caribbean cruises fares', 'royal-caribbean'],
  ])('%s keeps the fare named across the cruise alias', (input, merchantId) => {
    expect(resolve(input)).toMatchObject({
      category: 'travel.cruise',
      merchantId,
    })
  })

  test.each([
    'Silversea onboard cruise ticket through Chase Travel',
    'Buy a cruise ticket onboard Silversea through Chase Travel',
  ])('%s uses the booking portal', (input) => {
    expect(resolve(input).bookedThrough).toEqual({
      brand: 'Silversea',
      site: 'Chase Travel',
    })
  })

  test('a reverse booking on a portal without cruises stays unresolved', () => {
    expect(
      resolve('Book a cruise onboard Silversea through U.S. Bank Travel Center')
        .source,
    ).toBe('none')
  })

  test.each([
    'Onboard Coffee',
    'Hertz onboard navigation',
    'https://www.silversea.com/onboard',
  ])('%s does not infer cruise spending', (input) => {
    expect(resolve(input).category).not.toBe('cruise_onboard')
  })

  test.each([
    'MSC',
    'MSC Industrial Supply',
    'MSC Mediterranean Shipping Company',
  ])('%s is not classified as MSC Cruises', (input) => {
    expect(resolve(input).category).not.toBe('travel.cruise')
  })

  test.each([
    'Viking Pizza',
    'Viking. Pizza',
    'Viking Gas',
    'Viking Supermarket',
    'Viking Range',
    'SQ *VIKING LANES',
    'Carnival Grill',
    'Carnival Supermarket',
    'Carnival Foods',
    'CARNIVAL MARKET',
    'Royal Caribbean Bakery',
    'Royal Caribbean. Bakery',
    'Viking Cabins',
    'Carnival Cabins',
    'Royal Caribbean Cabin Rentals',
    'Viking Sailing Club',
    'Viking Sailing School',
    'Viking Voyages Travel',
    'Carnival Voyage Diner',
  ])('%s is a store, not the cruise line its name starts with', (input) => {
    expect(resolvePlace(catalog, input, null).category).not.toBe(
      'travel.cruise',
    )
  })

  test.each([
    ['CARNIVAL CRUISE LINE', 'carnival'],
    ['CARNIVAL CRUISES', 'carnival'],
    ['CARNIVAL CRUISE LIN', 'carnival'],
    ['Carnival', 'carnival'],
    ['VIKING CRUISES', 'viking-cruises'],
    ['VIKING OCEAN CRUISES', 'viking-cruises'],
    ['VIKING RIVER CRUISES', 'viking-cruises'],
    ['Viking Ocean Cruise', 'viking-cruises'],
    ['Viking river cruise on the Rhine', 'viking-cruises'],
    ['Viking', 'viking-cruises'],
    ['Royal Caribbean', 'royal-caribbean'],
    ['ROYAL CARIBBEAN CRUISES', 'royal-caribbean'],
    ['ROYAL CARIBBEAN INTL', 'royal-caribbean'],
    ['NCL*BLISS', 'norwegian-cruise-line'],
    ['NORWEGIAN CRUISE LINE', 'norwegian-cruise-line'],
  ])('%s is still the cruise line', (input, merchantId) => {
    expect(resolvePlace(catalog, input, null)).toMatchObject({
      category: 'travel.cruise',
      merchantId,
    })
  })

  test.each([
    ['Carnival Grill', 'dining'],
    ['Carnival Cruise Line Grill', 'dining'],
    ['Viking', 'grocery.supermarket'],
    ['Royal Caribbean SeaPass', 'gas'],
    ['Norwegian Cruise Line', 'travel.hotels'],
  ])('%s does not match a cruise line at a %s place', (input, kind) => {
    expect(resolvePlace(catalog, input, null, kind).merchantId).toBeNull()
  })

  test.each([
    ['Carnival', 'marina'],
    ['Carnival Terminal', 'port'],
    ['Carnival Office', 'travel'],
    ['Carnival Terminal', 'travel.cruise'],
  ])('%s matches Carnival at a %s place', (input, kind) => {
    expect(resolvePlace(catalog, input, null, kind)).toMatchObject({
      category: 'travel.cruise',
      merchantId: 'carnival',
    })
  })

  test.each([
    ['Carnival drinks onboard through Chase Travel', 'carnival'],
    ['Carnival onboard tickets at guest services', 'carnival'],
    ['PRINCESS CRUISES-ONBOARD', 'princess-cruises'],
    ['PRINCESS CRUISES-ONBOARD*1234', 'princess-cruises'],
    ['DISNEY CRUISE LINE-ONBOARD', 'disney-cruise-line'],
    ['NCL BLISS ONBOARD', 'norwegian-cruise-line'],
    ['ROYAL CARIBBEAN SEAPASS', 'royal-caribbean'],
    ['ROYAL CARIBBEAN*SEAPASS*1234', 'royal-caribbean'],
    ['RCCL*SEAPASS', 'royal-caribbean'],
    ['RCCL*SEAPASS-1234', 'royal-caribbean'],
  ])('%s is an onboard charge', (input, merchantId) => {
    expect(resolve(input)).toMatchObject({
      category: 'cruise_onboard',
      merchantId,
    })
  })

  test.each(['travel', 'travel.cruise', 'marina', 'port'])(
    'NCL BLISS ONBOARD is an onboard charge at a %s place',
    (kind) => {
      expect(
        resolvePlace(catalog, 'NCL BLISS ONBOARD', null, kind),
      ).toMatchObject({
        category: 'cruise_onboard',
        merchantId: 'norwegian-cruise-line',
      })
    },
  )

  test("SeaPass is Royal Caribbean's account, not every line's", () => {
    expect(resolve('Silversea SeaPass').category).not.toBe('cruise_onboard')
  })

  test.each(['Windstar Lines', 'Lindblad Construction'])(
    '%s is not classified as a cruise merchant',
    (input) => {
      expect(resolve(input).category).not.toBe('travel.cruise')
    },
  )
})
