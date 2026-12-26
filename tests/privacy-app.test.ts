import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

const read = (file: string) =>
  readFileSync(new URL(`../site/${file}`, import.meta.url), 'utf8')
    .replace(/<[^>]+>/g, (tag) =>
      tag.startsWith('<p id=') || tag === '</section>' ? tag : '',
    )
    .replace(/\s+/g, ' ')
const page = read('privacy.html')
const paragraph = (id: string) =>
  page.split(`<p id="${id}">`)[1]?.split(/<p id=|<\/section>/)[0] ?? ''

test('Nearby stores names what it was called, and what it keeps', () => {
  const nearby = paragraph('card-for-here')
  for (const claim of [
    'Nearby stores (Card for here before version 1.10), on the At a store tab, lists the stores near you',
    'Your location is never sent to earnrate',
    "doesn't keep the location",
    "the names it found last stay in the app's memory, never in a file, and Add a deal can suggest them for 30 minutes",
  ])
    expect(nearby).toContain(claim)
})

test('a typed deal says what is kept, where, and when it goes', () => {
  const typed = paragraph('deals-typed')
  for (const claim of [
    'From version 1.10, you can also type in a deal yourself',
    "(card, store, amount, any minimum or limit, end date, where it works, whether you've added it and the day you saved it), and it's never sent anywhere",
    'It stops showing once it ends, or 60 days after you last saved it if it has no end date',
    "is deleted when you next save a deal or a page, unless your bank's page still has the same deal",
    "If your bank's page has the same deal, both are kept but hidden",
  ])
    expect(typed).toContain(claim)
  expect(paragraph('deals-files')).toContain(
    'turning one bank off leaves the deals you typed as they are',
  )
  expect(read('terms.html')).toContain(
    'earnrate reads nothing from your bank for it, and counts the deal as you typed it, unless a page you shared says otherwise',
  )
})

test('Share says what goes with the link and what never does', () => {
  expect(paragraph('share-page')).toContain(
    'Your amounts, spending, deals and other cards are never in it. It goes only where you send it',
  )
})

test('a monthly amount tapped in Next card is in the iCloud copy', () => {
  expect(paragraph('icloud')).toContain(
    "a monthly amount you tap in Next card or on a card's page is kept with My spending, so it's copied too",
  )
})
