import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, test } from 'vitest'
import {
  answer,
  dealNamedAt,
  editDeal,
  recordPurchase,
  useCatalog,
} from '../ios/engine/entry.ts'
import { quotedTerms } from '../src/engine/deals.ts'
import { loadCatalog } from '../src/data/load.ts'
import {
  AMEX,
  CHASE,
  deal,
  saved,
  TODAY,
  USBANK,
  WALLET,
} from './golden/deals-fixtures.ts'
import { ROOT } from './helpers.ts'

const catalog = await loadCatalog()
beforeAll(() => {
  useCatalog(catalog)
})

const swift = (name: string) =>
  readFileSync(
    path.join(ROOT, 'ios/earnrate/earnrate', `${name}.swift`),
    'utf8',
  )

const BOX = swift('DealBox')
const SCREEN = swift('AnswerScreen')

const BOOKS = {
  query: 'Little Fox Books',
  kind: 'drugstore',
  kindFrom: 'picked' as const,
  amount: 62,
  today: TODAY,
  wallet: WALLET,
}
const DEAL = saved({
  [USBANK]: [
    deal('Little Fox Books', 'Spend $50, earn $10 back', {
      added: true,
      ends: 'Expires 12/25/26',
    }),
  ],
})

describe('I used it on a deal in the pick’s place', () => {
  const shown = () => answer({ ...BOOKS, deals: DEAL })

  test('can record the deal’s card, with the pick unchanged', () => {
    const at = shown()
    expect(at.deals?.lead?.card.id).toBe(USBANK)
    expect(at.pick).toEqual(answer(BOOKS).pick)
    expect(at.pick?.cardId).toBe(CHASE)
    expect(at.record).toEqual(answer(BOOKS).record)
    expect(at.record?.cards).toContain(USBANK)
    expect(at.record?.amount).toBe(62)
  })

  test('writes $62 on the deal’s card at its own 1%, never the deal’s $10', () => {
    const cardId = shown().deals?.lead?.card.id ?? ''
    const { ok, recorded, wallet, ...written } = recordPurchase({
      ...BOOKS,
      cardId,
    }) as Extract<ReturnType<typeof recordPurchase>, { ok: true }>
    expect(ok).toBe(true)
    expect(recorded).toBe(false)
    expect(wallet?.cards.map((c) => c.id)).toEqual(
      WALLET.cards.map((c) => c.id),
    )
    expect(written.tally).toEqual({
      cardId: USBANK,
      day: TODAY,
      kind: 'drugstore',
      spentCents: 6200,
      earnedCents: 62,
      bestCents: 186,
      bestCardId: CHASE,
      skip: null,
      credits: {},
    })
    expect(JSON.stringify([wallet, written])).not.toMatch(/\$10\b|\bdeal/i)
  })

  test('the button gives the record sheet the deal’s card and nothing of the deal', () => {
    expect(BOX).toContain(
      'used(RecordTarget(cardId: lead.card.id, name: lead.card.name, art: lead.card.art))',
    )
    expect(SCREEN).toContain('usedLabel: canRecord(lead.card.id)')
  })
})

describe('the note on a pick that isn’t taken everywhere', () => {
  const NOTE = /^Not every business takes American Express/
  const at = (cards: string[]) => ({
    ...BOOKS,
    kind: 'gas',
    wallet: { ...WALLET, cards: cards.map((id) => ({ id })) },
  })

  test('is left out where it names the card already in the pick’s place', () => {
    const own = at([AMEX, USBANK])
    const shown = answer({ ...own, deals: DEAL })
    expect(shown.pick?.cardId).toBe(AMEX)
    expect(shown.deals?.lead?.card.id).toBe(USBANK)
    const [note = ''] = shown.callouts.filter((c) => NOTE.test(c))
    expect(note).toContain('U.S. Bank Cash+ is your best card')
    expect(shown.deals?.lead?.hides).toEqual([note])
    expect(shown.callouts).toEqual(answer(own).callouts)
    expect(shown.callouts.length).toBeGreaterThan(1)
  })

  test('stays where it names another card', () => {
    const shown = answer({
      ...at([AMEX, USBANK, 'citi-double-cash']),
      deals: DEAL,
    })
    expect(shown.callouts.find((c) => NOTE.test(c))).toContain(
      'Citi Double Cash is your best card',
    )
    expect(shown.deals?.lead?.hides).toEqual([])
  })
})

describe('a store known from a deal', () => {
  const deals = saved({
    [CHASE]: [deal('Harbor Drug', '10% back'), deal('Pier 54', '5% back')],
  })
  const named = (query: string, more = {}) =>
    dealNamedAt({ query, deals, today: TODAY, ...more })

  test.each(['Harbor Drug', 'harbor drug', 'Harbor Drug $200', 'Pier 54'])(
    '%s is one, whichever cards it’s asked for',
    (query) => {
      expect(named(query)).toBe(true)
    },
  )

  test('nothing else is', () => {
    for (const query of ['Fern Bakery', 'Best Buy $200', 'Groceries', ''])
      expect(named(query), query).toBe(false)
    expect(named('Harbor Drug', { deals: null })).toBe(false)
    expect(named('Harbor Drug', { today: '2027-06-01' })).toBe(false)
  })

  describe('and named like a kind of purchase', () => {
    const kinds = saved({
      [CHASE]: [
        deal('The Coffee Shop', '10% back'),
        deal('The Wine Store', '5% back'),
      ],
    })

    test.each([
      'The Coffee Shop',
      'coffee shop',
      'The Wine Store',
      'wine store $40',
      'the wine store $40',
      '$40 at the wine store',
    ])('%s is one, though no deal shows there', (query) => {
      expect(named(query, { deals: kinds })).toBe(true)
      expect(answer({ ...BOOKS, query, deals: kinds }).deals ?? null).toBeNull()
    })

    test('as typed for a place, and when hidden', () => {
      expect(named('The Wine Store', { deals: kinds, whole: true })).toBe(true)
      const key = kinds.deals.find((d) => d.store === 'The Wine Store')?.key
      const hidden = editDeal({ deals: kinds, key: key ?? '', edit: 'hide' })
      if (!hidden.ok) throw new Error('Not saved')
      expect(hidden.deals.deals.some((d) => d.hidden)).toBe(true)
      expect(named('wine store', { deals: hidden.deals })).toBe(true)
    })

    test('other kinds and stores are not', () => {
      for (const query of ['Groceries', 'coffee', 'gas station', 'Best Buy'])
        expect(named(query, { deals: kinds }), query).toBe(false)
      for (const query of ['coffee shop', 'wine store $40'])
        expect(named(query), query).toBe(false)
    })
  })
})

describe('the deal box', () => {
  test('Not added is offered only for a deal the person marked', () => {
    const buttons = (added: boolean | null, marked: boolean) => {
      const file = saved({
        [CHASE]: [deal('Little Fox Books', '10% back', { added })],
      })
      const key = file.deals[0]?.key ?? ''
      const after = editDeal({ deals: file, key, edit: 'added' })
      if (!after.ok) throw new Error('Not saved')
      const [row] =
        answer({ ...BOOKS, deals: marked ? after.deals : file }).deals?.rows ??
        []
      return [row?.addedButton, row?.notAddedButton, row?.hideButton]
    }
    expect(buttons(false, true)).toEqual([null, 'Not added', 'Hide deal'])
    expect(buttons(null, true)).toEqual([null, 'Not added', 'Hide deal'])
    expect(buttons(true, false)).toEqual([null, null, 'Hide deal'])
    expect(buttons(true, true)).toEqual([null, null, 'Hide deal'])
    expect(buttons(false, false)).toEqual(['I added it', null, null])
  })

  test('words the bank wrote are shown only where earnrate can’t read them all', () => {
    const rows = (terms: string | null) =>
      answer({
        ...BOOKS,
        deals: saved({
          [CHASE]: [deal('Little Fox Books', '10% back', { terms })],
        }),
      }).deals?.rows.map((r) => [r.title, r.terms])
    expect(rows(null)).toEqual([['Plus a 10% back deal', null]])
    expect(rows('Up to $50 back')).toEqual([
      ['Plus a 10% back deal, up to $50', null],
    ])
    const more = "More terms on the bank's page."
    expect(rows(more)).toEqual([['Plus a deal: 10% back', more]])
    expect(rows('New customers only.')).toEqual([
      ['Plus a deal: 10% back', '“New customers only.”'],
    ])
    expect(rows(`New customers only. · ${more}`)).toEqual([
      ['Plus a deal: 10% back', `“New customers only.” · ${more}`],
    ])
  })

  test('the line that isn’t the bank’s is worded as the page reader words it', () => {
    const [, more = ''] =
      /static let more = "([^"]*)"/.exec(
        readFileSync(
          path.join(ROOT, 'ios/earnrate/DealsShared/DealParser.swift'),
          'utf8',
        ),
      ) ?? []
    expect(more).not.toBe('')
    expect(quotedTerms(more)).toBe(more)
  })

  const briefs = (
    more: Parameters<typeof deal>[2],
    seen?: string,
  ): (string | null)[] =>
    answer({
      ...BOOKS,
      deals: saved(
        {
          [CHASE]: [deal('Little Fox Books', '10% back')],
          [USBANK]: [deal('Little Fox Books', '5% back', more)],
        },
        seen,
      ),
    })
      .deals?.rows.filter((r) => r.card.id === USBANK)
      .map((r) => r.brief) ?? []

  test.each([
    [{ added: true, ends: 'Expires 1/30/27' }, 'Added · Ends Jan 30'],
    [{ channel: 'online' as const }, 'Not added · Online only'],
    [
      { added: null, channel: 'in_store' as const },
      "Check it's added · In store only",
    ],
    [
      { ends: 'While supplies last.', terms: 'New customers only.' },
      'Not added · “While supplies last” · Terms apply',
    ],
  ])('a second deal’s closed row says %j', (more, brief) => {
    expect(briefs(more)).toEqual([brief])
  })

  test('a second deal seen a month ago has nothing more to say closed', () => {
    expect(briefs({}, '2026-11-20')).toEqual([null])
    expect(BOX).toContain('if !open, let brief = row.brief {')
  })

  test('an end the engine can’t date is shown as the bank wrote it', () => {
    const sub = (added: boolean | null, seen?: string) =>
      answer({
        ...BOOKS,
        deals: saved(
          {
            [CHASE]: [
              deal('Little Fox Books', '10% back', {
                added,
                ends: 'While supplies last',
              }),
            ],
          },
          seen,
        ),
      }).deals?.rows[0]?.sub
    expect(sub(true)).toBe('Added · “While supplies last”')
    expect(sub(false)).toBe('Add it in Chase first. “While supplies last”.')
    expect(sub(null)).toBe("Check it's added in Chase. “While supplies last”.")
    expect(sub(true, '2026-11-20')).not.toContain('supplies')
  })

  test.each([
    'Royal Caribbean',
    'Royal Caribbean cruise',
    'Royal Caribbean onboard',
    'Royal Caribbean through Chase Travel',
  ])('no deal on a cruise asked as %s', (query) => {
    const asked = {
      query,
      amount: 62,
      today: TODAY,
      wallet: WALLET,
    }
    const deals = saved({
      [CHASE]: [deal('Royal Caribbean', '10% back')],
      [USBANK]: [
        deal('Royal Caribbean', 'Spend $50, earn $10 back', { added: true }),
      ],
    })
    expect(answer({ ...asked, deals })).toEqual(answer(asked))
  })

  test('U.S. Bank stays on one line wherever the box names it', () => {
    const shown = [
      ...BOX.matchAll(
        /(?:WholeWords|Text|Button)\(\(?(row\.(?!marked)[\w.]+|open|\w+\.card\.name)\b[^\n]*/g,
      ),
    ].filter((m) => m[1] !== 'open' || m[0].includes('BankPages'))
    expect(shown.length).toBeGreaterThan(4)
    expect(shown.filter((m) => !m[0].includes('.wholeBank'))).toEqual([])
  })

  test('no deal in Both, nor on Every card', () => {
    expect(SCREEN).toContain('pairing ? nil : answer.deals?.lead')
    expect(SCREEN).toMatch(
      /var dealBox: DealBox\? \{[\s\S]*?guard !pairing, answer\.scope == \.yours, !rows\.isEmpty \|\| dealEdited != nil else \{ return nil \}/,
    )
    expect(
      answer({ ...BOOKS, scope: 'every', deals: DEAL }).deals,
    ).toBeUndefined()
    expect(
      answer({ ...BOOKS, abroad: true, deals: DEAL }).deals,
    ).toBeUndefined()
  })

  test('nothing about a deal is kept outside the deals file', () => {
    expect(SCREEN.match(/noteNotificationAnswer/g)).toHaveLength(1)
    for (const code of [SCREEN, BOX])
      expect(code.replaceAll(/\/\/.*$/gm, '')).not.toMatch(
        /UserDefaults|AppStorage|SceneStorage|remember\(|\.write\(/,
      )
  })

  test('holds no figure, date, bank or address of its own', () => {
    const words = [
      ...BOX.replaceAll(/\/\/.*$/gm, '').matchAll(/"([^"]*)"/g),
    ].map((m) => m[1] ?? '')
    expect(words.filter((w) => /[$%\d]|chase|bank|amex|http/i.test(w))).toEqual(
      [],
    )
    expect(BOX.match(/BankPages\./g)).toHaveLength(1)
    expect(BOX).toContain('Button(open.wholeBank) { BankPages.open(row.bank) }')
  })

  test('the pick is read out before the deal, each on its own', () => {
    const hero = swift('Deck').split('struct AnswerHero: View')[1] ?? ''
    expect(
      hero.indexOf('.accessibilityElement(children: .combine)'),
    ).toBeLessThan(hero.indexOf('if let deal { deal }'))
    expect(hero.indexOf('if let deal { deal }')).toBeLessThan(
      hero.indexOf('UsedButton('),
    )
  })

  test.each(['added', 'hide'] as const)('%s can be taken back', (edit) => {
    const file = saved({ [CHASE]: [deal('Little Fox Books', '10% back')] })
    const key = file.deals[0]?.key ?? ''
    const undo = edit === 'added' ? 'not-added' : 'show'
    const after = editDeal({ deals: file, key, edit })
    if (!after.ok) throw new Error('Not saved')
    const rows = (deals: unknown) => answer({ ...BOOKS, deals }).deals?.rows
    expect(rows(after.deals)).not.toEqual(rows(file))
    expect(editDeal({ deals: after.deals, key, edit: undo })).toEqual({
      ok: true,
      deals: file,
    })
  })
})
