import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import {
  CHEAPER_CARDS_MAX,
  CHEAPER_WORDS_MAX,
  cheaperCardsBasis,
  cheaperCardsView,
  cheaperCollapsed,
  cheaperWords,
  keptPickText,
  type CheaperView,
} from '../../src/engine/cheaper-cards.ts'
import { checklist } from '../../src/engine/checklist.ts'
import {
  feeCheckBasis,
  feeCheckView,
  type FeeCheckAgainst,
  type FeeCheckLevelId,
} from '../../src/engine/fee-check.ts'
import {
  renewalCheck,
  renewalDue,
  type Spending,
} from '../../src/engine/renewal.ts'
import { pickName } from '../../src/engine/rule-text.ts'
import {
  resolveSpendLines,
  spendLineFor,
  TYPICAL_MONTHLY_SPEND,
  typicalSpendLines,
} from '../../src/engine/simulate.ts'
import { walletForYear } from '../../src/engine/wallet-on.ts'
import { WalletSchema, type Wallet } from '../../src/schema/wallet.ts'

const catalog = await loadCatalog()
const TODAY = '2026-12-27'
const RENEWS = '01-18'
const OTHERS = ['citi-double-cash', 'chase-freedom-flex']
const typical: Spending = { lines: typicalSpendLines(catalog), typical: true }

const cardOf = (id: string) => {
  const card = catalog.cards.find((c) => c.id === id)
  if (!card) throw new Error(id)
  return card
}
const wallet = (cards: (string | object)[], rest: object = {}): Wallet =>
  WalletSchema.parse({
    version: 1,
    cards: cards.map((c) => (typeof c === 'string' ? { id: c } : c)),
    ...rest,
  })

type Ask = {
  spending?: Spending
  level?: FeeCheckLevelId
  against?: FeeCheckAgainst
}

function ask(
  w: Wallet,
  id: string,
  { spending = typical, level, against }: Ask = {},
) {
  const card = cardOf(id)
  const section = feeCheckBasis(catalog, card, TODAY, { wallet: w, spending })
  if (!section) throw new Error(`${id} has no fee section`)
  const v = feeCheckView(section, { level, against })
  const basis = cheaperCardsBasis(catalog, card, TODAY, {
    wallet: w,
    spending,
    level: level ?? section.tap.level,
    against: v.against?.selected ?? 'baseline',
  })
  if (!basis) throw new Error(`${id} has no answer`)
  return {
    v,
    basis,
    view: cheaperCardsView(basis, v),
    net: v.covered - v.fee,
  }
}

const beside = (id: string, held: object = {}, rest: object = {}) =>
  wallet([{ id, anniversary: RENEWS, ...held }, ...OTHERS], rest)
const said = (view: CheaperView) => [
  view.line,
  ...view.rows.map((r) =>
    [r.name, r.detail, r.result].filter((x) => x !== null).join(', '),
  ),
]

describe('golden #77: cheaper cards in its place', () => {
  test('#77a keep: no cheaper card comes within $25', () => {
    const { v, view } = ask(
      beside('amex-blue-cash-preferred'),
      'amex-blue-cash-preferred',
    )
    expect(v.result).toBe('$136 ahead')
    expect(said(view)).toEqual([
      'No cheaper card beats it',
      'U.S. Bank Cash+, No fee · quarterly picks, $88 ahead',
      'Amex Blue Cash Everyday, No fee · same bank, $71 ahead',
    ])
  })

  test('#77b close: a cheaper card within $25 does about as well, its bags counted too', () => {
    const { v, view } = ask(
      beside('chase-southwest-premier'),
      'chase-southwest-premier',
    )
    expect(v.result).toBe('$191 ahead')
    expect(said(view)).toEqual([
      'A cheaper card does about as well',
      'Southwest Rapid Rewards Plus, $99 fee · same bank, $201 ahead',
      'Amex Blue Cash Preferred, $95 fee, $136 ahead',
    ])
  })

  test('#77c replace: with its hotel credit not used, a no-fee card does better than Strata Premier', () => {
    const { v, view } = ask(
      beside('citi-strata-premier', {
        skipped_credits: ['annual-hotel-benefit'],
      }),
      'citi-strata-premier',
    )
    expect(v.result).toBe('About even')
    expect(said(view)).toEqual([
      'A no-fee card would do better',
      'U.S. Bank Cash+, No fee · quarterly picks, $88 ahead',
      'Citi Strata, No fee · same bank, $66 ahead',
    ])
    expect(view.rows.map((r) => r.ask)).toEqual([
      null,
      'Ask Citi if you can switch to it.',
    ])
    expect(view.rows[1]?.offer).toMatch(
      /^New cardholders: .+, not counted here\.$/,
    )
  })

  test('#77d replace: the line says a cheaper card when the best one has a fee', () => {
    const { view } = ask(
      beside('chase-southwest-priority'),
      'chase-southwest-priority',
    )
    expect(view.line).toBe('A cheaper card would do better')
    expect(view.rows[0]?.name).toMatch(/Plus$/)
  })

  test("#77e its cards cover it: nothing to replace, and only the bank's own cheaper version, with no amount", () => {
    const { v, view } = ask(
      beside('capital-one-venture'),
      'capital-one-venture',
    )
    expect(v.zero).not.toBeNull()
    expect(said(view)).toEqual([
      'Nothing to replace',
      'Capital One VentureOne Rewards, No fee · same bank',
    ])
    expect(view.rows[0]?.ask).toBe('Ask Capital One if you can switch to it.')
  })

  test('#77f credits not marked that would change the answer: it depends on them, until they are answered', () => {
    const { v, view } = ask(beside('amex-gold'), 'amex-gold')
    expect(v.result).toBe('$196 short')
    expect(v.ifMarkedLine).toMatch(/\$228 ahead/)
    expect(said(view)).toEqual([
      'It depends on its credits',
      'Amex Blue Cash Preferred, $95 fee · same bank, $136 ahead',
      'U.S. Bank Cash+, No fee · quarterly picks, $88 ahead',
    ])
    expect(view.rows.every((r) => r.ask === null)).toBe(true)

    const credits = v.credits?.tiles.map((t) => t.id) ?? []
    expect(
      ask(beside('amex-gold', { skipped_credits: credits }), 'amex-gold').view
        .line,
    ).toBe('A cheaper card would do better')
    expect(
      ask(beside('amex-gold', { enrolled: credits }), 'amex-gold').view.line,
    ).toBe('No cheaper card beats it')
  })

  test('#77g no better card known: the line, and no rows', () => {
    const none = catalog.issuers.map((i) => i.id)
    const { view } = ask(
      beside('amex-blue-cash-preferred', {}, { skipped_issuers: none }),
      'amex-blue-cash-preferred',
    )
    expect(view.line).toBe('No cheaper card beats it')
    expect(view.rows).toEqual([])
    expect(view.counted).toBeNull()
  })

  test('#77h a welcome bonus in progress comes first, with nothing to ask the bank', () => {
    const { view } = ask(
      beside('citi-strata-premier', {
        bonus: { opened: '2026-11-20', spent: 1000 },
      }),
      'citi-strata-premier',
    )
    expect(view.line).toBe('Finish its welcome bonus first')
    expect(view.rows).toHaveLength(2)
    expect(view.rows.every((r) => r.ask === null)).toBe(true)
  })

  test('#77i one card held: both halves are next to a no-fee 2% card, and so is the to-do', () => {
    const w = wallet([{ id: 'chase-southwest-priority', anniversary: RENEWS }])
    const { v, view, basis } = ask(w, 'chase-southwest-priority')
    expect(basis.against).toBe('baseline')
    expect([v.result, v.resultNote]).toEqual([
      '$136 ahead',
      'next to a no-fee 2% card',
    ])
    expect(view.rows.map((r) => r.result)).toEqual(['$201 ahead', '$191 ahead'])
    const [todo] = checklist(catalog, w, TODAY).filter(
      (i) => i.kind === 'renewal',
    )
    expect(todo?.text).toMatch(
      /more than a no-fee 2% card would, .+: about \$136 a year ahead after the fee\.$/,
    )
  })

  test('#77j a card short of its fee still names one that would add a lot, where credits unmarked would not change it', () => {
    const spending: Spending = {
      typical: false,
      lines: resolveSpendLines(
        catalog,
        [...TYPICAL_MONTHLY_SPEND, { what: 'Delta', monthly: 250 }].map((r) =>
          spendLineFor(catalog, r.what, r.monthly),
        ),
      ),
    }
    const { view } = ask(beside('amex-gold'), 'amex-gold', { spending })
    expect(view.line).toBe('A cheaper card would do better')
    expect(view.rows[0]?.name).toMatch(/^Delta SkyMiles Gold/)
  })

  test('#77k it follows the spending level and the comparison shown', () => {
    const w = beside('amex-blue-cash-preferred')
    const id = 'amex-blue-cash-preferred'
    const amounts = (a: Ask) => ask(w, id, a).view.rows.map((r) => r.result)
    const levels = (['less', 'typical', 'more'] as const).map((level) =>
      amounts({ level }).join(),
    )
    expect(new Set(levels).size).toBe(3)
    expect(amounts({ against: 'baseline' })).not.toEqual(amounts({}))
  })

  test("#77m a row names the picks its figure needs: a kept one that isn't the default, never the issuer's own", () => {
    const travel = ['chase-sapphire-preferred', 'capital-one-ventureone']
    const row = (id: string, others: string[], cardId: string) =>
      ask(wallet([{ id, anniversary: RENEWS }, ...others]), id).view.rows.find(
        (x) => x.cardId === cardId,
      )?.detail
    expect(row('bilt-palladium', travel, 'bilt-obsidian')).toBe(
      '$95 fee · same bank · supermarket pick',
    )
    expect(row('amex-business-platinum', OTHERS, 'amex-business-gold')).toBe(
      '$375 fee · same bank',
    )
    const names = catalog.cards.flatMap((card) =>
      card.choices
        .filter((c) => c.period === 'until_changed')
        .flatMap((c) =>
          Object.keys(c.options)
            .filter((o) => !(c.default ?? []).includes(o))
            .map((o) => keptPickText(pickName(catalog, card, c.id, o))),
        ),
    )
    expect([...new Set(names)].sort()).toEqual([
      'cosmetics store pick',
      'drugstore pick',
      'gym pick',
      'home improvement pick',
      'live entertainment pick',
      'online shopping pick',
      'pet store pick',
      'restaurant pick',
      'supermarket pick',
      'travel pick',
    ])
  })

  test('#77n a card paid in full each month has no credit card named as its cheaper version', () => {
    for (const id of [
      'chase-ink-business-premier',
      'capital-one-spark-cash-plus',
    ])
      expect(ask(beside(id), id).basis.version, id).toBeNull()
  })

  test('#77l left out: banks the person skips, memberships they lack, and personal cards for a business card', () => {
    const id = 'citi-strata-premier'
    const skipping = ask(
      beside(id, {}, { skipped_issuers: ['usbank', 'citi'] }),
      id,
    )
    expect(
      skipping.basis.best.every(
        (c) => !['usbank', 'citi'].includes(cardOf(c.cardId).issuer),
      ),
    ).toBe(true)
    expect(skipping.basis.version).toBeNull()

    for (const card of catalog.cards.filter((c) => (c.annual_fee ?? 0) > 0)) {
      const { basis } = ask(wallet([card.id, 'citi-double-cash']), card.id)
      for (const { cardId } of [
        ...basis.best,
        ...(basis.version ? [basis.version] : []),
      ]) {
        const other = cardOf(cardId)
        expect(other.requires_membership, card.id).toBeUndefined()
        expect(other.business, card.id).toBe(card.business)
        expect(other.annual_fee, card.id).toBeLessThan(card.annual_fee ?? 0)
      }
    }
  }, 60_000)
})

const WALLETS: Record<string, (string | object)[]> = {
  alone: [],
  'two no-fee cards': OTHERS,
  'travel cards': ['chase-sapphire-preferred', 'capital-one-ventureone'],
  'groceries and dining': ['amex-blue-cash-everyday', 'capital-one-savor'],
  'a business card': ['chase-ink-business-cash', 'citi-double-cash'],
}
const feeCards = catalog.cards.filter((c) => (c.annual_fee ?? 0) > 0)

describe.each(Object.entries(WALLETS))(
  'golden #80: every fee card held with %s',
  (_, others) => {
    test.each(feeCards.map((c) => c.id))('%s', (id) => {
      const w = wallet([
        { id, anniversary: RENEWS },
        ...others.filter((o) => o !== id),
      ])
      const { v, view, basis, net } = ask(w, id)
      const held = w.cards.find((c) => c.id === id)
      const start = (held && renewalDue(held, TODAY)) ?? TODAY
      const todo = renewalCheck(
        catalog,
        walletForYear(catalog, w, start, TODAY),
        cardOf(id),
        start,
        typical,
        true,
        TODAY,
      )
      expect(todo.net, 'the to-do').toBe(net)

      const top =
        view.rows[0] &&
        [basis.version, ...basis.best].find(
          (c) => c?.cardId === view.rows[0]?.cardId,
        )
      if (view.kind === 'better' && top) {
        expect(top.net - net).toBeGreaterThanOrEqual(25)
        expect(
          top.net - net - (v.potential?.value ?? 0),
        ).toBeGreaterThanOrEqual(25)
      }
      expect(view.rows.length).toBeLessThanOrEqual(CHEAPER_CARDS_MAX)
      expect(cheaperWords(view)).toBeLessThanOrEqual(CHEAPER_WORDS_MAX)
      const words = [
        ...cheaperCollapsed(view),
        ...view.rows.flatMap((r) => [r.ask ?? '', r.offer ?? '']),
        view.counted ?? '',
      ].join(' ')
      expect(words).not.toMatch(/[-−–]\s?\$|\$\s?[-−–]/)
      expect(words).not.toMatch(/\b(close|cancel|closing|canceling)\b/i)
      if (basis.version && !basis.finishing)
        expect(view.rows.map((r) => r.cardId)).toContain(basis.version.cardId)
    })
  },
)
