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

test("Next card's score chip never breaks, takes a line of its own where it doesn't fit, and reads as its label", async () => {
  const next = await swift('earnrate', 'NextCardTab.swift')
  const chip = next.slice(
    next.indexOf('private struct ScorePointsChip'),
    next.indexOf('// "Offer as of'),
  )
  expect(chip).toContain('Text("Score \\(points.points)")')
  expect(chip).toContain('.fixedSize()')
  expect(chip).toContain('.accessibilityLabel(points.label)')
  expect(
    next.match(/ViewThatFits\(in: \.horizontal\)/g)?.length,
  ).toBeGreaterThanOrEqual(2)
  expect(next.match(/points\?\.label, row\.flag/g)).toHaveLength(2)
  expect(next).toContain(
    'guard !model.scoreStale, let score = model.cachedScore, score.state == .ready else { return [:] }',
  )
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

test("the fee bar's legend goes one under another, each in full, when it doesn't fit on a line", async () => {
  const page = await swift('earnrate', 'CardPageView.swift')
  const legend = page.slice(
    page.indexOf('private struct FeeLegend'),
    page.indexOf('private struct FeeSpending'),
  )
  expect(legend).toContain('ViewThatFits(in: .horizontal)')
  expect(legend).toContain('entry(item).fixedSize()')
  expect(legend).toContain(
    'entry($0).fixedSize(horizontal: false, vertical: true)',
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
