import { readFileSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import { DATA_DIR } from '../data/load.ts'
import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import {
  PAGE_QUOTES_ID,
  sourceUrls,
  withPerkEvidence,
  type OtherSource,
} from './check.ts'
import { sourceExclusions } from './exclusions.ts'
import { pageKey } from './text.ts'
import { handPages } from './ways.ts'

// Quotes for cited pages whose own file can't hold them: installed iPhone
// apps refuse a data release with a field they don't know in a file they
// download (currencies.yaml), and a card's quotes would date its check.
const PageQuotesSchema = z.array(
  z.strictObject({
    rule: z.string().min(1),
    url: z.url(),
    quote: z.string().min(1),
  }),
)
export const loadPageQuotes = (
  dir = DATA_DIR,
): z.infer<typeof PageQuotesSchema> =>
  PageQuotesSchema.parse(
    parse(readFileSync(path.join(dir, 'page-quotes.yaml'), 'utf8')),
  )

export function weeklySources(raw: Catalog): {
  catalog: Catalog
  others: OtherSource[]
} {
  const catalog = withPerkEvidence(raw)
  const others: OtherSource[] = []
  for (const [id, source] of [
    ['tax-payments', catalog.taxPayments],
    ['bill-prices', catalog.billPrices],
    ['brand-prices', catalog.perks?.brand_prices],
    ['account-terms', catalog.perks?.account_terms],
    ['costco-travel', catalog.costcoTravel],
  ] as const) {
    if (source) others.push({ id, ...source })
  }

  const fromQuotes = (id: string, evidence: Card['evidence']) => {
    if (evidence.length > 0)
      others.push({
        id,
        source_urls: [...new Set(evidence.map((e) => e.url))],
        evidence,
      })
  }
  const terms = catalog.purchaseTerms
  fromQuotes('purchase-terms', [
    ...(terms?.cash_like.terms ?? []).flatMap((t) =>
      t.evidence.map(({ kinds, ...e }) => ({
        ...e,
        rule: `${t.card}.${kinds.join('+')}`,
      })),
    ),
    ...(terms?.bonus_leaves_out ?? []).flatMap((t) =>
      t.evidence.map((e) => ({ ...e, rule: `${t.card}.welcome_offer` })),
    ),
    ...(terms?.credits_without_gift_cards ?? []).flatMap((t) =>
      t.evidence.map((e) => ({
        ...e,
        rule: `${t.card}.${t.credits.join('+')}`,
      })),
    ),
    ...(terms?.milestones_without_gift_cards ?? []).flatMap((t) =>
      t.evidence.map((e) => ({
        ...e,
        rule: `${t.card}.${t.milestones.join('+')}`,
      })),
    ),
    ...(terms?.unclear ?? []).flatMap((t) =>
      t.evidence.map((e) => ({
        ...e,
        rule: `${t.card}.${t.categories.join('+')}`,
      })),
    ),
  ])
  const territories = catalog.territories
  fromQuotes('territories', [
    ...(territories?.us_purchases ?? []).flatMap((t) =>
      t.evidence.map((e) => ({
        ...e,
        rule: `${t.issuer ?? t.cards?.join('+') ?? ''}.us-purchases`,
      })),
    ),
    ...(territories?.fee_only_in_foreign_currency ?? []).flatMap((t) =>
      t.evidence.map((e) => ({
        ...e,
        rule: `${t.cards.join('+')}.foreign-fee`,
      })),
    ),
  ])
  fromQuotes('country-currencies', catalog.countryCurrencies?.evidence ?? [])
  fromQuotes(
    'ports',
    (catalog.ports ?? []).flatMap((p) => [
      ...(p.evidence ?? []).map((e) => ({ ...e, rule: `paid_on.${p.id}` })),
      ...(p.note
        ? [{ rule: `note.${p.id}`, url: p.note.url, quote: p.note.quote }]
        : []),
    ]),
  )
  const lines = catalog.cruiseLines ?? []
  if (lines.length > 0)
    others.push({
      id: 'cruise-lines',
      source_urls: lines.flatMap((l) => l.source_urls),
      evidence: lines.flatMap((l) =>
        l.evidence.map((e) => ({ ...e, rule: `${l.line}.${e.rule}` })),
      ),
    })
  const local = catalog.perks?.local_currency
  const names = catalog.perks?.card_names
  fromQuotes('perks', [
    ...(local ? [{ ...local, rule: 'local-currency' }] : []),
    ...(catalog.perks?.side_currencies ?? []).flatMap((s) =>
      s.evidence.map((e) => ({ ...e, rule: `side-currency.${s.name}` })),
    ),
    ...[
      ...(names?.cards ?? []).map((c) => ({ of: c.id, former: c.former })),
      ...(names?.programs ?? []).map((p) => ({
        of: p.currency,
        former: p.former,
      })),
    ].flatMap(({ of, former = [] }) =>
      former.flatMap((f) =>
        'evidence' in f
          ? f.evidence.map((e) => ({ ...e, rule: `former.${of}` }))
          : [],
      ),
    ),
  ])
  fromQuotes(PAGE_QUOTES_ID, loadPageQuotes())
  // Never loaded, only listed: see ways.ts.
  others.push({
    id: 'hand-pages',
    source_urls: handPages.map((p) => p.url),
    evidence: [],
  })
  return { catalog, others }
}

export async function readSourceFiles(
  dir = DATA_DIR,
): Promise<Map<string, unknown>> {
  const files = (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile() && /\.(?:ya?ml|json)$/.test(entry.name))
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
    .sort()
  return new Map(
    await Promise.all(
      files.map(async (file) => {
        const text = await readFile(path.join(dir, file), 'utf8')
        const data: unknown = file.endsWith('.json')
          ? JSON.parse(text)
          : parse(text)
        return [file, data] as const
      }),
    ),
  )
}

// Every web address written anywhere in a data file, whatever its key.
export function citedPages(
  files: ReadonlyMap<string, unknown>,
): Map<string, Set<string>> {
  const pages = new Map<string, Set<string>>()
  const visit = (value: unknown, file: string): void => {
    if (typeof value === 'string') {
      for (const url of value.match(/https?:\/\/[^\s"'<>)]+/g) ?? []) {
        const key = pageKey(url.replace(/[.,;:]+$/, ''))
        pages.set(key, (pages.get(key) ?? new Set()).add(file))
      }
    } else if (value !== null && typeof value === 'object') {
      for (const item of Object.values(value)) visit(item, file)
    }
  }
  for (const [file, data] of files) visit(data, file)
  return pages
}

type Reference = {
  field: string
  owner: string
  url: string | undefined
  quote?: string
  in_popup?: boolean
  in_collapsed?: boolean
}

// Parts of perks.yaml with their own `source_urls`, and the source each is.
const OWN_SOURCE: Record<string, string> = {
  brand_prices: 'brand-prices',
  account_terms: 'account-terms',
}

function references(file: string, data: unknown): Reference[] {
  const result: Reference[] = []
  function visit(value: unknown, fields: string[], owner: string): void {
    if (Array.isArray(value)) {
      value.forEach((item, index) => {
        visit(item, [...fields, String(index)], owner)
      })
      return
    }
    if (value === null || typeof value !== 'object') return
    const record = value as Record<string, unknown>
    // An ended offer's quotes are as last read; no page need still say them.
    if (
      file === 'perks.yaml' &&
      fields[0] === 'offer_days' &&
      record.ended === true
    )
      return
    // purchase-terms.yaml is a source of its own, not its cards'.
    const card =
      typeof record.card === 'string' && file !== 'purchase-terms.yaml'
        ? record.card
        : owner
    for (const [key, item] of Object.entries(record)) {
      const next = [...fields, key]
      if (['source_urls', 'source_url', 'sources', 'source'].includes(key)) {
        const entries = Array.isArray(item) ? item : [item]
        entries.forEach((entry, index) =>
          result.push({
            field: (Array.isArray(item) ? [...next, String(index)] : next).join(
              '.',
            ),
            owner: card,
            url: typeof entry === 'string' ? entry : undefined,
          }),
        )
      } else if (key === 'quote') {
        result.push({
          field: next.join('.'),
          owner: card,
          url:
            typeof record.url === 'string' && typeof item === 'string'
              ? record.url
              : undefined,
          ...(typeof item === 'string' ? { quote: item } : {}),
          in_popup: record.in_popup === true,
          in_collapsed: record.in_collapsed === true,
        })
      } else {
        const before = result.length
        visit(
          item,
          next,
          file === 'perks.yaml' && fields.length === 0 && OWN_SOURCE[key]
            ? OWN_SOURCE[key]
            : card,
        )
        if (
          /^(?:.*_)?(?:quotes?|evidence)$/.test(key) &&
          result.length === before &&
          !(Array.isArray(item) && item.length === 0)
        )
          result.push({ field: next.join('.'), owner: card, url: undefined })
      }
    }
  }
  visit(
    data,
    [],
    file.startsWith('cards/')
      ? path.basename(file, '.yaml')
      : file.replace(/\.ya?ml$/, ''),
  )
  return result
}

function quoteKey(
  owner: string,
  url: string,
  quote: string,
  popup: boolean,
  collapsed: boolean,
): string {
  return JSON.stringify([owner, pageKey(url), quote, popup, collapsed])
}

export function uncoveredSources(
  files: ReadonlyMap<string, unknown>,
  catalog: Pick<Catalog, 'cards'>,
  others: OtherSource[],
): string[] {
  const pages = sourceUrls(catalog, undefined, others)
  const counts = new Map<string, number>()
  const offers = new Set<string>()
  for (const owner of [...catalog.cards, ...others]) {
    for (const q of owner.evidence) {
      if (!pages.get(pageKey(q.url))?.includes(owner.id)) continue
      const key = quoteKey(
        owner.id,
        q.url,
        q.quote,
        q.in_popup === true,
        q.in_collapsed === true,
      )
      counts.set(key, (counts.get(key) ?? 0) + 1)
      if (q.rule === 'welcome_offer')
        offers.add(quoteKey(owner.id, q.url, q.quote, false, false))
    }
  }

  const errors: string[] = []
  for (const [file, data] of files) {
    const refs = references(file, data)
    const exclusions = sourceExclusions.filter((e) => e.file === file)
    if (refs.length === 0 && !exclusions.some((e) => e.field === undefined))
      errors.push(`${file}: no sources or explicit reason`)
    for (const { field, owner, url, quote, in_popup, in_collapsed } of refs) {
      if (url !== undefined) {
        if (quote !== undefined) {
          const key = quoteKey(
            owner,
            url,
            quote,
            in_popup === true,
            in_collapsed === true,
          )
          if (
            file === 'perks.yaml' &&
            /^offer_days\.\d+\.evidence\.\d+\.quote$/.test(field)
          ) {
            if (offers.has(key)) continue
          } else {
            const remaining = counts.get(key) ?? 0
            if (remaining > 0) {
              counts.set(key, remaining - 1)
              continue
            }
          }
        } else if (
          pages.get(pageKey(url))?.includes(owner) ||
          exclusions.some((e) => e.field?.test(field))
        ) {
          continue
        }
      } else if (exclusions.some((e) => e.field?.test(field))) {
        continue
      }
      errors.push(`${file}:${field} is not checked`)
    }
  }
  return errors
}

export function sourceDependencies(
  files: ReadonlyMap<string, unknown>,
): ReadonlyMap<string, ReadonlySet<string>> {
  const dependencies = new Map<string, Set<string>>()
  for (const [file, data] of files) {
    for (const { url } of references(file, data)) {
      if (url === undefined) continue
      const key = pageKey(url)
      const dependents = dependencies.get(key) ?? new Set()
      dependents.add(`data/${file}`)
      dependencies.set(key, dependents)
    }
  }
  return dependencies
}
