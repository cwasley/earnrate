import { listed } from '../../src/engine/text.ts'
import type { Catalog } from '../../src/schema/catalog.ts'

// The points tick in My wallet, naming the programs it changes by their
// brand, the first word of each program's name: "I transfer Chase and Amex
// points to airlines and hotels".
export function transferAsk(catalog: Catalog, currencies: string[]): string {
  const brands = currencies.map((id) => {
    const name = catalog.currencies.find((c) => c.id === id)?.name ?? id
    return name.split(' ')[0] ?? name
  })
  return `I transfer ${listed([...new Set(brands)])} points to airlines and hotels`
}
