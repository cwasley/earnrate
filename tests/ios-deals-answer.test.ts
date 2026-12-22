import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, test } from 'vitest'
import {
  answer,
  editDeal,
  recordPurchase,
  useCatalog,
} from '../ios/engine/entry.ts'
import { loadCatalog } from '../src/data/load.ts'
import {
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

describe('the deal box', () => {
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
    expect(SCREEN).toContain(
      'if !fromDeal(result) { model.noteNotificationAnswer(result.title) }',
    )
    expect(SCREEN).toContain(
      'return answer.deals != nil || model.dealsHome?.rows.contains { $0.store == query } == true',
    )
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
    expect(BOX).toContain('Button(open) { BankPages.open(row.bank) }')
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
