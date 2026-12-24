import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../../src/engine/explore.ts'
import { answerWording, recommend } from '../../src/engine/recommend.ts'
import { formatExploration } from '../../src/format/explore.ts'
import { formatRecommendation } from '../../src/format/recommendation.ts'
import { resolveLine } from '../../src/import/analyze.ts'
import {
  normalizeMerchantName,
  resolvePlace,
} from '../../src/merchants/resolve.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'
import { purchase, TODAY } from './fixtures.ts'

const catalog = await loadCatalog()
const find = (typed: string) => resolvePlace(catalog, typed, null)
const line = (description: string) =>
  resolveLine(catalog, {
    date: TODAY,
    description,
    amount: 20,
    issuerCategory: null,
    category: null,
  }).known

describe('another business where the store could never have it', () => {
  test.each([
    'Six Flags Dental',
    'SIX FLAGS DENTAL CT',
    'Delta Pizza',
    'Delta Community Credit Union',
    'Delta Auto Body',
    'Delta Insurance Agency',
    'Delta Motel',
    'United Heating and Cooling',
    'United Funeral Home',
    'Enterprise Law Group',
    'Chipotle Family Dentistry',
    'Hilton Chiropractic',
    'Starbucks Tax Service',
    'Marriott Plumbing Supply',
    'Subway Tattoo',
  ])('%s is unknown', (typed) => {
    expect(find(typed)).toMatchObject({
      merchantId: null,
      category: 'other',
      confidence: 'low',
      source: 'none',
    })
    expect(line(typed).source).toBe('none')
  })

  test('a number in the name does not hide it', () => {
    expect(find('Delta 360 Plumbing').merchantId).toBeNull()
    expect(find('Starbucks 123 Main St').confidence).toBe('high')
  })

  test('an answer for one is a guess at everyday rates', () => {
    const { decision, excluded } = recommend(
      catalog,
      WalletSchema.parse({
        cards: [{ id: 'apple-card' }, { id: 'amex-gold' }],
      }),
      purchase('Six Flags Dental', { amount: 100 }),
      find('Six Flags Dental'),
      { today: TODAY },
    )
    expect(decision).toMatchObject({
      effectiveReturnPct: 1,
      confidence: 'low',
    })
    expect(excluded).toEqual([])
  })
})

describe('a store that sells goods is never unknown for a kind of business', () => {
  test.each([
    ['Home Depot grill', 'home-depot'],
    ["Lowe's grill", 'lowes'],
    ['Best Buy grill', 'best-buy'],
    ['Ace Hardware grill', 'ace-hardware'],
    ['Walmart BBQ grill', 'walmart'],
    ['Target BBQ grill', 'target'],
    ['Walmart BBQ sauce', 'walmart'],
    ['Costco BBQ', 'costco'],
    ['Walmart ramen', 'walmart'],
    ['Target ramen', 'target'],
    ['Costco ramen', 'costco'],
    ['Amazon ramen', 'amazon'],
    ['Costco gym equipment', 'costco'],
    ['Amazon gym equipment', 'amazon'],
    ['Target gym equipment', 'target'],
    ['Walmart gym equipment', 'walmart'],
    ['Nike gym shoes', 'nike'],
    ['Best Buy massage gun', 'best-buy'],
    ['Staples accounting software', 'staples'],
    ['Amazon law books', 'amazon'],
    ['The UPS Store Notary', 'ups'],
    ['Staples Notary', 'staples'],
    ['PetSmart Pharmacy', 'petsmart'],
    ['Petco Pharmacy', 'petco'],
    ['PetSmart Doggie Day Care', 'petsmart'],
    ['Walmart Vet Clinic', 'walmart'],
    ['U-Haul Self Storage', 'u-haul'],
    ['IKEA Bistro', 'ikea'],
    ["Buc-ee's BBQ", 'buc-ees'],
    ['American Girl Doll Hair Salon', 'american-girl'],
    ['Dollar General pharmacy', 'dollar-general'],
    ['SHELL OIL BALLSTON SPA NY', 'shell'],
    ['CHEVRON CHURCH ROCK NM', 'chevron'],
    ['STARBUCKS CHURCH ROCK NM', 'starbucks'],
    ['STARBUCKS CHURCH SQ', 'starbucks'],
  ])('%s', (typed, merchantId) => {
    expect(find(typed)).toMatchObject({ merchantId })
    expect(find(typed).confidence).not.toBe('low')
    expect(line(typed).merchantId).toBe(merchantId)
  })

  test('the card and rate are the store’s own', () => {
    const wallet = WalletSchema.parse({
      cards: [
        { id: 'chase-sapphire-reserve' },
        { id: 'bank-of-america-customized-cash-rewards' },
      ],
    })
    const pick = (typed: string) =>
      recommend(
        catalog,
        wallet,
        purchase(typed, { amount: 100 }),
        find(typed),
        { today: TODAY },
      ).decision
    expect(pick('Costco gym equipment')).toMatchObject({
      cardId: pick('Costco')?.cardId,
      effectiveReturnPct: pick('Costco')?.effectiveReturnPct,
      confidence: 'medium',
    })
  })

  // No kind of business may do it, whatever is added to the list.
  test('every kind of business, at one of each kind of such store', () => {
    const words = catalog.perks?.purchase_words
    const kinds = words?.other_business?.kinds.flatMap((k) => k.words) ?? []
    const stores = [
      ...(words?.extra_words?.goods_stores ?? []),
      ...(words?.other_business?.also_kept ?? []),
    ].flatMap((c) => catalog.merchants.seed.find((m) => m.category === c) ?? [])
    expect(kinds.length).toBeGreaterThan(200)
    expect(stores.length).toBeGreaterThan(12)
    const lost = stores.flatMap((s) =>
      kinds
        .map((k) => `${s.name} ${k}`)
        .filter((typed) => find(typed).source === 'none'),
    )
    expect(lost).toEqual([])
  })
})

describe('a store and something bought there is still that store', () => {
  test.each([
    ['Best Buy coffee maker', 'best-buy'],
    ['Target church candles', 'target'],
    ['Target school supplies', 'target'],
    ['Walmart college dorm stuff', 'walmart'],
    ['Costco hotel sheets', 'costco'],
    ['Amazon moving boxes', 'amazon'],
    ['Amazon insurance', 'amazon'],
    ['Kroger laundry detergent', 'kroger'],
    ['Nike travel bags', 'nike'],
    ['Old Navy school uniforms', 'old-navy'],
    ["Macy's coffee machine", 'macys'],
    ['Home Depot gas grill', 'home-depot'],
    ['Apple gym bag', 'apple-store'],
    ['Airbnb apartments', 'airbnb'],
    ['Expedia lodge', 'expedia'],
  ])('%s', (typed, merchantId) => {
    expect(find(typed)).toMatchObject({ merchantId, confidence: 'high' })
  })

  test('goods never make it another store', () => {
    expect(find('Delta travel bags').merchantId).toBe('delta')
    expect(find('Marriott coffee maker').merchantId).toBe('marriott')
  })
})

describe('a name that may be another business is likely, not sure', () => {
  test.each([
    ['Delta College', 'delta'],
    ['Shell University Hospital', 'shell'],
    ['Apple Market', 'apple-store'],
    ['Apple Furniture', 'apple-store'],
    ['Apple Valley Plumbing', 'apple-store'],
    ['APPLE VALLEY PLUMBING 760-555-0100 CA', 'apple-store'],
    ['Costco Family Dentistry', 'costco'],
    ['Express Dry Cleaners', 'express'],
    ['Gap Insurance', 'gap'],
    ['Shell Beach Realty', 'shell'],
    ['Shell Vacations Club', 'shell'],
    ['Target Roofing LLC', 'target'],
    ['Whole Foods Veterinary Clinic', 'whole-foods'],
    ['Best Buy furniture', 'best-buy'],
    ['Shell Trading Company', 'shell'],
    ['Delta Faucet', 'delta'],
    ['Delta Electronics', 'delta'],
    ['Delta Cinema', 'delta'],
    ['Delta Airport Parking', 'delta'],
    ['Delta Food Mart', 'delta'],
    ['Shell Theaters', 'shell'],
    ['United Storage', 'united'],
    ['United Wireless', 'united'],
    ['Shell Beach', 'shell'],
    ['Shell Trophy Shop', 'shell'],
    ['Apple Valley', 'apple-store'],
    ['Apple Rubber Products', 'apple-store'],
    ['Target Drilling', 'target'],
    ['Target Shooting Range', 'target'],
    ['Southwest Orthopedics', 'southwest'],
    ['United Tile', 'united'],
    ['Subway Tile Showroom', 'subway'],
    ['Hilton Head Bike Rentals', 'hilton'],
    ['DELTA FAUCET CO', 'delta'],
    ['Wawa Trophy Shop', 'wawa'],
  ])('%s', (typed, merchantId) => {
    expect(find(typed)).toMatchObject({ merchantId, confidence: 'medium' })
  })

  const answer = (typed: string, card: string) =>
    recommend(
      catalog,
      WalletSchema.parse({ cards: [{ id: card }] }),
      purchase(typed, { amount: 100 }),
      find(typed),
      { today: TODAY },
    )

  test('the answer says likely, with the same card and rate', () => {
    const store = answer('Shell', 'citi-costco-anywhere-visa')
    const longer = answer('Shell Trophy Shop', 'citi-costco-anywhere-visa')
    expect(store.decision?.confidence).toBe('high')
    expect(longer.decision).toMatchObject({
      cardId: store.decision?.cardId,
      effectiveReturnPct: store.decision?.effectiveReturnPct,
      confidence: 'medium',
    })
    expect(
      formatRecommendation(
        longer,
        purchase('Shell Trophy Shop', { amount: 100 }),
        catalog,
      ),
    ).toContain('This is a likely answer, not a sure one.')
  })

  test("a card whose issuer names the store doesn't make it sure", () => {
    const card = 'bank-of-america-customized-cash-rewards'
    expect(answer('Wawa', card).decision?.confidence).toBe('high')
    expect(answer('Wawa Trophy Shop', card).decision?.confidence).toBe('medium')
  })

  describe('with every card ranked', () => {
    const LIKELY = 'This is a likely answer, not a sure one.'
    const explore = (merchant: string) =>
      exploreCards(
        catalog,
        { merchant, category: null, amount: 100, channel: null, date: TODAY },
        { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
      )

    test('says likely once, under the title, with the same cards', () => {
      const store = explore('Shell')
      const longer = explore('Shell Trophy Shop')
      const text = formatExploration(longer, catalog, false)
      expect(text.startsWith(`Best cards for Shell\n${LIKELY}\n`)).toBe(true)
      expect(text.split(LIKELY)).toHaveLength(2)
      expect(longer.assumptions[0]).toBe(LIKELY)
      expect(
        longer.ranked.map((e) => [e.cardId, e.effectiveReturnPct]),
      ).toEqual(store.ranked.map((e) => [e.cardId, e.effectiveReturnPct]))
      const { details } = answerWording(catalog, longer)
      expect(details.confidence).toBe(LIKELY)
      expect(details.assumptions).not.toContain(LIKELY)
    })

    test.each(['Shell', 'Booking.com', 'groceries', 'Zorvix Labs'])(
      '%s says nothing of it',
      (typed) => {
        expect(explore(typed).assumptions).not.toContain(LIKELY)
      },
    )
  })
})

describe('words that only say where, how or what are still a sure answer', () => {
  test.each([
    ['target brooklyn', 'target'],
    ['target santa monica', 'target'],
    ['Target Los Angeles California', 'target'],
    ['TARGET GLENVIEW IL', 'target'],
    ['TARGET BAR HARBOR ME', 'target'],
    ['starbucks times square', 'starbucks'],
    ['Starbucks Broadway', 'starbucks'],
    ['Starbucks JFK', 'starbucks'],
    ['Whole Foods Columbus Circle', 'whole-foods'],
    ['TARGET ECOMM', 'target'],
    ['TARGET WEB PMTS', 'target'],
    ['TARGET DES:PAYMENT', 'target'],
    ['TARGET CHECKCARD 1223', 'target'],
    ['AMAZON MKTPL*2K4AB1CD0', 'amazon'],
    ['SHELL FOOD MART', 'shell'],
    ['UPS FREIGHT', 'ups'],
    ['Starbucks Pike Place', 'starbucks'],
    ['Starbucks 123 Main St', 'starbucks'],
    ['Starbucks Old Church Rd', 'starbucks'],
    ['Starbucks near the office', 'starbucks'],
    ['WHOLEFDS LAX 10101', 'whole-foods'],
    ['COSTCO *ANNUAL RENEWAL', 'costco'],
    ['VERIZON WRLS MYACCT VE', 'verizon'],
    ['NIKE COMPANY STORE', 'nike'],
    ['UNITED WIFI ONBOARD', 'united'],
    ['HERTZ TOLL CHARGE', 'hertz'],
    ['Delta SkyMiles', 'delta'],
    ['Delta Sky Club', 'delta'],
    ['Chipotle Mexican Grill', 'chipotle'],
    ['Costco Tire Center', 'costco'],
    ['Staples Print & Marketing Services', 'staples'],
    ['Hilton San Diego Bayfront', 'hilton'],
    ['Six Flags Magic Mountain', 'six-flags'],
  ])('%s', (typed, merchantId) => {
    const store = find(typed)
    expect(store).toMatchObject({ merchantId })
    if (store.ambiguity === null) expect(store.confidence).toBe('high')
  })
})

describe('a longer name refused for a store is no other store', () => {
  test.each([
    'Sonic Drive-In Dental',
    'Residence Inn by Marriott Dental',
    'Delta Hotels by Marriott Dental',
    "BJ's Restaurant grocery",
  ])('%s', (typed) => {
    expect(find(typed)).toMatchObject({ merchantId: null, source: 'none' })
  })

  test.each([
    ['Alamo Drafthouse theater rental', 'alamo-drafthouse'],
    ['Amazon Music yoga', 'amazon-music'],
  ])('%s keeps its own store', (typed, merchantId) => {
    expect(find(typed).merchantId).toBe(merchantId)
  })

  test('at every store whose name starts with another store’s', () => {
    const named = (list: typeof catalog.merchants.seed) =>
      list.flatMap((m) =>
        [m.name, ...m.aliases].map(
          (n) => [normalizeMerchantName(n), m] as const,
        ),
      )
    const all = new Map([
      ...named(catalog.merchants.seed),
      ...named(catalog.merchants.overrides),
    ])
    const pairs = [...all].filter(([name, m]) =>
      name.split(' ').some((_, i, words) => {
        const shorter = all.get(words.slice(0, i).join(' '))
        return shorter && shorter.id !== m.id
      }),
    )
    expect(pairs.length).toBeGreaterThan(50)
    const kinds = ['dental', 'grocery', 'rental', 'yoga', 'hotel', 'law firm']
    const swapped = pairs.flatMap(([name, m]) =>
      kinds
        .map((k) => [`${name} ${k}`, find(`${name} ${k}`).merchantId] as const)
        .filter(([, id]) => id !== null && id !== m.id)
        .map(([typed, id]) => `${typed}: ${id ?? ''}`),
    )
    expect(swapped).toEqual([])
  })
})

describe('a store with more words after its name is still that store', () => {
  test.each([
    ['SHELL OIL 57444', 'shell'],
    ['SHELL OIL 57444 VACAVILLE CA', 'shell'],
    ['SHELL SERVICE STATION', 'shell'],
    ['SHELL CAR WASH', 'shell'],
    ['Shell Food Mart', 'shell'],
    ['SHELL TRAVEL CENTER', 'shell'],
    ['CHEVRON 0098765 FALLS CHURCH VA', 'chevron'],
    ['CIRCLE K LIQUOR', 'circle-k'],
    ['TARGET 00012345', 'target'],
    ['TARGET T-1234', 'target'],
    ['TARGET #0912 CHURCH HILL TN', 'target'],
    ['TARGET FALLS CHURCH VA', 'target'],
    ['TARGET COLLEGE STATION TX', 'target'],
    ['TARGET RED BANK NJ', 'target'],
    ['Target Church Street', 'target'],
    ['target 4200 old church rd', 'target'],
    ['Target Optical', 'target'],
    ['Target Pharmacy', 'target'],
    ['target brooklyn', 'target'],
    ['WHOLEFDS #10234', 'whole-foods'],
    ['WHOLEFDS SMO 10234 SANTA MONICA CA', 'whole-foods'],
    ['whole foods market santa monica', 'whole-foods'],
    ['Whole Foods Catering', 'whole-foods'],
    ['COSTCO WHSE', 'costco'],
    ['COSTCO WHSE #0123', 'costco'],
    ['COSTCO WHOLESALE', 'costco'],
    ['Costco Tire Center', 'costco'],
    ['Costco Food Court', 'costco'],
    ['Costco Pharmacy', 'costco'],
    ['Costco Vision Center', 'costco'],
    ['Costco Gas', 'costco-gas'],
    ['Walmart Pharmacy', 'walmart-pharmacy'],
    ['Walmart Auto Care Center', 'walmart'],
    ['Walmart Vision Center', 'walmart'],
    ['Walmart Neighborhood Market', 'walmart'],
    ['Walmart Hair Salon', 'walmart'],
    ['WALMART SUPERCENTER #1234', 'walmart'],
    ['WALMART.COM 8009256278', 'walmart'],
    ['Sams Club Optical', 'sams-club'],
    ['CVS/PHARMACY #04567', 'cvs'],
    ['Walgreens Photo', 'walgreens'],
    ['Kroger Bakery', 'kroger'],
    ['Safeway Pharmacy', 'safeway'],
    ['The Home Depot Tool Rental', 'home-depot'],
    ['HOME DEPOT 0612 BURBANK CA', 'home-depot'],
    ['Ikea Restaurant', 'ikea'],
    ['Nordstrom Cafe', 'nordstrom'],
    ["Macy's Furniture Gallery", 'macys'],
    ['Pep Boys Auto Repair', 'pep-boys'],
    ['PetSmart Grooming', 'petsmart'],
    ['Petco Vet Clinic', 'petco'],
    ['STARBUCKS STORE 00456', 'starbucks'],
    ['Starbucks Coffee', 'starbucks'],
    ['Starbucks Travel Plaza', 'starbucks'],
    ['STARBUCKS PARK PLAZA HOTEL', 'starbucks'],
    ['Starbucks University Hospital', 'starbucks'],
    ['Airbnb cleaning fee', 'airbnb'],
    ['Target school supplies', 'target'],
    ['Costco car rental', 'costco'],
    ['CHIPOTLE 1234 LOS ANGELES CA', 'chipotle'],
    ['Chipotle Mexican Grill', 'chipotle'],
    ['Olive Garden Italian Restaurant', 'olive-garden'],
    ['DOORDASH MARIOS PIZZA', 'doordash'],
    ['DD *DOORDASH LUCKY LIQUOR', 'doordash'],
    ['UBER EATS CVS PHARMACY', 'uber-eats'],
    ['Hilton Hotel', 'hilton'],
    ['Hilton Vacation Club', 'hilton'],
    ['Hilton San Diego Bayfront', 'hilton'],
    ['Marriott Resort & Spa', 'marriott'],
    ['Hyatt Regency Suites', 'hyatt-regency'],
    ['Six Flags Magic Mountain', 'six-flags'],
    ['Six Flags Great Adventure', 'six-flags'],
    ['DELTA AIR 0062345678901', 'delta'],
    ['delta baggage fee', 'delta'],
    ['UNITED AIRLINES', 'united'],
    ['Hertz Car Rental', 'hertz'],
    ['Enterprise Truck Rental', 'enterprise-truck-rental'],
    ['APPLE.COM/BILL', 'apple-services'],
    ['APPLE.COM/US', 'apple-store'],
    ['APPLE STORE R123', 'apple-store'],
    ['NETFLIX.COM LOS GATOS CA', 'netflix'],
    ['Geico Auto Insurance', 'geico'],
    ['Delta Dental', 'delta-dental'],
    ['Target Field', 'target-field'],
    ['AAA membership', 'aaa'],
    ['Radisson Red Bank NJ', 'radisson'],
    ['Delta travel insurance', 'delta'],
  ])('%s', (typed, merchantId) => {
    expect(find(typed)).toMatchObject({ merchantId })
    expect(find(typed).confidence).not.toBe('low')
  })
})
