import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog, loadWallet, parseWalletText } from '../src/data/load.ts'
import { ALL_PERSONAL_CARDS, idealHolding } from '../src/engine/explore.ts'
import { feeCheckBasis, feeCheckView } from '../src/engine/fee-check.ts'
import { compareOffers } from '../src/engine/offers.ts'
import {
  renewalCheck,
  renewalRuns,
  rewardsAddedBy,
} from '../src/engine/renewal.ts'
import {
  directBookingListText,
  directBookingText,
  simulateAdditions,
  typicalSpendLines,
  type ResolvedLine,
  type WalletWhatIf,
} from '../src/engine/simulate.ts'
import { inOrder } from '../src/engine/text.ts'
import { formatAdditions } from '../src/format/explore.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import type { Wallet } from '../src/schema/wallet.ts'
import { EXAMPLE_WALLET } from './helpers.ts'

const TODAY = '2026-12-12'
const FLEX_SENTENCE =
  "Counts flights booked direct, where the 5% Freedom Flex earns through Chase Travel doesn't apply."
const FLEX_LIST =
  'Where a card adds more with flights and hotels booked direct, its figure counts them that way, leaving out the 5% Freedom Flex earns through Chase Travel.'

let catalog: Catalog
let lines: ResolvedLine[]
const wallets: Record<string, Wallet> = {}
const runs = new Map<string, WalletWhatIf>()

const of = (ids: string[]) =>
  parseWalletText(
    `version: 1\ncards:\n${ids.map((id) => `  - id: ${id}\n`).join('')}`,
  )

function additions(name: string): WalletWhatIf {
  let r = runs.get(name)
  if (!r) {
    const wallet = wallets[name]
    if (!wallet) throw new Error(name)
    r = simulateAdditions(catalog, wallet, lines, {
      filters: ALL_PERSONAL_CARDS,
      memberships: wallet.memberships,
      valuations: wallet.valuations,
      start: TODAY,
    })
    runs.set(name, r)
  }
  return r
}

const added = (name: string, cardId: string) => {
  const a = additions(name).additions.find((x) => x.cardId === cardId)
  if (!a) throw new Error(`${cardId} not tried beside ${name}`)
  return a
}

beforeAll(async () => {
  catalog = await loadCatalog()
  lines = typicalSpendLines(catalog)
  wallets.flex = of(['chase-freedom-flex'])
  wallets.activeCash = of(['wells-fargo-active-cash'])
  wallets.cspFlex = of(['chase-sapphire-preferred', 'chase-freedom-flex'])
  wallets.goldBcp = of(['amex-gold', 'amex-blue-cash-preferred'])
  wallets.ventureX = of(['capital-one-venture-x'])
  wallets.flexVentureX = of(['chase-freedom-flex', 'capital-one-venture-x'])
  wallets.example = await loadWallet(EXAMPLE_WALLET)
}, 60_000)

describe(
  'what one card adds books each travel line one way for every card',
  { timeout: 120_000 },
  () => {
    test('beside Freedom Flex, Amex Platinum adds its flights booked direct, and says so', () => {
      expect(added('flex', 'amex-platinum').extraRewards).toBeCloseTo(28.8, 2)
      const direct = additions('flex').direct.find(
        (d) => d.cardId === 'amex-platinum',
      )
      expect(direct?.lines).toEqual(['Flights'])
      expect(direct?.whats).toEqual(['flights'])
      expect(direct?.sites).toEqual([
        { card: 'Freedom Flex', rate: '5%', site: 'Chase Travel' },
      ])
    })

    test('beside Freedom Flex, Citi Double Cash adds exactly what Wells Fargo Active Cash adds', () => {
      const dc = added('flex', 'citi-double-cash')
      expect(dc.extraRewards).toBe(
        added('flex', 'wells-fargo-active-cash').extraRewards,
      )
      expect(dc.extraRewards).toBe(178.75)
    })

    test('a wallet where no held card books a travel line through its site gets the answer it always had', () => {
      const r = additions('activeCash')
      expect(r.direct).toEqual([])
      for (const a of [...r.additions, ...r.membersOnly])
        expect(a.extraRewards).toBeCloseTo(
          a.simulation.rewards - r.current.rewards,
          2,
        )
      const text = formatAdditions(r, catalog, true, {
        has: [],
        today: TODAY,
      })
      expect(text).not.toContain('booked direct')
    })

    test('a card that books through its own site is still weighed through sites on that line', () => {
      const vx = additions('flex').direct.find(
        (d) => d.cardId === 'capital-one-venture-x',
      )
      expect(vx?.lines).toEqual(['Flights'])
      const hotels = vx?.simulation.lines.find((l) => l.label === 'Hotels')
      expect(hotels?.through?.map((t) => t.cardId)).toContain(
        'capital-one-venture-x',
      )
    })

    test.each(['flex', 'cspFlex', 'goldBcp', 'example'])(
      'beside %s, no card adds less than it did, and only a card counted booked direct adds more',
      (name) => {
        const r = additions(name)
        const direct = new Set(r.direct.map((d) => d.cardId))
        for (const a of [...r.additions, ...r.membersOnly]) {
          const before = a.simulation.rewards - r.current.rewards
          if (direct.has(a.cardId))
            expect(a.extraRewards).toBeGreaterThan(before)
          else expect(a.extraRewards).toBeCloseTo(before, 2)
        }
      },
    )

    test('the list says it once, for the cards it lists', () => {
      const text = formatAdditions(additions('flex'), catalog, false, {
        has: [],
        today: TODAY,
      })
      expect(text).toContain(FLEX_LIST)
      const offers = compareOffers(
        catalog,
        wallets.flex as Wallet,
        {
          kind: 'any',
          business: false,
          noAnnualFee: false,
          includeHeld: false,
        },
        TODAY,
      )
      expect(offers.notes.filter((n) => n.includes('booked direct'))).toEqual([
        FLEX_LIST,
      ])
    })

    test.each([
      [
        'flex',
        'amex-platinum',
        "Counts flights booked direct, where the 5% Freedom Flex earns through Chase Travel doesn't apply.",
      ],
      [
        'ventureX',
        'amex-gold',
        "Counts flights booked direct, where the 5x Capital One Venture X earns through Capital One Travel doesn't apply.",
      ],
      [
        'ventureX',
        'chase-aeroplan',
        "Counts flights and hotels booked direct, where the 5x and 10x Capital One Venture X earns through Capital One Travel don't apply.",
      ],
      [
        'flexVentureX',
        'chase-aeroplan',
        "Counts flights and hotels booked direct, where the 5% Freedom Flex earns through Chase Travel and the 10x Capital One Venture X earns through Capital One Travel don't apply.",
      ],
    ])(
      'beside %s, %s says which held card rates booking direct leaves out',
      (name, cardId, sentence) => {
        const d = additions(name).direct.find((x) => x.cardId === cardId)
        if (!d) throw new Error(`${cardId} not booked direct beside ${name}`)
        expect(directBookingText(d)).toBe(sentence)
      },
    )

    test("under a list, flights come before hotels and a card's rates go up", () => {
      expect(directBookingListText(additions('ventureX').direct)).toBe(
        'Where a card adds more with flights and hotels booked direct, its figure counts them that way, leaving out the 5x and 10x Capital One Venture X earns through Capital One Travel.',
      )
    })

    test('under a list, two sites are one plain sentence', () => {
      const text = directBookingListText(additions('flexVentureX').direct) ?? ''
      expect(text).toBe(
        'Where a card adds more with flights and hotels booked direct, its figure counts them that way, leaving out the 10x Capital One Venture X earns through Capital One Travel and the 5% Freedom Flex earns through Chase Travel.',
      )
      expect(text.split('. ')).toHaveLength(1)
    })

    test('two kinds, one with its own "and", take no comma between them', () => {
      expect(
        directBookingText({
          lines: ['Flights', 'Hotels'],
          whats: ['flights', 'Renowned Hotels and Resorts stays'],
          sites: [{ card: 'United Quest', rate: '5x', site: 'Chase Travel' }],
        }),
      ).toBe(
        "Counts flights and Renowned Hotels and Resorts stays booked direct, where the 5x United Quest earns through Chase Travel doesn't apply.",
      )
      expect(inOrder(['hotels', 'flights and cars', 'cruises'])).toBe(
        'hotels, flights and cars, and cruises',
      )
    })

    test.each([
      'Capital One Venture X',
      'Spark Cash Plus',
      'BofA Travel Rewards',
    ])('no card name takes a possessive: %s', (card) => {
      const sentence = directBookingText({
        lines: ['Hotels'],
        whats: ['hotels'],
        sites: [{ card, rate: '10x', site: 'Some Travel' }],
      })
      expect(sentence).toBe(
        `Counts hotels booked direct, where the 10x ${card} earns through Some Travel doesn't apply.`,
      )
    })

    test.each([
      'amex-platinum',
      'capital-one-venture-x',
      'amex-gold',
      'chase-sapphire-reserve',
      'bilt-palladium',
    ])(
      'beside Freedom Flex, the fee section and Next card add the same for %s',
      (cardId) => {
        const card = catalog.cards.find((c) => c.id === cardId)
        if (!card) throw new Error(cardId)
        const flex = wallets.flex as Wallet
        const withIt = {
          ...flex,
          cards: [...flex.cards, idealHolding(card, TODAY, {})],
        }
        const fee = renewalRuns(catalog, withIt, card, TODAY, {
          lines,
          typical: true,
        })
        const next = added('flex', cardId)
        expect(rewardsAddedBy(fee)).toBeCloseTo(next.extraRewards, 2)
        expect(fee.direct?.lines ?? []).toEqual(
          additions('flex').direct.find((d) => d.cardId === cardId)?.lines ??
            [],
        )
      },
    )

    test("the fee section's Your cards says which line it booked direct, and keeps the card's own site on the other", () => {
      const flex = wallets.flex as Wallet
      const view = (cardId: string) => {
        const card = catalog.cards.find((c) => c.id === cardId)
        if (!card) throw new Error(cardId)
        const b = feeCheckBasis(catalog, card, TODAY, { wallet: flex })
        if (b === null) throw new Error(cardId)
        return feeCheckView(b, { against: 'cards' })
      }
      const platinum = view('amex-platinum')
      expect(platinum.counted.at(-1)).toBe(FLEX_SENTENCE)
      expect(platinum.said).toContain(FLEX_SENTENCE)
      const vx = view('capital-one-venture-x')
      expect(vx.counted).toContain(
        'Counts hotels booked through Capital One Travel, where its rate is higher.',
      )
      expect(vx.counted.join(' ')).not.toContain(
        'flights and hotels booked through',
      )
      expect(vx.counted.at(-1)).toBe(FLEX_SENTENCE)
    })

    test('the renewal check counts a held card the same way, and says so', () => {
      const wallet = of(['chase-freedom-flex', 'amex-platinum'])
      const card = catalog.cards.find((c) => c.id === 'amex-platinum')
      if (!card) throw new Error('amex-platinum')
      const r = renewalCheck(catalog, wallet, card, TODAY)
      expect(r.rewardsAdded).toBeCloseTo(28.8, 2)
      expect(r.direct).toBe(FLEX_SENTENCE)
      const alone = renewalCheck(catalog, of(['amex-platinum']), card, TODAY)
      expect(alone.direct).toBeNull()
    })

    test.each([
      [
        'amex-hilton-honors-aspire',
        'few',
        { Flights: 'Amex Gold already earns 3%' },
      ],
      [
        'chase-united-club',
        'few',
        {
          Flights: 'Amex Gold already earns 3%',
          Hotels: 'Amex Gold already earns 5%',
        },
      ],
      [
        'bank-of-america-premium-rewards',
        'typical',
        {
          Flights: 'Amex Gold already earns 3%',
          Hotels: 'Chase Sapphire Preferred already earns 2%',
        },
      ],
    ] as const)(
      "in the example wallet, %s's travel rows that add nothing name the rate booked direct",
      (cardId, level, details) => {
        const card = catalog.cards.find((c) => c.id === cardId)
        if (!card) throw new Error(cardId)
        const b = feeCheckBasis(catalog, card, TODAY, {
          wallet: wallets.example as Wallet,
        })
        if (b === null) throw new Error(cardId)
        const rows = feeCheckView(b, { against: 'cards', level }).rows.items
        for (const [label, detail] of Object.entries(details))
          expect(rows.find((r) => r.label === label)).toMatchObject({
            detail,
            value: '$0',
          })
      },
    )
  },
)
