// The random test behind Next card's groups, run by hand once per version:
// 1,000 made-up wallets at every spending range. Exits 1 on any losing row
// with the typical mix, or any losing first pick with a random one.
//
// node scripts/offer-worth-audit.ts [--wallets 1000] [--seed 1]
//   [--date YYYY-MM-DD]
//
// Takes several minutes on one core; to split it, run it with a few seeds
// and fewer wallets each.
import { parseArgs } from 'node:util'
import { loadCatalog } from '../src/data/load.ts'
import { localToday } from '../src/engine/periods.ts'
import { SPENDING_RANGES } from '../src/engine/spending-range.ts'
import {
  losingRows,
  rowText,
  sampleOffers,
  type SampleRow,
} from './offer-worth-sample.ts'

const { values } = parseArgs({
  options: {
    wallets: { type: 'string', default: '1000' },
    seed: { type: 'string', default: '1' },
    date: { type: 'string', default: localToday() },
  },
})

const sample = sampleOffers(
  await loadCatalog(),
  values.date,
  Number(values.seed),
  Number(values.wallets),
)

const worst = (ns: number[]) => ns.reduce((a, n) => Math.min(a, n), 0)
const count = (rows: SampleRow[]) => {
  const losing = rows.filter((r) => r.real < 0)
  const first = rows.filter((r) => r.first)
  const kept = rows.filter((r) => r.group === 'keep')
  const short = kept.filter((r) => r.realYearTwo < 0)
  return {
    rows: rows.length,
    losing: losing.length,
    worst: Math.round(worst(losing.map((r) => r.real))),
    first: first.length,
    'first losing': first.filter((r) => r.real < 0).length,
    keep: kept.length,
    'keep short in year two': short.length,
    'worst year two': Math.round(worst(short.map((r) => r.realYearTwo))),
  }
}

for (const mix of ['typical', 'random'] as const) {
  const rows = sample.rows.filter((r) => r.mix === mix)
  console.log(`\nReal spending: ${mix} mix`)
  console.table({
    ...Object.fromEntries(
      SPENDING_RANGES.map((range) => [
        range.name,
        count(rows.filter((r) => r.range === range.id)),
      ]),
    ),
    All: count(rows),
  })
}
console.log(
  `\n${String(sample.noneKept)} of ${String(sample.lists)} lists have nothing worth keeping.`,
)

const failures = losingRows(sample.rows)
for (const r of failures) console.log(rowText(r))
console.log(
  failures.length === 0 ? '\nPassed.' : `\n${String(failures.length)} failed.`,
)
process.exitCode = failures.length === 0 ? 0 : 1
