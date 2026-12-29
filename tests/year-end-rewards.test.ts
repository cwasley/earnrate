import { describe, expect, test } from 'vitest'
import { pageContext } from '../scripts/pages/context.ts'
import { yearEnd, yearEndLinks } from '../scripts/pages/year-end.ts'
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

describe('a rate that goes on at named companies', () => {
  test.each(['2027-01-05', '2027-02-17'])(
    'neither ends nor starts on the 2027 page, on %s',
    (today) => {
      const one = yearEnd(
        pageContext(catalog, { today, dataVersion: 'test' }),
        2027,
      )
      for (const id of ['amex-business-gold', 'amex-business-platinum']) {
        const items = one.ending.find((e) => e.card.id === id)?.items
        expect(items?.rules ?? [], id).toEqual([])
        expect(items?.starting ?? [], id).toEqual([])
        const caps = one.caps.find((c) => c.card.id === id)?.items ?? []
        const kinds = caps.flatMap((c) =>
          c.rules.flatMap((r) => r.match.categories ?? []),
        )
        expect(kinds.length, id).toBeGreaterThan(0)
        expect(new Set(kinds).size, id).toBe(kinds.length)
      }
    },
  )
})
