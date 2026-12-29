import { readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'
import { z } from 'zod'
import { CONFIG_DIR, WALLET_ENV_VAR } from '../brand.ts'
import { fileProblem } from './file-problem.ts'
import { ApplePoiSchema, type ApplePoi } from '../schema/apple-poi.ts'
import { CardSchema, type Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import { CategoriesFileSchema } from '../schema/category.ts'
import {
  ownPasses,
  PassesSchema,
  SourceStatusSchema,
  withPasses,
  type SourceStatus,
} from '../schema/checks.ts'
import { ChangesFileSchema, type Release } from '../schema/changes.ts'
import { CostcoTravelSchema } from '../schema/costco-travel.ts'
import { CountryCurrenciesSchema } from '../schema/country-currencies.ts'
import { CruiseLinesFileSchema } from '../schema/cruise-lines.ts'
import { CurrenciesFileSchema } from '../schema/currency.ts'
import { IssuersFileSchema } from '../schema/issuer.ts'
import { MembershipsFileSchema } from '../schema/membership.ts'
import { MerchantsFileSchema } from '../schema/merchant.ts'
import { PlaceWordsSchema, type PlaceWords } from '../schema/place-words.ts'
import { PerksFileSchema } from '../schema/perks.ts'
import { PurchaseTermsSchema } from '../schema/purchase-terms.ts'
import { PortsFileSchema } from '../schema/ports.ts'
import { ProtectionsFileSchema } from '../schema/protections.ts'
import { TerritoriesSchema } from '../schema/territories.ts'
import { TravelSitesFileSchema } from '../schema/travel-sites.ts'
import { TaxPaymentsSchema, type TaxPayments } from '../schema/tax-payments.ts'
import { BillPricesSchema } from '../schema/bill-prices.ts'
import { withSideCurrencies } from '../engine/account-terms.ts'
import { taxPaymentProblems } from '../engine/tax-payments.ts'
import { WalletSchema, type Wallet } from '../schema/wallet.ts'
import {
  appCard,
  appChanges,
  CATALOG_FILE_FORMAT,
  catalogOf,
  parsePart,
  type CatalogFile,
  type CatalogSource,
} from './catalog-file.ts'

export const DATA_DIR = fileURLToPath(new URL('../../data/', import.meta.url))

async function readYaml<S extends z.ZodType>(
  file: string,
  schema: S,
): Promise<z.output<S>> {
  return parsePart(file, await readRaw(file), schema)
}

async function readRaw(file: string): Promise<unknown> {
  return parse(await readFile(file, 'utf8'))
}

// The source check's status file: checks/sources.json beside data/, or the
// file EARNRATE_CHECKS names (empty for none).
export function checksFile(
  dir = DATA_DIR,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const given = env.EARNRATE_CHECKS
  if (given !== undefined) return given === '' ? null : path.resolve(given)
  return path.join(dir, '..', 'checks', 'sources.json')
}

export const passesFileBeside = (sourcesFile: string): string =>
  path.join(path.dirname(sourcesFile), 'passes.json')

async function readChecks<S extends z.ZodType>(
  file: string,
  schema: S,
): Promise<z.output<S> | undefined> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (e) {
    if (e instanceof Error && 'code' in e && e.code === 'ENOENT')
      return undefined
    throw e
  }
  const parsed = schema.safeParse(JSON.parse(text))
  if (!parsed.success)
    throw new Error(`${file}: ${parsed.error.issues[0]?.message ?? 'invalid'}`)
  return parsed.data
}

// The status file, with every set of quotes passes.json beside it keeps.
export async function loadChecks(
  file: string | null,
): Promise<SourceStatus | undefined> {
  if (file === null) return undefined
  const [status, passes] = await Promise.all([
    readChecks(file, SourceStatusSchema),
    // Damaged, it costs only the older sets: a run must still read and record.
    readChecks(passesFileBeside(file), PassesSchema).catch((e: unknown) => {
      console.warn(`Reading no earlier checks. ${String(e)}`)
      return undefined
    }),
  ])
  return status && passes ? withPasses(status, passes) : status
}

const cardFiles = async (dir: string) =>
  (await readdir(dir)).filter((f) => f.endsWith('.yaml')).sort()

async function loadCards(dir: string): Promise<Card[]> {
  return Promise.all(
    (await cardFiles(dir)).map(async (f) => {
      const card = await readYaml(path.join(dir, f), CardSchema)
      if (f !== `${card.id}.yaml`) {
        throw new Error(`${f}: file name must match card id '${card.id}'`)
      }
      return card
    }),
  )
}

export async function loadCatalog(dir = DATA_DIR): Promise<Catalog> {
  const [
    categories,
    currencies,
    issuers,
    memberships,
    cards,
    seed,
    overrides,
    releases,
    perks,
    purchaseTerms,
    protections,
    travelSites,
    taxPayments,
    billPrices,
    countryCurrencies,
    ports,
    costcoTravel,
    cruiseLines,
    territories,
    checks,
  ] = await Promise.all([
    readYaml(path.join(dir, 'categories.yaml'), CategoriesFileSchema),
    readYaml(path.join(dir, 'currencies.yaml'), CurrenciesFileSchema),
    readYaml(path.join(dir, 'issuers.yaml'), IssuersFileSchema),
    readYaml(path.join(dir, 'memberships.yaml'), MembershipsFileSchema),
    loadCards(path.join(dir, 'cards')),
    readYaml(path.join(dir, 'merchants', 'seed.yaml'), MerchantsFileSchema),
    readYaml(
      path.join(dir, 'merchants', 'overrides.yaml'),
      MerchantsFileSchema,
    ),
    loadChanges(dir),
    readYaml(path.join(dir, 'perks.yaml'), PerksFileSchema),
    readYaml(path.join(dir, 'purchase-terms.yaml'), PurchaseTermsSchema),
    readYaml(path.join(dir, 'protections.yaml'), ProtectionsFileSchema),
    readYaml(path.join(dir, 'travel-sites.yaml'), TravelSitesFileSchema),
    loadTaxPayments(dir),
    readYaml(path.join(dir, 'bill-prices.yaml'), BillPricesSchema),
    readYaml(
      path.join(dir, 'country-currencies.yaml'),
      CountryCurrenciesSchema,
    ),
    readYaml(path.join(dir, 'ports.yaml'), PortsFileSchema),
    readYaml(path.join(dir, 'costco-travel.yaml'), CostcoTravelSchema),
    readYaml(path.join(dir, 'cruise-lines.yaml'), CruiseLinesFileSchema),
    readYaml(path.join(dir, 'territories.yaml'), TerritoriesSchema),
    loadChecks(checksFile(dir)),
  ])
  const catalog: Catalog = {
    ...catalogOf({
      categories,
      currencies,
      issuers,
      memberships,
      cards,
      merchants: { seed, overrides },
      releases,
    }),
    perks,
    purchaseTerms,
    protections,
    travelSites,
    taxPayments,
    billPrices,
    countryCurrencies,
    ports,
    costcoTravel,
    cruiseLines,
    territories,
  }
  const whole = withSideCurrencies(catalog)
  return checks ? { ...whole, checks: ownPasses(checks, whole) } : whole
}

// The data files as written, with the data version, for the iPhone app's
// download (src/data/catalog-file.ts).
export async function catalogFile(dir = DATA_DIR): Promise<CatalogFile> {
  const raw = (file: string) => readRaw(path.join(dir, file))
  const cards = path.join(dir, 'cards')
  const data: CatalogSource = {
    categories: await raw('categories.yaml'),
    currencies: await raw('currencies.yaml'),
    issuers: await raw('issuers.yaml'),
    memberships: await raw('memberships.yaml'),
    cards: await Promise.all(
      (await cardFiles(cards)).map(async (f) =>
        appCard(await readRaw(path.join(cards, f))),
      ),
    ),
    merchants: {
      seed: await raw('merchants/seed.yaml'),
      overrides: await raw('merchants/overrides.yaml'),
    },
    changes: appChanges(await raw('changes.yaml')),
  }
  const version = (await readFile(path.join(dir, 'VERSION'), 'utf8')).trim()
  return { format: CATALOG_FILE_FORMAT, version, data }
}

// The IRS's card processors and their fees, checked against their quotes.
// loadCatalog() bundles them for tax answers; the catalog file the iPhone
// app downloads leaves them out.
export async function loadTaxPayments(dir = DATA_DIR): Promise<TaxPayments> {
  const tax = await readYaml(
    path.join(dir, 'tax-payments.yaml'),
    TaxPaymentsSchema,
  )
  const problems = taxPaymentProblems(tax)
  if (problems.length > 0) throw new Error(problems.join('\n'))
  return tax
}

// Apple Maps' kinds of place for the iPhone app's Card for here; not part of
// the catalog, so only the app's engine build reads it. Every category it
// names must be one the catalog has.
export async function loadApplePoi(
  dir = DATA_DIR,
  catalog?: Catalog,
): Promise<ApplePoi> {
  const map = await readYaml(path.join(dir, 'apple-poi.yaml'), ApplePoiSchema)
  const ids = new Set(
    (catalog ?? (await loadCatalog(dir))).categories.map((c) => c.id),
  )
  const unknown = Object.entries(map).filter(([, id]) => !ids.has(id))
  if (unknown.length > 0)
    throw new Error(
      unknown
        .map(([kind, id]) => `apple-poi.yaml: ${kind} names no category ${id}`)
        .join('\n'),
    )
  return map
}

// Words in a place's name and the category each suggests, for Card for
// here's guesses; like apple-poi.yaml, only the app's engine build reads it.
export async function loadPlaceWords(
  dir = DATA_DIR,
  catalog?: Catalog,
): Promise<PlaceWords> {
  const map = await readYaml(
    path.join(dir, 'place-words.yaml'),
    PlaceWordsSchema,
  )
  const ids = new Set(
    (catalog ?? (await loadCatalog(dir))).categories.map((c) => c.id),
  )
  const unknown = Object.entries(map).filter(
    ([, id]) => id !== null && !ids.has(id),
  )
  if (unknown.length > 0)
    throw new Error(
      unknown
        .map(
          ([words, id]) =>
            `place-words.yaml: "${words}" names no category ${String(id)}`,
        )
        .join('\n'),
    )
  return map
}

// The structured change record, newest release first.
export function loadChanges(dir = DATA_DIR): Promise<Release[]> {
  return readYaml(path.join(dir, 'changes.yaml'), ChangesFileSchema)
}

// MCP clients pass config values through without a shell, so "~" or
// "${HOME}" can arrive as literal text; expand them here.
export function walletPath(env: NodeJS.ProcessEnv = process.env): string {
  const given = env[WALLET_ENV_VAR]?.trim()
  if (!given) return path.join(homedir(), CONFIG_DIR, 'wallet.yaml')
  const expanded = given
    .replace(/^~(?=$|[/\\])/, homedir())
    .replace(/\$\{HOME\}|\$HOME\b/g, homedir())
  return path.resolve(expanded)
}

// An empty file (or one with only comments) is a wallet with nothing in it.
// What's wrong with one that can't be read is said in plain words.
export async function loadWallet(file = walletPath()): Promise<Wallet> {
  return parseWalletText(await readFile(file, 'utf8'))
}

export function unreadableWalletText(where: string, e: unknown): string {
  const problem = fileProblem(e)
  return problem === null
    ? `The wallet file at ${where} can't be read: ${e instanceof Error ? e.message : String(e)}. Fix it in a text editor, or move it aside to start a new one.`
    : `The wallet file at ${where} can't be read: ${problem}.`
}

export function parseWalletText(text: string): Wallet {
  let raw: unknown
  try {
    raw = parse(text)
  } catch (e) {
    const line = e instanceof Error ? /at line (\d+)/.exec(e.message) : null
    throw new Error(
      `it isn't valid YAML${line ? ` (line ${line[1] ?? ''})` : ''}`,
      { cause: e },
    )
  }
  const result = WalletSchema.safeParse(raw ?? {})
  if (!result.success)
    throw new Error(result.error.issues.map(walletIssueText).join('; '))
  return result.data
}

const EXPECTED_WORDS: Record<string, string> = {
  string: 'text',
  number: 'a number',
  boolean: 'true or false',
  array: 'a list',
  object: 'a set of fields',
}

// "card 2's "id" is missing", "card 1 has "card_number", which a wallet
// doesn't hold"
function walletIssueText(issue: z.core.$ZodIssue): string {
  const where =
    issue.path.length === 0
      ? 'the file'
      : issue.path
          .map((p, i) =>
            typeof p === 'number'
              ? `${issue.path[i - 1] === 'cards' ? 'card' : 'item'} ${String(p + 1)}`
              : `"${String(p)}"`,
          )
          .filter(
            (p, i) => !(p === '"cards"' && issue.path[i + 1] !== undefined),
          )
          .join("'s ")
  if (issue.code === 'unrecognized_keys')
    return `${where} has ${issue.keys.map((k) => `"${k}"`).join(', ')}, which a wallet doesn't hold`
  if (issue.code === 'invalid_type')
    return issue.message.endsWith('received undefined')
      ? `${where} is missing`
      : `${where} should be ${EXPECTED_WORDS[issue.expected] ?? issue.expected}`
  return `${where} isn't valid`
}
