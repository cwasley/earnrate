import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const APP = path.join(ROOT, 'ios/earnrate')

const swift = (...parts: string[]) => readFile(path.join(APP, ...parts), 'utf8')

test("Next card's offer date moves to the next line whole, never split inside the date", async () => {
  const next = await swift('earnrate', 'NextCardTab.swift')
  expect(next).toContain(
    'var asOfWhole: String { asOf.replacingOccurrences(of: " ", with: "\\u{00A0}") }',
  )
  expect(next).not.toMatch(/Text\("[^"]*\\\(row\.asOf\)/)
})

test('Next card shows no earnrate score chip: the score screen names the card to add', async () => {
  const next = await swift('earnrate', 'NextCardTab.swift')
  expect(next).not.toMatch(/ScorePointsChip|cardPoints|cachedScore/)
})

test("the welcome-bonus Lock Screen line gives way a whole word at a time and doesn't grow", async () => {
  const bonus = await swift('Shared', 'BonusViews.swift')
  expect(bonus).toContain('case .accessoryInline: inline(first)')
  const inline = bonus.slice(bonus.indexOf('private func inline('))
  expect(inline.slice(0, inline.indexOf('\n    }\n'))).toContain(
    'ViewThatFits(in: .horizontal)',
  )
  expect(bonus).not.toMatch(/inline\(first\)\.dynamicTypeSize/)
})

test("the fee bar's legend is one column at accessibility sizes, each item wrapping in full and the fee never squeezed", async () => {
  const section = await swift('earnrate', 'FeeCheckSection.swift')
  const legend = section.slice(
    section.indexOf('struct FeeCheckLegend'),
    section.indexOf('struct FeeChoice'),
  )
  expect(legend).toContain('if size.isAccessibilitySize')
  expect(legend).toContain(
    'entry(item.kind, item.label, item.value)\n                .fixedSize(horizontal: false, vertical: true)',
  )
  expect(legend).toContain(
    'entry(nil, fee.label, fee.value)\n                        .fixedSize()',
  )
})

test('a popover shows its scroll bar on opening, so a cut sentence reads as more to scroll', async () => {
  const components = await swift('earnrate', 'Components.swift')
  const popover = components.slice(
    components.indexOf('func infoPopover('),
    components.indexOf('// Figures side by side'),
  )
  expect(popover).toContain('.scrollIndicatorsFlash(onAppear: true)')
})
