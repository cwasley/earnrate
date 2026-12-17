import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import {
  cardFeeCheck,
  cardPage,
  feeCheckView,
  useCatalog,
  type FeeCheckScreen,
} from '../../ios/engine/entry.ts'
import type { FeeCheckBasis } from '../../src/engine/fee-check.ts'
import { TYPICAL_MONTHLY_SPEND } from '../../src/engine/simulate.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import type { Wallet } from '../../src/schema/wallet.ts'

// The web goldens' fixed catalog, wallet and date, read and never written.
const reference = JSON.parse(
  readFileSync(new URL('./fee-presentation.json', import.meta.url), 'utf8'),
) as { catalog: Catalog; wallet: Wallet; date: string }

type Scenario = {
  cards: unknown[]
  memberships?: string[]
  date?: string
  // My spending as the app saves it: only rows that differ from typical.
  spending?: Record<string, number>
  // Every other row of My spending set to $0.
  only?: Record<string, number>
  // The product with a Costco membership required, as the web goldens do.
  membership?: boolean
}
const file = new URL('./ios-fee-presentation.json', import.meta.url)
const fixture = JSON.parse(readFileSync(file, 'utf8')) as {
  products: string[]
  cases: Record<string, Record<string, Scenario>>
  results: Record<string, unknown>
}
const { catalog, date } = reference

const line = (...values: (string | number | boolean | null | undefined)[]) =>
  values.map((x) => (x === undefined ? 'null' : String(x))).join(' · ')

const options = (o: { options: { id: string; name: string }[] } | null) =>
  o?.options.map((x) => line(x.id, x.name))

// The fields `FeeCheckScreen` in Models.swift decodes, in its order, with
// each list item on one line.
function screen(v: FeeCheckScreen) {
  return {
    headline: v.headline,
    result: v.result,
    resultNote: v.resultNote,
    kind: v.kind,
    zero: v.zero,
    parts: v.parts.map((p) => line(p.kind, p.label, p.value)),
    covered: v.covered,
    fee: v.fee,
    potential: v.potential,
    against: v.against && { ...v.against, options: options(v.against) },
    tap: v.tap && { ...v.tap, options: options(v.tap) },
    rows: {
      title: v.rows.title,
      items: v.rows.items.map((r) =>
        line(r.label, r.detail, r.value, r.zero ? 'zero' : 'not zero'),
      ),
    },
    notCounted: v.notCounted,
    breakEven: v.breakEven,
    ifMarkedLine: v.ifMarkedLine,
    credits: v.credits && line(v.credits.title, v.credits.summary),
    counted: v.counted,
    legend: v.legend.map((x) => line(x.kind, x.label, x.value)),
    earns: line(v.earns.label, v.earns.value),
    feeLegend: line(v.feeLegend.label, v.feeLegend.value),
    spoken: v.spoken,
    more: v.more,
    fewer: v.fewer,
    marks: v.marks && {
      title: v.marks.title,
      summary: v.marks.summary,
      enroll: v.marks.enroll,
      tiles: v.marks.tiles.map((t) =>
        line(t.id, t.name, t.worth, t.answer, t.state, t.note),
      ),
    },
  }
}

// What a tap changes from the section as it opened, keyed by path
// ("tap.selected", "counted.2"); a list that changes length is given whole.
function changed(opened: unknown, next: unknown, path = '') {
  const out: Record<string, unknown> = {}
  const walk = (a: unknown, b: unknown, at: string) => {
    if (JSON.stringify(a) === JSON.stringify(b)) return
    const lists = Array.isArray(a) && Array.isArray(b)
    const objects =
      !Array.isArray(a) &&
      !Array.isArray(b) &&
      typeof a === 'object' &&
      typeof b === 'object' &&
      a !== null &&
      b !== null
    if ((lists && a.length === b.length) || objects) {
      for (const key of Object.keys(b))
        walk(
          (a as Record<string, unknown>)[key],
          (b as Record<string, unknown>)[key],
          at === '' ? key : `${at}.${key}`,
        )
      return
    }
    out[at] = b
  }
  walk(opened, next, path)
  return out
}

function inputs(id: string): [string, Scenario][] {
  const others = reference.wallet.cards.filter((h) => h.id !== id)
  const { memberships } = reference.wallet
  return [
    ['no wallet', { cards: [] }],
    ['alone', { cards: [{ id }], memberships }],
    ['unheld', { cards: others, memberships }],
    ['held', { cards: [...others, { id }], memberships }],
    ...Object.entries(fixture.cases[id] ?? {}),
  ]
}

function spendingOf(s: Scenario): Record<string, number> | undefined {
  if (s.only === undefined) return s.spending
  const only = s.only
  return Object.fromEntries(
    TYPICAL_MONTHLY_SPEND.map((t) => [t.what, only[t.what] ?? 0]),
  )
}

// Cases whose credits are tapped only all off and all on.
const NONE_OR_ALL = new Set(['alone', 'unheld'])

function run(id: string, s: Scenario, name: string) {
  const today = s.date ?? date
  const wallet =
    s.cards.length === 0 && s.memberships === undefined
      ? undefined
      : { version: 1, cards: s.cards, memberships: s.memberships ?? [] }
  const request = { id, wallet, today, spending: spendingOf(s) }
  const section = cardFeeCheck(request)
  const sections = {
    title: section.title,
    countedTitle: section.countedTitle,
    notCountedTitle: section.notCountedTitle,
  }
  if (section.basis === null || section.view === null)
    return { sections, basis: section.basis, opens: section.view }
  // The basis crosses to Swift and back as JSON before every tap.
  const basis = JSON.parse(JSON.stringify(section.basis)) as FeeCheckBasis
  const opens = screen(section.view)
  const tapped = (
    level?: string,
    against?: 'baseline' | 'cards',
    picked?: string[],
  ) =>
    screen(
      feeCheckView({
        basis,
        level: level as FeeCheckBasis['tap']['level'],
        against,
        picked,
      }),
    )
  expect(tapped(), `${id} reopened`).toEqual(opens)
  const taps: Record<string, Record<string, unknown>> = {}
  for (const level of basis.levels)
    for (const against of ['baseline', 'cards'] as const) {
      if (!level[against]) continue
      taps[`${against}/${level.id}`] = changed(opens, tapped(level.id, against))
    }
  const level = opens.tap?.selected ?? basis.tap.level
  const against = opens.against?.selected
  const picked =
    section.view.credits?.tiles.filter((t) => t.picked).map((t) => t.id) ?? []
  const picks: [string, string[]][] = NONE_OR_ALL.has(name)
    ? []
    : basis.credits.map((x) => [
        x.id,
        picked.includes(x.id)
          ? picked.filter((p) => p !== x.id)
          : [...picked, x.id],
      ])
  if (
    basis.credits.length > 1 ||
    (NONE_OR_ALL.has(name) && basis.credits.length === 1)
  )
    picks.push(['none', []], ['all', basis.credits.map((x) => x.id)])
  for (const [name, list] of picks)
    taps[`picked/${name}`] = changed(opens, tapped(level, against, list))
  return { sections, held: basis.held, opens, taps }
}

function scenario(id: string, s: Scenario, name: string) {
  if (!s.membership) return run(id, s, name)
  useCatalog({
    ...catalog,
    cards: catalog.cards.map((c) =>
      c.id === id ? { ...c, requires_membership: 'costco' } : c,
    ),
  })
  try {
    return run(id, s, name)
  } finally {
    useCatalog(catalog)
  }
}

// The first case with a section is written in full; the others say only
// how theirs opens differently from it.
function capture(id: string) {
  const out: Record<string, unknown> = {}
  let first: { name: string; opens: unknown } | null = null
  for (const [name, s] of inputs(id)) {
    const { sections, opens, ...rest } = scenario(id, s, name)
    if (opens === null || first !== null) {
      out[name] =
        opens === null || first === null
          ? { ...rest, opens }
          : {
              ...rest,
              opensChangedFrom: first.name,
              opens: changed(first.opens, opens),
            }
      continue
    }
    first = { name, opens }
    out[name] = { sections, ...rest, opens }
  }
  return out
}

useCatalog(catalog)

// Explicit only: EARNRATE_WRITE_IOS_FEE_GOLDEN=1 rewrites the results.
if (process.env.EARNRATE_WRITE_IOS_FEE_GOLDEN === '1')
  test('writes the iPhone fee goldens', async () => {
    const results = Object.fromEntries(
      fixture.products.map((id) => [id, capture(id)]),
    )
    const { format, resolveConfig } = await import('prettier')
    const path = fileURLToPath(file)
    const options = await resolveConfig(path)
    writeFileSync(
      file,
      await format(JSON.stringify({ ...fixture, results }), {
        ...options,
        filepath: path,
      }),
    )
  })
else {
  test('card page shows introductory and regular fees and held credit use', () => {
    useCatalog({
      ...catalog,
      cards: catalog.cards.map((card) => ({ ...card, evidence: [] })),
    })
    try {
      const cards =
        fixture.cases['amex-gold']?.['shared Uber Cash, partial use']?.cards
      const page = (id: string) =>
        cardPage({
          id,
          wallet: { version: 1, cards },
          today: date,
          feeWorth: false,
        })
      expect(page('credit-one-amex-rebuilding').fee).toBe(
        '$99 a year ($75 the first year)',
      )
      expect(page('amex-blue-cash-preferred').fee).toBe(
        '$95 a year (waived the first year)',
      )
      expect(page('amex-gold').creditUse?.summary).toBe('1 of 4 · $120/yr')
    } finally {
      useCatalog(catalog)
    }
  })
  test('the fixture lists results for every product and nothing else', () => {
    expect(Object.keys(fixture.results)).toEqual(fixture.products)
    for (const id of Object.keys(fixture.cases))
      expect(fixture.products).toContain(id)
  })
  for (const id of fixture.products)
    test(id, () => {
      expect(capture(id)).toEqual(fixture.results[id])
    })
}
