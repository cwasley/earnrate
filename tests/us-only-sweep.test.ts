import { expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'

const catalog = await loadCatalog()

const SAYS_US = /\bU\.S\.|\bUnited States\b/

// Their terms also take U.S. territories (and Equinox+ anywhere), which a
// U.S.-only entry would wrongly refuse there.
const NOT_US_ONLY = new Set([
  'amex-business-gold chatgpt-business',
  'amex-business-platinum chatgpt-business',
  'amex-business-platinum wireless',
  'amex-business-platinum indeed',
  'amex-business-platinum dell',
  'amex-platinum equinox',
])

const listed = new Set(
  (catalog.perks?.us_only_credits ?? []).map((u) => `${u.card} ${u.credit}`),
)

const saysUsOnly = catalog.cards.flatMap((card) =>
  card.credits
    .filter(
      (c) =>
        c.match !== undefined &&
        [
          c.note ?? '',
          ...card.evidence.filter((e) => e.rule === c.id).map((e) => e.quote),
        ].some((t) => SAYS_US.test(t)),
    )
    .map((c) => `${card.id} ${c.id}`),
)

test('every credit whose note or quotes limit it to the U.S. is in us_only_credits', () => {
  const missing = saysUsOnly.filter(
    (id) => !listed.has(id) && !NOT_US_ONLY.has(id),
  )
  expect(missing).toEqual([])
})

test('NOT_US_ONLY holds only unlisted credits that still say U.S.', () => {
  const stale = [...NOT_US_ONLY].filter(
    (id) => listed.has(id) || !saysUsOnly.includes(id),
  )
  expect(stale).toEqual([])
})
