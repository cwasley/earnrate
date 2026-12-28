import type * as Simulate from '../src/engine/simulate.ts'
import type { Catalog } from '../src/schema/catalog.ts'

type Real = typeof Simulate

// For `vi.mock` of simulate.ts in a file that holds every fee card beside the
// same few wallets: a year already worked out on the same catalog, cards,
// spending and date is given again. The key holds every argument, so a test
// still checks what it would without it.
export function sharingYears(real: Real): Real {
  const seen = new WeakMap<object, number>()
  const written = new Map<string, number>()
  let numbered = 0
  // Copies of the catalog count as one when what's in them is the same.
  const numberOf = (part: object): number => {
    const found = seen.get(part)
    if (found !== undefined) return found
    const text = JSON.stringify(part)
    const n = written.get(text) ?? ++numbered
    written.set(text, n)
    seen.set(part, n)
    return n
  }
  const catalogKey = (catalog: Catalog) =>
    Object.values(catalog)
      .map((part) =>
        part === catalog.cards
          ? catalog.cards.map(numberOf).join()
          : typeof part === 'object'
            ? String(numberOf(part))
            : JSON.stringify(part),
      )
      .join(';')
  const once = <A extends [Catalog, ...unknown[]], R>(
    work: (...given: A) => R,
  ) => {
    const kept = new Map<string, R>()
    return (...given: A): R => {
      const [catalog, ...rest] = given
      const key = `${catalogKey(catalog)} ${JSON.stringify(rest)}`
      const found = kept.get(key) ?? work(...given)
      kept.set(key, found)
      return found
    }
  }
  return {
    ...real,
    additionsRun: once(real.additionsRun),
    simulateHeld: once(real.simulateHeld),
  }
}
