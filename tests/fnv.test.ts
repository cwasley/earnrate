import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import type { Card } from '../src/schema/card.ts'
import {
  checkedEvidence,
  checkedQuotes,
  type CheckMode,
  fnv1a64,
  quotesHash,
  SourceStatusSchema,
} from '../src/schema/checks.ts'

const reference = (text: string): string => {
  const mask = (1n << 64n) - 1n
  let hash = 0xcbf29ce484222325n
  for (let i = 0; i < text.length; i++) {
    hash ^= BigInt(text.charCodeAt(i))
    hash = (hash * 0x100000001b3n) & mask
  }
  return hash.toString(16).padStart(16, '0')
}

const referenceQuotesHash = (
  card: Pick<Card, 'evidence'>,
  mode: CheckMode,
): string =>
  reference(
    checkedQuotes(card, mode)
      .map((e) =>
        JSON.stringify([
          e.rule,
          e.url,
          e.quote,
          e.in_popup === true,
          e.in_collapsed === true,
        ]),
      )
      .sort()
      .join('\n'),
  )

function* strings(count: number, seed: number): Generator<string> {
  let state = seed
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state
  }
  for (let k = 0; k < count; k++) {
    const length = next() % 300
    let text = ''
    for (let i = 0; i < length; i++) {
      const pick = next() % 4
      text += String.fromCharCode(
        pick === 0
          ? next() % 0x80
          : pick === 1
            ? next() % 0x800
            : pick === 2
              ? 0xd800 + (next() % 0x800)
              : next() % 0x10000,
      )
    }
    yield text
  }
}

describe('fnv1a64', () => {
  it('matches the BigInt FNV-1a on fixed strings', () => {
    for (const text of [
      '',
      'a',
      'foobar',
      'hello world',
      '￿',
      '￿'.repeat(1000),
      'quote — ünïcode ✓ 💳',
      JSON.stringify([
        'welcome_offer',
        'https://x.test',
        'Earn 60,000 points',
        true,
        false,
      ]).repeat(200),
    ])
      expect(fnv1a64(text)).toBe(reference(text))
  })

  it('matches the BigInt FNV-1a on random text, non-ASCII included', () => {
    for (const text of strings(3000, 20261217))
      expect(fnv1a64(text)).toBe(reference(text))
  })

  it("hashes every card's quotes as before", async () => {
    const catalog = await loadCatalog()
    for (const card of catalog.cards) {
      const full = { evidence: checkedEvidence(catalog, card) }
      expect(quotesHash(card, 'offers')).toBe(
        referenceQuotesHash(card, 'offers'),
      )
      expect(quotesHash(full, 'full')).toBe(referenceQuotesHash(full, 'full'))
    }
  })

  const stored = new URL('../checks/sources.json', import.meta.url)
  it.skipIf(!existsSync(stored))(
    'keeps passing the hashes in checks/sources.json',
    async ({ skip }) => {
      const status = SourceStatusSchema.parse(
        JSON.parse(readFileSync(stored, 'utf8')),
      )
      const catalog = await loadCatalog()
      let matched = 0
      for (const card of catalog.cards) {
        const quotes = {
          offers: card,
          full: { evidence: checkedEvidence(catalog, card) },
        }
        for (const mode of ['offers', 'full'] as const) {
          const pass = status.cards[card.id]?.[mode]
          if (!pass) continue
          const before = pass.hash === referenceQuotesHash(quotes[mode], mode)
          expect(pass.hash === quotesHash(quotes[mode], mode)).toBe(before)
          if (before) matched++
        }
      }
      skip(matched === 0, 'no hash in checks/sources.json is current')
    },
  )
})
