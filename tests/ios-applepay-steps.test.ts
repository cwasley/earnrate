import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import { applePayText } from '../ios/engine/entry.ts'
import { ROOT } from './helpers.ts'

const STEPS = path.join(ROOT, 'ios/earnrate/earnrate/ApplePaySteps.swift')

const text = applePayText(27, 'https://www.icloud.com/shortcuts/abc123')
const byHand = text.steps
const added = text.shortcut?.steps ?? []

// What each picture draws, as words its step must still say.
const SHOWS: Record<string, string[]> = {
  automationPlus: ['Tap +'],
  walletAnyCard: ['Wallet', 'Any Card'],
  transactionAmount: ['Transaction', 'Amount'],
  automationSwitch: ['Turn on', 'Wallet pass or payment card'],
}

function keys(source: string, list: string): [number, string][] {
  const found = new RegExp(
    `static func ${list}\\(_ step: Int\\)[^{]*\\{\\s*\\[([^\\]]*)\\]\\[step\\]`,
  ).exec(source)
  if (found?.[1] === undefined) throw new Error(`no ${list} keys`)
  return [...found[1].matchAll(/(\d+): \.(\w+)/g)].map((m) => [
    Number(m[1]),
    m[2] ?? '',
  ])
}

test('iOS 27 still has 7 steps by hand and 3 after the shortcut is added', () => {
  expect(byHand).toHaveLength(7)
  expect(added).toHaveLength(3)
})

test("each picture is keyed to the step whose words it draws, in both of iOS 27's lists", async () => {
  const source = await readFile(STEPS, 'utf8')
  const lists = [
    ['byHand', byHand],
    ['added', added],
  ] as const
  const used: string[] = []
  for (const [list, steps] of lists)
    for (const [step, picture] of keys(source, list)) {
      used.push(picture)
      for (const words of SHOWS[picture] ?? ['(unknown picture)'])
        expect(steps[step], `${list}[${String(step)}] .${picture}`).toContain(
          words,
        )
    }
  expect(used.sort()).toEqual(Object.keys(SHOWS).sort())
})

test('every picture says what it shows to VoiceOver', async () => {
  const source = await readFile(STEPS, 'utf8')
  const label = source.slice(
    source.indexOf('var label: String'),
    source.indexOf('\n    }\n', source.indexOf('var label: String')),
  )
  for (const picture of Object.keys(SHOWS))
    expect(label).toMatch(new RegExp(`case \\.${picture}: "[^"]{20,}"`))
  expect(source).toContain('.accessibilityLabel(picture.label)')
  expect(source).toContain('.accessibilityAddTraits(.isImage)')
  expect(source).not.toMatch(/AppIntent|Image\("|UIImage\(named/)
})
