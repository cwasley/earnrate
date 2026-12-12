// The fee section before and after its redesign, for every fee card: the old
// verdict and figure (`feeVerdict`, against the best no-fee card at Less,
// Typical and More) beside the new headline, result and figure
// (`feeCheckView`, next to the no-fee baseline card at each level or brand
// level), its top three perks and a flag on every verdict that flips.
//
// node scripts/fee-audit.ts [--before before.json] [--save-before before.json]
//   [--date YYYY-MM-DD]
//
// --save-before saves the old side as JSON and stops; --before reads the old
// side from such a file instead of working it out.
import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { loadCatalog } from '../src/data/load.ts'
import {
  feeCheckBasis,
  feeCheckView,
  type FeeCheckKind,
} from '../src/engine/fee-check.ts'
import { feeVerdict } from '../src/engine/fee-verdict.ts'
import {
  feeWorthKit,
  SPENDING_LEVELS,
  type SpendingLevel,
} from '../src/engine/fee-worth.ts'
import { localToday } from '../src/engine/periods.ts'
import type { Catalog } from '../src/schema/catalog.ts'

type OldLevel = { verdict: string; kind: string; net: number; figure: string }
type OldCard = {
  id: string
  name: string
  fee: number
  levels: Record<SpendingLevel, OldLevel>
}
type Before = { today: string; cards: OldCard[] }

const LEVELS = Object.keys(SPENDING_LEVELS) as SpendingLevel[]

function oldSide(catalog: Catalog, today: string): Before {
  const kit = feeWorthKit(catalog, today)
  const cards = catalog.cards.flatMap((card): OldCard[] => {
    const w = kit.feeYear(card)
    if (w === null) return []
    const at = (level: SpendingLevel): OldLevel => {
      const v = feeVerdict(
        catalog,
        { ...w, typical: w.typical * SPENDING_LEVELS[level] },
        today,
      )
      return { verdict: v.verdict, kind: v.kind, net: v.net, figure: v.figure }
    }
    return [
      {
        id: card.id,
        name: card.name,
        fee: card.annual_fee ?? 0,
        levels: { less: at('less'), typical: at('typical'), more: at('more') },
      },
    ]
  })
  return { today, cards }
}

const { values } = parseArgs({
  options: {
    before: { type: 'string' },
    'save-before': { type: 'string' },
    date: { type: 'string' },
  },
})

const catalog = await loadCatalog()
const today = values.date ?? localToday()

if (values['save-before'] !== undefined) {
  const before = oldSide(catalog, today)
  writeFileSync(values['save-before'], `${JSON.stringify(before, null, 1)}\n`)
  console.log(
    `Saved ${String(before.cards.length)} fee cards to ${values['save-before']}`,
  )
  process.exit(0)
}

const before: Before =
  values.before === undefined
    ? oldSide(catalog, today)
    : (JSON.parse(readFileSync(values.before, 'utf8')) as Before)

// The old "Worth it if you use the credits" counted every credit; the new
// section opens a card not held with every credit but one whose membership
// is paid for after a trial.
const oldKind = (kind: string): FeeCheckKind =>
  kind === 'if-credits' ? 'worth' : (kind as FeeCheckKind)

const KIND_WORDS: Record<FeeCheckKind, string> = {
  worth: 'ahead',
  even: 'about even',
  not: 'short',
}

const cell = (text: string) => text.replaceAll('|', '/')

const rows: string[] = []
const flips = new Map<string, number>()
let flipped = 0
let flippedAtOpen = 0
for (const card of catalog.cards) {
  const basis = feeCheckBasis(catalog, card, today)
  if (basis === null) continue
  const old = before.cards.find((c) => c.id === card.id)
  const opened = feeCheckView(basis)
  const levels = basis.levels.map((l) => {
    const v = feeCheckView(basis, { level: l.id })
    return {
      id: l.id,
      name: l.name,
      kind: v.kind,
      headline: v.headline,
      result: v.result,
    }
  })
  // Less, Typical and More beside the new section's three levels in order:
  // the same three for most cards, how much the brand is used for a brand's.
  const changed = LEVELS.flatMap((level, i) => {
    const was = old?.levels[level]
    const now = levels[i]
    if (was === undefined || now === undefined) return []
    const from = oldKind(was.kind)
    if (from === now.kind) return []
    const key = `${KIND_WORDS[from]} to ${KIND_WORDS[now.kind]}`
    flips.set(key, (flips.get(key) ?? 0) + 1)
    if (now.id === basis.tap.level) flippedAtOpen++
    return [`${now.name}: ${key}`]
  })
  if (changed.length > 0) flipped++
  rows.push(
    [
      cell(card.name),
      `$${String(basis.fee)}`,
      ...LEVELS.map((level) => {
        const was = old?.levels[level]
        return was === undefined
          ? 'no section'
          : `${was.verdict}: ${was.figure}`
      }),
      ...levels.map(
        (l) =>
          `${basis.tap.kind === 'brand' ? `${l.name}: ` : ''}${l.headline}, ${l.result}`,
      ),
      cell((opened.notCounted?.shown ?? []).join('; ')),
      changed.length === 0 ? '' : `FLIP ${changed.join('; ')}`,
    ].join(' | '),
  )
}

const kinds = [...flips].map(([k, n]) => `${String(n)} ${k}`).join(', ')
const readFrom =
  values.before === undefined
    ? ''
    : `, read from ${values.before} (worked out ${before.today})`
console.log(
  [
    `# Fee section, before and after (${today})`,
    '',
    `Before: feeVerdict, against the best no-fee card, every credit counted${readFrom}. After: feeCheckView, next to a no-fee card at the baseline rate, every credit counted but one that needs a membership paid for after a free trial (it starts untapped), at Less, Typical and More or at the brand's three levels. A flip is a level whose result moves between ahead, about even and short; "Worth it if you use the credits" counts as ahead.`,
    '',
    `${String(rows.length)} fee cards. ${String(flipped)} have a flip at some level, ${String(flippedAtOpen)} at the level the section opens on. Level flips: ${kinds === '' ? 'none' : kinds}.`,
    '',
    '| Card | Fee | Before: Less | Before: Typical | Before: More | After: first | After: middle (opens) | After: last | Top perks, not counted | Flips |',
    '|---|---|---|---|---|---|---|---|---|---|',
    ...rows.map((r) => `| ${r} |`),
  ].join('\n'),
)
