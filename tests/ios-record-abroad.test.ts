import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { beforeAll, expect, test } from 'vitest'
import {
  answer,
  logPurchase,
  recordPurchase,
  useCatalog,
} from '../ios/engine/entry.ts'
import { loadCatalog } from '../src/data/load.ts'
import { ROOT } from './helpers.ts'

beforeAll(async () => {
  useCatalog(await loadCatalog())
})

const gold = 'amex-gold'
const blue = 'amex-blue-cash-preferred'
const ride = {
  query: 'Uber 10',
  today: '2026-11-19',
  amount: 10,
  wallet: {
    version: 1,
    cards: [{ id: gold }],
    memberships: [],
    valuations: {},
  },
}

function checkBalance(wallet: unknown, used: boolean) {
  const detail = answer({ ...ride, wallet, abroad: false }).pick?.detail
  if (used) expect(detail).not.toContain('Uber Cash')
  else expect(detail).toContain('$10 of your Uber Cash')
}

test.each([false, true])(
  'manual recording with abroad=%s on the pick and alternative',
  (abroad) => {
    const request = {
      ...ride,
      abroad,
      wallet: { ...ride.wallet, cards: [{ id: gold }, { id: blue }] },
    }
    const shown = answer(request)
    const cards = [shown.pick?.cardId, ...shown.rows.map((row) => row.card.id)]
    expect(cards).toEqual(abroad ? [gold, blue] : [blue, gold])
    for (const cardId of cards) {
      if (!cardId) throw new Error('Missing card')
      expect(shown.record?.cards).toContain(cardId)
      const result = recordPurchase({ ...request, cardId })
      if (!result.ok) throw new Error(result.error)
      expect(result.recorded).toBe(!abroad)
      checkBalance(result.wallet, !abroad)
      if (!abroad)
        expect(result.wallet?.cards[0]).toMatchObject({
          id: gold,
          credit_usage: { 'uber-cash': { used: 10 } },
        })
    }
  },
)

test('a logged ride abroad leaves Gold’s credit for the next ride at home', () => {
  const request = { ...ride, merchant: 'Uber', cardId: gold }
  const away = logPurchase({ ...request, abroad: true })
  expect(away).toMatchObject({ status: 'nothing', wallet: null, undo: null })
  const wallet = away.wallet ?? ride.wallet
  checkBalance(wallet, false)
  const home = logPurchase({ ...request, wallet, abroad: false })
  expect(home.status).toBe('recorded')
  checkBalance(home.wallet, true)
  expect(logPurchase(request)).toEqual(home)
})

const swift = (name: string) =>
  readFile(path.join(ROOT, 'ios/earnrate/earnrate', name + '.swift'), 'utf8')

test('both Swift buttons keep the displayed request through refresh and sheet presentation', async () => {
  const screen = await swift('AnswerScreen')
  expect(screen).toMatch(
    /\.task\(id: key\)[\s\S]*model\.answer\(.*abroad: key\.abroad.*\)\s+guard !Task\.isCancelled else \{ return \}\s+displayed = \(result, key\)/,
  )
  expect(screen).toContain('used: used)')
  expect(await swift('Deck')).toContain('used(RecordTarget(cardId: pick.cardId')
  expect(screen).toContain('used(RecordTarget(cardId: row.card.id')
  expect(screen).toMatch(
    /used: \{ target in[\s\S]*recording = Recording\([\s\S]*abroad: displayed\.key\.abroad/,
  )
  expect(screen).toContain('abroad: booking.abroad')
  expect(screen).toContain('payment: displayed.key.payment')
  expect(screen).toContain('payment: booking.payment')
  expect(await swift('AnswerOptions')).toMatch(
    /model\.record\([\s\S]*?kindFrom: kindFrom, amount: amount, abroad: abroad, whole: whole, payment: payment/,
  )
  expect(await swift('AppModel')).toMatch(
    /func record\([\s\S]*?ApplePayLog.shared.manual\([\s\S]*?kindFrom: kindFrom, abroad: abroad[\s\S]*?payment: payment/,
  )
  expect(await swift('ApplePayLog')).toMatch(
    /func bookManual\([\s\S]*?"abroad": row.abroad \?\? false[\s\S]*?raw\("recordPurchase", fields/,
  )
})

test('Apple Pay retries use the abroad mode saved when the tap arrived', async () => {
  const log = await swift('ApplePayLog')
  expect(log).toMatch(/let tap = Tap\([\s\S]*?abroad: AbroadMode.shared.on/)
  expect(log).toMatch(/var entry = PurchaseEntry\([\s\S]*?abroad: tap\.abroad/)
  expect(log).toMatch(/shared\.logPurchase\(.*abroad: entry\.abroad \?\? false/)
  expect(await swift('AppModel')).toMatch(
    /func logPurchase\(.*abroad: Bool.*\n.*"abroad": abroad[\s\S]*?raw\("logPurchase", fields/,
  )
})
