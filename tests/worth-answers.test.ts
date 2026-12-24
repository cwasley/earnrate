import { afterEach, describe, expect, test } from 'vitest'
import { randomFrom, randomWallet } from '../scripts/offer-worth-sample.ts'
import { WALLET_ENV_VAR } from '../src/brand.ts'
import { monthlyOf } from '../src/cli/args.ts'
import { run } from '../src/cli/run.ts'
import { JsonWalletStore } from '../src/data/store.ts'
import type { CardWorthAnswer } from '../src/engine/card-details.ts'
import type { OfferData } from '../src/engine/offer-answer.ts'
import { membershipText } from '../src/engine/memberships.ts'
import {
  cardWorthBasis,
  cardWorthView,
  worthOffers,
  worthRuns,
} from '../src/engine/offer-worth.ts'
import {
  againstText,
  BONUS_NOT_COUNTED,
  CREDITS_NOT_COUNTED,
  membershipCounted,
  NONE_KEEP,
  spendingNote,
  VERDICT_TITLES,
} from '../src/engine/offer-worth-text.ts'
import { historyOf } from '../src/engine/offers.ts'
import {
  SPENDING_RANGES,
  spendingAmounts,
  spendingLead,
  spendingLine,
  type SpendingRangeId,
} from '../src/engine/spending-range.ts'
import { EMPTY_WALLET } from '../src/engine/transient.ts'
import type { Wallet } from '../src/schema/wallet.ts'
import { memoryBackend, text } from './helpers.ts'
import { catalog, closeClients, serve, walletCopy } from './mcp-helpers.ts'
import { ANY_OFFER } from './offer-answer-helpers.ts'

// Whether a card is worth it, as Claude, ChatGPT and the command line answer
// it, against the engine the website answers from.

afterEach(closeClients)

const DATE = '2026-12-23'
const SWEEP_TIMEOUT = 180_000
const EACH_GROUP = 5
const PAIR = [
  { cardId: 'capital-one-quicksilver' },
  { cardId: 'discover-it-cash-back' },
]
// A monthly total inside each range.
const TOTALS: Record<SpendingRangeId, number> = {
  'under-500': 320,
  '500-to-1000': 800,
  '1000-to-2000': 1500,
  '2000-to-4000': 2750,
  'over-4000': 9000,
}

async function hosted(wallet: Wallet | null = null) {
  const backend = memoryBackend(wallet && JSON.stringify(wallet))
  const client = await serve(
    {
      savedWallets: 'account',
      store: new JsonWalletStore(catalog, backend, 'your saved wallet'),
    },
    null,
    null,
    DATE,
  )
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args })
    expect(r.isError, text(r)).toBeFalsy()
    return { text: text(r), out: r.structuredContent }
  }
  const offers = async (args: Record<string, unknown> = {}) => {
    const r = await call('compare_welcome_offers', args)
    return { text: r.text, out: r.out as OfferData }
  }
  const search = async (args: Record<string, unknown>) => {
    const r = await call('search_cards', args)
    const { cards } = r.out as {
      cards: {
        id: string
        worth: CardWorthAnswer | null
        feeWorth: object | null
      }[]
    }
    return { text: r.text, card: cards[0] }
  }
  return { client, backend, call, offers, search }
}

const figures = (
  offers: {
    cardId: string
    group?: unknown
    plan: { twoYears: number } | null
  }[],
) =>
  offers.map((o) => ({
    id: o.cardId,
    group: o.group ?? null,
    twoYears: o.plan?.twoYears,
  }))

const random = randomFrom(3)
const MADE_UP = Array.from({ length: 30 }, () =>
  randomWallet(catalog, random, DATE),
)

test.each([0, 5, 10, 15, 20, 25])(
  "made-up wallets from %i, five at a time and at five ranges: the tools give the engine's two-year amounts, groups and sentences",
  async (from) => {
    let groups = 0
    for (const wallet of MADE_UP.slice(from, from + 5)) {
      const history = wallet.cards.length > 0 ? null : historyOf(wallet)
      const { offers, search } = await hosted(wallet)
      for (const range of SPENDING_RANGES) {
        const spending = spendingAmounts(catalog, { range: range.id })
        const runs = worthRuns(catalog, wallet, spending, DATE)
        const options = { history, runs }
        const engine = worthOffers(
          catalog,
          wallet,
          ANY_OFFER,
          DATE,
          spending,
          options,
        )
        const monthlySpending = TOTALS[range.id]
        const answer = await offers({ monthlySpending })
        const at = `${range.id}, ${wallet.cards.map((c) => c.id).join(' + ')}`
        const listed = figures(answer.out.offers)
        const top = [
          ...engine.keep.slice(0, EACH_GROUP),
          ...engine.bonus.slice(0, EACH_GROUP),
        ]
        expect(listed.slice(0, top.length), at).toEqual(figures(top))
        const every = new Map(
          [
            ...engine.keep,
            ...engine.bonus,
            ...engine.unlikely,
            ...engine.leftOut,
          ].map((o) => [o.cardId, o]),
        )
        for (const { id, group, twoYears } of listed) {
          const o = every.get(id)
          expect([group, twoYears], `${id}: ${at}`).toEqual([
            o?.group,
            o?.plan.twoYears,
          ])
        }
        // Every card whose bonus or opening is ruled out says why.
        for (const o of [...engine.unlikely, ...engine.leftOut])
          if (o.refused !== null || o.ineligible !== null)
            expect(answer.text, `${o.cardId}: ${at}`).toContain(
              o.refused?.text ?? o.ineligible,
            )
        expect(answer.out.none, at).toEqual(engine.none)
        expect(answer.out.spending.range).toBe(range.name)
        for (const id of ['keep', 'bonus'] as const)
          if (engine[id].length > 0) {
            groups++
            expect(answer.text, at).toContain(`\n${VERDICT_TITLES[id]}:\n`)
          }

        const asked = top[0]?.cardId ?? 'amex-gold'
        const basis = cardWorthBasis(
          catalog,
          wallet,
          asked,
          DATE,
          spending,
          options,
        )
        if (basis === null) continue
        const view = cardWorthView(basis)
        const found = await search({ query: asked, monthlySpending })
        expect(found.card?.id).toBe(asked)
        expect(found.card?.worth, at).toMatchObject({
          title: view.title,
          twoYears: view.twoYears,
          verdict: view.verdict,
        })
        expect(found.text, at).toContain(view.sentence)
        expect(found.text).not.toMatch(/[-−]\s*\$\d/)
      }
      await closeClients()
    }
    expect(groups).toBeGreaterThan(25)
  },
  SWEEP_TIMEOUT,
)

describe('compare_welcome_offers', () => {
  test('a client that sends none of the new inputs hears what was assumed, beside a no-fee card', async () => {
    const { offers } = await hosted()
    const { text: said, out } = await offers()
    const spending = spendingAmounts(catalog)
    expect(out.typical).toBe(true)
    expect(out.against.kind).toBe('baseline')
    expect(said).toContain(
      `${spendingLine(spending)}, ${againstText(out.against) ?? '-'}:`,
    )
    expect(said).toContain(CREDITS_NOT_COUNTED)
    expect(out.offers.length).toBeGreaterThan(EACH_GROUP)
  })

  test('exact amounts by category win over the monthly total', async () => {
    const { offers } = await hosted()
    const spending = [{ category: 'dining', monthly: 700 }]
    const exact = await offers({ cards: PAIR, spending })
    const both = await offers({ cards: PAIR, spending, monthlySpending: 5000 })
    expect(both).toEqual(exact)
    expect(both.out.spending).toMatchObject({ kind: 'yours', middle: 700 })
  })

  test('someone with no card yet is compared with having none, which cards given outweigh', async () => {
    const { offers } = await hosted()
    const starting = await offers({ noCardYet: true, monthlySpending: 800 })
    expect(starting.out.against).toEqual({ kind: 'nothing' })
    const engine = worthOffers(
      catalog,
      EMPTY_WALLET,
      ANY_OFFER,
      DATE,
      spendingAmounts(catalog, { range: '500-to-1000' }),
      { startingOut: true },
    )
    expect(starting.out.offers[0]?.plan?.twoYears).toBe(
      [...engine.keep, ...engine.bonus][0]?.plan.twoYears,
    )
    const held = await offers({ noCardYet: true, cards: PAIR })
    expect(held.out.against).toEqual({ kind: 'cards' })
  })

  test('a named card gets its own answer, with no offer on file too', async () => {
    const { offers } = await hosted()
    const { withoutOffer } = (await offers()).out
    const bare = withoutOffer.find(
      (id) =>
        catalog.cards.find((c) => c.id === id)?.applications_closed ===
        undefined,
    )
    if (bare === undefined) throw new Error('every card has an offer')
    const { text: said, out } = await offers({
      compare: ['amex-platinum', bare],
      monthlySpending: 800,
    })
    const spending = spendingAmounts(catalog, { range: '500-to-1000' })
    for (const id of ['amex-platinum', bare]) {
      const basis = cardWorthBasis(catalog, EMPTY_WALLET, id, DATE, spending)
      if (basis === null) throw new Error(id)
      expect(said).toContain(cardWorthView(basis).sentence)
    }
    expect(said).toContain(BONUS_NOT_COUNTED)
    expect(out.offers[0]?.plan?.yearText).toContain(spendingLead(spending))
  })

  test('named cards are numbered by their answers, offer or not, the ones the bank likely refuses last', async () => {
    const { offers } = await hosted({
      ...EMPTY_WALLET,
      cards: ['chase-freedom-unlimited', 'citi-double-cash'].map((id) => ({
        id,
        cap_usage: {},
        activated: [],
      })),
      past_cards: [
        { id: 'chase-freedom-flex', bonus_received: '2026-03' },
        { id: 'capital-one-savor', bonus_received: '2025-01' },
      ],
    })
    const { text: said, out } = await offers({
      compare: [
        'chase-freedom-flex',
        'citi-double-cash',
        'chase-sapphire-reserve',
        'capital-one-savor',
        'robinhood-gold-card',
        'verizon-visa-card',
      ],
      monthlySpending: 1500,
    })
    const order = out.named.map((n) => n.cardId)
    const place = (id: string) => order.indexOf(id)
    // Its bonus is ruled out, but it's ahead and the Reserve is short.
    expect(place('capital-one-savor')).toBeLessThan(
      place('chase-sapphire-reserve'),
    )
    expect(order.slice(-2)).toEqual(['citi-double-cash', 'chase-freedom-flex'])
    const answered = out.named.filter(
      (n) => n.verdict !== null && n.verdict !== 'unlikely',
    )
    expect(answered).toHaveLength(4)
    const firstRest = answered.findIndex((n) => n.verdict !== 'keep')
    for (const group of [
      answered.slice(0, firstRest),
      answered.slice(firstRest),
    ]) {
      const years = group.map((n) => n.twoYears ?? 0)
      expect(years.length).toBeGreaterThan(0)
      expect(years).toEqual([...years].sort((a, b) => b - a))
      expect(group.every((n) => n.verdict === 'keep')).toBe(
        group[0]?.verdict === 'keep',
      )
    }
    // The text's numbers and the offers in the data follow it.
    const numbered = [...said.matchAll(/^ (\d)\. (.+?)(?: {2}.*)?$/gm)]
    expect(numbered.map((m) => m[2])).toEqual(out.named.map((n) => n.cardName))
    const offered = out.offers.map((o) => o.cardId)
    expect(offered).toEqual(order.filter((id) => offered.includes(id)))
    // A card that needs a membership has its own answer, with its offer.
    expect(out.membersOnly).toEqual([])
    expect(offered).toContain('verizon-visa-card')
    const verizon = out.named.find((n) => n.cardId === 'verizon-visa-card')
    expect(said).toContain(verizon?.text)
    expect(verizon?.text).toContain('Needs a Verizon wireless or Fios account.')
    expect(said).not.toContain('With a Verizon')
  })

  test('a named card with no answer says why: closed to applicants, or no fee on file', async () => {
    const { offers } = await hosted()
    const closed = catalog.cards.find((c) => c.id === 'citi-custom-cash')
    if (!closed) throw new Error('none')
    const { text: said, out } = await offers({
      compare: [closed.id, 'amazon-store-card', 'amex-gold'],
    })
    expect(out.named.map((n) => n.cardId)).toEqual([
      'amex-gold',
      'amazon-store-card',
      closed.id,
    ])
    expect(out.named.slice(1).map((n) => n.verdict)).toEqual([null, null])
    const [, noFee, shut] = out.named
    expect(noFee?.text).toMatch(/^Its annual fee isn't on file/)
    expect(shut?.text).toBe(
      'Citi stopped taking applications for it on May 28, 2026.',
    )
    const green = await offers({ compare: ['amex-green', 'amex-gold'] })
    expect(green.out.named.at(-1)?.text).toBe(
      'American Express no longer takes applications for it.',
    )
    expect(said).toContain(`2. Amazon Store Card\n    ${noFee?.text ?? '-'}`)
    expect(said).toContain(`3. ${closed.name}\n    ${shut?.text ?? '-'}`)
  })

  test("saying none is worth keeping agrees with each named card's own answer", async () => {
    const { offers } = await hosted()
    const compare = async (...ids: string[]) =>
      (await offers({ compare: ids })).out
    // No public offer, and worth keeping.
    const kept = await compare('robinhood-gold-card', 'citi-double-cash')
    expect(kept.named.map((n) => n.verdict).sort()).toEqual(['bonus', 'keep'])
    expect(kept.none).toBeNull()

    const costco = 'citi-costco-anywhere-visa'
    const none = await compare(costco, 'amex-platinum')
    expect(none.named.find((n) => n.cardId === costco)?.verdict).toBe('even')
    expect(none.none?.title).toBe(NONE_KEEP)
    const basis = cardWorthBasis(
      catalog,
      EMPTY_WALLET,
      costco,
      DATE,
      spendingAmounts(catalog),
    )
    const best = Math.round(basis?.years.middle.yearTwo ?? 0)
    expect(none.none?.line).toContain(`about $${String(best)} a year`)

    // It doesn't speak for a card with no answer.
    const unknown = await compare('amazon-store-card', 'amex-platinum')
    expect(unknown.none).toBeNull()
  })

  test("a card the bank likely won't open is apart from one that only loses its bonus", async () => {
    const { offers, search } = await hosted({
      ...EMPTY_WALLET,
      cards: ['chase-freedom-unlimited', 'citi-double-cash'].map((id) => ({
        id,
        cap_usage: {},
        activated: [],
      })),
      past_cards: [
        { id: 'chase-freedom-flex', bonus_received: '2026-03' },
        { id: 'amex-gold', bonus_received: '2025-03' },
      ],
    })
    const { text: said, out } = await offers({ monthlySpending: 1500 })
    const under = (title: string) =>
      said.split(`\n${title}:\n`)[1]?.split('\n\n')[0] ?? ''
    const wait = "Chase likely won't open this card again before March 2028."
    expect(under(VERDICT_TITLES.unlikely)).toContain(
      `  Chase Freedom Flex: ${wait} +$`,
    )
    expect(under('Likely no bonus')).toContain('American Express Gold Card: ')
    expect(under(VERDICT_TITLES.unlikely)).not.toContain('Gold Card')
    const flex = out.offers.find((o) => o.cardId === 'chase-freedom-flex')
    expect(flex?.group).toBe('unlikely')
    const { card } = await search({ query: 'chase-freedom-flex' })
    expect(card?.worth?.verdict).toBe('unlikely')
    expect(card?.worth?.text).toMatch(/^Likely not eligible\. Chase likely/)
    const named = await offers({ compare: ['chase-freedom-flex'] })
    expect(named.text).toContain(`Likely not eligible. ${wait}`)
    expect(named.text).not.toContain('Worth keeping.')
  })

  test('the line about groceries and restaurants takes the place of how long the bonus takes', async () => {
    const { offers } = await hosted()
    const { text: said, out } = await offers({
      cards: PAIR,
      monthlySpending: 5000,
    })
    const o = out.offers.find((x) => typeof x.feeLine === 'string')
    if (o === undefined) throw new Error('no card with the line')
    expect(o.bonusCounted).toBe(true)
    const row = said.split(o.cardName)[1]?.split('Public offer')[0] ?? ''
    expect(row).toContain(o.feeLine)
    expect(row).not.toContain(o.bonusLine)
  })
})

describe('search_cards', () => {
  test("gives the card page's number and sentence at every amount, credits only when named", async () => {
    const { search } = await hosted()
    for (const [id, used] of [
      ['amex-platinum', ['uber-cash', 'hotel']],
      ['amex-gold', ['dining']],
      ['citi-double-cash', []],
    ] as const)
      for (const range of [null, ...SPENDING_RANGES.map((r) => r.id)])
        for (const wouldUse of [undefined, used]) {
          const basis = cardWorthBasis(
            catalog,
            EMPTY_WALLET,
            id,
            DATE,
            spendingAmounts(catalog, { range }),
          )
          if (basis === null) throw new Error(id)
          const page = cardWorthView(basis, wouldUse)
          const { card, text: said } = await search({
            query: id,
            ...(range === null ? {} : { monthlySpending: TOTALS[range] }),
            ...(wouldUse === undefined ? {} : { wouldUse }),
          })
          expect(card?.worth).toMatchObject({
            twoYears: page.twoYears,
            title: page.title,
            amount: page.amount,
          })
          expect(card?.feeWorth).toBeNull()
          expect(said).toContain(page.sentence)
          expect(
            card?.worth?.credits.filter((c) => c.counted).map((c) => c.id),
          ).toEqual(
            page.credits?.tiles.filter((t) => t.picked).map((t) => t.id) ?? [],
          )
        }
  }, 60_000)

  test("says how long the bonus takes without the offer's terms, which have a line of their own", async () => {
    const { search } = await hosted()
    for (const [query, monthlySpending, line] of [
      ['chase-freedom-flex', undefined, /Its bonus takes about 1 month of /],
      ['amex-platinum', 800, /Its bonus may take more than you spend, so /],
      ['citi-double-cash', 800, /Its bonus takes [12] to 3 months of your /],
    ] as const) {
      const { card, text: said } = await search({ query, monthlySpending })
      expect(card?.worth?.text).toMatch(line)
      expect(card?.worth?.text).not.toMatch(/ after \$/)
      expect(said).toMatch(/welcome offer \(published\): .* after \$/)
    }
  })

  test("with no cards saved, a card they've had still counts toward the bank's rules", async () => {
    const { search } = await hosted({
      ...EMPTY_WALLET,
      past_cards: [
        { id: 'chase-freedom-flex', bonus_received: '2026-03' },
        { id: 'citi-double-cash', bonus_received: '2025-03' },
      ],
    })
    const flex = await search({ query: 'chase-freedom-flex' })
    expect(flex.card?.worth?.verdict).toBe('unlikely')
    const citi = await search({ query: 'citi-double-cash' })
    expect(citi.card?.worth?.text).toContain('Not before March 2029')
    expect(citi.card?.worth?.yearOne).not.toBe(
      (await (await hosted()).search({ query: 'citi-double-cash' })).card?.worth
        ?.yearOne,
    )
  })

  test('a card they have keeps its yearly fee answer', async () => {
    const { search } = await hosted({
      ...EMPTY_WALLET,
      cards: [{ id: 'amex-gold', cap_usage: {}, activated: [] }],
    })
    const before = await search({ query: 'amex-gold' })
    const after = await search({ query: 'amex-gold', monthlySpending: 300 })
    expect(before.card?.worth).toBeNull()
    expect(before.card?.feeWorth).not.toBeNull()
    expect(after).toEqual(before)
  })

  test('a paid membership a card needs is named once with its price, and counted', async () => {
    const { search } = await hosted()
    const card = catalog.cards.find((c) => c.id === 'robinhood-gold-card')
    if (card?.requires_membership === undefined) throw new Error('no card')
    const { card: found } = await search({ query: card.id })
    const said = found?.worth?.text ?? ''
    const line = membershipCounted(
      membershipText(catalog, card.requires_membership),
    )
    expect(said.split(line)).toHaveLength(2)
    expect(said).not.toContain('not counted here')
    const basis = cardWorthBasis(
      catalog,
      { ...EMPTY_WALLET, memberships: [card.requires_membership] },
      card.id,
      DATE,
      spendingAmounts(catalog),
    )
    expect(found?.worth?.twoYears).toBeCloseTo(
      (basis?.years.middle.twoYears ?? 0) - 100,
      0,
    )
  })

  test("a credit the card doesn't have is refused by name", async () => {
    const { client } = await hosted()
    const bad = await client.callTool({
      name: 'search_cards',
      arguments: { query: 'amex-gold', wouldUse: ['dining', 'lounge'] },
    })
    expect(bad.isError).toBe(true)
    expect(text(bad)).toMatch(/^"lounge" isn't .* on amex-gold\. Known: /)
  })
})

test('simulate_spending counts the middle of the range a monthly total falls in', async () => {
  const { call } = await hosted()
  const spending = spendingAmounts(catalog, { range: '500-to-1000' })
  const { text: said, out } = await call('simulate_spending', {
    monthlySpending: 800,
  })
  const { singles } = out as { singles: { spend: number }[] }
  expect(singles[0]?.spend).toBeCloseTo(spending.middle.monthly * 12, 0)
  expect(said).toContain(spendingNote(spending))
})

test('no input is required, and what someone says they spend is saved nowhere', async () => {
  const wallet = JSON.stringify(EMPTY_WALLET)
  const { client, backend, call } = await hosted(EMPTY_WALLET)
  const { tools } = await client.listTools()
  for (const name of [
    'compare_welcome_offers',
    'simulate_spending',
    'search_cards',
  ]) {
    const tool = tools.find((t) => t.name === name)
    expect(tool?.inputSchema.required ?? [], name).toEqual([])
    expect(Object.keys(tool?.inputSchema.properties ?? {})).toContain(
      'monthlySpending',
    )
    const said = await call(name, { monthlySpending: 1234 })
    expect(JSON.stringify(said)).not.toMatch(/1,?234\b/)
    expect(said.text).not.toMatch(/\bclose (it|the|this|your)\b/i)
    const wrong = await client.callTool({
      name,
      arguments: { monthlySpend: 1234 },
    })
    expect(wrong.isError, name).toBe(true)
  }
  expect(await backend.read()).toBe(wallet)
})

describe('the command line', () => {
  const cli = async (argv: string[]) => {
    let stdout = ''
    let stderr = ''
    const code = await run(argv, {
      env: {
        EARNRATE_MISSED_MERCHANTS: 'off',
        [WALLET_ENV_VAR]: await walletCopy('cards: []\n'),
      },
      today: DATE,
      stdout: (t) => (stdout += t),
      stderr: (t) => (stderr += t),
    })
    return { code, stdout, stderr }
  }
  const worthLine = (t: string) => /^ {4}is it worth it for you\?.*$/m.exec(t)

  test('--monthly takes an amount written with or without commas', () => {
    for (const amount of ['1500', '1,500', '$1,500', '1,500.50'])
      expect(monthlyOf(amount), amount).toEqual({ range: '1000-to-2000' })
    expect(monthlyOf('12,345')).toEqual({ range: 'over-4000' })
  })

  test('offers, cards and simulate answer as the tools do', async () => {
    const { offers, search } = await hosted()
    const printed = await cli(['offers', '--monthly', '$1,500'])
    const asked = await offers({ monthlySpending: 1500 })
    expect(printed.stdout.split('\n').slice(0, 12)).toEqual(
      asked.text.split('\n').slice(0, 12),
    )
    const json = await cli(['offers', '--monthly', '1500', '--json'])
    const all = JSON.parse(json.stdout) as OfferData
    expect(all.spending).toEqual(asked.out.spending)
    expect(all.offers.length).toBeGreaterThan(asked.out.offers.length)

    const card = await cli([
      'cards',
      'amex-gold',
      '--monthly',
      '1500',
      '--would-use',
      'dining',
    ])
    const found = await search({
      query: 'amex-gold',
      monthlySpending: 1500,
      wouldUse: ['dining'],
    })
    expect(worthLine(card.stdout)?.[0]).toBe(worthLine(found.text)?.[0])
    expect(worthLine(card.stdout)).not.toBeNull()

    const spending = spendingAmounts(catalog, { range: '1000-to-2000' })
    const year = await cli(['simulate', '--monthly', '1500'])
    expect(year.stdout).toContain(spendingNote(spending))
    const exact = await cli(['simulate', 'dining=100', '--monthly', '1500'])
    expect(exact.stdout).toBe((await cli(['simulate', 'dining=100'])).stdout)
    const none = await cli(['offers', '--no-card-yet', '--json'])
    expect((JSON.parse(none.stdout) as OfferData).against.kind).toBe('nothing')
  }, 30_000)

  test('a bad amount or credit is a usage error, and each help names its options', async () => {
    for (const argv of [
      ['offers', '--monthly', 'lots'],
      ['offers', '--monthly', '1,5,0'],
      ['offers', '--monthly', '1500,'],
      ['simulate', '--monthly', '0'],
      ['cards', 'amex-gold', '--monthly', '-5'],
      ['cards', 'amex-gold', '--would-use', 'lounge'],
      ['cards', 'gold', '--would-use', 'dining'],
      ['memberships', '--monthly', '500'],
    ]) {
      const { code, stderr } = await cli(argv)
      expect(code, argv.join(' ')).toBe(2)
      expect(stderr, argv.join(' ')).not.toBe('')
    }
    for (const [command, options] of [
      ['offers', ['--monthly', '--no-card-yet']],
      ['simulate', ['--monthly']],
      ['cards', ['--monthly', '--would-use']],
    ] as const) {
      const { stdout } = await cli([command, '--help'])
      for (const option of options) expect(stdout).toContain(option)
    }
  })
})
