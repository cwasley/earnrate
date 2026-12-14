import { beforeAll, describe, expect, test } from 'vitest'
import {
  ask,
  buildEngine,
  BUNDLED,
  bundle,
  catalog,
  file,
  fresh,
  today,
  walletOf,
  type Engine,
  type File,
  type Stored,
} from './ios-card-data-helpers.ts'

beforeAll(async () => {
  await buildEngine()
})

const withNewField = (): File => {
  const next = structuredClone(file)
  next.data.cards = next.data.cards.map((card) => ({
    ...(card as object),
    new_field: { kind: 'lounge', visits: 4 },
  }))
  return next
}

const QUERIES = [
  'Costco',
  'Whole Foods 120',
  'dining 80',
  'flights',
  'Uber',
  'gas',
]
const CARDS = [
  'amex-platinum',
  'amex-gold',
  'chase-freedom-flex',
  'citi-double-cash',
  'chase-sapphire-preferred',
]

function answers(engine: Engine): unknown[] {
  const wallet = walletOf(engine, CARDS)
  return [
    ...QUERIES.flatMap((query) => [
      ask(engine.answer, { query, today }),
      ask(engine.answer, { query, wallet, today }),
    ]),
    ...catalog.cards
      .slice(0, 20)
      .map((c) => ask(engine.cardPage, { id: c.id, today })),
    ask(engine.compareCards, {
      a: 'amex-gold',
      b: 'chase-sapphire-preferred',
      today,
    }),
  ]
}

const checked = (release: unknown) => {
  const engine = fresh()
  engine.load(bundle)
  const stored = JSON.parse(
    engine.checkCatalog(JSON.stringify(release), bundle),
  ) as Stored
  return { engine, stored }
}

describe('a release whose cards have a field this app does not know', () => {
  test('is taken, and answers as the same release without it', () => {
    const plain = checked(file)
    const added = checked(withNewField())
    expect(added.stored).toEqual(plain.stored)
    expect(JSON.stringify(added.stored)).not.toContain('new_field')
    expect(JSON.parse(added.engine.catalogInfo())).toMatchObject({
      version: file.version,
    })
    expect(answers(added.engine)).toEqual(answers(plain.engine))

    const relaunched = fresh()
    relaunched.load(JSON.stringify(added.stored), bundle)
    expect(answers(relaunched)).toEqual(answers(plain.engine))
  })

  test('is still refused when it is broken, and the app keeps the data it has', () => {
    const broken = (change: (card: Record<string, unknown>) => void) => {
      const next = withNewField()
      const card = structuredClone(next.data.cards[0]) as Record<
        string,
        unknown
      >
      change(card)
      next.data.cards[0] = card
      return next
    }
    for (const [what, release] of [
      [
        'a required field renamed',
        broken((card) => {
          card.issuer_id = card.issuer
          delete card.issuer
        }),
      ],
      [
        'a known field of another type',
        broken((card) => {
          card.base_rate = 'one'
        }),
      ],
      [
        'a broken integrity rule',
        broken((card) => {
          card.evidence = []
        }),
      ],
    ] as const) {
      const engine = fresh()
      engine.load(bundle)
      expect(
        () => engine.checkCatalog(JSON.stringify(release), bundle),
        what,
      ).toThrow()
      expect(JSON.parse(engine.catalogInfo()), what).toMatchObject({
        version: BUNDLED,
      })
    }
  })
})
