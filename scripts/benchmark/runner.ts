import type { Catalog } from '../../src/schema/catalog.ts'
import { AnswerCache, promptHash, type Condition } from './cache.ts'
import { BENCH_DATE, type BenchCase, type CaseKind } from './cases.ts'
import { expectedFor, type Expected } from './expected.ts'
import { gradeAnswer, type Grade } from './grade.ts'
import {
  ProviderError,
  type Provider,
  type ProviderAnswer,
} from './providers/types.ts'
import { caseDate, questionText } from './question.ts'
import { earnrateToolbox, type Toolbox } from './tools.ts'

export const CONDITIONS: Condition[] = ['alone', 'tools']

export const ANSWER_FORMAT = [
  'Someone is asking which of their credit cards to use. You can’t ask them anything back, so answer from what they’ve told you.',
  'End your answer with one line in exactly this form, naming one card from their list as they wrote it:',
  'Card: <card name>',
  'If none of their cards can be used for this purchase, write "Card: none".',
].join('\n')

const SCRATCH_WALLET =
  'earnrate’s saved wallet starts empty and is only for this question. You may save their cards, picks, memberships and spending to it if that helps.'

export function systemPrompt(
  condition: Condition,
  instructions: string | null,
): string {
  return condition === 'alone'
    ? ANSWER_FORMAT
    : [ANSWER_FORMAT, SCRATCH_WALLET, instructions ?? '']
        .filter((p) => p !== '')
        .join('\n\n')
}

export type ResultRow = {
  caseId: string
  kind: CaseKind
  tests: string
  provider: string
  model: string
  condition: Condition
  question: string
  expected: Expected
  answer: ProviderAnswer | null
  grade: Grade | null
  cached: boolean
  error: string | null
}

export type Results = {
  createdAt: string
  benchDate: string
  dataVersion: string
  engineVersion: string
  cases: number
  rows: ResultRow[]
}

export type RunOptions = {
  catalog: Catalog
  cases: BenchCase[]
  providers: Provider[]
  conditions: Condition[]
  cache: AnswerCache
  // Answers that may be asked for live in this run; the rest come from the
  // cache or are skipped.
  maxNew: number
  maxTurns?: number
  concurrency?: number
  engineVersion: string
  dataVersion: string
  log?: (line: string) => void
}

// Errors that won't clear by asking again: stop sending that model requests.
const FATAL = new Set([400, 401, 403, 404])

async function pool<T>(
  items: T[],
  size: number,
  work: (item: T) => Promise<void>,
) {
  let next = 0
  const runners = Array.from({ length: Math.max(1, size) }, async () => {
    while (next < items.length) {
      const item = items[next++]
      if (item !== undefined) await work(item)
    }
  })
  await Promise.all(runners)
}

export async function runBenchmark(options: RunOptions): Promise<Results> {
  const { catalog, cache, engineVersion, dataVersion } = options
  const log = options.log ?? (() => undefined)
  const maxTurns = options.maxTurns ?? 12
  const probe = await earnrateToolbox(catalog, BENCH_DATE, engineVersion)
  const toolSurface = JSON.stringify(probe.tools)
  const instructions = probe.instructions
  await probe.close()

  let asked = 0
  const stopped = new Map<Provider, string>()
  const rows: ResultRow[] = []
  type Task = { c: BenchCase; provider: Provider; condition: Condition }
  const tasks: Task[] = options.providers.flatMap((provider) =>
    options.conditions.flatMap((condition) =>
      options.cases.map((c) => ({ c, provider, condition })),
    ),
  )

  await pool(
    tasks,
    options.concurrency ?? 4,
    async ({ c, provider, condition }) => {
      const question = questionText(catalog, c)
      const expected = expectedFor(catalog, c, dataVersion)
      const system = systemPrompt(condition, instructions)
      const hash = promptHash([
        system,
        question,
        condition === 'tools' ? toolSurface : '',
      ])
      const key = {
        provider: provider.name,
        model: provider.model,
        condition,
        caseId: c.id,
      }
      const row: ResultRow = {
        caseId: c.id,
        kind: c.kind,
        tests: c.tests,
        provider: provider.name,
        model: provider.model,
        condition,
        question,
        expected,
        answer: null,
        grade: null,
        cached: false,
        error: null,
      }
      rows.push(row)
      let answer = await cache.get(key, hash)
      if (answer !== null) row.cached = true
      else if (stopped.has(provider)) row.error = stopped.get(provider) ?? null
      else if (asked >= options.maxNew)
        row.error = 'Not asked: over this run’s limit of new answers.'
      else {
        asked++
        let toolbox: Toolbox | null = null
        try {
          if (condition === 'tools')
            toolbox = await earnrateToolbox(catalog, caseDate(c), engineVersion)
          answer = await provider.ask({
            system,
            question,
            toolbox,
            maxTurns,
            bench: c,
          })
          await cache.set(key, hash, answer)
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          row.error = message
          if (error instanceof ProviderError && FATAL.has(error.status ?? 0))
            stopped.set(
              provider,
              `Not asked: ${provider.model} failed: ${message}`,
            )
        } finally {
          await toolbox?.close()
        }
      }
      if (answer !== null) {
        row.answer = answer
        row.grade = gradeAnswer(catalog, c, expected, answer)
      }
      log(
        `${provider.name}/${provider.model} ${condition} ${c.id}: ${row.grade?.verdict ?? row.error ?? '?'}${row.cached ? ' (cached)' : ''}`,
      )
    },
  )

  const order = (r: ResultRow) =>
    [
      options.providers.findIndex(
        (p) => p.name === r.provider && p.model === r.model,
      ),
      options.conditions.indexOf(r.condition),
      options.cases.findIndex((c) => c.id === r.caseId),
    ] as const
  rows.sort((a, b) => {
    const [x, y] = [order(a), order(b)]
    return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]
  })
  return {
    createdAt: new Date().toISOString(),
    benchDate: BENCH_DATE,
    dataVersion,
    engineVersion,
    cases: options.cases.length,
    rows,
  }
}
