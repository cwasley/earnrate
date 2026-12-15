import { describe, expect, test } from 'vitest'
import { abroadPage, ABROAD_PATH } from '../scripts/pages/abroad.ts'
import { pageContext } from '../scripts/pages/context.ts'
import { TITLE_MAX, DESCRIPTION_MAX } from '../scripts/pages/site.ts'
import { loadCatalog } from '../src/data/load.ts'
import { brandOnlyAt } from '../src/engine/valuation.ts'

const TODAY = '2026-12-03'
const catalog = await loadCatalog()
const page = abroadPage(
  pageContext(catalog, { today: TODAY, dataVersion: 'test' }),
  TODAY,
)
const fee = (id: string) =>
  catalog.cards.find((c) => c.id === id)?.foreign_transaction_fee
const section = (from: string, to: string) => {
  const start = page.html.indexOf(from)
  return page.html.slice(start, page.html.indexOf(to, start + from.length))
}
const rowsIn = (html: string) =>
  [
    ...html.matchAll(
      /<li><span class="rank">\d+<\/span>[\s\S]*?href="\/cards\/([^"]+)"[\s\S]*?<span class="rate">([^<]+)<\/span>/g,
    ),
  ].map((m) => ({ id: m[1] ?? '', rate: Number.parseFloat(m[2] ?? '') }))

describe('/abroad', () => {
  test('ranks only cards with no foreign transaction fee, best first', () => {
    const rows = rowsIn(section('<ol class="cards">', '<h2>'))
    expect(rows.length).toBeGreaterThan(40)
    expect(rows.every((r) => fee(r.id) === 0)).toBe(true)
    expect(rows.map((r) => r.id)).not.toContain('citi-double-cash')
    const rates = rows.map((r) => r.rate)
    expect(rates).toEqual([...rates].sort((a, b) => b - a))
  })

  test("a bonus its issuer pays only in the U.S. doesn't count abroad, and is listed", () => {
    const gold = section('href="/cards/amex-gold"', '</li></ul>')
    expect(gold).not.toContain('Groceries')
    const home = section('Bonuses that stay in the U.S.', '</ul>')
    expect(home).toContain('href="/cards/amex-gold"')
    expect(home).toContain('4x on supermarkets')
    expect(home).not.toContain('href="/cards/citi-double-cash"')
  })

  test('every personal card that charges a fee is in the fee table', () => {
    const table = section(
      'Cards that charge a foreign transaction fee',
      '</table>',
    )
    const charging = catalog.cards.filter(
      (c) =>
        !c.business &&
        c.applications_closed === undefined &&
        c.foreign_transaction_fee !== 0 &&
        c.foreign_transaction_fee !== null &&
        // Rewards spendable only at one brand never rank abroad: the page
        // lists those cards as not counted.
        brandOnlyAt(catalog, c.currency) === null,
    )
    expect(charging.length).toBeGreaterThan(5)
    for (const c of charging) expect(table).toContain(`/cards/${c.id}"`)
  })

  test('fits the title and description limits and is indexed', () => {
    const title = /<title>([^<]+)<\/title>/.exec(page.html)?.[1] ?? ''
    const description =
      /<meta name="description" content="([^"]+)"/.exec(page.html)?.[1] ?? ''
    expect(title.length).toBeLessThanOrEqual(TITLE_MAX)
    expect(description.length).toBeLessThanOrEqual(DESCRIPTION_MAX)
    expect(page.path).toBe(ABROAD_PATH)
    expect(page.noindex).toBeUndefined()
    expect(page.html).not.toContain('noindex')
  })
})
