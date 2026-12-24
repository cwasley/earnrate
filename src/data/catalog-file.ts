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
import { cardChecked, offerChecked } from '../engine/checked.ts'
import { offerRecords } from '../engine/offer-history.ts'
import { CardSchema, type Card } from '../schema/card.ts'
import { AppNewsSchema, type AppNews } from '../schema/app-news.ts'
import type { Catalog } from '../schema/catalog.ts'
import { quotesHash, type SourceStatus } from '../schema/checks.ts'
import { CategoriesFileSchema } from '../schema/category.ts'
import {
  ChangesFileSchema,
  compareDataVersions,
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

// These currencies first have redemption limits in the 1.8 bundle.
// A download can't supply a missing limit to an installed engine.
export function appCards<T>(cards: T[], perks?: Catalog['perks']): T[] {
  return cards.filter(
    (card) =>
      !isObject(card) ||
      (card.currency !== 'royal-one-points' &&
        card.currency !== 'carnival-rewards-points') ||
      perks?.brand_only?.some((b) => b.currency === card.currency),
  )
}

// A card as written, less its quotes of a kind installed apps' integrity
// rules don't know: they refuse a whole release over one.
export function appCard(card: unknown): unknown {
  if (!isObject(card) || !Array.isArray(card.evidence)) return card
  return {
    ...card,
    evidence: card.evidence.filter(
      (e: unknown) => !isObject(e) || e.rule !== 'applications_closed',
    ),
  }
}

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
// The `offers` key inside `checks`: the data version its days describe, and
// by card id the day its offer last passed a check, where that's later than
// its full check's day there. The app saves `checks` before it adopts that
// version, or when it refuses it, so its engine uses these days only on that
// version's card data or newer (`appOfferStatus`).
export const OFFER_CHECKS_KEY = 'offers'
export type OfferChecks = { version: string; days: Record<string, string> }
export type AppChecks = Record<string, string | OfferChecks>
// catalog-version.json: the version, and the day each card last passed the
// source check (`checks`, by card id), which iPhone 1.4 (build 49 on) shows
// as its checked date, with its offer days under `checks.offers`. Installed
// apps decode the file with Codable, which ignores keys it doesn't know, and
// keep `checks` as sent; engines before build 65 keep only its string values,
// so they drop `offers` (tests/version-file.test.ts). `news` (site/app-news.yaml) sits beside
// `checks`, never inside it, and only when there's an announcement to send,
// so the file and its ETag don't change without one.
export const AppOffSchema = z.array(
  z.enum([
    'lockScreen',
    'watchHere',
    'watchPurchases',
    'nudgeUsed',
    'deals',
    'dealsChase',
    'dealsUSBank',
    'dealsAmex',
  ]),
)

export type VersionFile = CatalogVersion & {
  checks?: AppChecks | undefined
  news?: AppNews | undefined
  off?: string[] | undefined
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
      checks: z
        .record(
          z.string(),
          z.union([
            z.iso.date(),
            z.strictObject({
              version: z.string().regex(DATA_VERSION),
              days: z.record(z.string(), z.iso.date()),
            }),
          ]),
        )
        .optional(),
      news: AppNewsSchema.optional(),
      off: AppOffSchema.optional(),
    }),
  )

// Only passes on the quotes each card has now and later than its review,
// since the app can't check the hash: each card's full check, the day its
// checked line shows.
export function appChecks(catalog: Catalog): Record<string, string> {
  const out: Record<string, string> = {}
  for (const card of catalog.cards) {
    const c = cardChecked(card, catalog)
    if (c.by !== 'review') out[card.id] = c.day
  }
  return out
}

// Each card's offer day (offerChecked), where it's later than its day in
// appChecks; the app falls back to that one.
export function appOfferChecks(catalog: Catalog): Record<string, string> {
  const full = appChecks(catalog)
  const out: Record<string, string> = {}
  for (const card of catalog.cards) {
    const o = offerChecked(card, catalog)
    if (o.by !== 'review' && o.day > (full[card.id] ?? '')) out[card.id] = o.day
  }
  return out
}

export function versionFile(
  version: CatalogVersion,
  catalog: Catalog,
  news: AppNews = [],
  off: z.output<typeof AppOffSchema> = [],
): VersionFile {
  if (catalog.cards.some((c) => c.id === OFFER_CHECKS_KEY))
    throw new Error(`A card id can't be "${OFFER_CHECKS_KEY}".`)
  const full = appChecks(catalog)
  const offers = appOfferChecks(catalog)
  const checks: AppChecks = {
    ...full,
    // Sent whenever there are days, so an engine knows they're this
    // version's, even with no offer day later than its card's.
    ...(Object.keys(full).length + Object.keys(offers).length > 0
      ? { [OFFER_CHECKS_KEY]: { version: version.version, days: offers } }
      : {}),
  }
  return {
    format: version.format,
    version: version.version,
    ...(Object.keys(checks).length > 0 ? { checks } : {}),
    ...(news.length > 0 ? { news } : {}),
    ...(off.length > 0 ? { off } : {}),
  }
}

// The app's `checks` as a status file for the shared offerChecked, or null
// (offers keep their review days) when it has no offer days for card data
// `dataVersion` or older: none sent, or sent for a release the app hasn't
// adopted or refused. Otherwise one offers pass per card, on the quotes it
// has now, on its offer day or else its full day; a day that isn't one, or
// is after `today`, is left out. Full passes aren't rebuilt: the app dates a
// card's checked line itself.
export function appOfferStatus(
  cards: Card[],
  checks: unknown,
  dataVersion: string,
  today: string,
): SourceStatus | null {
  const days = (v: unknown): Record<string, unknown> =>
    typeof v === 'object' && v !== null && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : {}
  const full = days(checks)
  const sent = days(full[OFFER_CHECKS_KEY])
  if (
    typeof sent.version !== 'string' ||
    !DATA_VERSION.test(sent.version) ||
    !DATA_VERSION.test(dataVersion) ||
    compareDataVersions(dataVersion, sent.version) < 0
  )
    return null
  const offers = days(sent.days)
  const status: SourceStatus = { version: 1, cards: {} }
  for (const card of cards) {
    const day = [offers[card.id], full[card.id]]
      .filter(
        (d): d is string =>
          typeof d === 'string' &&
          z.iso.date().safeParse(d).success &&
          d <= today,
      )
      .sort()
      .at(-1)
    if (day === undefined) continue
    status.cards[card.id] = {
      offers: {
        passed: day,
        hash: quotesHash(card, 'offers'),
        by: 'automatic',
      },
    }
  }
  return status
}

// A card field added after this engine was built is left out before the
// card is checked, so a release that adds one still reaches the app; a
// field it would misread needs a new CATALOG_FILE_FORMAT instead
// (tests/app-catalog.test.ts pins the fields). Only a card's own fields:
// anything unknown inside them, or a key that isn't a field's name, is
// still refused.
const CARD_FIELDS = new Set(Object.keys(CardSchema.shape))
const FIELD_NAME = /^[a-z][a-z0-9_]*$/

function knownCardFields(raw: unknown): unknown {
  if (!isObject(raw) || Array.isArray(raw)) return raw
  return Object.fromEntries(
    Object.entries(raw).filter(
      ([key]) => CARD_FIELDS.has(key) || !FIELD_NAME.test(key),
    ),
  )
}

// A downloaded catalog file, checked as the data files themselves are
// checked (schemas, then the integrity rules), less card fields this engine
// doesn't know. Throws on anything else this engine can't read.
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
      parsePart(`cards[${String(i)}]`, knownCardFields(card), CardSchema),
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
