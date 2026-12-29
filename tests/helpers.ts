import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadCatalog } from '../src/data/load.ts'
import type { JsonBackend } from '../src/data/store.ts'
import type {
  CachedClassification,
  MerchantCache,
} from '../src/merchants/cache.ts'
import type { Catalog } from '../src/schema/catalog.ts'

export const ROOT = fileURLToPath(new URL('..', import.meta.url))
export const EXAMPLE_WALLET = path.join(ROOT, 'wallet.example.yaml')

export function text(result: { content?: unknown }): string {
  const content = (result.content ?? []) as { type: string; text?: string }[]
  return content.map((c) => c.text ?? '').join('\n')
}

export function memoryCache(): MerchantCache {
  const entries = new Map<string, CachedClassification>()
  return {
    get: (key) => entries.get(key),
    set: (key, value) => {
      entries.set(key, value)
      return Promise.resolve()
    },
  }
}

export function memoryBackend(initial: string | null = null): JsonBackend {
  let text = initial
  return {
    read: () => Promise.resolve(text),
    write: (next) => {
      text = next
      return Promise.resolve()
    },
    remove: () => {
      text = null
      return Promise.resolve()
    },
  }
}

// The extra 1.5% OnePay paid new accounts in their first 90 days (Walmart's
// rates too, here), for cases that need an intro rate on a Mastercard.
export async function withOnePayIntro(): Promise<Catalog> {
  const catalog = await loadCatalog()
  const card = catalog.cards.find(
    (c) => c.id === 'onepay-cashrewards-mastercard',
  )
  if (!card) throw new Error('Missing OnePay CashRewards')
  card.intro_rates = [{ id: 'first-90-days', days: 90, add: 1.5 }]
  return catalog
}
