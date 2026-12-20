import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

// Every line of shipped code or page template that reads a card's review
// day (`last_verified`, `offer_checked`, offerCheckedOn called or passed on,
// its carried copy `lastVerified`, or `Checked.reviewed`). A date shown to a person comes from cardChecked or
// offerChecked (src/engine/checked.ts), the last passing check; only these
// places read the review itself, each for the reason given. A new read
// fails here: route it through checked.ts instead.
const ALLOWED: Record<string, { reads: number; why: string }> = {
  'src/engine/checked.ts': {
    reads: 10,
    why: 'the shared functions: a check counts only when later than the review, which they fall back to',
  },
  'src/schema/card.ts': { reads: 2, why: 'the fields themselves' },
  'src/data/integrity.ts': {
    reads: 3,
    why: 'refuses an offer_checked not after last_verified',
  },
  'src/engine/offers.ts': {
    reads: 4,
    why: "OfferSummary.lastVerified, the offer's review, carried beside checked/checkedBy, and offerCheckedOn's import and re-export",
  },
  'src/engine/wallet-summary.ts': {
    reads: 2,
    why: "WalletSummary.lastVerified, the card's review, carried beside checked/checkedBy",
  },
  'src/mcp/schemas.ts': {
    reads: 2,
    why: 'the output schemas of those two summaries',
  },
  'src/engine/next-card-text.ts': {
    reads: 3,
    why: "offerAsOfText's review fallback, used only where offerChecked found no later check",
  },
  'scripts/pages/welcome-offers.ts': {
    reads: 2,
    why: "rowDate's review fallback, used only where offerChecked found no later check, and the review carried into the Checked that offerSeenText takes",
  },
  'src/format/wallet.ts': {
    reads: 1,
    why: "list_wallet's review fallback, used only where cardChecked found no later check",
  },
  'ios/engine/entry.ts': {
    reads: 3,
    why: "the app's cardChecked: the version file's day when later than the review, else the review",
  },
  'scripts/smoke-checked.ts': {
    reads: 1,
    why: "the packed package's smoke test, building its expected line",
  },
  'scripts/pages/taxes.ts': {
    reads: 1,
    why: "the IRS processors' fee page, not a card: the source check's status file has no day for it",
  },
  'src/schema/tax-payments.ts': { reads: 1, why: 'the field itself' },
  'site/companies.html': {
    reads: 2,
    why: 'names the fields in prose, explaining how cards are checked; reads no date',
  },
  'src/schema/bill-prices.ts': { reads: 1, why: 'the field itself' },
  'src/schema/costco-travel.ts': { reads: 1, why: 'the field itself' },
  'src/schema/cruise-lines.ts': { reads: 1, why: 'the field itself' },
  'src/schema/perks.ts': {
    reads: 1,
    why: "brand_prices' field itself: a brand's page, not a card",
  },
}

const DIRS = [
  'src',
  'site',
  'scripts',
  'ios/engine',
  'remote',
  'pass',
  'monitor',
]
const READ =
  /last_verified|offer_checked|offerCheckedOn\b|lastVerified|\.reviewed\b|\{[^}]*\breviewed\b[^}]*\}\s*=/

async function sources(dir: string): Promise<string[]> {
  const entries = await readdir(path.join(ROOT, dir), { withFileTypes: true })
  const out: string[] = []
  for (const e of entries) {
    const rel = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name !== 'node_modules' && e.name !== 'dist')
        out.push(...(await sources(rel)))
    } else if (
      /\.(ts|tsx|js|mjs|html)$/.test(e.name) &&
      !/\.test\.ts$/.test(e.name)
    ) {
      out.push(rel)
    }
  }
  return out
}

test('no shown date reads the review day directly, outside the allowed places', async () => {
  const counts: Record<string, number> = {}
  for (const dir of DIRS)
    for (const file of await sources(dir)) {
      const lines = (await readFile(path.join(ROOT, file), 'utf8')).split('\n')
      const reads = lines.filter(
        (l) => READ.test(l) && !l.trim().startsWith('//'),
      ).length
      if (reads > 0) counts[file] = reads
    }
  expect(counts).toEqual(
    Object.fromEntries(Object.entries(ALLOWED).map(([f, a]) => [f, a.reads])),
  )
})
