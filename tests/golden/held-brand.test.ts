import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import {
  brandOf,
  enteredNone,
  paysBagFees,
  pricedPerks,
  tripsFor,
} from '../../src/engine/brand-use.ts'
import { checklist } from '../../src/engine/checklist.ts'
import {
  feeCheckBasis,
  feeCheckView,
  hasFeeCheck,
} from '../../src/engine/fee-check.ts'
import {
  keepOrReplace,
  keepOrReplaceText,
  PERKS_NOT_COUNTED,
} from '../../src/engine/keep-or-replace.ts'
import {
  renewalCheck,
  renewalDue,
  type Spending,
} from '../../src/engine/renewal.ts'
import {
  BRAND_LEVELS,
  resolveSpendLines,
  simulateAdditions,
  spendLineFor,
  TYPICAL_MONTHLY_SPEND,
  typicalSpendLines,
} from '../../src/engine/simulate.ts'
import { walletForYear } from '../../src/engine/wallet-on.ts'
import { WalletSchema, type Wallet } from '../../src/schema/wallet.ts'

const catalog = await loadCatalog()
const TODAY = '2026-12-27'
const PRIORITY = 'chase-southwest-priority'
const PLUS = 'chase-southwest-plus'
const DELTA = 'amex-delta-skymiles-gold'
const OTHERS = ['citi-double-cash', 'chase-freedom-flex']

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
const own = (rows: Record<string, number>, none: string[] = []): Spending => ({
  lines: resolveSpendLines(
    catalog,
    Object.entries(rows).map(([what, monthly]) =>
      spendLineFor(catalog, what, monthly),
    ),
  ),
  typical: false,
  ...(none.length > 0 ? { none } : {}),
})
const typical: Spending = { lines: typicalSpendLines(catalog), typical: true }

// The held card's figure on each surface.
function figures(w: Wallet, id: string, spending: Spending = typical) {
  const k = keepOrReplace(catalog, w, id, TODAY, spending)
  if (!k) throw new Error(`${id} has no answer`)
  return { ...heldFigures(w, id, spending), k }
}

function heldFigures(w: Wallet, id: string, spending: Spending = typical) {
  const card = cardOf(id)
  const held = w.cards.find((c) => c.id === id)
  if (!held) throw new Error(`${id} not held`)
  const start = renewalDue(held, TODAY) ?? TODAY
  const basis = feeCheckBasis(catalog, card, TODAY, { wallet: w, spending })
  if (!basis) throw new Error(`${id} has no fee section`)
  const v = feeCheckView(basis, { against: 'cards' })
  const r = renewalCheck(
    catalog,
    walletForYear(catalog, w, start, TODAY),
    card,
    start,
    spending,
    true,
    TODAY,
  )
  return { v, r, section: v.covered - v.fee, basis }
}

describe("golden #72: a card's own brand and free bags count the same on every surface", () => {
  test('#72a Southwest Priority beside two no-fee cards is $136 ahead in the section, the to-do and Keep or replace', () => {
    const w = wallet([{ id: PRIORITY, anniversary: '01-15' }, ...OTHERS])
    const { v, r, k } = figures(w, PRIORITY)
    expect(v.result).toBe('$136 ahead')
    expect(r).toMatchObject({ net: 136, rewardsAdded: 95, bags: 270 })
    expect(k.added).toBe(136)
    const [todo] = checklist(catalog, w, TODAY).filter(
      (i) => i.kind === 'renewal',
    )
    expect(todo?.text).toBe(
      'Southwest Rapid Rewards Priority Credit Card renews around Jan 15, 2027 ($229 fee). At typical spending and $1,000 a year at Southwest, it earns about $95 a year more than your other cards would, plus $270 in free checked bags: about $136 a year ahead after the fee.',
    )
    const text = keepOrReplaceText(catalog, k)
    for (const said of [
      'Southwest spending comes on top: $1,000 a year, about right for a few trips a year.',
      'Free first checked bag: Southwest charges $45 a bag each way, counted on every flight.',
    ]) {
      expect(v.said).toContain(said)
      expect(text).toContain(said)
    }
    expect(text).not.toMatch(/\b(close|cancel) (it|the|your|this)\b/i)
  })

  test('#72b a card in its place is weighed on the same spending, with bags only if it gives them', () => {
    const w = wallet([PRIORITY, ...OTHERS])
    const { k, r } = figures(w, PRIORITY)
    expect(k.replacements.map((x) => [x.cardId, x.net, x.bags])).toEqual([
      [PLUS, 201, 270],
      ['chase-southwest-premier', 191, 270],
      ['amex-blue-cash-preferred', 130.7, 0],
    ])
    const { additions } = simulateAdditions(
      catalog,
      wallet(OTHERS),
      r.brand?.use.lines ?? [],
      {
        filters: {
          kind: 'any',
          business: false,
          noAnnualFee: false,
          issuer: null,
          includeClosed: false,
        },
        memberships: [],
        valuations: {},
        start: TODAY,
      },
    )
    for (const x of k.replacements)
      expect(x.net - x.bags).toBeCloseTo(
        additions.find((a) => a.cardId === x.cardId)?.gain ?? NaN,
        2,
      )
  })

  test('#72c a bag another held card already gives is counted for neither, but still next to a no-fee card', () => {
    const w = wallet([PRIORITY, PLUS, ...OTHERS])
    const { v, r, k, section, basis } = figures(w, PRIORITY)
    expect(v.parts.some((p) => p.kind === 'perks')).toBe(false)
    expect(v.said).toContain(
      "Free first checked bag isn't counted: your Southwest Rapid Rewards Plus already covers that.",
    )
    expect(r.bags).toBe(0)
    expect([r.net, k.added]).toEqual([section, section])
    expect(k.replacements.every((x) => x.bags === 0)).toBe(true)
    expect(
      feeCheckView(basis, { against: 'baseline' }).parts.find(
        (p) => p.kind === 'perks',
      )?.value,
    ).toBe(270)
  })

  test('#72d a held credit in use that pays bag fees comes off the bags', () => {
    const beside = (enrolled: string[]) =>
      figures(wallet([DELTA, { id: 'amex-platinum', enrolled }]), DELTA)
    expect(beside([]).r.bags).toBe(270)
    const used = beside(['airline-fee'])
    expect(used.r.bags).toBe(70)
    expect(used.section).toBe(used.r.net)
    expect(used.v.said.join(' ')).toContain(
      "less the $200 your Amex Platinum's airline fee credit can pay.",
    )
  })

  test("#72e the person's own amount at the brand takes the place of the typical one", () => {
    const w = wallet([PRIORITY, ...OTHERS])
    const rows = { groceries: 500, 'everything else': 800 }
    const { v, r, section } = figures(
      w,
      PRIORITY,
      own({ ...rows, Southwest: 150 }),
    )
    expect(r.brand?.use).toMatchObject({ yearly: 1800, trips: 4, typed: true })
    // 7,500 points and 4% against 2% on $1,800.
    expect(r).toMatchObject({ rewardsAdded: 111, bags: 360, net: 242 })
    expect(section).toBe(242)
    expect(v.tap?.kind).toBe('spending')
    expect(v.said).toContain('The Southwest spending is yours: $1,800 a year.')
    const little = figures(w, PRIORITY, own({ ...rows, Southwest: 10 }))
    expect(little.r).toMatchObject({ bags: 0, net: little.section })
    const none = enteredNone(catalog, [
      { what: 'Groceries', monthly: 500 },
      { what: 'Southwest', monthly: 0 },
    ])
    expect(none).toEqual(['southwest'])
    const never = figures(w, PRIORITY, own(rows, none))
    expect(never.r).toMatchObject({ rewardsAdded: 75, bags: 0, net: -154 })
    expect(never.section).toBe(-154)
    // Nothing said about Southwest: a few trips on top, as the section says.
    expect(figures(w, PRIORITY, own(rows)).r).toMatchObject({
      rewardsAdded: 95,
      bags: 270,
      net: 136,
    })
  })

  test('#72f a card with no brand counts none, and says nothing about bags', () => {
    const { r, k } = figures(wallet(['amex-gold', ...OTHERS]), 'amex-gold')
    expect(r).toMatchObject({ brand: null, bags: 0 })
    const text = keepOrReplaceText(catalog, k)
    expect(text).toContain(PERKS_NOT_COUNTED)
    expect(text).not.toMatch(/checked bag/)
  })

  test('#72g every fee card has one figure, with next quarter picks waiting and its credits marked', () => {
    const cashPlus = {
      id: 'usbank-cash-plus',
      chosen: {
        period: '2026-Q4',
        picks: { 'five-percent': ['fast-food', 'movie-theaters'] },
      },
      next_chosen: {
        period: '2027-Q1',
        picks: { 'five-percent': ['cell-phone', 'tv-internet-streaming'] },
      },
    }
    for (const card of catalog.cards) {
      if (!hasFeeCheck(catalog, card)) continue
      const w = wallet([
        {
          id: card.id,
          anniversary: '01-10',
          enrolled: [...card.credits, ...card.free_nights].map((c) => c.id),
        },
        cashPlus,
        'citi-double-cash',
      ])
      const { r, section } = heldFigures(w, card.id)
      expect([card.id, r.net]).toEqual([card.id, section])
    }
  }, 120_000)

  test('#72h the credits read as paying bag fees, none on a card that gives a counted bag', () => {
    const paying = catalog.cards.flatMap((c) =>
      c.credits.filter(paysBagFees).map((x) => `${c.id} ${x.id}`),
    )
    expect(paying).toEqual([
      'amex-business-platinum airline-fee',
      'amex-platinum airline-fee',
      'bank-of-america-premium-rewards airline-incidental',
    ])
    for (const c of catalog.cards)
      if (c.credits.some(paysBagFees))
        expect(pricedPerks(catalog, c.id, brandOf(catalog, c))).toEqual([])
  })

  test.each([
    ['amex-hilton-honors-surpass', 'Hilton', 'Hampton Inn', -59],
    ['chase-ihg-one-rewards-premier', 'IHG', 'Holiday Inn', -45],
    [
      'chase-marriott-bonvoy-boundless',
      'Marriott',
      'Residence Inn by Marriott',
      -71,
    ],
    [
      'bank-of-america-atmos-rewards-ascent',
      'Alaska Airlines',
      'Hawaiian Airlines',
      -71,
    ],
  ])(
    "#72i an amount at one of the brand's own names counts as the brand's: %s, %s or %s",
    (id, brand, sub, net) => {
      const w = wallet([{ id, anniversary: '01-15' }, ...OTHERS])
      const rows = Object.fromEntries(
        TYPICAL_MONTHLY_SPEND.map((l) => [l.what, l.monthly]),
      )
      const parent = heldFigures(w, id, own({ ...rows, [brand]: 200 }))
      const { r, k, v, section } = figures(w, id, own({ ...rows, [sub]: 200 }))
      expect(r.brand?.use).toMatchObject({ yearly: 2400, typed: true })
      expect([section, k.added, r.net]).toEqual([
        parent.r.net,
        parent.r.net,
        parent.r.net,
      ])
      expect(r.net).toBe(net)
      const said = `The ${sub} spending is yours: $2,400 a year.`
      expect(v.said).toContain(said)
      expect(keepOrReplaceText(catalog, k)).toContain(said)
      const none = enteredNone(catalog, [{ what: sub, monthly: 0 }])
      const never = heldFigures(w, id, own(rows, none))
      expect(never.r.brand?.use).toMatchObject({ yearly: 0, typed: true })
      expect(never.v.said.join(' ')).toContain(`you entered $0 at ${sub}.`)
      const both = own({ ...rows, [brand]: 100, [sub]: 100 })
      expect(heldFigures(w, id, both).r.brand?.use.yearly).toBe(2400)
    },
  )

  test("#72j a card in its place counts its own airline's bags only on an amount entered there", () => {
    const gold = wallet([
      {
        id: 'amex-gold',
        enrolled: cardOf('amex-gold').credits.map((c) => c.id),
      },
      ...OTHERS,
    ])
    const rows = { groceries: 500, 'everything else': 800 }
    const delta = own({ ...rows, Delta: 250 })
    const { k } = figures(gold, 'amex-gold', delta)
    expect(k.replacements[0]).toMatchObject({ cardId: DELTA, bags: 540 })
    expect(Math.round(k.replacements[0]?.net ?? 0)).toBe(390)
    expect(k.outcome).toBe('ahead')
    const text = keepOrReplaceText(catalog, k)
    for (const said of [
      'checked bags, statement credits',
      'Each cheaper card is counted with free checked bags only if it gives them at Delta.',
      'The Delta spending is yours: $3,000 a year. Free first checked bag: Delta charges $45 a bag each way, counted on every flight.',
    ])
      expect(text).toContain(said)

    const priority = figures(wallet([PRIORITY, ...OTHERS]), PRIORITY, delta)
    const listed = priority.k.replacements.find((x) => x.cardId === DELTA)
    expect(Math.round(listed?.net ?? 0)).toBe(390)
    expect(priority.k.added).toBe(priority.section)
    expect(keepOrReplaceText(catalog, priority.k)).toContain(
      'Each cheaper card is counted on the same Southwest spending, and with free checked bags only if it gives them there or at Delta.',
    )

    for (const none of [typical, own(rows), own(rows, ['delta'])]) {
      const said = figures(gold, 'amex-gold', none).k
      expect(said.replacements.every((x) => x.bags === 0)).toBe(true)
      expect(keepOrReplaceText(catalog, said)).toContain(PERKS_NOT_COUNTED)
    }
    expect(
      keepOrReplaceText(
        catalog,
        figures(wallet([PRIORITY, ...OTHERS]), PRIORITY).k,
      ),
    ).toContain('only if it gives them there.')
  })

  test("#72k a credit that pays bag fees comes off each airline's card, and the note says so", () => {
    const EACH =
      "A credit that pays bag fees comes off each airline's card, since each is weighed by itself."
    const platinum = { id: 'amex-platinum', enrolled: ['airline-fee'] }
    const two = figures(wallet([DELTA, PRIORITY, platinum]), DELTA)
    expect(two.r.bags).toBe(70)
    expect(two.v.said).toContain(EACH)
    expect(two.r.brand?.perks).toContain(EACH)
    const one = figures(wallet([DELTA, platinum]), DELTA)
    expect(one.v.said).not.toContain(EACH)
    const listed = figures(
      wallet([PRIORITY, platinum, ...OTHERS]),
      PRIORITY,
      own({ groceries: 500, Southwest: 250, Delta: 250 }),
    ).k
    const delta = listed.replacements.find((x) => x.cardId === DELTA)
    expect([listed.renewal.bags, delta?.bags]).toEqual([340, 340])
    expect(keepOrReplaceText(catalog, listed).split(EACH)).toHaveLength(2)
  })

  test('#72l trips go evenly between the levels, and are the same as a level at its own amount', () => {
    for (const l of Object.values(BRAND_LEVELS))
      expect(tripsFor(l.yearly)).toBe(l.trips)
    expect(
      [0, 299, 300, 470, 480, 700, 996, 1000, 1008, 2000, 2700, 9000].map(
        tripsFor,
      ),
    ).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 3, 5, 6, 6])
    const w = wallet([PRIORITY, ...OTHERS])
    const at = (monthly: number) =>
      figures(w, PRIORITY, own({ groceries: 500, Southwest: monthly }))
    expect([at(83).r.bags, at(84).r.bags]).toEqual([270, 270])
    const said =
      'Trips come from your amount: 1 round trip from $300 a year, 3 at $1,000 and 6 from $3,000, evenly in between.'
    const { v, k } = at(120)
    expect(v.said).toContain(said)
    expect(keepOrReplaceText(catalog, k).split(said)).toHaveLength(2)
  })
})
