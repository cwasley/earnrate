import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { FileWalletStore } from '../src/data/file-store.ts'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import type { SetupResult } from '../src/data/store.ts'
import {
  addCardText,
  removeCardText,
  setMembershipsText,
  updateCardText,
} from '../src/data/wallet-edit.ts'
import { searchDetailIds } from '../src/engine/card-details.ts'
import { searchCards, setupNotes } from '../src/engine/setup.ts'
import { resolveMerchant } from '../src/merchants/resolve.ts'
import { WalletSchema } from '../src/schema/wallet.ts'

const catalog = await loadCatalog()
const store = (file: string) => new FileWalletStore(catalog, file)
const TODAY = '2026-10-30'

function errorOf(result: SetupResult): string {
  if (result.ok) throw new Error('expected the change to be refused')
  return result.error
}

const COMMENTED = `# my cards
valuations:
  UR: 1.5 # transfer partners

memberships: [amazon-prime]

cards:
  - id: amex-gold
    checkout_label: Gold # the metal one
    cap_usage:
      dining: { period: "2026", spent: 120 }
  # paid off monthly
  - id: chase-sapphire-preferred
`

async function walletFile(contents?: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-setup-'))
  const file = path.join(dir, 'wallet.yaml')
  if (contents !== undefined) await writeFile(file, contents)
  return file
}

describe('text edits keep everything else byte for byte', () => {
  test('adding a card appends it after the last one', () => {
    expect(
      addCardText(COMMENTED, {
        id: 'usbank-cash-plus',
        checkout_label: 'Cash+',
        chosen: {
          period: '2026-Q4',
          picks: { 'five-percent': ['tv-internet-streaming', 'fast-food'] },
        },
      }),
    ).toBe(
      `${COMMENTED}  - id: usbank-cash-plus
    checkout_label: Cash+
    chosen:
      period: 2026-Q4
      picks:
        five-percent: [tv-internet-streaming, fast-food]
`,
    )
  })

  test('adding to a missing file starts a new wallet', () => {
    const text = addCardText(null, { id: 'amex-gold' })
    expect(text).toMatch(/^# /)
    expect(text.endsWith('cards:\n  - id: amex-gold\n')).toBe(true)
  })

  test('follows a wallet indented with dashes at the margin', () => {
    expect(
      addCardText('cards:\n- id: amex-gold\n', { id: 'citi-double-cash' }),
    ).toBe('cards:\n- id: amex-gold\n- id: citi-double-cash\n')
  })

  test('removing a card takes its nested lines with it', () => {
    expect(removeCardText(COMMENTED, 'amex-gold')).toBe(`# my cards
valuations:
  UR: 1.5 # transfer partners

memberships: [amazon-prime]

cards:
  # paid off monthly
  - id: chase-sapphire-preferred
`)
  })

  test('updating replaces a field in place and adds missing ones', () => {
    expect(
      updateCardText(COMMENTED, 'amex-gold', {
        checkout_label: 'Amex Gold',
        anniversary: '03-15',
      }),
    ).toBe(
      COMMENTED.replace(
        'checkout_label: Gold # the metal one\n',
        'checkout_label: Amex Gold\n',
      ).replace(
        '      dining: { period: "2026", spent: 120 }\n',
        '      dining: { period: "2026", spent: 120 }\n    anniversary: 03-15\n',
      ),
    )
  })

  test('an opening date is added, replaced in place and removed', () => {
    const added = updateCardText(COMMENTED, 'chase-sapphire-preferred', {
      opened: '2026-03-04',
    })
    expect(added).toBe(`${COMMENTED}    opened: 2026-03-04\n`)
    const moved = updateCardText(added, 'chase-sapphire-preferred', {
      opened: '2026-03-05',
    })
    expect(moved).toBe(`${COMMENTED}    opened: 2026-03-05\n`)
    expect(
      updateCardText(moved, 'chase-sapphire-preferred', { opened: null }),
    ).toBe(COMMENTED)
    expect(
      addCardText(COMMENTED, {
        id: 'discover-it-cash-back',
        opened: '2026-03-04',
      }),
    ).toBe(
      `${COMMENTED}  - id: discover-it-cash-back\n    opened: 2026-03-04\n`,
    )
  })

  test('updating replaces a whole chosen block', () => {
    const before =
      'cards:\n  - id: usbank-cash-plus\n    chosen:\n      period: 2026-Q3\n      picks:\n        five-percent: [fast-food]\n    checkout_label: Cash+\n'
    expect(
      updateCardText(before, 'usbank-cash-plus', {
        chosen: {
          period: '2026-Q4',
          picks: { 'two-percent': ['gas-ev-charging'] },
        },
      }),
    ).toBe(
      'cards:\n  - id: usbank-cash-plus\n    chosen:\n      period: 2026-Q4\n      picks:\n        two-percent: [gas-ev-charging]\n    checkout_label: Cash+\n',
    )
  })

  test('memberships are replaced, or added above the cards', () => {
    expect(setMembershipsText(COMMENTED, [])).toBe(
      COMMENTED.replace('[amazon-prime]', '[]'),
    )
    expect(
      setMembershipsText('cards:\n  - id: amex-gold\n', ['amazon-prime']),
    ).toBe('memberships: [amazon-prime]\ncards:\n  - id: amex-gold\n')
  })

  test('a card written inline is left for a person to edit', () => {
    expect(() =>
      updateCardText('cards: [{ id: amex-gold }]\n', 'amex-gold', {
        checkout_label: 'Gold',
      }),
    ).toThrow(/by hand/)
  })
})

describe('searchCards', () => {
  const ids = (query: string) =>
    searchCards(catalog, query, null, TODAY).cards.map((c) => c.id)

  test('an exact id is that card alone', () => {
    expect(ids('chase-ihg-one-rewards')).toEqual(['chase-ihg-one-rewards'])
    expect(ids('ihg')).toHaveLength(4)
  })

  test('an exact name leads, then every card with all its words', () => {
    for (const q of ['IHG One Rewards', 'IHG One Rewards Credit Card']) {
      const result = searchCards(catalog, q, null, TODAY)
      expect(result.named).toBe(true)
      expect(result.cards.map((c) => c.id)).toEqual([
        'chase-ihg-one-rewards',
        'chase-ihg-one-rewards-premier',
        'chase-ihg-one-rewards-premier-select',
        'chase-ihg-one-rewards-business',
      ])
    }
    expect(ids('Nordstrom')).toEqual([
      'td-bank-nordstrom-credit-card',
      'td-bank-nordstrom-visa',
    ])
    expect(ids('Nordstrom Visa')).toEqual(['td-bank-nordstrom-visa'])
    expect(ids('amex gold')).toEqual([
      'amex-gold',
      'amex-business-gold',
      'amex-delta-skymiles-gold',
      'amex-delta-skymiles-gold-business',
    ])
  })

  test("a bank's full name finds every card it issues", () => {
    for (const issuer of catalog.issuers) {
      const result = searchCards(catalog, issuer.name, null, TODAY)
      expect(result.exact, issuer.name).toBe(true)
      expect(
        result.cards.map((c) => c.id),
        issuer.name,
      ).toEqual(
        expect.arrayContaining(
          catalog.cards.filter((c) => c.issuer === issuer.id).map((c) => c.id),
        ),
      )
    }
    expect(ids('PNC Bank')).toEqual(ids('PNC'))
    expect(ids('PenFed Credit Union')).toEqual(ids('PenFed'))
    expect(ids('Navy Federal Credit Union')).toEqual(ids('Navy Federal'))
    expect(ids('PNC Bank credit card')).toEqual(ids('PNC'))
  })

  test('a brand word finds all its cards, and not too many', () => {
    const counts = Object.fromEntries(
      ['Delta', 'United', 'Hilton', 'Marriott', 'Costco', 'Kohls'].map((q) => [
        q,
        ids(q).length,
      ]),
    )
    expect(counts).toEqual({
      Delta: 7,
      United: 6,
      Hilton: 4,
      Marriott: 6,
      Costco: 2,
      Kohls: 2,
    })
  })

  test('a search for a named card details it even among many', () => {
    const many = searchCards(catalog, 'IHG One Rewards', null, TODAY)
    expect(searchDetailIds(many)).toEqual(['chase-ihg-one-rewards'])
    const brand = searchCards(catalog, 'ihg', null, TODAY)
    expect(searchDetailIds(brand)).toHaveLength(4)
    expect(brand.named).toBe(false)
  })

  test('matches names, ids and issuer nicknames', () => {
    expect(ids('sapphire')).toEqual([
      'chase-sapphire-preferred',
      'chase-sapphire-reserve',
    ])
    expect(ids('gold')).toEqual(
      expect.arrayContaining([
        'amex-business-gold',
        'amex-delta-skymiles-gold',
      ]),
    )
    expect(ids('bofa customized')).toEqual([
      'bank-of-america-customized-cash-rewards',
    ])
    expect(ids('capital one venture')[0]).toBe('capital-one-venture')
    expect(ids('venture')).toEqual([
      'capital-one-venture-x',
      'capital-one-venture',
      'capital-one-ventureone',
      'capital-one-venture-x-business',
    ])
    expect(ids('cash+')).toContain('usbank-cash-plus')
  })

  test('a brand search lists the common cards first, in the common-cards order, then those with the fewest limits', () => {
    expect(ids('chase').slice(0, 6)).toEqual([
      'chase-sapphire-preferred',
      'chase-freedom-unlimited',
      'chase-freedom-flex',
      'chase-prime-visa',
      'chase-freedom-rise',
      'chase-sapphire-reserve',
    ])
    const chase = ids('chase')
    for (const id of [
      'chase-iberia',
      'chase-aeroplan',
      'chase-united-business',
    ])
      expect(chase.indexOf(id), id).toBeGreaterThan(5)
    expect(chase.indexOf('chase-united-business')).toBeGreaterThan(
      chase.indexOf('chase-united-explorer'),
    )
    expect(ids('amex').slice(0, 6)).toEqual([
      'amex-gold',
      'amex-platinum',
      'amex-blue-cash-everyday',
      'amex-blue-cash-preferred',
      'amex-business-gold',
      'amex-business-platinum',
    ])
    // Closed to applications, so after every open Amex card.
    expect(
      ids('amex')
        .filter((id) => id.startsWith('amex-'))
        .at(-1),
    ).toBe('amex-green')
    expect(ids('capital one').slice(0, 4)).toEqual([
      'capital-one-quicksilver',
      'capital-one-savor',
      'capital-one-venture-x',
      'capital-one-quicksilverone',
    ])
    expect(ids('citi').slice(0, 4)).toEqual([
      'citi-double-cash',
      'citi-custom-cash',
      'citi-costco-anywhere-visa',
      'citi-strata',
    ])
    expect(ids('platinum')[0]).toBe('amex-platinum')
    expect(ids('Chase Sapphire Reserve')[0]).toBe('chase-sapphire-reserve')
    expect(ids('capital one venture')[0]).toBe('capital-one-venture')
  })

  test("an issuer's name typed in full finds its cards, then those with the name in their own", () => {
    const issuers = (query: string) => [
      ...new Set(
        ids(query).map((id) => catalog.cards.find((c) => c.id === id)?.issuer),
      ),
    ]
    expect(issuers('credit one')).toEqual(['credit-one'])
    expect(issuers('Credit One')).toEqual(['credit-one'])
    expect(ids('Credit One Wander')).toEqual(['credit-one-wander-amex'])
    expect(issuers('capital one')).toEqual(['capital-one'])
    expect(issuers('chase')).toEqual(['chase'])
    expect(ids('chase')).toHaveLength(
      catalog.cards.filter((c) => c.issuer === 'chase').length,
    )
    expect(ids('amex gold')).toEqual([
      'amex-gold',
      'amex-business-gold',
      'amex-delta-skymiles-gold',
      'amex-delta-skymiles-gold-business',
    ])
    expect(ids('credit one amex')).toEqual([
      'credit-one-amex-rebuilding',
      'credit-one-premier-amex',
      'credit-one-wander-amex',
      'credit-one-omni-rewards-amex',
    ])
    const amex = ids('amex')
    const firstOther = amex.findIndex(
      (id) => catalog.cards.find((c) => c.id === id)?.issuer !== 'amex',
    )
    expect(firstOther).toBeGreaterThan(0)
    expect(amex.slice(firstOther)).toEqual(
      expect.arrayContaining(
        catalog.cards
          .filter((c) => c.network === 'amex' && c.issuer !== 'amex')
          .map((c) => c.id),
      ),
    )
    expect(
      amex
        .slice(firstOther)
        .every(
          (id) => catalog.cards.find((c) => c.id === id)?.issuer !== 'amex',
        ),
    ).toBe(true)
    const usBank = catalog.cards
      .filter((c) => c.issuer === 'usbank')
      .map((c) => c.id)
      .sort()
    expect(ids('us bank').sort()).toEqual(usBank)
    expect(ids('u.s. bank').sort()).toEqual(usBank)
    expect(ids('U.S. Bank Altitude Go')[0]).toBe('usbank-altitude-go')
    const one = issuers('one')
    expect(one).toEqual(
      expect.arrayContaining(['capital-one', 'credit-one', 'chase']),
    )
  })

  test('a typo still finds the card, marked as a close match', () => {
    const result = searchCards(catalog, 'saphire prefered', null, TODAY)
    expect(result.cards[0]?.id).toBe('chase-sapphire-preferred')
  })

  test('nothing close says so', () => {
    const result = searchCards(catalog, 'zzzz', null, TODAY)
    expect(result.cards).toEqual([])
  })

  test('says what a card needs set up', () => {
    const [cashPlus] = searchCards(
      catalog,
      'usbank-cash-plus',
      null,
      TODAY,
    ).cards
    expect(cashPlus?.choices.map((c) => [c.id, c.pick])).toEqual([
      ['five-percent', 2],
      ['two-percent', 1],
    ])
    const [prime] = searchCards(catalog, 'prime visa', null, TODAY).cards
    expect(prime?.memberships).toEqual(['amazon-prime'])
  })

  test('marks cards already in the wallet', () => {
    const wallet = WalletSchema.parse({ cards: [{ id: 'amex-gold' }] })
    expect(
      searchCards(catalog, 'amex gold', wallet, TODAY).cards[0]?.held,
    ).toBe(true)
  })
})

describe('setupNotes', () => {
  const notes = (yaml: object, id: string) => {
    const wallet = WalletSchema.parse(yaml)
    const held = wallet.cards.find((c) => c.id === id)
    if (!held) throw new Error(`no ${id}`)
    return setupNotes(catalog, wallet, held, TODAY)
  }

  test('a card with no picks says which to make', () => {
    const [note] = notes(
      { cards: [{ id: 'usbank-cash-plus' }] },
      'usbank-cash-plus',
    )
    expect(note?.kind).toBe('pick')
    expect(note?.text).toMatch(/5% pick .*2 of: cell phone service; /)
    expect(note?.ids?.[0]?.[0]).toBe('five-percent options')
  })

  test("an assumed pick says a saved BofA tier's rate, and the card's own without one", () => {
    const pick = (memberships: string[]) =>
      notes(
        {
          memberships,
          cards: [{ id: 'bank-of-america-customized-cash-rewards' }],
        },
        'bank-of-america-customized-cash-rewards',
      ).find((n) => n.kind === 'pick')?.text
    expect(pick(['bofa-rewards-preferred-plus'])).toMatch(
      /^Bank of America Customized Cash Rewards Credit Card's 3\.75% pick, with your BofA Rewards Preferred Plus tier, is assumed to be gas stations and EV charging, the default\. /,
    )
    expect(pick([])).toMatch(
      /^Bank of America Customized Cash Rewards Credit Card's 3% pick is assumed to be gas stations and EV charging, the default\. /,
    )
  })

  test('a missing membership is named', () => {
    const missing = notes(
      { cards: [{ id: 'chase-prime-visa' }] },
      'chase-prime-visa',
    )
    expect(missing.map((n) => n.kind)).toEqual(['membership'])
    expect(missing[0]?.text).toMatch(/Amazon Prime/)
    expect(missing[0]?.ids).toEqual([['memberships', ['amazon-prime']]])
    expect(
      notes(
        { memberships: ['amazon-prime'], cards: [{ id: 'chase-prime-visa' }] },
        'chase-prime-visa',
      ),
    ).toEqual([])
  })

  test('rotating categories that need activation are listed', () => {
    const [note] = notes(
      { cards: [{ id: 'chase-freedom-flex' }] },
      'chase-freedom-flex',
    )
    expect(note?.kind).toBe('activation')
    expect(note?.text).toMatch(/Q4 2026 \(grocery stores/)
    expect(note?.ids?.[0]?.[1]).toContain('q4-2026-grocery')
  })

  test("a quarter whose activation hasn't opened isn't asked to be marked", () => {
    const wallet = WalletSchema.parse({ cards: [{ id: 'chase-freedom-flex' }] })
    const held = wallet.cards[0]
    if (!held) throw new Error('no card')
    const before = setupNotes(catalog, wallet, held, '2026-12-01')
      .flatMap((n) => n.ids?.flatMap(([, ids]) => ids) ?? [])
      .join(' ')
    expect(before).toMatch(/q4-2026-grocery/)
    expect(before).not.toMatch(/q1-2027/)
    const after = setupNotes(catalog, wallet, held, '2026-12-16')
      .flatMap((n) => n.ids?.flatMap(([, ids]) => ids) ?? [])
      .join(' ')
    expect(after).toMatch(/q1-2027-grocery/)
  })
})

describe('wallet operations', () => {
  test('the first card creates the wallet file', async () => {
    const file = path.join(await walletFile(), '..', 'new', 'wallet.yaml')
    const result = await store(file).addCard({ id: 'amex-gold' }, TODAY)
    expect(result).toMatchObject({ ok: true, created: true })
    expect((await loadWallet(file)).cards.map((c) => c.id)).toEqual([
      'amex-gold',
    ])
  })

  test('adds with picks for the current period and reports what is left', async () => {
    const file = await walletFile(COMMENTED)
    const result = await store(file).addCard(
      {
        id: 'usbank-cash-plus',
        picks: { 'five-percent': ['tv-internet-streaming', 'fast-food'] },
      },
      TODAY,
    )
    if (!result.ok) throw new Error(result.error)
    const held = result.wallet.cards.find((c) => c.id === 'usbank-cash-plus')
    expect(held?.chosen).toEqual({
      period: '2026-Q4',
      picks: { 'five-percent': ['tv-internet-streaming', 'fast-food'] },
    })
    expect(result.notes.map((n) => n.text).join('\n')).toMatch(/2% pick/)
    expect(await readFile(file, 'utf8')).toContain('# paid off monthly')
  })

  test('refuses a card it already has, an unknown card and a bad pick', async () => {
    const file = await walletFile(COMMENTED)
    expect(
      errorOf(await store(file).addCard({ id: 'amex-gold' }, TODAY)),
    ).toMatch(/already in the wallet/)
    expect(
      errorOf(
        await store(file).addCard({ id: 'chase-saphire-reserve' }, TODAY),
      ),
    ).toMatch(/chase-sapphire-reserve/)
    expect(
      errorOf(
        await store(file).addCard(
          { id: 'usbank-cash-plus', picks: { 'five-percent': ['groceries'] } },
          TODAY,
        ),
      ),
    ).toMatch(/'groceries'.*tv-internet-streaming/s)
    expect(
      errorOf(
        await store(file).addCard(
          { id: 'citi-double-cash', checkoutLabel: 'Citi 4111 1111 1111 1112' },
          TODAY,
        ),
      ),
    ).toMatch(/card number/)
    expect(await readFile(file, 'utf8')).toBe(COMMENTED)
  })

  test('picks for the same period merge; an old period is replaced', async () => {
    const file = await walletFile(
      'cards:\n  - id: usbank-cash-plus\n    chosen:\n      period: 2026-Q4\n      picks:\n        five-percent: [fast-food, movie-theaters]\n',
    )
    const merged = await store(file).updateCard(
      { id: 'usbank-cash-plus', picks: { 'two-percent': ['gas-ev-charging'] } },
      TODAY,
    )
    if (!merged.ok) throw new Error(merged.error)
    expect(merged.wallet.cards[0]?.chosen?.picks).toEqual({
      'five-percent': ['fast-food', 'movie-theaters'],
      'two-percent': ['gas-ev-charging'],
    })

    const nextQuarter = await store(file).updateCard(
      { id: 'usbank-cash-plus', picks: { 'five-percent': ['fast-food'] } },
      '2027-01-05',
    )
    if (!nextQuarter.ok) throw new Error(nextQuarter.error)
    expect(nextQuarter.wallet.cards[0]?.chosen).toEqual({
      period: '2027-Q1',
      picks: { 'five-percent': ['fast-food'] },
    })
  })

  test('a null checkout label goes back to the card name', async () => {
    const file = await walletFile(
      'cards:\n  - id: amex-gold # mine\n    checkout_label: ag\n',
    )
    const cleared = await store(file).updateCard(
      { id: 'amex-gold', checkoutLabel: null },
      TODAY,
    )
    expect(cleared.ok).toBe(true)
    expect(await readFile(file, 'utf8')).toBe(
      'cards:\n  - id: amex-gold # mine\n',
    )
  })

  test('spending already on a cap is saved for the current period', async () => {
    const file = await walletFile(
      'cards:\n  - id: chase-freedom-flex # mine\n    cap_usage:\n      five-percent-quarterly: { period: 2026-Q3, spent: 1500 }\n',
    )
    const saved = await store(file).updateCard(
      { id: 'chase-freedom-flex', capSpent: { 'five-percent-quarterly': 400 } },
      TODAY,
    )
    if (!saved.ok) throw new Error(saved.error)
    expect(saved.wallet.cards[0]?.cap_usage).toEqual({
      'five-percent-quarterly': { period: '2026-Q4', spent: 400 },
    })
    expect(await readFile(file, 'utf8')).toBe(
      'cards:\n  - id: chase-freedom-flex # mine\n    cap_usage:\n      five-percent-quarterly: { period: 2026-Q4, spent: 400 }\n',
    )

    expect(
      errorOf(
        await store(file).updateCard(
          { id: 'chase-freedom-flex', capSpent: { dining: 10 } },
          TODAY,
        ),
      ),
    ).toMatch(/no cap 'dining'. Its caps are: five-percent-quarterly/)
  })

  test('an anniversary cap needs the anniversary', async () => {
    const file = await walletFile(
      'cards:\n  - id: chase-ink-business-preferred\n',
    )
    const capSpent = { 'three-x-combined': 20_000 }
    expect(
      errorOf(
        await store(file).updateCard(
          { id: 'chase-ink-business-preferred', capSpent },
          TODAY,
        ),
      ),
    ).toMatch(/add the account anniversary too/)
    const added = await store(file).updateCard(
      { id: 'chase-ink-business-preferred', anniversary: '03-15', capSpent },
      TODAY,
    )
    if (!added.ok) throw new Error(added.error)
    expect(added.wallet.cards[0]?.cap_usage).toEqual({
      'three-x-combined': { period: '2026', spent: 20_000 },
    })
  })

  test('activations must be rules that need one', async () => {
    const file = await walletFile('cards:\n  - id: chase-freedom-flex\n')
    const ok = await store(file).updateCard(
      { id: 'chase-freedom-flex', activated: ['q4-2026-grocery'] },
      TODAY,
    )
    expect(ok.ok).toBe(true)
    expect(
      errorOf(
        await store(file).updateCard(
          { id: 'chase-freedom-flex', activated: ['dining'] },
          TODAY,
        ),
      ),
    ).toMatch(/q4-2026-dining/)
  })

  test('removing the last card keeps the memberships, values and comments', async () => {
    const file = await walletFile(COMMENTED)
    const removed = await store(file).removeCard('amex-gold')
    if (!removed.ok) throw new Error(removed.error)
    expect(removed.wallet.cards.map((c) => c.id)).toEqual([
      'chase-sapphire-preferred',
    ])
    const last = await store(file).removeCard('chase-sapphire-preferred')
    if (!last.ok) throw new Error(last.error)
    expect(await readFile(file, 'utf8')).toBe(`# my cards
valuations:
  UR: 1.5 # transfer partners

memberships: [amazon-prime]

cards: []
`)
    const again = await store(file).addCard({ id: 'amex-gold' }, TODAY)
    if (!again.ok) throw new Error(again.error)
    expect(await readFile(file, 'utf8')).toMatch(
      /memberships: \[amazon-prime\]\n\ncards:\n {2}- id: amex-gold\n {4}added: 2026-10-30\n$/,
    )
  })

  test('memberships must be ones a card uses', async () => {
    const file = await walletFile(COMMENTED)
    const set = await store(file).setMemberships([
      'amazon-prime',
      'bofa-rewards-premier',
    ])
    if (!set.ok) throw new Error(set.error)
    expect(set.wallet.memberships).toEqual([
      'amazon-prime',
      'bofa-rewards-premier',
    ])
    expect(errorOf(await store(file).setMemberships(['bjs-club']))).toMatch(
      /'bjs-club'.*amazon-prime/s,
    )
  })

  test('without a wallet, only adding works', async () => {
    const file = path.join(await walletFile(), '..', 'none.yaml')
    expect(errorOf(await store(file).removeCard('amex-gold'))).toMatch(
      /No wallet/,
    )
  })
})

test('a welcome bonus is written into the file and removed again, keeping comments', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-bonus-'))
  const file = path.join(dir, 'wallet.yaml')
  await writeFile(
    file,
    'cards:\n  - id: amex-gold # my favorite\n  - id: chase-prime-visa\n',
  )
  const set = await store(file).updateCard(
    { id: 'amex-gold', bonus: { opened: '2026-09-15', spent: 1200 } },
    TODAY,
  )
  expect(set.ok).toBe(true)
  const text = await readFile(file, 'utf8')
  expect(text).toContain('# my favorite')
  expect(text).toContain(
    'bonus:\n      opened: 2026-09-15\n      spent: 1200\n',
  )
  const removed = await store(file).updateCard(
    { id: 'amex-gold', bonus: null },
    TODAY,
  )
  expect(removed.ok).toBe(true)
  const after = await readFile(file, 'utf8')
  expect(after).not.toContain('bonus:')
  expect(after).toContain('# my favorite')
})

describe('opening dates', () => {
  test('are saved on add and update, and removed with null, keeping comments', async () => {
    const file = await walletFile(COMMENTED)
    const added = await store(file).addCard(
      { id: 'discover-it-cash-back', opened: '2026-03-04' },
      TODAY,
    )
    if (!added.ok) throw new Error(added.error)
    expect((await loadWallet(file)).cards.at(-1)?.opened).toBe('2026-03-04')

    const updated = await store(file).updateCard(
      { id: 'discover-it-cash-back', opened: '2026-02-01' },
      TODAY,
    )
    expect(updated.ok).toBe(true)
    expect(await readFile(file, 'utf8')).toBe(
      `${COMMENTED}  - id: discover-it-cash-back\n    added: 2026-10-30\n    opened: 2026-02-01\n`,
    )
    const removed = await store(file).updateCard(
      { id: 'discover-it-cash-back', opened: null },
      TODAY,
    )
    expect(removed.ok).toBe(true)
    expect(await readFile(file, 'utf8')).toBe(
      `${COMMENTED}  - id: discover-it-cash-back\n    added: 2026-10-30\n`,
    )
  })

  test('search_cards says which cards have a first-year rate', () => {
    const [card] = searchCards(catalog, 'customized cash', null, TODAY).cards
    expect(card?.introRates).toEqual([
      {
        id: 'first-year-choice-bonus',
        days: 365,
        text: 'an extra 3% cash back on the category you pick for the first year',
      },
    ])
    expect(
      searchCards(catalog, 'discover it cash back', null, TODAY).cards[0]
        ?.introRates[0]?.text,
    ).toBe('double every rate for the first year')
  })

  test('must be real dates, not in the future, and match the welcome bonus', async () => {
    const file = await walletFile(COMMENTED)
    const add = (opened: string, extra: object = {}) =>
      store(file).addCard(
        { id: 'discover-it-cash-back', opened, ...extra },
        TODAY,
      )
    expect(errorOf(await add('2026-02-30'))).toMatch(/isn't a date/)
    expect(errorOf(await add('2026-11-30'))).toMatch(/in the future/)
    expect(
      errorOf(await add('2026-03-04', { bonus: { opened: '2026-03-05' } })),
    ).toMatch(
      /opening date \(2026-03-04\) and its welcome bonus's \(2026-03-05\) differ/,
    )
    expect(
      (await add('2026-09-04', { bonus: { opened: '2026-09-04' } })).ok,
    ).toBe(true)
    expect(
      errorOf(
        await store(file).updateCard(
          { id: 'discover-it-cash-back', opened: '2026-09-05' },
          TODAY,
        ),
      ),
    ).toMatch(/differ/)
  })
})

describe('merchant credits', () => {
  test('enrollment and credit used are spliced in, replaced in place and recorded, keeping comments', async () => {
    const file = await walletFile(COMMENTED)
    const added = await store(file).addCard(
      { id: 'amex-platinum', enrolled: ['lululemon'] },
      TODAY,
    )
    if (!added.ok) throw new Error(added.error)
    const updated = await store(file).updateCard(
      { id: 'amex-platinum', creditUsed: { lululemon: 40 } },
      TODAY,
    )
    if (!updated.ok) throw new Error(updated.error)
    expect(await readFile(file, 'utf8')).toBe(
      `${COMMENTED}  - id: amex-platinum\n    added: 2026-10-30\n    enrolled: [lululemon]\n    credit_usage:\n      lululemon: { period: 2026-Q4, used: 40 }\n`,
    )

    const recorded = await store(file).record(
      {
        cardId: 'amex-platinum',
        merchant: 'Lululemon',
        amount: 20,
        date: TODAY,
        channel: 'in_store',
      },
      resolveMerchant(catalog, 'Lululemon', 'in_store'),
    )
    if (!recorded.ok) throw new Error(recorded.error)
    expect(recorded.credit).toMatchObject({ before: 40, after: 60 })
    expect(await readFile(file, 'utf8')).toBe(
      `${COMMENTED}  - id: amex-platinum\n    added: 2026-10-30\n    enrolled: [lululemon]\n    credit_usage:\n      lululemon: { period: 2026-Q4, used: 60 }\n    milestone_usage:\n      spend-75k: { period: "2026", spent: 20 }\n`,
    )

    const unenrolled = await store(file).updateCard(
      { id: 'amex-platinum', enrolled: [] },
      TODAY,
    )
    if (!unenrolled.ok) throw new Error(unenrolled.error)
    const wallet = await loadWallet(file)
    expect(wallet.cards.at(-1)).toMatchObject({
      enrolled: [],
      credit_usage: { lululemon: { period: '2026-Q4', used: 60 } },
    })
    expect(await readFile(file, 'utf8')).toContain('# paid off monthly')
  })

  test('a purchase on a credit that is not enrolled uses none of it', async () => {
    const file = await walletFile(COMMENTED)
    await store(file).addCard({ id: 'amex-platinum' }, TODAY)
    const recorded = await store(file).record(
      {
        cardId: 'amex-platinum',
        merchant: 'Lululemon',
        amount: 20,
        date: TODAY,
        channel: 'in_store',
      },
      resolveMerchant(catalog, 'Lululemon', 'in_store'),
    )
    expect(recorded.ok && recorded.credit).toBeNull()
    expect(await readFile(file, 'utf8')).not.toContain('credit_usage')
  })

  test('refuses an unknown credit and more than the credit is worth', async () => {
    const file = await walletFile(COMMENTED)
    expect(
      errorOf(
        await store(file).addCard(
          { id: 'amex-platinum', enrolled: ['dell'] },
          TODAY,
        ),
      ),
    ).toMatch(
      /amex-platinum has no credit 'dell'\. Its credits are: lululemon, uber-cash,/,
    )
    expect(
      errorOf(
        await store(file).addCard(
          { id: 'amex-platinum', creditUsed: { lululemon: 80 } },
          TODAY,
        ),
      ),
    ).toMatch(/\$75 each quarter, so what's used must be \$0 to \$75/)
    expect(
      errorOf(
        await store(file).updateCard(
          { id: 'amex-gold', creditUsed: { lululemon: 10 } },
          TODAY,
        ),
      ),
    ).toMatch(
      /amex-gold has no credit 'lululemon'\. Its credits are: dunkin, uber-cash,/,
    )
  })

  test('search_cards lists a card’s credits', () => {
    const [card] = searchCards(catalog, 'amex platinum', null, TODAY).cards
    expect(card?.credits[0]).toEqual({
      id: 'lululemon',
      name: 'Lululemon',
      amount: 75,
      period: 'quarter',
      enroll: true,
      listed: false,
      checkout: false,
      text: '$75 back each quarter at Lululemon: enroll first',
    })
    expect(card?.credits.find((c) => c.id === 'airline-fee')).toEqual({
      id: 'airline-fee',
      name: 'airline fee',
      amount: 200,
      period: 'calendar_year',
      enroll: true,
      listed: true,
      checkout: false,
      text: "$200 back each calendar year on incidental fees charged by the one airline you select: enroll first; earnrate can't tell which purchases it covers, so it only counts against the annual fee",
    })
  })
})
