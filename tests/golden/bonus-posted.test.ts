import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { applyLocally, monthAskOp, updateOp } from '../../site/app/sync.ts'
import { bonusStatus } from '../../src/engine/bonus.ts'
import { cheatSheet } from '../../src/engine/cheat-sheet.ts'
import { checklist } from '../../src/engine/checklist.ts'
import { bonusLine } from '../../src/engine/held-text.ts'
import { bookPurchase } from '../../src/engine/record.ts'
import { recommend } from '../../src/engine/recommend.ts'
import { analyzeStatement } from '../../src/import/analyze.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import { WalletSchema, type Wallet } from '../../src/schema/wallet.ts'
import { catalog, closeClients, connect } from '../mcp-helpers.ts'
import { purchase, TODAY } from './fixtures.ts'

afterEach(closeClients)

const goldenTest = test

const CSP = 'chase-sapphire-preferred'
const BCP = 'amex-blue-cash-preferred'
const TRACKED = {
  opened: '2026-08-20',
  spent: 500,
  spend: 4000,
  by: '2026-11-20',
  points: 60000,
}

const wallet = (received?: string | false, bonus: object = TRACKED): Wallet =>
  WalletSchema.parse({
    cards: [
      { id: BCP },
      {
        id: CSP,
        bonus,
        ...(received === undefined ? {} : { bonus_received: received }),
      },
    ],
  })

const answer = (w: Wallet) =>
  recommend(
    catalog,
    w,
    purchase('Whole Foods', { amount: 100 }),
    resolvePlace(catalog, 'Whole Foods', null),
    { today: TODAY },
  )

const state = (w: Wallet) => {
  const held = w.cards.find((c) => c.id === CSP)
  return held && bonusStatus(catalog, w, held, TODAY)?.state
}

const line = (w: Wallet) => {
  const held = w.cards.find((c) => c.id === CSP)
  return held && bonusLine(catalog, w, held, TODAY)
}

const todo = (w: Wallet) =>
  checklist(catalog, w, TODAY).filter((i) => i.kind === 'bonus')

const IN_PROGRESS = 'Welcome bonus: $500 of $4,000 · 27 days left'

describe('#71 a welcome bonus that has posted is over, whatever spending was tracked', () => {
  goldenTest(
    "#71i a new bonus on a card opened years ago isn't ended by the first one's month",
    () => {
      const again = (received: string) =>
        WalletSchema.parse({
          cards: [
            { id: BCP },
            {
              id: CSP,
              opened: '2019-03-01',
              bonus_received: received,
              bonus: { ...TRACKED, opened: '2019-03-01', by: '2027-01-20' },
            },
          ],
        })
      expect(answer(again('2019-06')).decision?.cardId).toBe(CSP)
      expect(todo(again('2019-06'))).toHaveLength(1)
      expect(state(again('2026-10'))).toBe('met')
      expect(answer(again('2026-10')).decision?.cardId).toBe(BCP)
    },
  )

  goldenTest('#71a answers stop picking the card to finish it', () => {
    const before = answer(wallet())
    expect(before.decision?.cardId).toBe(CSP)
    expect(before.bonus?.remaining).toBe(3500)
    const after = answer(wallet('2026-10'))
    expect(after.decision?.cardId).toBe(BCP)
    expect(after.bonus).toBeNull()
    expect(JSON.stringify([after.notes, after.warnings])).not.toMatch(
      /welcome bonus/,
    )
  })

  goldenTest('#71b the to-do list and the cheat sheet drop it', () => {
    expect(todo(wallet())).toHaveLength(1)
    expect(todo(wallet('2026-10'))).toEqual([])
    const notes = (w: Wallet) => cheatSheet(catalog, w, TODAY).notes.join(' ')
    expect(notes(wallet())).toMatch(/Working on .* welcome bonus/)
    expect(notes(wallet('2026-10'))).not.toMatch(/welcome bonus/)
  })

  goldenTest('#71c recorded and imported purchases stop counting', () => {
    const spend = {
      cardId: CSP,
      merchant: 'Shell',
      amount: 40,
      date: TODAY,
      channel: null,
    }
    const book = (w: Wallet) => bookPurchase(catalog, w, spend)
    expect(book(wallet()).bonus?.after).toBe(540)
    const posted = wallet('2026-10')
    expect(book(posted).bonus).toBeNull()
    expect(book(posted).wallet).toEqual(posted)
    const imported = (w: Wallet) =>
      analyzeStatement(
        catalog,
        w,
        [
          {
            cardId: CSP,
            line: {
              date: '2026-10-20',
              description: 'SHELL',
              amount: 40,
              issuerCategory: null,
              category: null,
            },
          },
        ],
        TODAY,
      ).bonuses
    expect(imported(wallet())).toHaveLength(1)
    expect(imported(posted)).toEqual([])
  })

  goldenTest(
    '#71d a month before this bonus was opened belongs to an earlier one',
    () => {
      expect(answer(wallet('2026-07')).bonus?.cardId).toBe(CSP)
      expect(line(wallet('2026-07'))).toBe(IN_PROGRESS)
      expect(state(wallet('2026-08'))).toBe('met')
    },
  )

  goldenTest(
    "#71e a card marked as never having paid one keeps the bonus that's tracked",
    () => {
      expect(answer(wallet(false))).toEqual(answer(wallet()))
      expect(line(wallet(false))).toBe(IN_PROGRESS)
      expect(todo(wallet(false))).toEqual(todo(wallet()))
    },
  )

  goldenTest(
    '#71f past the deadline or with no terms, posted is posted',
    () => {
      const late = { ...TRACKED, by: '2026-10-01' }
      expect(state(wallet(undefined, late))).toBe('expired')
      expect(state(wallet('2026-10', late))).toBe('met')
      const offerless: Wallet = WalletSchema.parse({
        cards: [
          { id: 'amex-gold', bonus: { opened: '2026-08-20', spent: 500 } },
        ],
      })
      const [held] = offerless.cards
      if (!held) throw new Error('missing card')
      const bare = {
        ...catalog,
        cards: catalog.cards.map(({ welcome_offer: _offer, ...c }) => c),
      }
      const of = (h: typeof held) => bonusStatus(bare, offerless, h, TODAY)
      expect(of(held)?.state).toBe('incomplete')
      expect(of({ ...held, bonus_received: '2026-10' })).toMatchObject({
        state: 'met',
        remaining: 0,
      })
    },
  )

  goldenTest("#71g the site's wallet, there and back", () => {
    const change = (w: Wallet, op: Parameters<typeof applyLocally>[2]) => {
      const result = applyLocally(catalog, w, op, TODAY)
      if (!result.ok) throw new Error(result.error)
      return result.wallet
    }
    const saved = wallet()
    expect(line(saved)).toBe(IN_PROGRESS)
    const op = monthAskOp(
      saved,
      { cardId: CSP, held: true, pastIndex: null, field: 'bonus_received' },
      '2026-10',
    )
    if (!op) throw new Error('no change')
    const posted = change(saved, op)
    expect(line(posted)).toBe('Welcome bonus: met')
    expect(todo(posted)).toEqual([])
    expect(answer(posted).decision?.cardId).toBe(BCP)
    expect(posted.cards[1]?.bonus).toEqual(saved.cards[1]?.bonus)
    const cleared = change(posted, updateOp({ id: CSP, bonusReceived: null }))
    expect(cleared).toEqual(saved)
    expect(line(cleared)).toBe(IN_PROGRESS)
    expect(answer(cleared)).toEqual(answer(saved))
  })

  goldenTest('#71h list_wallet and a saved file, there and back', async () => {
    const file = path.join(
      await mkdtemp(path.join(tmpdir(), 'earnrate-posted-')),
      'wallet.yaml',
    )
    await writeFile(
      file,
      `cards:
  - id: ${BCP}
  - id: ${CSP}
    bonus: { opened: 2026-08-20, spent: 500, spend: 4000, by: 2026-11-20, points: 60000 } # mine
`,
    )
    const client = await connect(file)
    const call = async (name: string, args: object = {}) => {
      const r = await client.callTool({
        name,
        arguments: args as Record<string, unknown>,
      })
      return {
        text: (r.content as { text: string }[])[0]?.text ?? '',
        data: r.structuredContent as {
          checklist?: { kind: string }[]
          decision?: { cardId: string }
        },
      }
    }
    const shop = { merchant: 'Whole Foods', amount: 100 }
    const kinds = async () =>
      (await call('list_wallet')).data.checklist?.map((t) => t.kind)
    const original = await readFile(file, 'utf8')
    expect((await call('list_wallet')).text).toContain(
      'Welcome bonus: $500 of $4,000 spent, due Nov 20, 2026.',
    )
    expect(await kinds()).toContain('bonus')

    await call('update_card', { cardId: CSP, bonusReceived: '2026-10' })
    expect((await call('list_wallet')).text).toContain('Welcome bonus: met.')
    expect(await kinds()).not.toContain('bonus')
    expect(
      (await call('best_card_for_purchase', shop)).data.decision?.cardId,
    ).toBe(BCP)
    expect(await readFile(file, 'utf8')).toContain(
      'bonus: { opened: 2026-08-20, spent: 500, spend: 4000, by: 2026-11-20, points: 60000 } # mine',
    )

    await call('update_card', { cardId: CSP, bonusReceived: null })
    expect(await readFile(file, 'utf8')).toBe(original)
    expect(await kinds()).toContain('bonus')
    expect(
      (await call('best_card_for_purchase', shop)).data.decision?.cardId,
    ).toBe(CSP)
  })
})
