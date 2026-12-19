import path from 'node:path'
import { createContext, runInContext } from 'node:vm'
import { build } from 'esbuild'
import { catalogFile, loadCatalog } from '../src/data/load.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { ROOT } from './helpers.ts'

// Each engine is the built script in a context of its own, as each Engine
// in the app is: nothing loaded until it's told. Its tests are the
// ios-card-data*.test.ts files, so Vitest runs them side by side.
export type Engine = {
  load: (json: string, bundle?: string) => number
  checkCatalog: (json: string, bundle?: string) => string
  catalogInfo: () => string
  addCard: (request: string) => string
  protection: (request: string) => string
  cardPage: (request: string) => string
  compareCards: (request: string) => string
  answer: (request: string) => string
  useChecks: (json: string) => number
}

export type Stored = { version: string; catalog: Catalog }
export type File = Awaited<ReturnType<typeof catalogFile>>

export const BUNDLED = '2026.01.01'
export const today = '2026-12-05'

let script = ''
export let catalog: Catalog
export let bundle = ''
export let file: File

export async function buildEngine(): Promise<void> {
  const built = await build({
    entryPoints: [path.join(ROOT, 'ios/engine/entry.ts')],
    bundle: true,
    format: 'iife',
    platform: 'neutral',
    target: 'es2022',
    write: false,
    logLevel: 'silent',
  })
  script = built.outputFiles[0]?.text ?? ''
  catalog = await loadCatalog()
  bundle = JSON.stringify({ version: BUNDLED, catalog })
  file = await catalogFile()
}

export function fresh(): Engine {
  const context = createContext({})
  runInContext(script, context)
  return runInContext('earnrate', context) as Engine
}

export const ask = (f: (request: string) => string, request: object): unknown =>
  JSON.parse(f(JSON.stringify(request)))

export function walletOf(engine: Engine, ids: string[]): unknown {
  let wallet: unknown = null
  for (const id of ids)
    wallet = (
      ask(engine.addCard, {
        wallet,
        id,
        today,
      }) as { wallet: unknown }
    ).wallet
  return wallet
}

export type Screen = { yours: { card: { id: string } }[]; none: string | null }
export type Covered = { phone: string[]; rental: string[]; tax: string[] }

// The cards of a wallet a protection screen names: its phone protection
// and rental coverage come only from data/protections.yaml. And a tax
// payment's fee line, which comes only from data/tax-payments.yaml.
export function covered(engine: Engine): Covered {
  const wallet = walletOf(engine, [
    'chase-sapphire-preferred',
    'wells-fargo-active-cash',
  ])
  const yours = (id: string) =>
    (ask(engine.protection, { id, wallet, today }) as Screen).yours.map(
      (y) => y.card.id,
    )
  return {
    phone: yours('phone'),
    rental: yours('rental'),
    tax: taxLines(engine),
  }
}

export const TAX_LINE =
  'After the lowest IRS card fee, 1.75% ($87.50), Citi Double Cash comes out ahead.'

export function taxLines(engine: Engine): string[] {
  const wallet = walletOf(engine, [
    'chase-sapphire-preferred',
    'citi-double-cash',
  ])
  const screen = ask(engine.answer, {
    query: 'taxes 5000',
    wallet,
    today,
  }) as { callouts: string[] }
  return screen.callouts.filter((c) => c.includes('IRS card fee'))
}

export const without = ({
  perks,
  protections,
  travelSites,
  taxPayments,
  billPrices,
  ports,
  costcoTravel,
  cruiseLines,
  ...rest
}: Catalog) => rest

// A card's checked day.
export type Page = { checked: string }
export type Compare = {
  small: { rows: { id: string; a: string; b: string }[] }
  offers: { cards: { asOf: string | null }[] }
}
export const platinum = () => {
  const card = catalog.cards.find((c) => c.id === 'amex-platinum')
  if (!card) throw new Error('no amex-platinum')
  return card
}
export const checked = (engine: Engine, id = 'amex-platinum') =>
  (ask(engine.cardPage, { id, today }) as Page).checked
export const review = () => {
  const [y, m, d] = platinum().last_verified.split('-').map(Number)
  return new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, d)).toLocaleDateString(
    'en-US',
    { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' },
  )
}
export const loadedWith = (checks: string) => {
  const engine = fresh()
  engine.load(bundle)
  engine.useChecks(checks)
  return engine
}
