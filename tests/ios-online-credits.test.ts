import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import {
  answer,
  logPurchase,
  recordPurchase,
  undoLogged,
  useCatalog,
  whoPaysForPurchase,
} from '../ios/engine/entry.ts'
import { loadCatalog } from '../src/data/load.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { ROOT } from './helpers.ts'

const catalog = await loadCatalog()
useCatalog(catalog)
const TODAY = '2026-12-06'
const EXECUTIVE = 'citi-aadvantage-executive'
const AVIS_CREDIT = [EXECUTIVE, 'avis-budget']
const wallet = { cards: [{ id: EXECUTIVE }, { id: 'citi-double-cash' }] }
const ONLINE_ASSUMED =
  'Assumes an online purchase: the Avis and Budget Car Rental credit pays only online.'

const pick = (request: object) =>
  answer({ wallet, today: TODAY, query: 'Avis', ...request }).pick?.cardId

const everyCredits = (request: object) =>
  answer({ today: TODAY, query: 'Avis', ...request }).credits.map((r) => [
    r.card.id,
    r.credit,
  ])

const recorded = (request: object) => {
  const done = recordPurchase({
    wallet,
    cardId: EXECUTIVE,
    query: 'Avis',
    amount: 80,
    today: TODAY,
    ...request,
  })
  if (!done.ok) throw new Error(done.error)
  return done.wallet?.cards[0]?.credit_usage?.['avis-budget']
}

const logged = (request: object) => {
  const done = logPurchase({
    wallet,
    cardId: EXECUTIVE,
    merchant: 'Avis',
    amount: 80,
    today: TODAY,
    ...request,
  })
  expect(done.status).toBe('recorded')
  return done.wallet?.cards[0]?.credit_usage?.['avis-budget']
}

test('a purchase typed as in store never counts a credit paid only online', () => {
  expect(pick({ query: 'Avis in store' })).toBe('citi-double-cash')
  expect(everyCredits({ query: 'Avis in store' })).not.toContainEqual(
    AVIS_CREDIT,
  )
  expect(recorded({ query: 'Avis in store' })).toBeUndefined()
})

test('a purchase marked online keeps a credit paid only online', () => {
  for (const query of ['Avis in app', 'avis.com']) {
    expect(pick({ query })).toBe(EXECUTIVE)
    expect(everyCredits({ query })).toContainEqual(AVIS_CREDIT)
    expect(recorded({ query })).toMatchObject({ used: 80 })
  }
  expect(recorded({ whole: true, channel: 'online' })).toMatchObject({
    used: 80,
  })
  expect(logged({ channel: 'online' })).toMatchObject({ used: 80 })
})

test('Card for here at a rental counter leaves out a credit paid only online everywhere', () => {
  const here = { whole: true }
  expect(pick(here)).toBe('citi-double-cash')
  expect(everyCredits(here)).not.toContainEqual(AVIS_CREDIT)
  expect(everyCredits({ ...here, wallet, scope: 'every' })).not.toContainEqual(
    AVIS_CREDIT,
  )
  expect(recorded(here)).toBeUndefined()

  const both = whoPaysForPurchase({
    query: 'Avis',
    whole: true,
    wallet: WalletSchema.parse(wallet),
    otherCards: ['chase-freedom-unlimited'],
    today: TODAY,
  })
  expect(both.view?.rows[0]).toMatchObject({
    owner: 'You',
    product: 'Citi Double Cash',
  })
  expect(both.view?.conditions.join(' ')).not.toMatch(/credit/)

  const none = whoPaysForPurchase({
    query: 'Avis',
    whole: true,
    localCards: [],
    otherCards: ['chase-freedom-unlimited'],
    today: TODAY,
  })
  expect(none.every).not.toBeNull()
  expect(
    none.every?.credits.map((r) => [r.card.id, r.credit]),
  ).not.toContainEqual(AVIS_CREDIT)
})

test('a web address typed in Card for here keeps a credit paid only online', () => {
  for (const query of ['avis.com', 'www.avis.com']) {
    const here = { query, whole: true }
    expect(pick(here)).toBe(EXECUTIVE)
    expect(everyCredits(here)).toContainEqual(AVIS_CREDIT)
    expect(recorded(here)).toMatchObject({ used: 80 })
    expect(recorded({ ...here, counter: true })).toMatchObject({ used: 80 })
  }
  expect(pick({ whole: true })).toBe('citi-double-cash')
  expect(recorded({ whole: true, counter: true })).toBeUndefined()
})

test('a plain store name counts a credit paid only online and says it assumed so', () => {
  const yours = answer({ wallet, today: TODAY, query: 'Avis' })
  expect(yours.pick?.cardId).toBe(EXECUTIVE)
  expect(yours.assumes).toContain(ONLINE_ASSUMED)
  const every = answer({ today: TODAY, query: 'Avis' })
  expect(everyCredits({})).toContainEqual(AVIS_CREDIT)
  expect(every.assumes).toContain(ONLINE_ASSUMED)
  expect(recorded({})).toMatchObject({ used: 80 })
  expect(logged({})).toMatchObject({ used: 80 })

  const elsewhere = answer({ wallet, today: TODAY, query: 'Hertz' })
  expect(elsewhere.assumes).not.toContain(ONLINE_ASSUMED)
  const inStore = answer({ wallet, today: TODAY, query: 'Avis', whole: true })
  expect(inStore.assumes).not.toContain(ONLINE_ASSUMED)
})

test('My spending counts a credit paid only online only when the booking did', () => {
  const tallies = (request: object) => {
    const done = recordPurchase({
      wallet,
      cardId: EXECUTIVE,
      query: 'Avis',
      amount: 80,
      today: TODAY,
      includeTapValuation: true,
      ...request,
    })
    if (!done.ok) throw new Error(done.error)
    return [done.tally?.credits[EXECUTIVE], done.tapTally?.credits[EXECUTIVE]]
  }
  expect(tallies({ whole: true })).toEqual([undefined, undefined])
  expect(tallies({ query: 'avis.com' })).toEqual([8000, 8000])
})

test('counting a purchase entered by hand again keeps its credit decision', () => {
  const recount = (request: object, counter?: boolean) => {
    const first = recordPurchase({
      wallet,
      cardId: EXECUTIVE,
      query: 'Avis',
      amount: 80,
      today: TODAY,
      ...request,
    })
    if (!first.ok) throw new Error(first.error)
    const undone = first.undo
      ? undoLogged({ wallet: first.wallet, undo: first.undo }).wallet
      : wallet
    const again = recordPurchase({
      wallet: undone,
      cardId: EXECUTIVE,
      query: first.store ?? 'Avis',
      ...(first.merchantId ? { merchantId: first.merchantId } : {}),
      channel: first.channel,
      amount: 80,
      today: TODAY,
      whole: true,
      ...(counter === undefined ? {} : { counter }),
    })
    if (!again.ok) throw new Error(again.error)
    return [
      first.wallet?.cards[0]?.credit_usage?.['avis-budget']?.used ?? 0,
      again.wallet?.cards[0]?.credit_usage?.['avis-budget']?.used ?? 0,
    ]
  }
  expect(recount({}, false)).toEqual([80, 80])
  expect(recount({ whole: true }, true)).toEqual([0, 0])
  expect(recount({}, undefined)).toEqual([80, 0])
})

test('a saved purchase keeps whether it was paid at a counter, and older rows still read', async () => {
  const log = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/ApplePayLog.swift'),
    'utf8',
  )
  expect(log).toMatch(
    /struct PurchaseEntry: Codable[^{]*\{[\s\S]*?\n {4}var counter: Bool\?\n/,
  )
  expect(log).toMatch(
    /func enter\([\s\S]*?PurchaseEntry\([\s\S]*?counter: purchase\.counter \?\? purchase\.whole\)[\s\S]*?record\(row/,
  )
  expect(log).toMatch(
    /func bookManual\([\s\S]*?fields\["counter"\] = row\.counter[\s\S]*?raw\("recordPurchase", fields/,
  )
})

test('a plain store name says it assumed online only while the credit has some left', () => {
  const spent = recordPurchase({
    wallet,
    cardId: EXECUTIVE,
    query: 'avis.com',
    amount: 120,
    today: TODAY,
  })
  if (!spent.ok) throw new Error(spent.error)
  const usedUp = answer({ wallet: spent.wallet, today: TODAY, query: 'Avis' })
  expect(usedUp.assumes).not.toContain(ONLINE_ASSUMED)
  expect(
    answer({ wallet: spent.wallet, today: TODAY, query: 'Avis 80' }).assumes,
  ).not.toContain(ONLINE_ASSUMED)
  for (const query of ['Avis', 'Avis 80'])
    expect(answer({ wallet, today: TODAY, query }).assumes).toContain(
      ONLINE_ASSUMED,
    )
})
