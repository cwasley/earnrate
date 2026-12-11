import { expect } from 'vitest'
import { useApplePoi, useCatalog, usePlaceWords } from '../ios/engine/entry.ts'
import { loadApplePoi, loadCatalog, loadPlaceWords } from '../src/data/load.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import {
  sweptCards,
  unexplained,
  type Allowed,
  type Finding,
} from './no-minus-helpers.ts'

// Shared by the no-minus-app*.test.ts files, which Vitest runs side by side.

export const TODAY = '2026-12-06'

export const ALLOWED: Allowed[] = []

export const found: Finding[] = []
export const swept = sweptCards((await loadCatalog()).cards).map((c) => c.id)
export const alone = (id: string) => ({ cards: [{ id }] })

export async function useData(): Promise<Catalog> {
  const catalog = await loadCatalog()
  useCatalog(catalog)
  useApplePoi(await loadApplePoi(undefined, catalog))
  usePlaceWords(await loadPlaceWords(undefined, catalog))
  return catalog
}

export const check = (from: number) => {
  expect(unexplained(found.slice(from), ALLOWED)).toEqual([])
}
