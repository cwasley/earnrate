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

test('the Watch gets picks only once asked, and only from the paired iPhone', () => {
  const picks = paragraph('watch-picks')
  for (const claim of [
    'If the app (version 1.8 or later) comes with an Apple Watch app',
    'your iPhone sends your Watch nothing until you tap Show picks there',
    'picks from your saved cards only',
    "the card's name, rate and conditions, the rule it matched and how sure that is, and each card's color",
    "how much you've spent of what each takes, the days left and your pace",
    'Not the names you gave your cards, your purchases or your monthly totals',
    "through Apple's WatchConnectivity, never through earnrate",
    "The Watch app makes no internet requests and doesn't use your location",
  ])
    expect(picks).toContain(claim)
})

test('the store on the Watch is a name for five minutes, never a place', () => {
  const here = paragraph('watch-here')
  for (const claim of [
    'for five minutes at most',
    'with no extra location check or Apple Maps search',
    "Only earnrate's name for the store goes to the Watch, or This place when the match isn't sure",
    "never Apple Maps' name for it, where it is or your location",
    'The phone holds that arrival in memory only',
  ])
    expect(here).toContain(claim)
})

test('what the Watch and phone keep stays protected, out of backups and hidden when locked', () => {
  const storage = paragraph('watch-storage')
  for (const claim of [
    "its complications get only the everyday picks, their colors and your first bonus's progress",
    'These files are protected, kept out of backups and never put in iCloud',
    'When the Watch is locked or its screen dims, it hides card names, rates, bonus progress and the store',
    'the phone keeps only a random id for each Watch and a fingerprint of what it last sent',
  ])
    expect(storage).toContain(claim)
})

test('a Watch purchase goes to the phone, with its retention, and never to earnrate', () => {
  const purchases = paragraph('watch-purchases')
  for (const claim of [
    "the amount and whether it's exact or a typical estimate, the card, when you paid, your time zone",
    'The Watch tries to send it for up to 7 days, keeps only its status once the phone has it, and forgets it 30 days after its last change',
    "an estimate counts nothing until it's confirmed on the phone or matched to an exact purchase",
    'its details go after 30 days',
    'until 7 days after the pick ends',
    'which the iCloud copy of your wallet includes',
    'Nothing about it is sent to earnrate',
  ])
    expect(purchases).toContain(claim)
})

test('the app still sends nothing else, and the Changes line names the Watch', () => {
  expect(page).toContain(
    'and what it sends your own Apple Watch (below), the app sends nothing else',
  )
  expect(page).toContain(
    'where the iPhone app (version 1.8 or later) comes with an Apple Watch app',
  )
  expect(page).toContain(
    'purchases you record on the Watch go to the phone and are kept there',
  )
})
