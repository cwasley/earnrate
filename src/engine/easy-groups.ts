import {
  categoryResolution,
  findMerchant,
  merchantFamily,
  resolveMerchantById,
} from '../merchants/resolve.ts'
import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import { EVERYDAY_PURCHASES, type CheatSheetItem } from './cheat-sheet.ts'
import { EPSILON } from './compare.ts'
import type { EasyProjection } from './easy-projection.ts'
import { categoryMatches, usableAt } from './evaluate.ts'
import { countedLines, type ResolvedLine } from './simulate.ts'
import type { MerchantResolution } from './types.ts'
import { countsAt } from './valuation.ts'

export type EasyMapping = {
  defaultId: string
  exception?: { cardId: string; keys: readonly string[] }
}

export type EasyLine = {
  index: number
  line: ResolvedLine
  key: string | null
  ambiguous: boolean
}

type Skipped = {
  index: number
  line: ResolvedLine
  reason: 'abroad' | 'unresolved' | 'unranked' | 'unfunded'
}

const keyOf = (item: CheatSheetItem) =>
  'merchant' in item ? `merchant:${item.merchant}` : `category:${item.category}`

const exceptions = EVERYDAY_PURCHASES.filter(
  (item) => !('category' in item && item.category === 'other'),
)

function unresolved(catalog: Catalog, m: MerchantResolution) {
  return (
    m.source === 'none' ||
    !catalog.categories.some((c) => c.id === m.category) ||
    (m.merchantId !== null && !findMerchant(catalog, m.merchantId))
  )
}

function categoryItem(category: string) {
  return EVERYDAY_PURCHASES.find(
    (item) => 'category' in item && categoryMatches(item.category, category),
  )
}

function purchaseKey(m: MerchantResolution) {
  const named = EVERYDAY_PURCHASES.find(
    (item) => 'merchant' in item && item.merchant === m.merchantId,
  )
  if (named) return { key: keyOf(named), ambiguous: false }
  const item = categoryItem(m.category)
  const ambiguous =
    m.ambiguity?.mayCodeAs.some((c) => categoryItem(c) !== item) ?? false
  return { key: item && !ambiguous ? keyOf(item) : null, ambiguous }
}

export function easyGroups(catalog: Catalog, given: ResolvedLine[]) {
  const counted = new Set(countedLines(catalog, given))
  const skipped: Skipped[] = []
  const lines: EasyLine[] = []
  for (const [index, line] of given.entries()) {
    const { merchant, monthly } = line
    if (merchant.place?.abroad) skipped.push({ index, line, reason: 'abroad' })
    else if (!counted.has(line))
      skipped.push({ index, line, reason: 'unranked' })
    else if (!Number.isFinite(monthly) || monthly <= EPSILON)
      skipped.push({ index, line, reason: 'unfunded' })
    else if (unresolved(catalog, merchant))
      skipped.push({ index, line, reason: 'unresolved' })
    else lines.push({ index, line, ...purchaseKey(merchant) })
  }
  const funded = exceptions.flatMap((item) => {
    const key = keyOf(item)
    const indexes = lines.filter((l) => l.key === key).map((l) => l.index)
    if (!indexes.length) return []
    const label =
      'merchant' in item
        ? (findMerchant(catalog, item.merchant)?.name ?? item.label)
        : (item.search ?? item.label)
    return [{ key, label, indexes }]
  })
  return { lines, exceptions: funded, skipped }
}

export function easySupports(
  catalog: Catalog,
  card: Card,
  merchant: MerchantResolution,
) {
  return (
    usableAt(card, merchant, 'US') &&
    countsAt(
      catalog,
      card.currency,
      merchantFamily(catalog, merchant.merchantId),
    )
  )
}

function representative(catalog: Catalog, key: string) {
  const item = exceptions.find((item) => keyOf(item) === key)
  if (!item) return null
  if ('merchant' in item)
    return resolveMerchantById(catalog, item.merchant, null)
  return catalog.categories.some((c) => c.id === item.category)
    ? categoryResolution(catalog, item.category, null)
    : null
}

export const canDefault = (catalog: Catalog, card: Card) =>
  !card.only_at &&
  card.network !== 'store' &&
  countsAt(catalog, card.currency, [])

// What a saved mapping must pass, short of the wallet, before any surface
// shows a pick from it.
export function easyRulesHold(catalog: Catalog, mapping: EasyMapping) {
  const card = (id: string) => catalog.cards.find((c) => c.id === id)
  const general = card(mapping.defaultId)
  if (!general || !canDefault(catalog, general)) return false
  const { exception } = mapping
  if (!exception) return true
  const special = card(exception.cardId)
  return (
    special !== undefined &&
    exception.cardId !== mapping.defaultId &&
    supportsException(catalog, special, exception.keys)
  )
}

export function supportsException(
  catalog: Catalog,
  card: Card,
  keys: readonly string[],
) {
  if (keys.length < 1 || keys.length > 2 || new Set(keys).size !== keys.length)
    return false
  return keys.every((key) => {
    const purchase = representative(catalog, key)
    return purchase !== null && easySupports(catalog, card, purchase)
  })
}

export function easyChoice(
  mapping: EasyMapping,
  projection: EasyProjection,
  merchant: MerchantResolution | null,
  country = 'US',
): string | null {
  const { scope, catalog, candidates } = projection
  if (
    scope !== 'held' ||
    !merchant ||
    country !== 'US' ||
    merchant.place?.abroad ||
    unresolved(catalog, merchant)
  )
    return null
  const { key } = purchaseKey(merchant)
  if (!key) return null
  const general = candidates.find((c) => c.card.id === mapping.defaultId)
  if (!general?.canDefault) return null
  let selected = general
  const { exception } = mapping
  if (exception) {
    const { cardId, keys } = exception
    const special = candidates.find((c) => c.card.id === cardId)
    if (
      !special ||
      cardId === mapping.defaultId ||
      !supportsException(catalog, special.card, keys)
    )
      return null
    if (keys.includes(key)) selected = special
  }
  return easySupports(catalog, selected.card, merchant)
    ? selected.card.id
    : null
}
