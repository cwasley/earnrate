import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { JsonBackend } from '../src/data/store.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import type {
  CachedClassification,
  MerchantCache,
} from '../src/merchants/cache.ts'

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

// The catalog without these cards' rule notes: a glance keeps a note that
// plain_rule_notes doesn't list on the phone, so tests of what it shows
// beside a rate start from none.
export function withoutRuleNotes(
  catalog: Catalog,
  cardIds: readonly string[],
): Catalog {
  return {
    ...catalog,
    cards: catalog.cards.map((card) =>
      cardIds.includes(card.id)
        ? {
            ...card,
            rules: card.rules.map(({ note: _note, ...rule }) => rule),
          }
        : card,
    ),
  }
}
