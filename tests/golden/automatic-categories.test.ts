import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { checklist } from '../../src/engine/checklist.ts'
import { feeCheckBasis, feeCheckView } from '../../src/engine/fee-check.ts'
import {
  keepOrReplace,
  keepOrReplaceText,
} from '../../src/engine/keep-or-replace.ts'
import { compareOffers } from '../../src/engine/offers.ts'
import { renewalCheck } from '../../src/engine/renewal.ts'
import {
  resolveSpendLines,
  simulateAdditions,
  simulateHeld,
  simulateWallet,
  spendLineFor,
  typicalSpendLines,
  type ResolvedLine,
} from '../../src/engine/simulate.ts'
import { idealHolding } from '../../src/engine/explore.ts'
import { formatAdditions } from '../../src/format/explore.ts'
import { WalletSchema, type Wallet } from '../../src/schema/wallet.ts'

const catalog = await loadCatalog()
const TODAY = '2026-12-27'
const RENEWS = '2027-01-18'
const GOLD = 'amex-business-gold'
const HYATT = 'chase-world-of-hyatt-business'
const US_BANK = 'usbank-cash-plus'
const CUSTOM = 'citi-custom-cash'
const lines = typicalSpendLines(catalog)

const cardOf = (id: string) => {
  const card = catalog.cards.find((c) => c.id === id)
  if (!card) throw new Error(id)
  return card
}
const wallet = (cards: (string | object)[]): Wallet =>
  WalletSchema.parse({
    version: 1,
    cards: cards.map((c) => (typeof c === 'string' ? { id: c } : c)),
  })
const renewing = (id: string, choice?: string, picks: string[] = []) => ({
  id,
  anniversary: '01-18',
  ...(choice === undefined
    ? {}
    : { chosen: { period: '2027-01', picks: { [choice]: picks } } }),
})

const spent = (amounts: Record<string, number>) =>
  resolveSpendLines(
    catalog,
    Object.entries(amounts).map(([what, monthly]) =>
      spendLineFor(catalog, what, monthly),
    ),
  )

function figures(w: Wallet, id: string) {
  const card = cardOf(id)
  const basis = feeCheckBasis(catalog, card, TODAY, { wallet: w })
  const k = keepOrReplace(catalog, w, id, TODAY)
  if (!basis || !k) throw new Error(id)
  return {
    section: feeCheckView(basis, { against: 'cards' }),
    renewal: renewalCheck(catalog, w, card, RENEWS),
    todo:
      checklist(catalog, w, TODAY).find(
        (i) => i.kind === 'renewal' && i.cardId === id,
      )?.text ?? '',
    k,
  }
}
const added = (w: Wallet, id: string) => {
  const { additions, membersOnly } = simulateAdditions(catalog, w, lines, {
    filters: {
      kind: 'any',
      business: cardOf(id).business,
      noAnnualFee: false,
      issuer: null,
      includeClosed: true,
    },
    memberships: [],
    valuations: {},
    start: RENEWS,
  })
  const found = [...additions, ...membersOnly].find((a) => a.cardId === id)
  if (!found) throw new Error(id)
  return found
}

describe('#78 a card whose issuer picks the categories counts its bonus with none saved', () => {
  test.each([
    [['citi-double-cash', 'chase-freedom-flex'], '$317 short'],
    [['chase-sapphire-preferred', 'capital-one-ventureone'], '$307 short'],
    [['amex-blue-cash-everyday', 'capital-one-savor'], '$289 short'],
    [['chase-ink-business-cash', 'citi-double-cash'], '$272 short'],
  ])('#78a Business Gold beside %j is %s everywhere', (others, result) => {
    const w = wallet([...others, renewing(GOLD)])
    const f = figures(w, GOLD)
    const short = Number(/\d+/.exec(result)?.[0])
    expect(f.section.result).toBe(result)
    expect(f.renewal.net).toBe(-short)
    expect(f.k.added).toBe(-short)
    expect(f.todo).toContain(`about $${String(short)} a year short of the fee.`)

    const next = added(wallet(others), GOLD)
    expect(Math.round(next.gain)).toBe(-short)
    const saved = renewing(GOLD, 'top-two', next.picks['top-two'])
    expect(figures(wallet([...others, saved]), GOLD).section.result).toBe(
      result,
    )
    const basis = feeCheckBasis(catalog, cardOf(GOLD), TODAY, {
      wallet: wallet(others),
    })
    expect(basis && feeCheckView(basis, { picked: [] }).result).toBe(result)
  })

  test.each([
    [['chase-sapphire-preferred', 'capital-one-ventureone'], 39],
    [['amex-blue-cash-everyday', 'capital-one-savor'], 65],
  ])('#78b World of Hyatt Business beside %j earns $%i', (others, dollars) => {
    const f = figures(wallet([...others, renewing(HYATT)]), HYATT)
    expect(Math.round(f.renewal.rewardsAdded)).toBe(dollars)
    expect(f.section.covered).toBe(dollars)
  })

  test('#78c each answer says which categories it assumed, and never calls them picks', () => {
    const others = ['citi-double-cash', 'chase-freedom-flex']
    const said =
      'Assumes the best categories for this spending: Amex Business Gold (restaurants, cell phone service).'
    const w = wallet([...others, renewing(GOLD)])
    const f = figures(w, GOLD)
    expect(f.section.counted).toContain(said)
    expect(f.section.said).toContain(said)
    expect(f.todo).toContain(said)
    expect(keepOrReplaceText(catalog, f.k)).toContain(said)
    expect(
      compareOffers(
        catalog,
        w,
        {
          kind: 'any',
          business: false,
          noAnnualFee: false,
          includeHeld: false,
        },
        TODAY,
      ).notes,
    ).toContain(said)
    const options = {
      filters: {
        kind: 'any' as const,
        business: false,
        noAnnualFee: false,
        issuer: null,
        includeClosed: false,
      },
      memberships: [],
      valuations: {},
      start: TODAY,
    }
    expect(
      formatAdditions(
        simulateAdditions(catalog, w, lines, options),
        catalog,
        false,
        { has: [], today: TODAY },
      ),
    ).toContain(said)
  })

  test('#78d saved categories stand, better or not, with nothing assumed', () => {
    const others = ['citi-double-cash', 'chase-freedom-flex']
    const f = figures(
      wallet([
        ...others,
        renewing(GOLD, 'top-two', ['us-advertising', 'transit']),
      ]),
      GOLD,
    )
    expect(f.renewal.net).toBeLessThan(-317)
    expect(f.renewal.assumed).toBeNull()
    expect(f.section.counted.join(' ')).not.toContain('Assumes')
  })

  test("#78e the other cards' own categories count too, and move to where they earn most", () => {
    const others = (option: string) =>
      wallet([
        {
          id: CUSTOM,
          chosen: { period: '2027-01', picks: { 'top-category': [option] } },
        },
        'citi-double-cash',
      ])
    const unsaved = wallet([CUSTOM, 'citi-double-cash'])
    const options = Object.keys(cardOf(CUSTOM).choices[0]?.options ?? {})
    for (const id of [
      'chase-sapphire-preferred',
      'amex-gold',
      'citi-strata-premier',
    ]) {
      const best = (w: (option: string) => Wallet) =>
        Math.max(
          ...options.map(
            (o) =>
              renewalCheck(catalog, w(o), cardOf(id), RENEWS).walletRewards,
          ),
        )
      const withIt = (w: Wallet) => ({
        ...w,
        cards: [...w.cards, ...wallet([renewing(id)]).cards],
      })
      const r = renewalCheck(catalog, withIt(unsaved), cardOf(id), RENEWS)
      expect(r.walletRewards).toBeCloseTo(
        best((o) => withIt(others(o))),
        2,
      )
      expect(added(unsaved, id).extraRewards).toBeCloseTo(r.rewardsAdded, 2)
      expect(r.assumed).toContain('Custom Cash (')
    }
  })

  test('#78f a card whose holder picks the categories still counts none until they do', () => {
    const rewards = (picks: string[]) =>
      renewalCheck(
        catalog,
        wallet([
          picks.length === 0
            ? US_BANK
            : renewing(US_BANK, 'five-percent', picks),
          renewing('amex-gold'),
        ]),
        cardOf('amex-gold'),
        RENEWS,
      )
    const none = rewards([])
    expect(none.assumed).toBeNull()
    expect(rewards(['cell-phone']).walletRewards).toBeGreaterThan(
      none.walletRewards,
    )
  })

  test.each([
    [['amex-gold', CUSTOM, GOLD]],
    [['amex-gold', GOLD, CUSTOM]],
    [[CUSTOM, 'amex-gold', GOLD]],
    [[CUSTOM, GOLD, 'amex-gold']],
    [[GOLD, 'amex-gold', CUSTOM]],
    [[GOLD, CUSTOM, 'amex-gold']],
  ])('#78g %j earns the best combination in any order', (ids) => {
    const w = wallet(ids.map((id) => renewing(id)))
    expect(figures(w, GOLD).section.result).toBe('$292 short')
    expect(figures(w, 'amex-gold').section.result).toBe('$269 short')
    expect(Math.round(added(w, 'amex-blue-cash-everyday').gain)).toBe(24)
  })

  test('#78h only categories the card gets spending in are named', () => {
    const { assumed } = renewalCheck(
      catalog,
      wallet([CUSTOM, renewing(GOLD), HYATT]),
      cardOf(GOLD),
      RENEWS,
    )
    expect(assumed).toBe(
      'Assumes the best categories for this spending: Custom Cash (supermarkets), Amex Business Gold (restaurants, gas stations), World of Hyatt Business (local transit and commuting; internet, cable and phone services).',
    )
  })

  const heavy = spent({
    Groceries: 1200,
    Dining: 900,
    Gas: 400,
    Flights: 650,
    Transit: 60,
    'Online advertising': 15000,
    'Everything else': 500,
  })
  test.each<[string, string[], ResolvedLine[]]>([
    ['typical', [CUSTOM, GOLD, 'chase-freedom-flex'], lines],
    ['typical', [HYATT, GOLD, 'amex-blue-cash-everyday'], lines],
    ['caps used up', [CUSTOM, GOLD, 'citi-strata-premier'], heavy],
    ['caps used up', [HYATT, CUSTOM, 'chase-freedom-flex'], heavy],
    [
      'a milestone',
      [GOLD, CUSTOM, 'chase-ihg-one-rewards-premier'],
      spent({ Dining: 900, Gas: 400, Groceries: 650, Hyatt: 60 }),
    ],
  ])('#78i %s: %j earn what trying every combination finds', (_, ids, year) => {
    const sets = <T>(items: T[], size: number): T[][] =>
      size === 0
        ? [[]]
        : items.flatMap((item, i) =>
            sets(items.slice(i + 1), size - 1).map((rest) => [item, ...rest]),
          )
    const every = ids.reduce<Wallet['cards'][]>(
      (all, id) => {
        const card = cardOf(id)
        const [choice] = card.choices
        const ways = choice?.automatic
          ? sets(Object.keys(choice.options), choice.pick).map((picks) =>
              idealHolding(card, TODAY, { [choice.id]: picks }),
            )
          : [idealHolding(card, TODAY)]
        return all.flatMap((cards) => ways.map((way) => [...cards, way]))
      },
      [[]],
    )
    const base = wallet([])
    const held = ids.map((id) => idealHolding(cardOf(id), TODAY))
    const inOrder = (cards: Wallet['cards'], flip: boolean) => ({
      ...base,
      cards: flip ? [...cards].reverse() : cards,
    })
    for (const flip of [false, true]) {
      const best = Math.max(
        ...every.map(
          (cards) =>
            simulateWallet(catalog, inOrder(cards, flip), year, TODAY, ids).net,
        ),
      )
      expect(
        simulateHeld(catalog, inOrder(held, flip), year, TODAY, ids).net,
      ).toBe(best)
    }
  })

  test.each(['citi-strata-premier', 'citi-strata-elite'])(
    '#78j %s is weighed the same after other cards were tried, with own point values',
    (id) => {
      const mine = () => ({
        ...wallet([CUSTOM, 'citi-double-cash']),
        valuations: { TYP: 1.7 },
      })
      const alone = simulateHeld(
        catalog,
        {
          ...mine(),
          cards: [...mine().cards, idealHolding(cardOf(id), RENEWS)],
        },
        lines,
        RENEWS,
        [CUSTOM, 'citi-double-cash'],
        false,
        id,
      )
      const before = simulateHeld(catalog, mine(), lines, RENEWS, [
        CUSTOM,
        'citi-double-cash',
      ])
      expect(added(mine(), id).gain).toBeCloseTo(alone.net - before.net, 6)
    },
  )
})

describe('#79 a card with a default category is weighed on it too', () => {
  const beside = wallet([
    'citi-double-cash',
    {
      id: CUSTOM,
      chosen: {
        period: '2027-01',
        picks: { 'top-category': ['grocery-stores'] },
      },
    },
  ])

  test('#79a Bilt Obsidian keeps dining where another card has groceries', () => {
    const next = added(beside, 'bilt-obsidian')
    expect(Math.round(next.gain)).toBe(-58)
    expect(next.picks).toEqual({})
    const basis = feeCheckBasis(catalog, cardOf('bilt-obsidian'), TODAY, {
      wallet: beside,
    })
    expect(basis && feeCheckView(basis, { picked: [] }).result).toBe(
      '$58 short',
    )
  })

  test.each(
    catalog.cards
      .filter((c) => c.choices.some((x) => x.default !== undefined))
      .map((c) => c.id),
  )('#79b %s never adds less than on its default', (id) => {
    const card = cardOf(id)
    for (const amounts of [
      { Dining: 900 },
      { 'Streaming (Netflix)': 100, Entertainment: 20 },
      { Gas: 500, Drugstores: 40 },
    ]) {
      const year = spent(amounts)
      const base = wallet([])
      const run = (cards: Wallet['cards']) =>
        simulateWallet(catalog, { ...base, cards }, year, TODAY).rewards
      const { additions } = simulateAdditions(catalog, base, year, {
        filters: {
          kind: 'any',
          business: card.business,
          noAnnualFee: false,
          issuer: null,
          includeClosed: true,
        },
        memberships: [],
        valuations: {},
        start: TODAY,
      })
      expect(
        additions.find((a) => a.cardId === id)?.extraRewards,
      ).toBeGreaterThanOrEqual(run([idealHolding(card, TODAY)]))
    }
  })
})
