import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import { feeCheckBasis, feeCheckView } from '../src/engine/fee-check.ts'
import type { Wallet } from '../src/schema/wallet.ts'
import { feeTopHtml } from '../scripts/pages/fee-worth.ts'
import { EXAMPLE_WALLET, ROOT } from './helpers.ts'

const TODAY = '2026-12-12'
const GOLD = 'amex-gold'

const catalog = await loadCatalog()
const example = await loadWallet(EXAMPLE_WALLET)
const gold = catalog.cards.find((c) => c.id === GOLD)
const source = await readFile(path.join(ROOT, 'site/rate/FeeCheck.tsx'), 'utf8')

const viewFor = (wallet: Wallet | null) => {
  if (gold === undefined) throw new Error(GOLD)
  const basis = feeCheckBasis(catalog, gold, TODAY, { wallet })
  if (basis === null) throw new Error(`${GOLD} has no fee section`)
  return feeCheckView(basis, { against: 'baseline' })
}

describe("/rate's fee section, for a held card's credits not yet marked", () => {
  test('a held Amex Gold with nothing marked says what its credits would make it', () => {
    const v = viewFor(example)
    expect(v.result).toBe('$116 short')
    expect(v.ifMarkedLine).toBe(
      'Counting its $424 in credits, it would be $308 ahead.',
    )
  })

  test('an Amex Gold not held says nothing of the kind', () => {
    expect(
      viewFor({
        ...example,
        cards: example.cards.filter((h) => h.id !== GOLD),
      }).ifMarkedLine,
    ).toBeNull()
    expect(viewFor(null).ifMarkedLine).toBeNull()
  })

  test('the sentence sits under the result, and the ask meant for chat is never drawn', () => {
    const result = source.indexOf('class="fee-result"')
    const line = source.indexOf('v.ifMarkedLine')
    const breakEven = source.indexOf('v.breakEven')
    expect(result).toBeGreaterThan(0)
    expect(line).toBeGreaterThan(result)
    expect(breakEven).toBeGreaterThan(line)
    expect(source).not.toMatch(/\.ifMarked\b(?!Line)/)
  })

  test("the card's own page says it too, in place of the same figure in the legend", () => {
    const html = feeTopHtml(viewFor(example))
    expect(html).toContain(
      'Counting its $424 in credits, it would be $308 ahead.',
    )
    expect(html).not.toContain('Credits not yet marked')
  })
})
