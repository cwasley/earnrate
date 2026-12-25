import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { FileWalletStore } from '../src/data/file-store.ts'
import { loadCatalog } from '../src/data/load.ts'
import { cardDetails } from '../src/engine/card-details.ts'
import { checklistRows } from '../src/engine/checklist.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../src/engine/explore.ts'
import { pickLegend } from '../src/engine/held-text.ts'
import { recommend } from '../src/engine/recommend.ts'
import { noteStatesRule } from '../src/engine/repeat-bonus.ts'
import { searchCards, setupNotes } from '../src/engine/setup.ts'
import { formatRecommendation } from '../src/format/recommendation.ts'
import { resolvePlace } from '../src/merchants/resolve.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { purchase, TODAY } from './golden/fixtures.ts'

const catalog = await loadCatalog()

const say = (typed: string, cards: string[], country = 'US') => {
  const bought = purchase(typed, { amount: 100, country })
  return formatRecommendation(
    recommend(
      catalog,
      WalletSchema.parse({ cards: cards.map((id) => ({ id })) }),
      bought,
      resolvePlace(catalog, typed, null),
      { today: TODAY },
    ),
    bought,
    catalog,
  )
}

describe('answers in plain words', () => {
  test('a gift card is titled as one', () => {
    expect(say('target gift card', ['citi-double-cash'])).toMatch(
      /^Target gift card · \$100\n/,
    )
    expect(say('delta gift card', ['citi-double-cash'])).toContain(
      'Assumes a Delta Air Lines gift card counts as airfare.',
    )
    expect(say('target', ['citi-double-cash'])).toMatch(/^Target · \$100\n/)
  })

  test("another store's gift card isn't called the seller's own", () => {
    const out = say('starbucks gift card at target', ['citi-double-cash'])
    expect(out).toMatch(/^Target · \$100\n/)
    expect(out).toContain('Assumes Target counts')
    expect(out).not.toContain('Target gift card')
  })

  test("a store one card leaves out isn't said to count for every card", () => {
    for (const [typed, line] of [
      ['fandango', 'Assumes most cards count Fandango as a movie theater.'],
      ['stubhub', 'Assumes most cards count StubHub as live entertainment.'],
    ] as const) {
      expect(say(typed, ['capital-one-savor'])).toContain(line)
      expect(say(typed, ['capital-one-savor', 'citi-double-cash'])).toContain(
        line,
      )
    }
    expect(say('fandango', ['citi-double-cash'])).toContain(
      'Assumes Fandango counts as a movie theater.',
    )
  })

  test('a zero rate says it earns nothing', () => {
    expect(say('irs', ['bilt-palladium'])).toContain(
      'Earns nothing on taxes. Property tax',
    )
  })

  test('Use is kept for a card that pays, or for one of several', () => {
    const card = 'wells-fargo-active-cash'
    expect(say('restaurants', [card], 'FR')).toContain(
      'Wells Fargo Active Cash Card costs 1%, about $1.00.',
    )
    expect(say('restaurants', [card])).toContain('Use Wells Fargo Active Cash')
    expect(say('irs', ['bilt-palladium'])).toContain(
      'Bilt Palladium Card costs about $2.50 after the IRS fee.',
    )
  })

  test('a cruise line typed short is named in full', () => {
    const out = say('hal onboard', ['citi-double-cash'])
    expect(out).toMatch(/^Holland America Line onboard · /)
    expect(out).toContain('earnrate knows Holland America Line onboard')
    expect(say('Carnival onboard', ['citi-double-cash'])).toContain(
      'earnrate knows Carnival onboard',
    )
  })

  test('a category pick is not called by its id', () => {
    const { ranked } = exploreCards(
      catalog,
      {
        merchant: 'planet fitness',
        category: null,
        amount: 20,
        channel: null,
        date: TODAY,
      },
      {
        valuations: {},
        memberships: [],
        filters: ALL_PERSONAL_CARDS,
        today: TODAY,
      },
    )
    const strata = ranked.find((r) => r.cardId === 'citi-strata')
    expect(strata?.conditions).toContain(
      'Needs gyms and fitness as its chosen category (kept until you change it).',
    )
  })

  test("Citi Strata's pick is its chosen category everywhere", () => {
    const card = catalog.cards.find((c) => c.id === 'citi-strata')
    if (card === undefined) throw new Error('no Citi Strata')
    const wallet = WalletSchema.parse({ cards: [{ id: card.id }] })
    const [held] = wallet.cards
    if (held === undefined) throw new Error('no card held')
    const setup = setupNotes(catalog, wallet, held, TODAY)
      .map((n) => n.text)
      .join('\n')
    expect(setup).toContain("Citi Strata Card's chosen category is assumed")
    const todo = checklistRows(catalog, wallet, TODAY)
      .map((i) => `${i.text} ${i.row.title}`)
      .join('\n')
    expect(todo).toContain("Citi Strata Card's chosen category is assumed")
    expect(todo).toContain('Check chosen category')
    const [info] = searchCards(catalog, 'citi strata', null, TODAY).cards
    const [choice] = info?.choices ?? []
    if (choice === undefined) throw new Error('no choice')
    expect(pickLegend(catalog, card, wallet, choice, TODAY)).toBe(
      'Chosen category',
    )
  })

  test("an offer whose terms say who can't get it says so once", () => {
    const offer = (id: string) =>
      cardDetails(catalog, [id], null, TODAY)?.[0]?.welcomeOffer ?? ''
    expect(offer('amex-gold')).toContain('if you have or have had this Card')
    expect(offer('amex-gold')).not.toContain('American Express says')
    for (const [id, once, others] of [
      ['chase-sapphire-preferred', 'previously held this card', ''],
      ['chase-ink-business-preferred', 'ever had this card', ''],
      [
        'chase-ink-business-cash',
        'ever had this card',
        'Ink Business Unlimited',
      ],
      ['capital-one-rei-co-op-mastercard', 'Existing or previous REI', ''],
      [
        'capital-one-spark-cash-plus',
        'existing or previous account holders',
        'Capital One Venture X Business',
      ],
      [
        'capital-one-spark-cash',
        'existing or previous Capital One Business card holders',
        'Capital One Spark Cash Plus or Capital One Venture X Business',
      ],
      ['citi-strata-premier', 'currently have or previously had', ''],
    ] as const) {
      const text = offer(id)
      expect(text, id).toContain(once)
      expect(text, id).not.toContain('have or have had')
      if (others === '') expect(text, id).not.toContain('rule you out')
      else
        expect(text, id).toContain(`Having had ${others} can rule you out too.`)
    }
    // A note firmer or looser than the rule doesn't stand in for it.
    for (const id of [
      'barclays-carnival-rewards-mastercard',
      'barclays-jetblue-plus',
      'barclays-princess-rewards-visa',
      'barclays-wyndham-rewards-earner',
    ])
      expect(offer(id), id).toContain(
        'Barclays says the bonus may not be available if you have or have had this card.',
      )
    // A rule its note doesn't state is still said.
    expect(offer('usbank-cash-plus')).toContain('have or have had this card')
    // The rule left out names no card the terms leave out.
    const named = (text: string) => text.toLowerCase().replaceAll('®', '')
    for (const card of catalog.cards.filter(noteStatesRule)) {
      if (card.welcome_offer?.repeat?.after_months !== undefined) continue
      for (const id of card.welcome_offer?.repeat?.also ?? []) {
        const also = catalog.cards.find((c) => c.id === id)?.name ?? id
        const distinct = also
          .replace(/^The |American Express|Card.*$/g, '')
          .trim()
        expect(named(card.welcome_offer?.note ?? ''), card.id).toContain(
          distinct.toLowerCase(),
        )
      }
    }
  })
})

test('a wallet file with only a comment takes a card and keeps the comment', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-comment-'))
  try {
    const file = path.join(dir, 'wallet.yaml')
    await writeFile(file, '# my cards\n')
    const store = new FileWalletStore(catalog, file)
    const added = await store.addCard({ id: 'citi-double-cash' }, TODAY)
    expect(added.ok).toBe(true)
    const text = await readFile(file, 'utf8')
    expect(text).toMatch(/^# my cards\n/)
    expect(text).toContain('citi-double-cash')
  } finally {
    await rm(dir, { recursive: true })
  }
})
