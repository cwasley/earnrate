import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import { SCREENS } from '../scripts/ios-sim.ts'
import { rankOf, SCORE_RANKS } from '../src/engine/wallet-score.ts'
import { ROOT } from './helpers.ts'

const SWIFT = path.join(ROOT, 'ios/earnrate/earnrate')

const swift = (file: string) => readFile(path.join(SWIFT, file), 'utf8')

// A field's kind: a JSON type, another struct of the contract, a list of
// one ('[Row]'), either of those or null ('?Credits'), or a field only
// some scores have ('~boolean').
type Kind = string
const CONTRACT: Record<string, Record<string, Kind>> = {
  WalletScore: {
    version: 'string',
    credits: '?Credits',
    score: 'number',
    outOf: 'string',
    label: 'string',
    notCredit: 'string',
    rank: 'Rank',
    next: '?Next',
    sentence: 'string',
    rows: 'Rows',
    raise: 'Raise',
    how: 'How',
    ranks: '[Rank]',
    cardPoints: '[CardPoints]',
    share: 'Share',
    dataChanged: 'string',
    cardPending: '~boolean',
  },
  Rank: {
    id: 'rank',
    from: 'number',
    to: 'number',
    spoken: 'string',
    moveUp: 'MoveUp',
  },
  MoveUp: { title: 'string', text: 'string' },
  Credits: {
    title: 'string',
    lead: 'string',
    cardIds: '[string]',
    unanswered: 'number',
    button: 'string',
  },
  Next: { rank: 'rank', points: 'number', text: 'string' },
  Row: { label: 'string', value: 'string', detail: 'string', opens: '?opens' },
  Rows: { setUp: 'Row', credits: 'Row', cards: 'Row' },
  Raise: { title: 'string', rows: '[RaiseRow]' },
  RaiseRow: {
    id: 'string',
    kind: 'raiseKind',
    title: 'string',
    detail: 'string',
    tag: '?string',
    points: '?string',
    label: 'string',
    opens: 'opens',
  },
  How: { title: 'string', lines: '[string]' },
  CardPoints: { cardId: 'string', points: 'string', label: 'string' },
  Share: {
    title: 'string',
    untitled: 'string',
    cardsSwitch: 'string',
    scoreSwitch: 'string',
    footer: 'string',
    url: 'string',
    cards: '[ShareCard]',
  },
  ShareCard: { cardId: 'string', name: 'string', art: 'CardArt' },
  CardArt: { color: 'string', chip: 'string', light: 'boolean' },
}

const RANKS = SCORE_RANKS.map((r) => r.rank as string)
const FOCUS = ['picks', 'activations', 'credits', 'bonus', 'anniversary']

// Every place `value` breaks the contract, as "path: why".
function breaks(value: unknown, kind: Kind, at: string): string[] {
  if (kind.startsWith('~')) return breaks(value, kind.slice(1), at)
  if (kind.startsWith('?'))
    return value === null ? [] : breaks(value, kind.slice(1), at)
  if (kind.startsWith('['))
    return Array.isArray(value)
      ? value.flatMap((v, i) =>
          breaks(v, kind.slice(1, -1), `${at}[${String(i)}]`),
        )
      : [`${at}: not a list`]
  const fields = CONTRACT[kind]
  if (fields) {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
      return [`${at}: not an object`]
    const extra = Object.keys(value).filter((k) => !(k in fields))
    return [
      ...extra.map((k) => `${at}.${k}: not in the contract`),
      ...Object.entries(fields).flatMap(([k, sub]) =>
        k in value
          ? breaks((value as Record<string, unknown>)[k], sub, `${at}.${k}`)
          : sub.startsWith('~')
            ? []
            : [`${at}.${k}: missing`],
      ),
    ]
  }
  const ok: Record<string, (v: unknown) => boolean> = {
    string: (v) => typeof v === 'string',
    number: (v) => Number.isInteger(v),
    boolean: (v) => typeof v === 'boolean',
    rank: (v) => RANKS.includes(v as string),
    raiseKind: (v) => ['todo', 'credits', 'card'].includes(v as string),
    opens: (v) => {
      const o = v as Record<string, unknown>
      if (o.kind === 'card')
        return typeof o.cardId === 'string' && Object.keys(o).length === 2
      if (o.kind === 'settings')
        return (
          typeof o.cardId === 'string' &&
          (o.focus === null || FOCUS.includes(o.focus as string))
        )
      return (
        ['credits', 'next', 'todo'].includes(o.kind as string) &&
        Object.keys(o).length === 1
      )
    },
  }
  const check = ok[kind]
  if (!check) throw new Error(`No kind ${kind}`)
  return check(value) ? [] : [`${at}: not a ${kind}`]
}

async function samples(): Promise<Record<string, WalletScoreJSON>> {
  const source = await swift('ScoreModels.swift')
  const found: Record<string, WalletScoreJSON> = {}
  for (const m of source.matchAll(
    /static let (\w+JSON) = #"""\n([\s\S]*?)\n\s*"""#/g,
  ))
    found[m[1] ?? ''] = JSON.parse(m[2] ?? '') as WalletScoreJSON
  return found
}

type WalletScoreJSON = {
  credits: { unanswered: number } | null
  score: number | null
  rank: { id: string; from: number; to: number } | null
  next: { rank: string; points: number } | null
  raise: {
    rows: {
      id: string
      kind: string
      title: string
      tag: string | null
      label: string
      points: string | null
    }[]
  }
  cardPoints: { cardId: string; points: string }[]
  share: { cards: unknown[] }
  ranks: { id: string; from: number; to: number }[]
}

// The stored fields each Swift struct in ScoreModels.swift declares.
async function swiftFields(): Promise<Record<string, string[]>> {
  const source = await swift('ScoreModels.swift')
  const lines = source.slice(0, source.indexOf('#if DEBUG')).split('\n')
  const fields: Record<string, string[]> = {}
  const stack: { name: string; depth: number }[] = []
  let depth = 0
  for (const line of lines) {
    const decl = /^\s*(?:struct|enum) (\w+)/.exec(line)
    if (decl?.[1]) stack.push({ name: decl[1], depth })
    const field = /^\s*(?:let|var) (\w+):[^{]*$/.exec(line)
    const top = stack.at(-1)
    if (field?.[1] && top && depth === top.depth + 1)
      (fields[top.name] ??= []).push(field[1])
    depth += (line.match(/\{/g) ?? []).length
    depth -= (line.match(/\}/g) ?? []).length
    while (stack.length && depth <= (stack.at(-1)?.depth ?? -1)) stack.pop()
  }
  return fields
}

test('each Swift score type declares exactly the fields of the contract', async () => {
  const fields = await swiftFields()
  for (const [name, contract] of Object.entries(CONTRACT)) {
    if (name === 'CardArt') continue
    expect({ name, fields: fields[name] }).toEqual({
      name,
      fields: Object.keys(contract),
    })
  }
  expect(await swift('ScoreModels.swift')).not.toMatch(/enum ScoreRank\b/)
})

test('both samples carry every field of the contract, and nothing else', async () => {
  const found = await samples()
  expect(Object.keys(found).sort()).toEqual(['creditsSampleJSON', 'sampleJSON'])
  for (const [name, json] of Object.entries(found))
    expect({ name, breaks: breaks(json, 'WalletScore', name) }).toEqual({
      name,
      breaks: [],
    })
})

test("the samples agree with the engine's ranks", async () => {
  const { sampleJSON: ready, creditsSampleJSON: credits } = await samples()
  if (!ready || !credits) throw new Error('No samples')
  expect(ready.credits).toBeNull()
  expect(ready.score).toBe(88)
  expect(ready.rank?.id).toBe(rankOf(88))
  expect(ready.next).toMatchObject({ rank: '5x', points: 2 })
  expect(ready.raise.rows).toHaveLength(3)
  expect(ready.cardPoints).toHaveLength(1)
  const card = ready.raise.rows.find((r) => r.kind === 'card')
  expect(ready.cardPoints[0]).toMatchObject({
    cardId: card?.id.replace(/^card:/, ''),
    points: card?.points,
  })
  expect(ready.share.cards).toHaveLength(3)
  for (const s of [ready, credits])
    expect(s.ranks.map((r) => [r.id, r.from, r.to])).toEqual(
      SCORE_RANKS.map((r, i) => [
        r.rank,
        r.from,
        (SCORE_RANKS[i + 1]?.from ?? 101) - 1,
      ]),
    )
  expect(credits.credits?.unanswered).toBe(5)
  expect(credits.rank?.id).toBe(rankOf(credits.score ?? 0))
  expect(credits.raise.rows[0]).toMatchObject({
    kind: 'credits',
    title: 'Answer 5 credits',
    points: null,
  })
})

test('a tagged raise row in the samples says the quarter once, as the engine words it', async () => {
  const found = await samples()
  const tagged = Object.values(found).flatMap((s) =>
    s.raise.rows.filter((r) => r.tag !== null),
  )
  expect(tagged.length).toBeGreaterThan(0)
  for (const row of tagged) {
    expect([row.title, row.tag].join(' ').match(/quarter/gi)).toHaveLength(1)
    expect(row.label.match(/quarter/gi)).toHaveLength(1)
    expect(row.label).toMatch(
      / this quarter, by [A-Z][a-z]{2} \d+, \d+ points?$/,
    )
  }
})

test('the score debug screens are listed and the app opens each', async () => {
  const names = [
    'score',
    'score-credits',
    'score-moved',
    'score-picture',
    'score-mint',
    'score-minting',
    'score-start-over',
    'score-recalc',
    'score-recalc-roll',
    'score-recalc-quick-roll',
    'score-card-zero',
  ]
  expect(
    SCREENS.filter((s) => s.name.startsWith('score')).map((s) => [
      s.name,
      s.open,
    ]),
  ).toEqual(names.map((n) => [n, `debug:${n}`]))
  const app = await swift('EarnrateApp.swift')
  expect(app).toContain('case .score: ScoreView()')
  expect(app).toContain('case .scoreCredits: ScoreCreditsRoute()')
  expect(await swift('WalletTab.swift')).toContain('.movingUp()')
})
