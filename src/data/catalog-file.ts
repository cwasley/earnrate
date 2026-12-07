// The card data as one file the iPhone app downloads from earnrate.dev, so
// a data release reaches the app without an app update. The app checks the
// tiny version file (briefly cached, so an unchanged check is a 304), and
// downloads the release's own file, named by its version and cached for
// good, only when it's newer than the data it has. It holds the data files as written, not the parsed catalog: the
// app checks them with its own schemas and derives the rest itself, so a
// release its engine can't read is refused and the app keeps what it has.
// Node-free: the app's engine runs this.
import { z } from 'zod'
import { holderReleases, offerEndDateChange } from '../engine/changes.ts'
import { cardChecked } from '../engine/checked.ts'
import { offerRecords } from '../engine/offer-history.ts'
import { CardSchema } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import { CategoriesFileSchema } from '../schema/category.ts'
import {
  ChangesFileSchema,
  DATA_VERSION,
  type Change,
  type Release,
} from '../schema/changes.ts'

export { compareDataVersions } from '../schema/changes.ts'
import { CurrenciesFileSchema } from '../schema/currency.ts'
import { IssuersFileSchema } from '../schema/issuer.ts'
import { MembershipsFileSchema } from '../schema/membership.ts'
import { MerchantsFileSchema } from '../schema/merchant.ts'
import { catalogProblems } from './integrity.ts'

// Goes up only when an app that reads the current format would misread a
// new file, not when the data changes; the app refuses a format it
// doesn't know.
export const CATALOG_FILE_FORMAT = 1

export const CATALOG_VERSION_FILE = 'app/catalog-version.json'
export const catalogFilePath = (version: string) =>
  `app/catalog/${version}.json`

// Each data file's contents, as read from its YAML.
export type CatalogSource = {
  categories: unknown
  currencies: unknown
  issuers: unknown
  memberships: unknown
  cards: unknown[]
  merchants: { seed: unknown; overrides: unknown }
  changes: unknown
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null

// changes.yaml as written, less the changes installed apps' engines would
// word wrongly for cardholders (offerEndDateChange); the current engine
// leaves them out of everything the app shows anyway.
export function appChanges(changes: unknown): unknown {
  if (!Array.isArray(changes)) return changes
  return changes.flatMap((release: unknown) => {
    if (!isObject(release) || !Array.isArray(release.changes)) return [release]
    const kept = release.changes.filter(
      (c: unknown) => !isObject(c) || !offerEndDateChange(c as Change),
    )
    return kept.length === 0 ? [] : [{ ...release, changes: kept }]
  })
}

export type CatalogVersion = { format: number; version: string }
// catalog-version.json: the version, and the day each card last passed the
// source check (`checks`, by card id), which iPhone 1.4 (build 49 on) shows
// as its checked date. Installed apps decode the file with Codable, which
// ignores keys it doesn't know (tests/ios-version-file.test.ts).
export type VersionFile = CatalogVersion & {
  checks?: Record<string, string> | undefined
}
export type CatalogFile = CatalogVersion & { data: CatalogSource }

export function parsePart<S extends z.ZodType>(
  label: string,
  raw: unknown,
  schema: S,
): z.output<S> {
  const result = schema.safeParse(raw)
  if (!result.success) {
    throw new Error(`${label}\n${z.prettifyError(result.error)}`)
  }
  return result.data
}

// The catalog from its parsed files: the change record is kept only as the
// to-do list and the offer histories use it.
export function catalogOf(
  parts: Omit<Catalog, 'changes' | 'offerRecords'> & {
    releases: Release[]
  },
): Catalog {
  const { releases, ...rest } = parts
  return {
    ...rest,
    changes: holderReleases(releases),
    offerRecords: offerRecords(releases),
  }
}

const VersionSchema = z.strictObject({
  format: z.number().int().positive(),
  version: z.string().regex(DATA_VERSION),
})

export const parseCatalogVersion = (raw: unknown): VersionFile =>
  parsePart(
    'catalog version',
    raw,
    VersionSchema.extend({
      checks: z.record(z.string(), z.iso.date()).optional(),
    }),
  )

// Only passes on the quotes each card has now and later than its review,
// since the app can't check the hash; only full checks, since the app shows
// one date per card.
export function appChecks(catalog: Catalog): Record<string, string> {
  const out: Record<string, string> = {}
  for (const card of catalog.cards) {
    const c = cardChecked(card, catalog.checks)
    if (c.by !== 'review') out[card.id] = c.day
  }
  return out
}

export function versionFile(
  version: CatalogVersion,
  catalog: Catalog,
): VersionFile {
  const checks = appChecks(catalog)
  return {
    format: version.format,
    version: version.version,
    ...(Object.keys(checks).length > 0 ? { checks } : {}),
  }
}

// A downloaded catalog file, checked as the data files themselves are
// checked (schemas, then the integrity rules). Throws on anything this
// engine can't read.
export function parseCatalogFile(raw: unknown): {
  version: string
  catalog: Catalog
} {
  const file = parsePart(
    'catalog file',
    raw,
    VersionSchema.extend({
      data: z.strictObject({
        categories: z.unknown(),
        currencies: z.unknown(),
        issuers: z.unknown(),
        memberships: z.unknown(),
        cards: z.array(z.unknown()),
        merchants: z.strictObject({
          seed: z.unknown(),
          overrides: z.unknown(),
        }),
        changes: z.unknown(),
      }),
    }),
  )
  if (file.format !== CATALOG_FILE_FORMAT) {
    throw new Error(`Unknown catalog format ${String(file.format)}.`)
  }
  const { data } = file
  const catalog = catalogOf({
    categories: parsePart('categories', data.categories, CategoriesFileSchema),
    currencies: parsePart('currencies', data.currencies, CurrenciesFileSchema),
    issuers: parsePart('issuers', data.issuers, IssuersFileSchema),
    memberships: parsePart(
      'memberships',
      data.memberships,
      MembershipsFileSchema,
    ),
    cards: data.cards.map((card, i) =>
      parsePart(`cards[${String(i)}]`, card, CardSchema),
    ),
    merchants: {
      seed: parsePart(
        'merchants seed',
        data.merchants.seed,
        MerchantsFileSchema,
      ),
      overrides: parsePart(
        'merchants overrides',
        data.merchants.overrides,
        MerchantsFileSchema,
      ),
    },
    releases: parsePart('changes', data.changes, ChangesFileSchema),
  })
  const problems = catalogProblems(catalog)
  if (problems.length > 0) {
    throw new Error(`The card data has problems:\n${problems.join('\n')}`)
  }
  return { version: file.version, catalog }
}
