import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { SPENDING_RANGES } from '../src/engine/spending-range.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { linkScoreJob, scoreSpending } from '../site/app/score-job.ts'
import { EVENTS } from '../site/events.ts'
import { ROOT } from './helpers.ts'

const page = readFileSync(
  new URL('../site/privacy.html', import.meta.url),
  'utf8',
)
  .replace(/<[^>]+>/g, (tag) => (tag.startsWith('<p id=') ? tag : ''))
  .replace(/\s+/g, ' ')

function between(start: string, end: string) {
  expect(page).toContain(`<p id="${start}">`)
  expect(page).toContain(`<p id="${end}">`)
  return page.split(`<p id="${start}">`)[1]?.split(`<p id="${end}">`)[0] ?? ''
}

test('Purchases explains both sources, insertion-time retention and protected matches', () => {
  const log = between('apple-pay', 'card-for-here')
  for (const claim of [
    "Apple's Shortcuts app",
    'I used it',
    'When adding an entry, the app drops entries 180 days old or older and keeps up to 200',
    'Purchases that need your answer and entries they might match are kept first',
  ])
    expect(log).toContain(claim)
})

test('spending totals disclose grouping, calendar windows and what survives clearing', () => {
  const log = between('apple-pay', 'card-for-here')
  for (const claim of [
    'Monthly totals by card and kind of purchase cover up to 24 calendar months',
    'daily totals by card up to 13, both including this month',
    'amounts and estimated rewards, without store names',
    'Clear logged totals',
    "each purchase's part in them, Apple Pay reward estimates kept for matching",
    'Your Purchases list, wallet progress and saved monthly amounts stay',
  ])
    expect(log).toContain(claim)
})

test('the iCloud copy and device backup are distinguished from the local spending log', () => {
  const log = between('apple-pay', 'card-for-here')
  expect(log).toContain('out of device backups and the iCloud copy')
  expect(log).toContain("They're never sent to earnrate")
  const copy = between('icloud', 'bills-abroad')
  expect(copy).toContain(
    'what you set in My spending, the bills and amounts you pick on Bills',
  )
  expect(copy).toContain('progress toward caps, credits and bonuses')
  expect(copy).toContain(
    'leaves out your Purchases list, logged totals, a kept partner',
  )
  expect(copy).toContain('Turning it off deletes the copy')
  const saved = between('bills-abroad', 'score')
  expect(saved).toContain('can come back with your iCloud copy')
  expect(saved).toContain("They're never sent to earnrate")
})

test('the privacy page says the monthly total tapped stays in the browser', () => {
  expect(page).toContain('the rough monthly total you tap')
})

test('only the pages that draw it can reach the monthly amount tapped, and no request, link or wallet code does', () => {
  const files = ['site', 'scripts', 'remote/src', 'src'].flatMap((dir) =>
    readdirSync(path.join(ROOT, dir), { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.(ts|tsx|js|html)$/.test(f) && !/\.test\./.test(f))
      .map((f) => `${dir}/${f}`),
  )
  const reads = files.filter((f) =>
    /earnrate:spending-range|\b(RANGE_KEY|loadRange|saveRange|loadSpendingBasis)\b/.test(
      readFileSync(path.join(ROOT, f), 'utf8'),
    ),
  )
  expect(reads.sort()).toEqual([
    'scripts/pages/worth.ts',
    'site/app/App.tsx',
    'site/app/MyWallet.tsx',
    'site/app/Spending.tsx',
    'site/app/saved-spending.ts',
    'site/app/spending-range.ts',
    'site/index.html',
    'site/rate/Rate.tsx',
  ])
})

test('no event is named for an amount, and a wallet has nowhere to keep one', () => {
  for (const { id } of SPENDING_RANGES)
    for (const event of EVENTS) expect(event).not.toContain(id)
  const wallet = WalletSchema.safeParse({
    cards: [],
    spending_range: '500-to-1000',
  })
  expect(JSON.stringify(wallet.data ?? {})).not.toContain('500-to-1000')
})

test("a report link's score is on typical spending, whatever amount was tapped", async () => {
  const catalog = await loadCatalog()
  const wallet = WalletSchema.parse({ cards: [{ id: 'amex-gold' }] })
  for (const include of [true, false]) {
    const job = linkScoreJob(catalog, wallet, null, include, '2026-12-23')
    expect(job?.spending.typical).toBe(true)
  }
  expect(
    scoreSpending(catalog, null, true, '500-to-1000').lines.reduce(
      (t, l) => t + l.monthly,
      0,
    ),
  ).toBeCloseTo(750)
})
