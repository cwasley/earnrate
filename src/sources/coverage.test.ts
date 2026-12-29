import { describe, expect, it } from 'vitest'
import { loadCatalog } from '../data/load.ts'
import { sourceUrls, type OtherSource } from './check.ts'
import { readSourceFiles, uncoveredSources, weeklySources } from './coverage.ts'

const page = 'https://example.com/terms'
const quote = 'Pay on the ship'
const other: OtherSource = {
  id: 'ports',
  source_urls: [page],
  evidence: [{ rule: 'paid_on.example', url: page, quote }],
}
const catalog = { cards: [] }

describe('weekly source coverage', () => {
  it('accounts for the sources in every catalog data file', async () => {
    const { catalog, others } = weeklySources(await loadCatalog())
    const pages = sourceUrls(catalog, undefined, others)
    for (const line of catalog.cruiseLines ?? [])
      for (const url of line.source_urls)
        expect(pages.get(url)).toContain('cruise-lines')
    expect(uncoveredSources(await readSourceFiles(), catalog, others)).toEqual(
      [],
    )
    expect(
      sourceUrls(catalog, undefined, others).get(
        'https://www.visa.com/en-us/personal/travel/dynamic-currency-conversion',
      ),
    ).toContain('perks')
  })

  it('requires a new data file to have a coverage decision', () => {
    expect(
      uncoveredSources(new Map([['new.json', { entries: [] }]]), catalog, []),
    ).toEqual(['new.json: no sources or explicit reason'])
  })

  it('checks quote occurrences and file ownership even when the page is already queued', () => {
    const files = new Map<string, unknown>([
      [
        'ports.yaml',
        [{ evidence: [{ url: page, quote }], added: { url: page, quote } }],
      ],
      ['nested/new.yaml', { source_urls: [page] }],
    ])
    expect(uncoveredSources(files, catalog, [other])).toEqual([
      'ports.yaml:0.added.quote is not checked',
      'nested/new.yaml:source_urls.0 is not checked',
    ])
  })

  it("leaves out an ended welcome offer's quotes", () => {
    const entry = { card: 'example', evidence: [{ url: page, quote }] }
    const files = new Map<string, unknown>([
      ['perks.yaml', { offer_days: [entry, { ...entry, ended: true }] }],
    ])
    expect(uncoveredSources(files, catalog, [])).toEqual([
      'perks.yaml:offer_days.0.evidence.0.quote is not checked',
    ])
  })

  it('does not let existing URL or sourceless exclusions hide new quotes', () => {
    const iso =
      'https://www.six-group.com/dam/download/financial-information/data-center/iso-currrency/lists/list-one.xml'
    const files = new Map<string, unknown>([
      [
        'country-currencies.yaml',
        { source_urls: [iso], evidence: [{ url: iso, quote }] },
      ],
      ['memberships.yaml', [{ evidence: [{ url: page, quote }] }]],
    ])
    expect(uncoveredSources(files, catalog, [other])).toEqual([
      'country-currencies.yaml:evidence.0.quote is not checked',
      'memberships.yaml:0.evidence.0.quote is not checked',
    ])
  })
})
