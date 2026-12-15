import { beforeAll, describe, expect, test } from 'vitest'
import { WALLET_ENV_VAR } from '../../src/brand.ts'
import { run } from '../../src/cli/run.ts'
import {
  loadApplePoi,
  loadCatalog,
  loadPlaceWords,
} from '../../src/data/load.ts'
import {
  resolveMerchant,
  splitPurchaseText,
} from '../../src/merchants/resolve.ts'
import {
  answer,
  brief,
  useApplePoi,
  useCatalog,
  usePlaceWords,
} from '../../ios/engine/entry.ts'
import { askedPurchase } from '../../site/app/typed-amount.ts'
import { TODAY } from './fixtures.ts'

const catalog = await loadCatalog()

beforeAll(async () => {
  useCatalog(catalog)
  useApplePoi(await loadApplePoi(undefined, catalog))
  usePlaceWords(await loadPlaceWords(undefined, catalog))
})

// Every name or alias in the data that starts with a word one box reads as
// "at", "on", "for" or, after an amount, "in".
const STARTS_LIKE_A_PLACE_WORD = /^(?:at|on|for|in)\s/i
const leading = [...catalog.merchants.overrides, ...catalog.merchants.seed]
  .flatMap((m) =>
    [m.name, ...m.aliases]
      .filter((t) => STARTS_LIKE_A_PLACE_WORD.test(t.trim()))
      .map((term) => ({ id: m.id, term })),
  )
  .map((s) => ({
    ...s,
    name: resolveMerchant(catalog, s.term, null).resolvedName,
  }))

async function cli(argv: string[]) {
  let stdout = ''
  const code = await run([...argv, '--json'], {
    env: {
      EARNRATE_MISSED_MERCHANTS: 'off',
      [WALLET_ENV_VAR]: '/nonexistent/wallet.yaml',
    },
    today: TODAY,
    stdout: (t) => (stdout += t),
    stderr: () => {},
  })
  expect(code).toBe(0)
  return JSON.parse(stdout) as {
    merchant: { merchantId: string | null }
    ranked: { cardId: string; charged: number | null }[]
  }
}

describe('a store whose name starts with "at", "on", "for" or "in"', () => {
  test('the data has them, each its own store', () => {
    expect(leading.map((s) => s.term)).toEqual(
      expect.arrayContaining([
        'On The Border',
        'on the border mexican grill',
        'on cue',
        'at and t',
        'in n out',
      ]),
    )
    for (const { id, term } of leading)
      expect(resolveMerchant(catalog, term, null).merchantId).toBe(id)
  })

  test.each(leading)(
    '"$term" keeps its first word, alone and with an amount, in the app, Siri and on the site',
    ({ term, name }) => {
      expect(splitPurchaseText(catalog, term)).toEqual({
        merchant: term,
        amount: null,
      })
      expect(splitPurchaseText(catalog, `${term} 40`)).toEqual({
        merchant: term,
        amount: 40,
      })
      expect(splitPurchaseText(catalog, `$25 ${term}`)).toEqual({
        merchant: term,
        amount: 25,
      })
      expect(askedPurchase(catalog, `${term} $25`)).toEqual({
        merchant: term,
        amount: 25,
        problem: null,
      })
      expect(answer({ query: term, today: TODAY }).title).toBe(name)
      const priced = answer({ query: `${term} 40`, today: TODAY })
      expect([priced.title, priced.amount]).toEqual([name, '$40'])
      expect(brief({ query: term, today: TODAY }).title).toBe(name)
    },
  )

  test.each([
    ['On The Border', 'on-the-border', null],
    ['On The Border 40', 'on-the-border', 40],
    ['on the border $25', 'on-the-border', 25],
    ['On Cue', 'oncue', null],
    ['Roche Bros. Boston', 'roche-bros', null],
    ['Tiffany & Co. Boston', 'tiffany', null],
    ['At Costco.', 'costco', null],
    ['costco!', 'costco', null],
    ['Costco?', 'costco', null],
    ['at t', 'att', null],
    ['att', 'att', null],
    ['at Target', 'target', null],
    ['at T Mobile', 't-mobile', null],
    ['at and t', 'att', null],
    ['AT&T 80', 'att', 80],
  ] as const)(
    '"%s" picks the card the CLI picks for it',
    async (typed, id, amount) => {
      const split = splitPurchaseText(catalog, typed)
      expect(split.amount).toBe(amount)
      expect(resolveMerchant(catalog, split.merchant, null).merchantId).toBe(id)
      const site = askedPurchase(catalog, typed)
      expect([site.merchant, site.amount]).toEqual([split.merchant, amount])
      const cliAnswer = await cli(typed.split(/\s+/))
      expect(cliAnswer.merchant.merchantId).toBe(id)
      const app = answer({ query: typed, today: TODAY })
      expect(app.title).toBe(resolveMerchant(catalog, id, null).resolvedName)
      expect(app.pick?.cardId).toBe(cliAnswer.ranked[0]?.cardId)
    },
  )

  test('"at" and "on" before another store are still dropped', () => {
    expect(splitPurchaseText(catalog, 'at Costco')).toEqual({
      merchant: 'Costco',
      amount: null,
    })
    expect(splitPurchaseText(catalog, 'on Amazon 50')).toEqual({
      merchant: 'Amazon',
      amount: 50,
    })
    expect(splitPurchaseText(catalog, '$50 at Starbucks')).toEqual({
      merchant: 'Starbucks',
      amount: 50,
    })
    expect(splitPurchaseText(catalog, '$20 in groceries')).toEqual({
      merchant: 'groceries',
      amount: 20,
    })
    expect(splitPurchaseText(catalog, 'at at&t')).toEqual({
      merchant: 'at&t',
      amount: null,
    })
    expect(splitPurchaseText(catalog, 'at Phillips 66')).toEqual({
      merchant: 'Phillips 66',
      amount: null,
    })
    expect(splitPurchaseText(catalog, "at joe's diner 40")).toEqual({
      merchant: "joe's diner",
      amount: 40,
    })
    expect(answer({ query: 'on Amazon 50', today: TODAY }).title).toBe('Amazon')
  })

  test('a store named at the start of longer words keeps its first word', () => {
    expect(splitPurchaseText(catalog, 'On The Border Dallas')).toEqual({
      merchant: 'On The Border Dallas',
      amount: null,
    })
  })
})
