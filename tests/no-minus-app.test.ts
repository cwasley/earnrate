import { beforeAll, describe, expect, test } from 'vitest'
import {
  answer,
  bestSetups,
  bigPurchase,
  cardFeeWorth,
  feeWorthView,
  cardPage,
  cardSettings,
  compareCards,
  nextCard,
  reminders,
  useApplePoi,
  useCatalog,
  usePlaceWords,
  walletHome,
  widgets,
} from '../ios/engine/entry.ts'
import { loadApplePoi, loadCatalog, loadPlaceWords } from '../src/data/load.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import {
  scan,
  sweptCards,
  SWEEP_TIMEOUT,
  unexplained,
  unused,
  type Allowed,
  type Finding,
} from './no-minus-helpers.ts'

const TODAY = '2026-12-06'

const ALLOWED: Allowed[] = []

let catalog: Catalog
const found: Finding[] = []
const swept = sweptCards((await loadCatalog()).cards).map((c) => c.id)
const alone = (id: string) => ({ cards: [{ id }] })
const withOthers = (id: string) => ({
  cards: [{ id }, { id: 'citi-double-cash' }, { id: 'amex-gold' }],
})

beforeAll(async () => {
  catalog = await loadCatalog()
  useCatalog(catalog)
  useApplePoi(await loadApplePoi(undefined, catalog))
  usePlaceWords(await loadPlaceWords(undefined, catalog))
})

const check = (from: number) => {
  expect(unexplained(found.slice(from), ALLOWED)).toEqual([])
}

// The iPhone app's engine entry points, which share the engine's text
// helpers with earnrate.dev.
describe('no iPhone app screen shows a negative figure', () => {
  test(
    'every category, at home and abroad, from every card alone and from every card',
    () => {
      const from = found.length
      for (const cat of catalog.categories)
        for (const abroad of [false, true]) {
          const where = `${cat.id} ${abroad ? 'abroad' : 'home'}`
          scan(
            `app answer ${where}`,
            answer({ query: cat.name, abroad, all: true, today: TODAY }),
            found,
          )
          for (const card of sweptCards(catalog.cards))
            scan(
              `app answer ${card.id} ${where}`,
              answer({
                query: cat.name,
                wallet: alone(card.id),
                abroad,
                all: true,
                today: TODAY,
              }),
              found,
            )
        }
      check(from)
    },
    SWEEP_TIMEOUT,
  )

  test('widgets with no wallet', () => {
    const from = found.length
    scan('app widgets', widgets({ today: TODAY }), found)
    check(from)
  })

  // One test per card: the six screens take a few hundred milliseconds a
  // card, too slow to sweep in one test on a CI runner.
  test.for(swept)(
    'widgets, My wallet, card page, settings and reminders, with %s held alone',
    (id) => {
      const from = found.length
      const wallet = alone(id)
      scan(`app widgets ${id}`, widgets({ wallet, today: TODAY }), found)
      scan(`app wallet ${id}`, walletHome({ wallet, today: TODAY }), found)
      scan(`app card ${id}`, cardPage({ id, today: TODAY }), found)
      scan(`app held card ${id}`, cardPage({ id, wallet, today: TODAY }), found)
      scan(
        `app card settings ${id}`,
        cardSettings({ id, wallet, today: TODAY }),
        found,
      )
      scan(`app reminders ${id}`, reminders({ wallet, today: TODAY }), found)
      check(from)
    },
  )

  test(
    'whether the fee is worth it, held alone and not, at every spending level, for every card',
    () => {
      const from = found.length
      for (const card of sweptCards(catalog.cards)) {
        if ((card.annual_fee ?? 0) <= 0) continue
        for (const wallet of [alone(card.id), withOthers(card.id), undefined]) {
          const worth = cardFeeWorth({ id: card.id, wallet, today: TODAY })
          scan(`app fee worth ${card.id}`, worth, found)
          if (worth.basis === null) continue
          for (const level of ['less', 'more'] as const)
            for (const picked of [[], undefined])
              for (const against of ['no-fee', 'others'] as const)
                scan(
                  `app fee worth ${card.id} ${level} ${against}`,
                  feeWorthView({ basis: worth.basis, level, picked, against }),
                  found,
                )
        }
      }
      check(from)
    },
    SWEEP_TIMEOUT,
  )

  test(
    'Next card, a big purchase and comparisons, with every card held alone and with none',
    () => {
      const from = found.length
      for (const business of [false, true]) {
        const filters = { kind: 'any' as const, noAnnualFee: false, business }
        scan(
          'app next card',
          nextCard({ filters, all: true, today: TODAY }),
          found,
        )
        scan(
          'app big purchase',
          bigPurchase({ business, all: true, today: TODAY }),
          found,
        )
      }
      for (const card of sweptCards(catalog.cards)) {
        const filters = {
          kind: 'any' as const,
          noAnnualFee: false,
          business: card.business,
        }
        scan(
          `app next card ${card.id}`,
          nextCard({
            wallet: alone(card.id),
            filters,
            all: true,
            today: TODAY,
          }),
          found,
        )
        const other =
          card.id === 'citi-double-cash' ? 'amex-platinum' : 'citi-double-cash'
        scan(
          `app compare ${card.id}`,
          compareCards({ a: card.id, b: other, today: TODAY }),
          found,
        )
      }
      check(from)
    },
    SWEEP_TIMEOUT,
  )

  test(
    'Best setups, with none and with a few wallets',
    () => {
      const from = found.length
      scan('app setups', bestSetups({ today: TODAY }), found)
      for (const id of [
        'amex-platinum',
        'chase-sapphire-reserve',
        'citi-double-cash',
        'amex-marriott-bonvoy-brilliant',
        'citi-strata-elite',
      ])
        scan(
          `app setups ${id}`,
          bestSetups({ wallet: alone(id), today: TODAY }),
          found,
        )
      check(from)
    },
    SWEEP_TIMEOUT,
  )

  test('every allowance still matches something', () => {
    expect(unused(found, ALLOWED)).toEqual([])
  })
})
