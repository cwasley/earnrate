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
    "the card's name, rate and conditions (which can include what's left of a credit or cap) and each card's color;",
    "how much you've spent of what each takes, the days left and your pace",
    'Not the names you gave your cards, your purchases or your monthly totals',
    "through Apple's WatchConnectivity, never through earnrate",
    'The Watch app makes no internet requests and never asks for your location',
    "watchOS may suggest its Smart Stack card when you're near a kind of place, such as a gas station; it decides that on the Watch and never tells earnrate where you are",
  ])
    expect(picks).toContain(claim)
  expect(picks).not.toContain('the rule it matched')
  expect(picks).not.toContain('how sure')
})

test('the store on the Watch is a name for five minutes, never a place', () => {
  const here = paragraph('watch-here')
  for (const claim of [
    'for five minutes at most',
    'with no extra location check or Apple Maps search',
    "Only earnrate's name for the store goes to the Watch, with earnrate's id for it when there's a pick, or This place when the match isn't sure",
    "never Apple Maps' name for it, where it is or your location",
    'The phone holds that arrival in memory only',
  ])
    expect(here).toContain(claim)
})

test('what the Watch and phone keep stays protected, out of backups and hidden when locked', () => {
  const storage = paragraph('watch-storage')
  for (const claim of [
    "Its complications and Smart Stack card get only the everyday and kind-of-place picks, their colors, your first bonus's progress, when a Lock Screen trip's pick ends and, for its five minutes, the store it's showing with its pick, which the Watch deletes soon after",
    'These files are protected, kept out of backups and never put in iCloud',
    'When the Watch is locked or its screen dims, it hides card names, rates, bonus progress and the store',
    'the phone keeps random ids for each Watch and a fingerprint of what it last sent, also out of backups',
    'Deleting earnrate from the Watch deletes its copy, and the phone stops sending',
  ])
    expect(storage).toContain(claim)
})

test('a purchase recorded on the Watch goes only to the iPhone and counts right away', () => {
  const purchases = paragraph('watch-purchases')
  for (const claim of [
    'Where the Watch app offers it, you can record a purchase there',
    'turn the Crown to the amount (or tap its typical estimate to start from that) and tap Send to iPhone',
    "The Watch sends your iPhone that amount, the card it showed, when you paid and your time zone, with random ids for the purchase, the pick and your Watch and a number for your wallet's version, through WatchConnectivity and never to earnrate",
    "The iPhone answers with each purchase's status",
    'the Watch keeps it in a protected file, out of backups, and sends it again for up to 7 days; once the phone has it, the Watch keeps only its status',
    'The Watch forgets a purchase 30 days after its last change, and one your iPhone never answered keeps its amount until then',
    'Your iPhone keeps what it receives in protected files, out of backups and the iCloud copy, and records it in Purchases like one you enter on the phone',
    'records it in Purchases like one you enter on the phone, where you can remove it',
    "One it can't count on its own waits in Watch purchases, which To do in your wallet opens, and earnrate tells you with a notification, if they're allowed, that shows no amount or card; it loses its details after 30 days, or 90 for a Watch you disconnected",
    'A recorded purchase counts toward your caps and welcome bonuses in your wallet, which its iCloud copy includes',
    'When the Watch is locked or its screen dims, it hides amounts and card names',
  ])
    expect(purchases).toContain(claim)
})

test("a store nudge's I used it stays on your devices and never records by itself", () => {
  const nudges = paragraph('watch-nudges')
  for (const claim of [
    'Where the app offers it, a store nudge has an I used it button, and iOS may show the nudge on your Watch too',
    "the nudge carries a random id, the card it named, earnrate's id for the store and the app's random id for the place",
    'The button never records anything by itself',
    'it opens the amount only when the Watch is showing that store with that card',
    "otherwise the Watch sends your iPhone the nudge's id through WatchConnectivity, keeping it in a protected file, out of backups, and sending it again for up to 7 days",
    'A purchase recorded from the nudge carries its id too, and your iPhone counts it only for that store and card on that day; anything else waits in Watch purchases for you to check',
    'Your iPhone keeps what each such nudge named, when it came and when you tapped I used it in a protected file, out of backups and the iCloud copy',
    "It forgets one after 7 days, or 30 if it's still waiting in Watch purchases for an amount",
    'None of this goes to earnrate',
  ])
    expect(nudges).toContain(claim)
})

test('the app still sends nothing else, and the Changes line names the Watch', () => {
  expect(page).toContain(
    'and what it sends your own Apple Watch (below), the app sends nothing else',
  )
  expect(page).toContain(
    "Also December 18: where the iPhone app (version 1.8 or later) comes with an Apple Watch app, it sends the Watch your picks, bonus progress and, for five minutes, the store you've just arrived at, once you tap Show picks there, through Apple's WatchConnectivity and never to earnrate.",
  )
  expect(page).toContain(
    "Also December 18: watchOS may suggest the Watch app's Smart Stack card near a kind of place, deciding that on the Watch and never telling earnrate.",
  )
  expect(page).not.toContain("doesn't use your location")
  expect(page).toContain(
    'Also December 18: where the Watch app offers it, a purchase recorded there goes to your iPhone, which records it like one you enter on the phone; never to earnrate.',
  )
  expect(page).toContain(
    "December 19, 2026: where the app offers it, a store nudge can have I used it, on your iPhone or a Watch it's shown on, which opens an amount or waits in Watch purchases; what it names stays on your devices, never sent to earnrate.",
  )
  expect(page).toContain(
    "are kept on the phone (a paired Apple Watch can get a store's name for five minutes: below), in the app's own storage",
  )
})
