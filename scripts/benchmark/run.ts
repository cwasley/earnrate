// yarn benchmark: ask chatbots which card to use, alone and with earnrate's
// tools, and grade the answers against the engine. docs/benchmark-chatbots.md.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { loadCatalog } from '../../src/data/load.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import { packageVersion } from '../../src/version.ts'
import { AnswerCache, type Condition } from './cache.ts'
import { CASES } from './cases.ts'
import { expectedFor, readDataVersion } from './expected.ts'
import { AnthropicProvider } from './providers/anthropic.ts'
import { FakeProvider } from './providers/fake.ts'
import { GoogleProvider } from './providers/google.ts'
import { OpenAIProvider } from './providers/openai.ts'
import type { Provider } from './providers/types.ts'
import { questionText } from './question.ts'
import { writeReport } from './report.ts'
import { CONDITIONS, runBenchmark } from './runner.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const HOME = path.join(ROOT, '.benchmark')

const USAGE = `yarn benchmark [options]

  --provider <name[:model]>  fake (default), anthropic, openai or google; repeat for more
  --condition <alone|tools>  repeat for both (default both)
  --cases <ids>              comma-separated case ids or prefixes (default all)
  --live                     allow paid API calls (needs --max-new)
  --max-new <n>              most new answers to ask for in this run
  --concurrency <n>          answers asked at once (default 4)
  --max-turns <n>            most model requests per answer (default 12)
  --out <dir>                where results.json and report.md go
  --cache <dir>              answer cache (default .benchmark/answers)
  --list                     list the cases and stop
  --show <id>                print one case's question and expected answer`

const DEFAULT_MODELS: Record<string, string> = {
  anthropic: 'claude-opus-5-5',
  openai: 'gpt-6.2-astra',
  google: 'gemini-3.1-pro-preview',
  fake: 'first-card',
}

function provider(spec: string, catalog: Catalog): Provider {
  const [name = '', model = DEFAULT_MODELS[name] ?? ''] = spec.split(':')
  const key = (env: string[]) => {
    const found = env
      .map((v) => process.env[v])
      .find((v) => v !== undefined && v !== '')
    if (found === undefined)
      throw new Error(`${name} needs ${env.join(' or ')}`)
    return found
  }
  switch (name) {
    case 'fake':
      return new FakeProvider(catalog, model)
    case 'anthropic':
      key(['ANTHROPIC_API_KEY'])
      return new AnthropicProvider(model)
    case 'openai':
      return new OpenAIProvider(model, key(['OPENAI_API_KEY']))
    case 'google':
      return new GoogleProvider(
        model,
        key(['GEMINI_API_KEY', 'GOOGLE_API_KEY']),
      )
    default:
      throw new Error(`Unknown provider "${name}".\n\n${USAGE}`)
  }
}

const { values } = parseArgs({
  options: {
    provider: { type: 'string', multiple: true },
    condition: { type: 'string', multiple: true },
    cases: { type: 'string' },
    live: { type: 'boolean', default: false },
    'max-new': { type: 'string' },
    concurrency: { type: 'string' },
    'max-turns': { type: 'string' },
    out: { type: 'string' },
    cache: { type: 'string' },
    list: { type: 'boolean', default: false },
    show: { type: 'string' },
    help: { type: 'boolean', default: false },
  },
})

if (values.help) {
  console.log(USAGE)
  process.exit(0)
}

const catalog = await loadCatalog()
const dataVersion = await readDataVersion()
const engineVersion = await packageVersion()

const wanted = values.cases
  ?.split(',')
  .map((s) => s.trim())
  .filter((s) => s !== '')
const cases = CASES.filter(
  (c) =>
    wanted === undefined ||
    wanted.some((w) => c.id === w || c.id.startsWith(w)),
)

if (values.list) {
  for (const c of cases) console.log(`${c.id}\t${c.kind}\t${c.tests}`)
  console.log(`${String(cases.length)} cases`)
  process.exit(0)
}

if (values.show !== undefined) {
  const c = CASES.find((k) => k.id === values.show)
  if (!c) throw new Error(`No case ${values.show}`)
  const e = expectedFor(catalog, c, dataVersion)
  console.log(questionText(catalog, c))
  console.log(
    `\nExpected (data ${dataVersion}): ${e.cardName ?? 'none'} at ${String(e.returnPct ?? '–')}% (${e.matchedRule ?? 'base rate'})`,
  )
  for (const r of e.ranked)
    console.log(`  ${r.cardName}: ${r.returnPct.toFixed(2)}%`)
  for (const x of e.excluded)
    console.log(`  not taken: ${x.cardName}: ${x.reason}`)
  process.exit(0)
}

const providers = (values.provider ?? ['fake']).map((s) => provider(s, catalog))
const live = providers.some((p) => p.name !== 'fake')
if (live && values.live && values['max-new'] === undefined) {
  console.error(
    '--live needs --max-new, so a run never asks for more than you meant.',
  )
  process.exit(2)
}
const maxNew = !live
  ? Number.POSITIVE_INFINITY
  : values.live
    ? Number(values['max-new'])
    : 0
if (live && !values.live)
  console.error('Not --live: answers come from the cache only.')

const conditions = (values.condition ?? CONDITIONS) as Condition[]
for (const c of conditions)
  if (!CONDITIONS.includes(c)) throw new Error(`Unknown condition "${c}"`)

const results = await runBenchmark({
  catalog,
  cases,
  providers,
  conditions,
  cache: new AnswerCache(values.cache ?? path.join(HOME, 'answers')),
  maxNew,
  concurrency: Number(values.concurrency ?? 4),
  maxTurns: Number(values['max-turns'] ?? 12),
  engineVersion,
  dataVersion,
  log: (line) => {
    console.error(line)
  },
})

const stamp = results.createdAt.replace(/[:.]/g, '-').slice(0, 19)
const out = values.out ?? path.join(HOME, 'results', stamp)
const written = await writeReport(results, out)
console.log(`Wrote ${written.md} and ${written.json}`)
