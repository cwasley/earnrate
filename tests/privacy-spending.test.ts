import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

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
