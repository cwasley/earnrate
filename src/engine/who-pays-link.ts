import type { Catalog } from '../schema/catalog.ts'
import { codeTables, shortCode } from './link-codes.ts'

const MAX_PRODUCTS = 40
const MAX_LENGTH = 256

type Failure = {
  ok: false
  reason:
    | 'empty'
    | 'too-many'
    | 'too-long'
    | 'malformed'
    | 'unsupported'
    | 'duplicate'
    | 'unsorted'
    | 'unknown'
    | 'ambiguous'
}

export function encodeWhoPays(
  catalog: Catalog,
  ids: readonly string[],
): { ok: true; fragment: string } | Failure {
  if (!ids.length) return { ok: false, reason: 'empty' }
  if (ids.length > MAX_PRODUCTS) return { ok: false, reason: 'too-many' }
  const { card } = codeTables(catalog)
  const codes = new Set<string>()
  for (const id of ids) {
    const code = shortCode('card', id)
    const known = card.get(code)
    if (known === null) return { ok: false, reason: 'ambiguous' }
    if (known === undefined || known !== id)
      return { ok: false, reason: 'unknown' }
    if (codes.has(code)) return { ok: false, reason: 'duplicate' }
    codes.add(code)
  }
  const fragment = 'p=1/' + [...codes].sort().join('.')
  if (fragment.length > MAX_LENGTH) return { ok: false, reason: 'too-long' }
  return { ok: true, fragment }
}

export function decodeWhoPays(
  catalog: Catalog,
  fragment: unknown,
): { ok: true; ids: string[] } | Failure {
  if (typeof fragment !== 'string') return { ok: false, reason: 'malformed' }
  if (fragment.length > MAX_LENGTH) return { ok: false, reason: 'too-long' }
  const match = /^p=([1-9]\d*)\/([a-z0-9]{4}(?:\.[a-z0-9]{4})*)$/.exec(fragment)
  if (!match?.[2]) return { ok: false, reason: 'malformed' }
  if (match[1] !== '1') return { ok: false, reason: 'unsupported' }
  const codes = match[2].split('.')
  if (codes.length > MAX_PRODUCTS) return { ok: false, reason: 'too-many' }
  const { card } = codeTables(catalog)
  const ids: string[] = []
  let previous = ''
  for (const code of codes) {
    if (code === previous) return { ok: false, reason: 'duplicate' }
    if (code < previous) return { ok: false, reason: 'unsorted' }
    const id = card.get(code)
    if (id === null) return { ok: false, reason: 'ambiguous' }
    if (id === undefined) return { ok: false, reason: 'unknown' }
    ids.push(id)
    previous = code
  }
  return { ok: true, ids }
}
