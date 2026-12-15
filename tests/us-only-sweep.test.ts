import { expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'

const catalog = await loadCatalog()

const SAYS_US = /\bU\.S\.|\bUnited States\b/

const NOT_YET_LISTED = new Set([
  'amex-blue-cash-everyday disney-streaming',
  'amex-blue-cash-preferred disney-streaming',
  'amex-business-gold chatgpt-business',
  'amex-business-platinum chatgpt-business',
  'amex-business-platinum wireless',
  'amex-business-platinum indeed',
  'amex-business-platinum dell',
  'amex-delta-skymiles-gold-business rideshare',
  'amex-delta-skymiles-gold rideshare',
  'amex-delta-skymiles-platinum-business resy',
  'amex-delta-skymiles-platinum-business rideshare',
  'amex-delta-skymiles-platinum resy',
  'amex-delta-skymiles-platinum rideshare',
  'amex-delta-skymiles-reserve-business resy',
  'amex-delta-skymiles-reserve-business rideshare',
  'amex-delta-skymiles-reserve resy',
  'amex-delta-skymiles-reserve rideshare',
  'amex-gold dunkin',
  'amex-gold dining',
  'amex-gold resy',
  'amex-platinum lululemon',
  'amex-platinum resy',
  'amex-platinum equinox',
  'amex-platinum oura',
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
    (id) => !listed.has(id) && !NOT_YET_LISTED.has(id),
  )
  expect(missing).toEqual([])
})

test('NOT_YET_LISTED holds only credits that still need listing', () => {
  const stale = [...NOT_YET_LISTED].filter(
    (id) => listed.has(id) || !saysUsOnly.includes(id),
  )
  expect(stale).toEqual([])
})
