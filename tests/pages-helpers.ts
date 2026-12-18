import { execFile } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { loadCatalog } from '../src/data/load.ts'
import { addDays, localToday } from '../src/engine/periods.ts'
import { pageContext } from '../scripts/pages/context.ts'
import { offerCheckedOn } from '../src/engine/offers.ts'
import {
  checkedEvidence,
  quotesHash,
  type SourceStatus,
} from '../src/schema/checks.ts'
import { ROOT } from './helpers.ts'

export const catalog = await loadCatalog()
export const today = localToday()
export const ctx = pageContext(catalog, { today, dataVersion: 'test' })

export const unescape = (s: string) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')

export function htmlFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.html'))
    .map((f) => path.join(dir, f))
}

// Passes a day after each card's offer review and full review, except one
// card whose quotes changed after its check.
export const STALE = 'amex-gold'
export const checks: SourceStatus = {
  version: 1,
  cards: Object.fromEntries(
    catalog.cards.map((c) => [
      c.id,
      {
        offers: {
          passed: addDays(offerCheckedOn(c), 1),
          hash: c.id === STALE ? '0123456789abcdef' : quotesHash(c, 'offers'),
          by: 'automatic' as const,
        },
        full: {
          passed: addDays(c.last_verified, 1),
          hash:
            c.id === STALE
              ? '0123456789abcdef'
              : quotesHash({ evidence: checkedEvidence(catalog, c) }, 'full'),
          by: 'automatic' as const,
        },
      },
    ]),
  ),
}

export const buildPages = (out: string, checksFile: string, date?: string) =>
  promisify(execFile)(process.execPath, ['scripts/build-pages.ts'], {
    cwd: ROOT,
    env: {
      ...process.env,
      EARNRATE_PAGES_OUT: out,
      EARNRATE_OG: 'off',
      EARNRATE_CHECKS: checksFile,
      ...(date === undefined ? {} : { EARNRATE_PAGES_TODAY: date }),
    },
    maxBuffer: 64 * 1024 * 1024,
  })

export const answerAndRanking = (dir: string, file: string) => {
  const html = readFileSync(path.join(dir, 'best', file), 'utf8')
  return {
    answer: /<p class="answer">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? '',
    ranking: /<ol class="cards">[\s\S]*?<\/ol>/.exec(html)?.[0] ?? '',
  }
}
