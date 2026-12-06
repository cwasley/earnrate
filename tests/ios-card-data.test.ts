import path from 'node:path'
import { createContext, runInContext } from 'node:vm'
import { build } from 'esbuild'
import { beforeAll, describe, expect, test } from 'vitest'
import { catalogFile, loadCatalog } from '../src/data/load.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { ROOT } from './helpers.ts'

// Each engine is the built script in a context of its own, as each Engine
// in the app is: nothing loaded until it's told.
type Engine = {
  load: (json: string, bundle?: string) => number
  checkCatalog: (json: string, bundle?: string) => string
  catalogInfo: () => string
  addCard: (request: string) => string
  protection: (request: string) => string
  cardPage: (request: string) => string
  answer: (request: string) => string
}

type Stored = { version: string; catalog: Catalog }
type File = Awaited<ReturnType<typeof catalogFile>>

const BUNDLED = '2026.01.01'
const today = '2026-12-05'

let script = ''
let catalog: Catalog
let bundle = ''
let file: File
let whole: { phone: string[]; rental: string[] }

beforeAll(async () => {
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
  const own = fresh()
  own.load(bundle)
  whole = covered(own)
})

function fresh(): Engine {
  const context = createContext({})
  runInContext(script, context)
  return runInContext('earnrate', context) as Engine
}

const ask = (f: (request: string) => string, request: object): unknown =>
  JSON.parse(f(JSON.stringify(request)))

function walletOf(engine: Engine, ids: string[]): unknown {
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

type Screen = { yours: { card: { id: string } }[]; none: string | null }

// The cards of a wallet a protection screen names: its phone protection
// and rental coverage come only from data/protections.yaml.
function covered(engine: Engine): { phone: string[]; rental: string[] } {
  const wallet = walletOf(engine, [
    'chase-sapphire-preferred',
    'wells-fargo-active-cash',
  ])
  const yours = (id: string) =>
    (ask(engine.protection, { id, wallet, today }) as Screen).yours.map(
      (y) => y.card.id,
    )
  return { phone: yours('phone'), rental: yours('rental') }
}

const without = ({ perks, protections, travelSites, ...rest }: Catalog) => rest

describe('downloaded card data keeps what only the app has', () => {
  test('the facts are in the data to begin with', () => {
    expect(catalog.perks).toBeDefined()
    expect(catalog.protections).toBeDefined()
    expect(catalog.travelSites).toBeDefined()
    expect(whole.phone).toContain('wells-fargo-active-cash')
    expect(whole.rental).toContain('chase-sapphire-preferred')
  })

  test('a release checked by an engine with nothing loaded keeps all three', () => {
    const checker = fresh()
    const stored = JSON.parse(
      checker.checkCatalog(JSON.stringify(file), bundle),
    ) as Stored
    expect(stored.version).toBe(file.version)
    expect(stored.catalog).toEqual(catalog)
    expect(covered(checker)).toEqual(whole)

    const relaunched = fresh()
    relaunched.load(JSON.stringify(stored), bundle)
    expect(JSON.parse(relaunched.catalogInfo())).toMatchObject({
      version: file.version,
    })
    expect(covered(relaunched)).toEqual(covered(checker))
  })

  test('a stored copy saved without them gets them back at the next launch', () => {
    const stripped = JSON.stringify({
      version: file.version,
      catalog: without(catalog),
    })
    const broken = fresh()
    broken.load(stripped)
    expect(covered(broken)).toEqual({ phone: [], rental: [] })

    const repaired = fresh()
    repaired.load(stripped, bundle)
    expect(covered(repaired)).toEqual(whole)
  })

  test("an app update's facts replace the ones a stored copy was saved with", () => {
    const older: Catalog = {
      ...catalog,
      protections: { cell_phone: [], car_rental: [] },
    }
    const engine = fresh()
    engine.load(
      JSON.stringify({ version: file.version, catalog: older }),
      bundle,
    )
    expect(covered(engine)).toEqual(whole)
  })

  test('a card a later release adds has none of them, and says so plainly', () => {
    const added = 'citi-double-cash-two'
    const cards = file.data.cards as { id: string; name: string }[]
    const model = cards.find((c) => c.id === 'citi-double-cash')
    const release = {
      ...file,
      data: {
        ...file.data,
        cards: [
          ...cards,
          { ...model, id: added, name: 'Citi Double Cash Two' },
        ],
      },
    }
    const engine = fresh()
    engine.checkCatalog(JSON.stringify(release), bundle)
    expect(covered(engine)).toEqual(whole)
    const wallet = walletOf(engine, [added])
    for (const id of ['phone', 'rental']) {
      const screen = ask(engine.protection, { id, wallet, today }) as Screen
      expect(screen.yours).toEqual([])
      expect(screen.none).not.toBeNull()
    }
    expect(
      (ask(engine.cardPage, { id: added, wallet, today }) as { name: string })
        .name,
    ).toBe('Citi Double Cash Two')
  })

  test('facts about a card a later release drops are left unused', () => {
    const dropped = 'wells-fargo-active-cash'
    expect(whole.phone).toContain(dropped)
    const release = {
      ...file,
      data: {
        ...file.data,
        cards: (file.data.cards as { id: string }[]).filter(
          (c) => c.id !== dropped,
        ),
        changes: (file.data.changes as { card?: string }[]).filter(
          (c) => c.card !== dropped,
        ),
      },
    }
    const engine = fresh()
    engine.checkCatalog(JSON.stringify(release), bundle)
    const wallet = walletOf(engine, ['chase-sapphire-preferred'])
    for (const id of ['phone', 'rental']) {
      const screen = ask(engine.protection, { id, wallet, today }) as Screen & {
        every: { card: { id: string } }[]
      }
      expect(screen.every.map((e) => e.card.id)).not.toContain(dropped)
    }
    expect(
      ask(engine.answer, {
        query: 'Hertz',
        wallet,
        today,
      }) as { answer: unknown },
    ).toBeDefined()
  })
})
