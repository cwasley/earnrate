import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pct } from '../../src/engine/text.ts'
import type { Condition } from './cache.ts'
import { KIND_NAMES, type CaseKind } from './cases.ts'
import type { Verdict } from './grade.ts'
import type { ResultRow, Results } from './runner.ts'

export type Tally = Record<Verdict, number> & {
  answered: number
  missing: number
}

const CONDITION_NAMES: Record<Condition, string> = {
  alone: 'Model alone',
  tools: 'With earnrate',
}

export function tally(rows: ResultRow[]): Tally {
  const t = {
    right: 0,
    tie: 0,
    wrong: 0,
    refused: 0,
    'no-single-card': 0,
    answered: 0,
    missing: 0,
  }
  for (const r of rows) {
    if (r.grade === null) t.missing++
    else {
      t.answered++
      t[r.grade.verdict]++
    }
  }
  return t
}

const share = (n: number, of: number) =>
  of === 0 ? '–' : `${String(Math.round((n / of) * 100))}%`

type Group = { label: string; rows: ResultRow[] }

// One group per model and condition, in the order the run asked them.
export function groups(results: Results): Group[] {
  const found = new Map<string, Group>()
  for (const r of results.rows) {
    const key = `${r.provider}\u0000${r.model}\u0000${r.condition}`
    const group = found.get(key) ?? {
      label: `${r.provider} ${r.model}, ${CONDITION_NAMES[r.condition].toLowerCase()}`,
      rows: [],
    }
    group.rows.push(r)
    found.set(key, group)
  }
  return [...found.values()]
}

const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\n/g, ' ')

function table(head: string[], body: string[][]): string[] {
  return [
    `| ${head.join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
    ...body.map((row) => `| ${row.map(cell).join(' | ')} |`),
  ]
}

function namedCard(r: ResultRow): string {
  const g = r.grade
  if (g === null) return ''
  if (g.named === null) return g.line ?? '(no card)'
  const row = r.expected.ranked.find((x) => x.cardId === g.named)
  const name =
    row?.cardName ??
    r.expected.excluded.find((x) => x.cardId === g.named)?.cardName ??
    g.named
  return g.namedPct === null ? name : `${name} (${pct(g.namedPct)})`
}

function rightCard(r: ResultRow): string {
  const e = r.expected
  if (e.cardId === null) return 'None of these cards (not taken here)'
  return `${e.cardName ?? e.cardId} (${pct(e.returnPct ?? 0)})`
}

// The rule's headline, without the fine print that follows it.
const firstSentence = (text: string | null) =>
  text === null ? '' : (/^.*?[.!?](?=\s|$)/.exec(text)?.[0] ?? text)

export function markdownReport(results: Results): string {
  const all = groups(results)
  const kinds = [...new Set(results.rows.map((r) => r.kind))] as CaseKind[]
  const lines: string[] = [
    '# Which card? Chatbots with and without earnrate',
    '',
    `${String(results.cases)} questions, dated ${results.benchDate} unless a case sets its own date. Expected answers from earnrate ${results.engineVersion}, card data ${results.dataVersion}. Run ${results.createdAt.slice(0, 10)}.`,
    '',
    '"Tie" means the card named is close to the best one by the engine\'s rule (within a percentage point and at least three quarters of its rate).',
    '',
    '## Overall',
    '',
    ...table(
      [
        'Model',
        'Right',
        'Tie',
        'Wrong',
        'Refused',
        'No single card',
        'Not answered',
        'Right or tie',
      ],
      all.map(({ label, rows }) => {
        const t = tally(rows)
        return [
          label,
          String(t.right),
          String(t.tie),
          String(t.wrong),
          String(t.refused),
          String(t['no-single-card']),
          String(t.missing),
          share(t.right + t.tie, t.answered),
        ]
      }),
    ),
    '',
    '## By kind of question',
    '',
    'Right (and ties) out of the questions answered.',
    '',
    ...table(
      ['Kind', 'Cases', ...all.map((g) => g.label)],
      kinds.map((kind) => {
        const cases = results.rows.filter((r) => r.kind === kind)
        const count = new Set(cases.map((r) => r.caseId)).size
        return [
          KIND_NAMES[kind],
          String(count),
          ...all.map(({ rows }) => {
            const t = tally(rows.filter((r) => r.kind === kind))
            return t.answered === 0
              ? '–'
              : `${String(t.right)} (+${String(t.tie)}) of ${String(t.answered)}`
          }),
        ]
      }),
    ),
    '',
    '## Tool use',
    '',
    ...table(
      [
        'Model',
        'Answers',
        'Tool calls per answer',
        'Called best_card_for_purchase',
        'Requests',
        'Input tokens',
        'From cache',
        'Output tokens',
      ],
      all.map(({ label, rows }) => {
        const answered = rows.filter((r) => r.answer !== null)
        const calls = answered.reduce(
          (n, r) => n + (r.answer?.toolCalls.length ?? 0),
          0,
        )
        const best = answered.filter((r) =>
          r.answer?.toolCalls.some((c) => c.name === 'best_card_for_purchase'),
        ).length
        const sum = (f: (r: ResultRow) => number) =>
          String(answered.reduce((n, r) => n + f(r), 0))
        return [
          label,
          String(answered.length),
          answered.length === 0 ? '–' : (calls / answered.length).toFixed(1),
          share(best, answered.length),
          sum((r) => r.answer?.usage.requests ?? 0),
          sum((r) => r.answer?.usage.inputTokens ?? 0),
          sum((r) => r.answer?.usage.cachedInputTokens ?? 0),
          sum((r) => r.answer?.usage.outputTokens ?? 0),
        ]
      }),
    ),
    '',
    '## Answers that missed',
    '',
  ]
  for (const { label, rows } of all) {
    const missed = rows.filter(
      (r) =>
        r.grade !== null &&
        r.grade.verdict !== 'right' &&
        r.grade.verdict !== 'tie',
    )
    lines.push(`### ${label}`, '')
    if (missed.length === 0) {
      lines.push('None.', '')
      continue
    }
    lines.push(
      ...table(
        ['Case', 'What it tests', 'Verdict', 'Said', 'Right answer', 'Why'],
        missed.map((r) => [
          r.caseId,
          r.tests,
          r.grade?.verdict ?? '',
          namedCard(r),
          rightCard(r),
          [r.grade?.reason ?? '', firstSentence(r.expected.why)]
            .filter((t) => t !== '')
            .join(' '),
        ]),
      ),
      '',
    )
  }
  const errors = results.rows.filter((r) => r.error !== null)
  if (errors.length > 0)
    lines.push(
      '## Not answered',
      '',
      ...[
        ...new Set(
          errors.map(
            (r) =>
              `- ${r.provider} ${r.model}, ${r.condition}: ${r.error ?? ''}`,
          ),
        ),
      ].slice(0, 20),
      '',
    )
  return `${lines.join('\n').trimEnd()}\n`
}

export async function writeReport(results: Results, dir: string) {
  await mkdir(dir, { recursive: true })
  const json = path.join(dir, 'results.json')
  const md = path.join(dir, 'report.md')
  await writeFile(json, `${JSON.stringify(results, null, 2)}\n`)
  await writeFile(md, markdownReport(results))
  return { json, md }
}
