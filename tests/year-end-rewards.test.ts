import { describe, expect, test } from 'vitest'
import { pageContext } from '../scripts/pages/context.ts'
import { yearEndLinks } from '../scripts/pages/year-end.ts'
import { loadCatalog } from '../src/data/load.ts'

const catalog = await loadCatalog()

describe('spend bonus rewards read as a phrase after "for"', () => {
  test('a free night a spend bonus pays is "a Free Night …", with its article', () => {
    for (const card of catalog.cards)
      for (const m of card.milestones)
        for (const reward of m.rewards ?? [])
          if (/free night/i.test(reward) && !reward.includes(':'))
            expect(reward, `${card.id}/${m.id}`).toMatch(/^(a|an|one) /)
  })

  test("Marriott Bonvoy Business's year-end link names its Free Night Award with an article", () => {
    const links = yearEndLinks(
      pageContext(catalog, { today: '2026-12-08', dataVersion: 'test' }),
    )
    expect(links.get('amex-marriott-bonvoy-business')?.html).toContain(
      'spend $60,000 by Dec 31, 2026 for a Free Night Award (up to 35,000 points)',
    )
  })
})
