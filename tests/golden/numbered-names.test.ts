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
  suggest,
  useApplePoi,
  useCatalog,
  usePlaceWords,
} from '../../ios/engine/entry.ts'
import { askedPurchase } from '../../site/app/typed-amount.ts'
import { EXAMPLE_WALLET } from '../helpers.ts'
import { TODAY } from './fixtures.ts'

const catalog = await loadCatalog()

beforeAll(async () => {
  useCatalog(catalog)
  useApplePoi(await loadApplePoi(undefined, catalog))
  usePlaceWords(await loadPlaceWords(undefined, catalog))
})

// Every name or alias in the data whose last word one box would read as an
// amount.
const ENDS_LIKE_AN_AMOUNT = /\s\$?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?$/
const numbered = [...catalog.merchants.overrides, ...catalog.merchants.seed]
  .flatMap((m) =>
    [m.name, ...m.aliases]
      .filter((t) => ENDS_LIKE_AN_AMOUNT.test(t.trim()))
      .map((term) => ({ id: m.id, term })),
  )
  .map((s) => ({
    ...s,
    name: resolveMerchant(catalog, s.term, null).resolvedName,
  }))

async function cli(argv: string[]) {
  let stdout = ''
  const code = await run([...argv, '--json'], {
    env: { EARNRATE_MISSED_MERCHANTS: 'off', [WALLET_ENV_VAR]: EXAMPLE_WALLET },
    today: TODAY,
    stdout: (t) => (stdout += t),
    stderr: () => {},
  })
  expect(code).toBe(0)
  return JSON.parse(stdout) as {
    merchant: { merchantId: string | null; resolvedName: string }
    ranked: { charged: number | null }[]
  }
}

describe('a store whose name ends in a number', () => {
  test('the data has them, each its own store', () => {
    expect(numbered.map((s) => s.id)).toEqual(
      expect.arrayContaining([
        'forever-21',
        'phillips-66',
        'seasons-52',
        'super-8',
        'motel-6',
        'big-5',
        'ranch-99',
      ]),
    )
    for (const { id, term } of numbered)
      expect(resolveMerchant(catalog, term, null).merchantId).toBe(id)
  })

  test.each(numbered)(
    '"$term" alone is that store with no amount, in the app, Siri and on the site',
    ({ term, name }) => {
      expect(splitPurchaseText(catalog, term)).toEqual({
        merchant: term,
        amount: null,
      })
      expect(askedPurchase(catalog, term)).toEqual({
        merchant: term,
        amount: null,
        problem: null,
      })
      const asked = answer({ query: term, today: TODAY })
      expect([asked.title, asked.amount]).toEqual([name, null])
      expect(brief({ query: term, today: TODAY }).title).toBe(name)
    },
  )

  test.each(numbered)(
    '"$term 40" is that store at $40, in the app, Siri and on the site',
    ({ term, name }) => {
      expect(splitPurchaseText(catalog, `${term} 40`)).toEqual({
        merchant: term,
        amount: 40,
      })
      expect(askedPurchase(catalog, `${term} 40`).amount).toBe(40)
      const asked = answer({ query: `${term} 40`, today: TODAY })
      expect([asked.title, asked.amount]).toEqual([name, '$40'])
      expect(brief({ query: `${term} 40`, today: TODAY }).title).toBe(name)
    },
  )

  test.each(numbered)(
    'the CLI reads `earnrate $term` unquoted as that store, and with 40 after it at $40',
    async ({ id, term }) => {
      const words = term.split(/\s+/)
      const alone = await cli(words)
      expect(alone.merchant.merchantId).toBe(id)
      expect(alone.ranked[0]?.charged ?? null).toBeNull()
      const priced = await cli([...words, '40'])
      expect(priced.merchant.merchantId).toBe(id)
      expect(priced.ranked[0]?.charged).toBe(40)
      const best = await cli(['best', ...words])
      expect(best.merchant.merchantId).toBe(id)
      expect(best.ranked[0]?.charged ?? null).toBeNull()
    },
  )

  test('with no cards, Forever 21 picks the 5% card and Phillips 66 a 5% gas card', () => {
    const forever = answer({ query: 'Forever 21', today: TODAY }).pick
    expect([forever?.cardId, forever?.detail]).toEqual([
      'usbank-cash-plus',
      '5% back',
    ])
    expect(answer({ query: 'Phillips 66', today: TODAY }).pick?.detail).toBe(
      '5% back',
    )
  })

  test('the first suggestion is the store, with no amount', () => {
    for (const [typed, store] of [
      ['Phillips 66', 'Phillips 66'],
      ['Super 8', 'Super 8 by Wyndham'],
      ['Big 5', 'Big 5 Sporting Goods'],
    ]) {
      expect(suggest({ query: typed ?? '' }).suggestions[0]).toEqual({
        text: store,
        kind: 'store',
        query: store,
        label: store,
      })
    }
  })

  test('a dollar sign, cents or a separate number still make an amount', () => {
    const asked = (query: string) => {
      const a = answer({ query, today: TODAY })
      return [a.title, a.amount]
    }
    expect(asked('Phillips 66 40')).toEqual(['Phillips 66', '$40'])
    expect(asked('Motel 6 $89')).toEqual(['Motel 6', '$89'])
    expect(asked('forever 21 35.50')).toEqual(['Forever 21', '$35.50'])
    expect(asked('$50 at Forever 21')).toEqual(['Forever 21', '$50'])
    expect(asked('Phillips $66')).toEqual(['“Phillips”', '$66'])
    expect(asked('at Phillips 66')).toEqual(['Phillips 66', null])
  })

  test('other stores, kinds of places and numbers read as before', () => {
    const asked = (query: string) => {
      const a = answer({ query, today: TODAY })
      return [a.title, a.amount]
    }
    expect(asked('Target 50')).toEqual(['Target', '$50'])
    expect(asked('costco 120')).toEqual(['Costco', '$120'])
    expect(asked('whole foods 80')).toEqual(['Whole Foods Market', '$80'])
    expect(asked('uber eats 25')).toEqual(['Uber Eats', '$25'])
    expect(asked('Hilton through Chase Travel 300')).toEqual([
      'Hilton through Chase Travel',
      '$300',
    ])
    expect(asked('groceries 200')).toEqual(['Groceries', '$200'])
    expect(asked('40')).toEqual(['“40”', null])
    expect(asked("joe's diner 40")).toEqual(["“joe's diner”", '$40'])
    expect(asked('Motel 55')).toEqual(['Motel', '$55'])
    expect(suggest({ query: 'Motel 55' }).suggestions[0]?.label).toBe(
      'Motel 6 · $55',
    )
  })

  test.each([
    'https://www.silversea.com/',
    'https://www.silversea.com/ onboard spa',
  ])('separates an amount from %s', (merchant) => {
    expect(splitPurchaseText(catalog, `${merchant} 100`)).toEqual({
      merchant,
      amount: 100,
    })
  })

  test('the CLI reads other trailing numbers as amounts, as before', async () => {
    for (const [words, id, charged] of [
      [['Target', '50'], 'target', 50],
      [['costco', '120'], 'costco', 120],
      [['Motel', '55'], null, 55],
      [['Phillips', '$66'], null, 66],
      [['forever', '21', '35.50'], 'forever-21', 35.5],
    ] as const) {
      const out = await cli([...words])
      expect(out.merchant.merchantId).toBe(id)
      expect(out.ranked[0]?.charged).toBe(charged)
    }
  })
})
