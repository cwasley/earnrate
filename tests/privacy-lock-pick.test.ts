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
    'If the app (version 1.8 or later) offers Lock Screen under Store alerts in its settings',
    'a trip starts only when you tap Start shopping for 1 hour',
    'there are no store alerts between trips',
    'in automatic mode it sends your location and search terms to Apple Maps',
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
    "the store, the card's name and drawing, and the rate or what's left of a credit or cap, sometimes with a limit",
    'anyone who sees your Lock Screen or linked displays may see the store, card and rewards',
    'it shows Unlock to see the card instead',
    'On a paired Apple Watch or in CarPlay, the Live Activity says only Card for here (for the earnrate Watch app, see below)',
    'no ids, location, amounts spent or wallet',
    "logged with them on the phone, as above: the store's nudge, when it showed and where the store is",
    "kept only in the app's memory",
    'the app forgets its picks; the stop log stays on the phone',
    'not in your wallet or its iCloud copy',
  ])
    expect(pick).toContain(claim)
})

test('the Changes line ties the Lock Screen to the app offering it and the stop log', () => {
  expect(page).toContain(
    'where the iPhone app (version 1.8 or later) offers it, store nudges can show on the Lock Screen',
  )
  expect(page).toContain('stops logged on the phone like other nudges')
})
