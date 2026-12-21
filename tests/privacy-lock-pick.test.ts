import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

const page = readFileSync(
  new URL('../site/privacy.html', import.meta.url),
  'utf8',
)
  .replace(/<[^>]+>/g, (tag) =>
    tag.startsWith('<p id=') || tag === '</section>' ? tag : '',
  )
  .replace(/\s+/g, ' ')

function paragraph(id: string) {
  expect(page).toContain(`<p id="${id}">`)
  return page.split(`<p id="${id}">`)[1]?.split(/<p id=|<\/section>/)[0] ?? ''
}

test('a Lock Screen trip starts only from a tap and keeps Apple Maps rules', () => {
  const trip = paragraph('lock-trip')
  for (const claim of [
    'From version 1.8.1, the app can show which card to use on your Lock Screen while you shop, with store nudges on or off',
    "A trip starts only when you tap Start shopping for 1 hour, in the app's settings or Card for here",
    'plus restaurants and other kinds of store',
    'in automatic mode it sends your location and search terms to Apple Maps, when you start and as you move or stop',
    'If a trip has no card to show at a store, a store nudge can still come when those are on',
    'with "Only stores I pick" it makes no searches in the background',
    'Your location is never sent to earnrate',
    'for at most 20 places and 30 minutes, in memory only',
  ])
    expect(trip).toContain(claim)
})

test('the pick says what the Live Activity shows, to whom, and what it holds', () => {
  const pick = paragraph('lock-pick')
  for (const claim of [
    'with no notification or push, and sends nothing to earnrate',
    'For up to 10 minutes',
    "the store (or stores close together), the card's name and drawing, and the rate or what's left of a credit or cap, sometimes with a limit",
    'anyone who sees your Lock Screen or linked displays may see the store, card and rewards',
    'it shows Unlock to see the card instead',
    "On a paired Apple Watch or in CarPlay, the Live Activity says only Card for here at one store, but can name the stores, cards and rewards when you're at more than one (for the earnrate Watch app, see below)",
    'no ids, location, amounts spent or wallet',
    "These stops don't count toward store nudges' 3 a day, and the app keeps no log of them",
    "kept only in the app's memory",
    'the app forgets its picks and the extra stores it was watching',
  ])
    expect(pick).toContain(claim)
})

test('the Changes line ties the Lock Screen to the app offering it and the stop log', () => {
  expect(page).toContain(
    'where the iPhone app (version 1.8 or later) offers it, store nudges can show on the Lock Screen',
  )
  expect(page).toContain('stops logged on the phone like other nudges')
  expect(page).toContain(
    "December 21, 2026: from version 1.8.1, the iPhone app's shopping trip works with store nudges on or off, also searches Apple Maps for restaurants and other kinds of store, can show more than one store, on a paired Apple Watch or in CarPlay too, and no longer logs its stops.",
  )
})

test('a shopping trip is named wherever the page limits location and searches', () => {
  for (const claim of [
    'searches of Apple Maps for Card for here, store nudges and shopping trips',
    "Apart from store nudges and shopping trips (below), it doesn't check where you are",
    'as does turning nudges off, except on a shopping trip (below)',
    'They need Precise Location, and location set to Always',
  ])
    expect(page).toContain(claim)
})
