import path from 'node:path'
import { readFile } from 'node:fs/promises'
import { describe, expect, test } from 'vitest'
import { changeProblems, matches } from '../src/data/change-integrity.ts'
import { changeSummaryProblems } from '../src/data/integrity.ts'
import { loadCatalog, loadChanges } from '../src/data/load.ts'
import {
  changeHeadline,
  fieldValue,
  freshness,
  issuerChanges,
} from '../src/engine/changes.ts'
import { cardChecked } from '../src/engine/checked.ts'
import { offerCheckedOn } from '../src/engine/offers.ts'
import {
  ChangeSchema,
  ChangesFileSchema,
  type Release,
} from '../src/schema/changes.ts'
import {
  checkedEvidence,
  quotesHash,
  type SourceStatus,
} from '../src/schema/checks.ts'
import { companyParts } from '../scripts/pages/changes.ts'
import { ROOT } from './helpers.ts'

const read = (file: string) => readFile(path.join(ROOT, 'data', file), 'utf8')
const [catalog, releases] = await Promise.all([loadCatalog(), loadChanges()])

test('the change record matches the data, the changelog and data/VERSION', async () => {
  const [changelog, version] = await Promise.all([
    read('CHANGELOG.md'),
    read('VERSION'),
  ])
  expect(changeProblems(releases, catalog, changelog, version.trim())).toEqual(
    [],
  )
})

const summaries = releases.flatMap((r) =>
  r.changes.flatMap((c) => (c.summary === undefined ? [] : [c.summary])),
)

test('no change summary writes a date as YYYY-MM-DD', () => {
  expect(summaries.filter((s) => /\b\d{4}-\d{2}-\d{2}\b/.test(s))).toEqual([])
})

test('change summaries say bank and category code, not issuer or MCC', () => {
  expect(summaries.filter((s) => /\bissuers?\b|\bMCCs?\b/i.test(s))).toEqual([])
})

test('no change summary names a file, a path or a field', () => {
  expect(changeSummaryProblems(releases)).toEqual([])
  const said = (summary: string) =>
    changeSummaryProblems([
      {
        version: '2026.12.12',
        date: '2026-12-12',
        changes: [{ cause: 'wording', cards: ['amex-gold'], summary }],
      },
    ])
  for (const bad of [
    'data/perks.yaml now says so.',
    'Recorded in perks.yaml.',
    'See src/engine/text.ts.',
    'Marked `in_popup`.',
    'Marked in_collapsed after each was seen.',
    'Kept in changes.json.',
  ])
    expect(said(bad), bad).toHaveLength(1)
  for (const fine of [
    'earnrate now treats Uber Cash as one balance.',
    'Read on irs.gov and business.bankofamerica.com.',
    'The U.S. Bank Travel Center, e.g. hotels.',
  ])
    expect(said(fine), fine).toEqual([])
})

test('store notes say bank and category code, not issuer or MCC', () => {
  const { seed, overrides } = catalog.merchants
  const notes = [...seed, ...overrides].flatMap((m) =>
    [m.note, m.ambiguity?.note].filter((n) => n !== undefined),
  )
  expect(notes.filter((n) => /\bissuers?\b|\bMCCs?\b/i.test(n))).toEqual([])
})

describe('change schema', () => {
  const issuer = {
    cause: 'issuer',
    card: 'chase-prime-visa',
    field: 'welcome_offer',
    was: { dollars: 150, spend: 0, months: 1 },
    now: { dollars: 200, spend: 0, months: 1 },
    source:
      'https://creditcards.chase.com/cash-back-credit-cards/amazon-prime-rewards',
  }

  test('causes come from a fixed list', () => {
    expect(ChangeSchema.safeParse({ ...issuer, cause: 'oops' }).success).toBe(
      false,
    )
  })

  test('an issuer change needs a source, a field and both values', () => {
    expect(ChangeSchema.safeParse(issuer).success).toBe(true)
    for (const key of ['source', 'field', 'was', 'now']) {
      const { [key as keyof typeof issuer]: _, ...rest } = issuer
      expect(ChangeSchema.safeParse(rest).success).toBe(false)
    }
  })

  test("earnrate's own changes need a summary and no detected date", () => {
    const own = { cause: 'wording', cards: ['amex-gold'], summary: 'Notes.' }
    expect(ChangeSchema.safeParse(own).success).toBe(true)
    expect(ChangeSchema.safeParse({ ...own, summary: undefined }).success).toBe(
      false,
    )
    expect(
      ChangeSchema.safeParse({ ...own, detected: '2026-11-07' }).success,
    ).toBe(false)
  })

  test('a change names one kind of subject', () => {
    expect(
      ChangeSchema.safeParse({
        cause: 'addition',
        cards: ['amex-gold'],
        merchants: ['amazon'],
        summary: 'Both.',
      }).success,
    ).toBe(false)
  })

  test("a release's date is its version's", () => {
    const release = (version: string) =>
      ChangesFileSchema.safeParse([
        { version, date: '2026-11-07', changes: [issuer] },
      ]).success
    expect(release('2026.11.07.2')).toBe(true)
    expect(release('2026.11.06')).toBe(false)
  })
})

describe('change integrity', () => {
  const release = (changes: unknown[]): Release[] =>
    ChangesFileSchema.parse([
      { version: '2026.11.07', date: '2026-11-07', changes },
    ])

  test('flags unknown cards and fields, and values that drifted', () => {
    const problems = changeProblems(
      release([
        { cause: 'addition', card: 'no-such-card', summary: 'New.' },
        {
          cause: 'correction',
          card: 'amex-gold',
          field: 'rules.no-such-rule',
          summary: 'Fixed.',
        },
        {
          cause: 'correction',
          card: 'amex-gold',
          field: 'annual_fee',
          now: 1,
          summary: 'Fixed.',
        },
      ]),
      catalog,
      '## 2026.11.07\n',
      '2026.11.07',
    )
    expect(problems).toEqual([
      "2026.11.07 no-such-card: no cards 'no-such-card' in the data",
      '2026.11.07 amex-gold rules.no-such-rule: no such field',
      "2026.11.07 amex-gold annual_fee: 'now' doesn't match the data",
    ])
  })

  test('a removed field may be named by older changes', () => {
    const releases = ChangesFileSchema.parse([
      {
        version: '2026.11.07',
        date: '2026-11-07',
        changes: [
          {
            cause: 'correction',
            card: 'amex-gold',
            field: 'rules.gone',
            now: null,
            summary: 'Removed.',
          },
        ],
      },
      {
        version: '2026.11.06',
        date: '2026-11-06',
        changes: [
          {
            cause: 'addition',
            card: 'amex-gold',
            field: 'rules.gone',
            summary: 'Added.',
          },
        ],
      },
    ])
    expect(
      changeProblems(
        releases,
        catalog,
        '## 2026.11.07\n## 2026.11.06\n',
        '2026.11.07',
      ),
    ).toEqual([])
  })

  test('releases follow the changelog', () => {
    const releases = release([
      { cause: 'wording', card: 'amex-gold', summary: 'Notes.' },
    ])
    expect(
      changeProblems(releases, catalog, '## 2026.11.08\n', '2026.11.08'),
    ).toEqual([
      'data/changes.yaml releases must match data/CHANGELOG.md sections, newest first',
      'data/changes.yaml must start with 2026.11.08',
    ])
  })

  test("'was' must be what the previous change left", () => {
    const card = catalog.cards.find((c) => c.id === 'chase-prime-visa')
    const { note: _, ...offer } = card?.welcome_offer ?? {
      spend: 0,
      months: 1,
    }
    const step = (version: string, was: number, now: number) => ({
      version,
      date: version.replaceAll('.', '-'),
      changes: [
        {
          cause: 'issuer',
          card: 'chase-prime-visa',
          field: 'welcome_offer',
          was: { ...offer, dollars: was },
          now: { ...offer, dollars: now },
          source: 'https://creditcards.chase.com/',
        },
      ],
    })
    const releases = ChangesFileSchema.parse([
      step('2026.11.07', 175, offer.dollars ?? 0),
      step('2026.11.06', 150, 160),
    ])
    expect(
      changeProblems(
        releases,
        catalog,
        '## 2026.11.07\n## 2026.11.06\n',
        '2026.11.07',
      ),
    ).toEqual([
      "2026.11.07 chase-prime-visa welcome_offer: 'was' doesn't match the previous change's 'now'",
    ])
  })
})

test('values match by the keys the record gives', () => {
  expect(matches({ rate: 2 }, { rate: 2, note: 'x' })).toBe(true)
  expect(matches({ rate: 2 }, { rate: 3 })).toBe(false)
  expect(matches(null, undefined)).toBe(true)
  expect(matches([1, 2], [1, 2, 3])).toBe(false)
})

test('field paths find list items by id', () => {
  const card = { rules: [{ id: 'dining', rate: 3 }], annual_fee: 95 }
  expect(fieldValue(card, 'rules.dining.rate')).toBe(3)
  expect(fieldValue(card, 'annual_fee')).toBe(95)
  expect(fieldValue(card, 'rules.travel')).toBeUndefined()
})

describe('headlines', () => {
  test('an issuer change reads as one line from its values', () => {
    const prime = issuerChanges(releases).find(
      (d) =>
        d.change.cards?.[0] === 'chase-prime-visa' &&
        d.change.field === 'welcome_offer',
    )
    expect(prime && changeHeadline(catalog, prime.change)).toBe(
      "Prime Visa's welcome offer: $150 → $200 with no spending required",
    )
  })

  test('fees and rates', () => {
    const line = (field: string, was: unknown, now: unknown) =>
      changeHeadline(
        catalog,
        ChangeSchema.parse({
          cause: 'issuer',
          card: 'amex-gold',
          field,
          was,
          now,
          source: 'https://www.americanexpress.com/',
        }),
      )
    expect(line('annual_fee', 250, 325)).toBe(
      "Amex Gold's annual fee: $250 → $325",
    )
    expect(line('foreign_transaction_fee', 2.7, 0)).toBe(
      "Amex Gold's foreign transaction fee: 2.7% → none",
    )
    expect(line('welcome_offer.valid_to', '2026-12-01', '2026-12-13')).toBe(
      "Amex Gold's welcome offer end date: Dec 1, 2026 → Dec 13, 2026",
    )
    expect(() => line('todo', [], [])).toThrow()
  })

  test('every bank change on record has a headline that reads', () => {
    const changes = issuerChanges(releases)
    expect(changes.length).toBeGreaterThan(0)
    const bad = changes.flatMap(({ change }) => {
      const where = `${change.cards?.[0] ?? ''} ${change.field ?? ''}`
      try {
        const line = changeHeadline(catalog, change)
        return /\$0 → \$0|undefined|NaN|\[object/.test(line)
          ? [`${where}: ${line}`]
          : []
      } catch (e) {
        return [`${where}: ${String(e)}`]
      }
    })
    expect(bad).toEqual([])
  })

  test("a bank change to a part the headline can't describe is refused", () => {
    const line = (field: string, was: unknown, now: unknown) =>
      changeHeadline(
        catalog,
        ChangeSchema.parse({
          cause: 'issuer',
          card: 'capital-one-venture',
          field,
          was,
          now,
          source: 'https://www.capitalone.com/credit-cards/venture/',
        }),
      )
    expect(() =>
      line('welcome_offer.note', 'Limited-time offer.', 'Available now.'),
    ).toThrow('no headline for a bank change to welcome_offer.note')
    expect(() =>
      line(
        'rules.capital-one-travel-hotels-vacation-rentals-car-rentals.match',
        { merchants: ['capital-one-travel-hotels'] },
        {
          merchants: [
            'capital-one-travel-hotels',
            'capital-one-travel-activities',
          ],
        },
      ),
    ).toThrow('no headline for a bank change to rules.')
  })

  test('a new rule on purchases that earned the everyday rate says that rate', () => {
    const activities = issuerChanges(releases).find(
      (d) =>
        d.change.cards?.[0] === 'capital-one-venture' &&
        d.change.field === 'rules.capital-one-travel-activities',
    )
    expect(activities && changeHeadline(catalog, activities.change)).toBe(
      "Capital One Venture's rate on activities through Capital One Travel: 2x Capital One miles (its everyday rate) → 5x Capital One miles",
    )
  })

  test('a new rule beside one that already covered part of its purchases says none', () => {
    const added = (card: string, now: object) =>
      changeHeadline(
        catalog,
        ChangeSchema.parse({
          cause: 'issuer',
          card,
          field: 'rules.added',
          was: null,
          now: { id: 'added', ...now },
          source: 'https://example.com/',
        }),
      )
    expect(
      added('amex-gold', { rate: 2, match: { categories: ['travel'] } }),
    ).toMatch(/: none → 2x/)
    expect(
      added('citi-double-cash', {
        rate: 3,
        match: { categories: ['travel.hotels'] },
      }),
    ).toMatch(/: none → 3%/)
    expect(
      added('citi-double-cash', { rate: 3, match: { categories: ['dining'] } }),
    ).toMatch(/: 2% cash back \(its everyday rate\) → 3%/)
  })

  test('a new rule that starts later says when, and that it needs activating', () => {
    const grocery = issuerChanges(releases).find(
      (d) =>
        d.change.cards?.[0] === 'discover-it-cash-back' &&
        d.change.field === 'rules.q1-2027-grocery',
    )
    expect(grocery && changeHeadline(catalog, grocery.change)).toBe(
      "Discover it Cash Back's rate at grocery stores and bakeries: 1% cash back (its everyday rate) → 5% cash back, Jan 1 – Mar 31, 2027, once activated",
    )
  })
})

test('freshness facts come from the record and the cards', () => {
  const facts = freshness(catalog, releases)
  expect(facts.since).toBe('2026-10-24')
  expect(facts.latestVersion).toBe(releases[0]?.version)
  expect(facts.issuerChanges).toBe(issuerChanges(releases).length)
  expect(facts.checkedFrom).toBe(
    catalog.cards.map((c) => cardChecked(c, catalog).day).sort()[0],
  )
})

test('/companies dates every card from its last check, not a range of reviews', () => {
  const day = '2099-01-05'
  const checks: SourceStatus = {
    version: 1,
    cards: Object.fromEntries(
      catalog.cards.map((c) => [
        c.id,
        {
          full: {
            passed: day,
            hash: quotesHash({ evidence: checkedEvidence(catalog, c) }, 'full'),
            by: 'automatic' as const,
          },
        },
      ]),
    ),
  }
  const text = companyParts({ ...catalog, checks }, releases).freshness ?? ''
  expect(text).toContain(
    "Every card was checked on its bank's pages on January 5, 2099 or later.",
  )
  expect(text).not.toContain('full review')
})

test("each card's offer date is no older than its newest recorded offer change", () => {
  const stale: string[] = []
  for (const release of releases)
    for (const change of release.changes) {
      if (change.field !== 'welcome_offer') continue
      if (['wording', 'quote', 'review'].includes(change.cause)) continue
      const read = change.date ?? release.date
      for (const id of change.cards ?? []) {
        const card = catalog.cards.find((c) => c.id === id)
        if (card === undefined || offerCheckedOn(card) >= read) continue
        stale.push(
          `${id}: release ${release.version} changed its welcome_offer, but its offer is dated ${offerCheckedOn(card)}; set offer_checked: ${read}`,
        )
      }
    }
  expect(stale).toEqual([])
})
