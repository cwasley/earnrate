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
    'up to 200 purchases in all',
    '180 days old or older',
    'possible matches needed for that answer',
    'only when a purchase is added',
  ])
    expect(log).toContain(claim)
})

test('spending totals disclose grouping, calendar windows and what survives clearing', () => {
  const log = between('apple-pay', 'card-for-here')
  for (const claim of [
    'monthly totals by card and kind of purchase for up to 24 calendar months',
    'daily totals by card for up to 13 calendar months',
    'amounts and estimated rewards, without store names',
    'Clear logged totals',
    'keeps your Purchases list, wallet progress and saved monthly amounts',
  ])
    expect(log).toContain(claim)
})

test('the iCloud copy and device backup are distinguished from the local spending log', () => {
  const log = between('apple-pay', 'card-for-here')
  expect(log).toContain(
    'excludes these records from device backups and from its private iCloud copy',
  )
  expect(log).toContain(
    'monthly amounts you save and progress toward caps, credits and bonuses',
  )
  const copy = between('icloud', 'bills-abroad')
  expect(copy).toContain(
    'what you set in My spending, the bills you pick on Bills',
  )
  expect(copy).toContain('which deletes the copy')
  expect(between('bills-abroad', 'score')).toContain(
    'These saved settings can come back with your iCloud copy',
  )
})
