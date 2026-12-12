import { beforeAll, describe, expect, test } from 'vitest'
import {
  answer,
  bestSetups,
  bigPurchase,
  cardFeeCheck,
  feeCheckView,
  compareCards,
  nextCard,
  widgets,
} from '../ios/engine/entry.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { scan, sweptCards, SWEEP_TIMEOUT, unused } from './no-minus-helpers.ts'
import {
  ALLOWED,
  alone,
  check,
  found,
  TODAY,
  useData,
} from './no-minus-app-helpers.ts'

let catalog: Catalog
const withOthers = (id: string) => ({
  cards: [{ id }, { id: 'citi-double-cash' }, { id: 'amex-gold' }],
})

beforeAll(async () => {
  catalog = await useData()
})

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

  test(
    'whether the fee is worth it, held alone and not, at every spending level, for every card',
    () => {
      const from = found.length
      for (const card of sweptCards(catalog.cards)) {
        if ((card.annual_fee ?? 0) <= 0) continue
        for (const wallet of [alone(card.id), withOthers(card.id), undefined]) {
          const worth = cardFeeCheck({ id: card.id, wallet, today: TODAY })
          scan(`app fee check ${card.id}`, worth, found)
          if (worth.basis === null) continue
          for (const { id: level } of worth.basis.levels)
            for (const picked of [[], undefined])
              for (const against of ['baseline', 'cards'] as const)
                scan(
                  `app fee check ${card.id} ${level} ${against}`,
                  feeCheckView({ basis: worth.basis, level, picked, against }),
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
