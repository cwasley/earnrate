import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const APP = path.join(ROOT, 'ios', 'earnrate', 'earnrate')

// The app as it ships: screenshot hooks open folds, release builds don't.
const shipped = (source: string) =>
  source.replace(/#if DEBUG[\s\S]*?#endif/g, '')

const section = await readFile(path.join(APP, 'FeeCheckSection.swift'), 'utf8')
const page = shipped(
  await readFile(path.join(APP, 'CardPageView.swift'), 'utf8'),
)
// The card page from its fee section on.
const feePart = page.slice(
  page.indexOf('// Worked out after the page shows'),
  page.indexOf('    // The fee section for the level, comparison and credits'),
)

describe("the fee section's folds all start closed", () => {
  test('the section is found in the card page', () => {
    expect(feePart.length).toBeGreaterThan(500)
    expect(feePart).toContain('FeeCheckRows(')
  })

  test("the section's own folds open only through a binding the page holds", () => {
    const folds = [...section.matchAll(/DisclosureGroup\(([^)]*)\)/g)]
    expect(folds.length).toBeGreaterThan(0)
    for (const [, args] of folds) expect(args).toBe('isExpanded: $expanded')
    expect(section).not.toMatch(/@State[^\n]*=\s*true/)
  })

  test('every fold the page passes in is a state that starts false and is never set true', () => {
    const passed = [...feePart.matchAll(/expanded: \$(\w+)/g)].map(
      ([, name]) => name ?? '',
    )
    expect(new Set(passed).size).toBeGreaterThanOrEqual(3)
    for (const name of passed) {
      expect(page, name).toMatch(
        new RegExp(`@State private var ${name} = false\\b`),
      )
      expect(page, name).not.toMatch(new RegExp(`\\b${name} = true\\b`))
      expect(page, name).not.toMatch(new RegExp(`\\b${name}\\.toggle\\(`))
    }
  })

  test('Details starts closed and contains the arithmetic, break-even and excluded perks', () => {
    const detailsAt = feePart.indexOf(
      'DisclosureGroup(isExpanded: $detailsOpen)',
    )
    expect(detailsAt).toBeGreaterThan(feePart.indexOf('CreditUseDisclosure('))
    expect(page).toContain('@State private var detailsOpen = false')
    expect(page).not.toContain('detailsOpen = true')
    const details = feePart.slice(detailsAt)
    for (const item of [
      'view.breakEven',
      'FeeCheckRows(',
      'FeeCheckNotCounted(',
      'section.countedTitle',
    ]) {
      expect(details).toContain(item)
    }
    const folds = [...feePart.matchAll(/DisclosureGroup\(([^)]*)\)/g)]
    expect(folds.length).toBeGreaterThan(0)
    expect(folds.map(([, args]) => args)).toEqual([
      'isExpanded: $detailsOpen',
      'section.countedTitle',
    ])
  })
})
