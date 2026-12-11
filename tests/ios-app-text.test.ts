import { readdir, readFile } from 'node:fs/promises'
import { beforeAll, describe, expect, test } from 'vitest'
import { about, applePayText, home, suggest } from '../ios/engine/entry.ts'
import {
  ALLOWED,
  ISSUER,
  kinds,
  seen,
  sweep,
  TIMEOUT,
  useData,
  walletScreensClean,
  walletsOf,
} from './ios-app-text-helpers.ts'
import { scan, unused, type Finding } from './no-minus-helpers.ts'

beforeAll(useData)

describe("the iPhone app's text shows no raw id, placeholder or minus sign", () => {
  test('screens that need no wallet', () => {
    const ids: Finding[] = []
    const minus: Finding[] = []
    const shown: [string, unknown][] = [
      ['home', home({ ios: 26 })],
      ['home iOS 18', home({ ios: 18 })],
      ['apple pay', applePayText(26)],
      [
        'about',
        about({
          appVersion: '1.4 (49)',
          downloaded: true,
          refused: '2027.01.01',
        }),
      ],
      ...['amex', 'sapphire', 'whole', 'gas', 'xyz'].map(
        (query): [string, unknown] => [`suggest ${query}`, suggest({ query })],
      ),
    ]
    for (const [where, value] of shown) {
      sweep(where, value, ids)
      scan(where, value, minus)
    }
    expect(kinds(ids)).toEqual([])
    expect(kinds(minus)).toEqual([])
  })

  test.for(walletsOf(0))('with %s', { timeout: TIMEOUT }, (name) => {
    walletScreensClean(name)
  })

  test('every allowance still matches something', () => {
    expect(unused(seen, ALLOWED)).toEqual([])
  })

  test('the sweep finds what it looks for', () => {
    const found: Finding[] = []
    sweep(
      't',
      { title: 'amex-gold', id: 'amex-gold', cardId: 'amex-gold' },
      found,
    )
    sweep('t', { text: 'Earns 4x at travel.car_rental' }, found)
    sweep('t', { text: 'Add the MM-DD date' }, found)
    sweep('t', { text: 'Resets each cardmember_year' }, found)
    sweep('t', { text: 'Worth undefined a year' }, found)
    sweep('t', { lead: 'What issuers changed' }, found)
    sweep(
      't',
      {
        url: 'https://www.earnrate.dev/cards/amex-gold',
        text: 'See earnrate.dev/cards/amex-gold or 2026-12-06',
      },
      found,
    )
    expect(found.map((f) => f.text)).toEqual([
      'raw id: amex-gold',
      'raw id travel.car_rental in: Earns 4x at travel.car_rental',
      '"MM-DD" in: Add the MM-DD date',
      '"cardmember_year" in: Resets each cardmember_year',
      '"undefined" in: Worth undefined a year',
      '"issuers" in: What issuers changed',
    ])
  })
})

// Swift string literals, interpolations taken out, on lines that aren't
// comments: `card.issuer` and `"skippedIssuers"` aren't words a person reads.
function swiftIssuerLines(source: string): string[] {
  return source
    .split('\n')
    .filter((line) => !/^\s*\/\//.test(line))
    .flatMap((line) =>
      [...line.matchAll(/"((?:[^"\\]|\\.)*)"/g)]
        .map((m) => (m[1] ?? '').replace(/\\\([^)]*\)/g, ''))
        .filter((text) => ISSUER.test(text)),
    )
}

test('no Swift string in the app says issuer to a person', async () => {
  const root = new URL('../ios/earnrate/', import.meta.url)
  const files = (await readdir(root, { recursive: true })).filter((f) =>
    f.endsWith('.swift'),
  )
  expect(files.length).toBeGreaterThan(10)
  const found: string[] = []
  for (const file of files)
    for (const text of swiftIssuerLines(
      await readFile(new URL(file, root), 'utf8'),
    ))
      found.push(`${file}: ${text}`)
  expect(found).toEqual([])
  expect(
    swiftIssuerLines(
      'Text("Pick an issuer")\n// the issuer\nDisplayRepresentation(subtitle: "\\(issuer)")',
    ),
  ).toEqual(['Pick an issuer'])
})
