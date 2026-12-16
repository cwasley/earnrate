import { expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { shortCode } from '../src/engine/link-codes.ts'
import { decodeWhoPays, encodeWhoPays } from '../src/engine/who-pays-link.ts'

const catalog = await loadCatalog()
const ids = catalog.cards.map((card) => card.id)
const code = (id: string) => shortCode('card', id)

test('each catalog product round-trips alone', () => {
  for (const id of ids) {
    const fragment = 'p=1/' + code(id)
    expect(encodeWhoPays(catalog, [id])).toEqual({ ok: true, fragment })
    expect(decodeWhoPays(catalog, fragment)).toEqual({ ok: true, ids: [id] })
  }
})

test('both orders give the same product-only fragment', () => {
  const pair = ['amex-platinum', 'amex-gold']
  const fragment = 'p=1/c2nv.r9sd'
  for (const order of [pair, pair.toReversed()]) {
    expect(encodeWhoPays(catalog, Object.freeze(order))).toEqual({
      ok: true,
      fragment,
    })
  }
  expect(decodeWhoPays(catalog, fragment)).toEqual({ ok: true, ids: pair })
})

test('40 products round-trip and 41 fail as a unit', () => {
  const selected = ids.slice(0, 40)
  const fragment = 'p=1/' + selected.map(code).sort().join('.')
  expect(fragment).toHaveLength(203)
  expect(encodeWhoPays(catalog, selected)).toEqual({ ok: true, fragment })
  const decoded = decodeWhoPays(catalog, fragment)
  expect(decoded.ok && decoded.ids.toSorted()).toEqual(selected.toSorted())
  const over = ids.slice(0, 41)
  const failure = { ok: false, reason: 'too-many' }
  expect(encodeWhoPays(catalog, over)).toEqual(failure)
  expect(
    decodeWhoPays(catalog, 'p=1/' + over.map(code).sort().join('.')),
  ).toEqual(failure)
})

test('rejects empty, duplicate and unknown selections', () => {
  expect(encodeWhoPays(catalog, [])).toEqual({ ok: false, reason: 'empty' })
  expect(encodeWhoPays(catalog, ['amex-gold', 'amex-gold'])).toEqual({
    ok: false,
    reason: 'duplicate',
  })
  expect(encodeWhoPays(catalog, ['amex-gold', 'missing'])).toEqual({
    ok: false,
    reason: 'unknown',
  })
})

test('a collision cannot substitute another product or yield a partial list', () => {
  const [card] = catalog.cards
  if (!card) throw new Error('Missing card')
  const first = { ...card, id: 'test-6089' }
  const second = { ...card, id: 'test-9134' }
  const single = { ...catalog, cards: [...catalog.cards, first] }
  const both = { ...catalog, cards: [...single.cards, second] }
  expect(code(first.id)).toBe(code(second.id))
  expect(encodeWhoPays(single, [second.id])).toEqual({
    ok: false,
    reason: 'unknown',
  })
  const failure = { ok: false, reason: 'ambiguous' }
  expect(encodeWhoPays(both, ['amex-gold', first.id])).toEqual(failure)
  expect(decodeWhoPays(both, 'p=1/r9sd.sz3b')).toEqual(failure)
})

test.each([
  '',
  '#p=1/r9sd',
  '1/r9sd',
  'p=1/',
  'p=01/r9sd',
  'p=1/R9SD',
  'p=1/r9s',
  'p=1/r9sdd',
  'p=1/r9_d',
  'p=1/%729sd',
  'p=1/c2nv%2Er9sd',
  'p=1/c2nv..r9sd',
  'p=1/.r9sd',
  'p=1/r9sd.',
  'p=1/c2nv.bad!',
  'p=1/r9sd&x=1',
  ' p=1/r9sd',
  'p=1/r9sd\n',
])('rejects %j without returning any products', (fragment) => {
  expect(decodeWhoPays(catalog, fragment)).toEqual({
    ok: false,
    reason: 'malformed',
  })
})

test.each([
  ['p=1/r9sd.r9sd', 'duplicate'],
  ['p=1/r9sd.c2nv', 'unsorted'],
  ['p=1/c2nv.zzzz', 'unknown'],
])('rejects the whole list for %s', (fragment, reason) => {
  expect(decodeWhoPays(catalog, fragment)).toEqual({ ok: false, reason })
})

test('bounds the raw fragment before parsing the version or list', () => {
  expect(decodeWhoPays(catalog, 'p=2/r9sd')).toEqual({
    ok: false,
    reason: 'unsupported',
  })
  expect(decodeWhoPays(catalog, 'p=1/'.padEnd(256, 'a'))).toEqual({
    ok: false,
    reason: 'malformed',
  })
  expect(decodeWhoPays(catalog, 'p=1/'.padEnd(257, 'a'))).toEqual({
    ok: false,
    reason: 'too-long',
  })
})
