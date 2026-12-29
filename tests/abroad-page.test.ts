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
  () => TODAY,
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
  test('dates the geographic bonus names shown on the page', () => {
    const dated = abroadPage(
      pageContext(catalog, { today: TODAY, dataVersion: 'test' }),
      (ids) => {
        expect(ids).toContain('grocery.supermarket')
        expect(ids).toContain('uber')
        expect(ids).toContain('streaming')
        expect(ids).not.toContain('hilton')
        return '2026-12-01'
      },
    )
    expect(dated.lastmod).toBe('2026-12-01')
  })

  test('names a U.S.-only rate once while it narrows to named companies', () => {
    const line =
      /<li><a href="\/cards\/amex-business-platinum">[^<]*<\/a>: [^<]*shipping[^<]*<\/li>/
    expect(line.exec(page.html)?.[0].match(/shipping/g)).toHaveLength(1)
  })

  test('shows the currency choice and cruise rankings', () => {
    expect(page.html).toContain('choose the local currency.')
    expect(section('<dt>Cruises</dt>', '</dd>').match(/href="/g)).toHaveLength(
      3,
    )
  })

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

  const personal = catalog.cards.filter(
    (c) => !c.business && !c.applications_closed && !c.only_at,
  )
  const charging = personal.filter((c) => (c.foreign_transaction_fee ?? 0) > 0)
  const rankings = section('<ol class="cards">', 'Bonuses that stay')
  const table = section(
    'Cards that charge a foreign transaction fee',
    '</table>',
  )
  const rows = [
    ...table.matchAll(
      /<tr><th scope="row"><a href="\/cards\/([^"]+)">([^<]+)<\/a><\/th><td>([^<]+)<\/td><td>(.*?)<\/td><\/tr>/g,
    ),
  ].map(([, id, name, fee, net]) => ({ id, name, fee, net }))

  test('lists every fee-charging personal card once, highest fee first', () => {
    expect(charging.length).toBeGreaterThan(5)
    expect(rows.map((r) => r.id).sort()).toEqual(
      charging.map((c) => c.id).sort(),
    )
    expect(rows.map((r) => r.fee)).toEqual(
      charging
        .map((c) => c.foreign_transaction_fee ?? 0)
        .sort((a, b) => b - a)
        .map((n) => `${String(n)}%`),
    )
    expect(page.html).toContain(
      `Charge a fee</span><span class="tile-num">${String(charging.length)}<small> cards`,
    )
    expect(table).toContain(
      `Fees and rewards for all ${String(charging.length)} cards`,
    )
  })

  test('orders equal fees by net, then gives Gap’s redemption limit in place of a net', () => {
    expect(rows.find((r) => r.id === 'citi-double-cash')).toEqual({
      id: 'citi-double-cash',
      name: 'Citi Double Cash',
      fee: '3%',
      net: '<span data-cost>Costs 1%</span>',
    })
    const gap = 'barclays-gap-encore-mastercard'
    expect(rows.find((r) => r.id === gap)).toEqual({
      id: gap,
      name: 'Gap Encore Mastercard',
      fee: '3%',
      net: 'Rewards<br>usable only<br>at Gap brands',
    })
    const order = rows.map((r) => r.id)
    expect(order.indexOf('citi-double-cash')).toBeLessThan(
      order.indexOf('chase-freedom-unlimited'),
    )
    expect(order.indexOf(gap)).toBe(rows.findLastIndex((r) => r.fee === '3%'))
    expect(order.indexOf(gap)).toBeLessThan(
      order.indexOf('amex-blue-cash-everyday'),
    )
    expect(rankings).not.toContain(`href="/cards/${gap}"`)
  })

  test('counts fee-free cards with restricted rewards without ranking them', () => {
    const free = personal.filter((c) => c.foreign_transaction_fee === 0)
    const restricted = free.filter((c) => brandOnlyAt(catalog, c.currency))
    const ranked = free.length - restricted.length
    expect(page.html).toContain(
      `No foreign fee</span><span class="tile-num">${String(free.length)}<small> cards`,
    )
    expect(page.html).toContain(`${String(ranked)} ranked`)
    expect(page.html).toContain(
      `${String(ranked)} U.S. credit cards with no foreign transaction fee, ranked`,
    )
    const note = section('How this is worked out', '</details>')
    expect(note).toContain(
      'The count of cards with no foreign fee includes Royal ONE Plus, Royal ONE, Carnival Rewards Mastercard, REI Co-op Mastercard, Nordstrom Visa and TJX Rewards Platinum Mastercard.',
    )
    expect(note).toContain(
      'The rankings leave out rewards you can spend only at one brand.',
    )
    for (const c of restricted)
      expect(rankings).not.toContain(`href="/cards/${c.id}"`)
  })

  test('distinguishes store cards from cards whose foreign fee is unknown', () => {
    const excluded = section('Store cards excluded', '</p>')
    expect(excluded).toContain('Gap Encore Credit Card')
    expect(excluded).not.toContain('Gap Encore Mastercard')
    expect(excluded).not.toContain("Kohl's Rewards Visa")
    expect(page.html).toContain(
      "Foreign fee not on file for Kohl's Rewards Visa.",
    )
    expect(table).not.toContain("Kohl's Rewards Visa")
    expect(table).not.toContain('Gap Encore Credit Card')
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
