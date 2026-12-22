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

test("each fee bar's amount follows its label and wraps under it in full, and the legend goes one to a line when it doesn't fit", async () => {
  const section = await swift('earnrate', 'FeeCheckSection.swift')
  const bars = section.slice(
    section.indexOf('struct FeeCheckBars'),
    section.indexOf('struct FeeCheckBar<'),
  )
  expect(bars).toMatch(
    /Text\("\\\(Text\(row\.label\)[^\n]*\) \\\(Text\(row\.value\)\.bold\(\)[^\n]*\)"\)\n\s*\.font\(\.subheadline\)\n\s*\.frame\(maxWidth: \.infinity, alignment: \.leading\)\n\s*\.fixedSize\(horizontal: false, vertical: true\)/,
  )
  const legend = section.slice(
    section.indexOf('struct FeeCheckLegend'),
    section.indexOf('struct FeeChoice'),
  )
  expect(legend).toContain('ViewThatFits(in: .horizontal)')
  expect(legend).toContain(
    'entry(item)\n                        .fixedSize(horizontal: false, vertical: true)',
  )
})

test("a fee picker's meaning sits beside its question while both fit, else under it, wrapping in full", async () => {
  const section = await swift('earnrate', 'FeeCheckSection.swift')
  const tap = section.slice(
    section.indexOf('struct FeeCheckTap'),
    section.indexOf('struct FeeCheckAgainst'),
  )
  expect(tap).toMatch(
    /ViewThatFits\(in: \.horizontal\) \{\s*HStack\(alignment: \.firstTextBaseline, spacing: 12\) \{\s*ask\.fixedSize\(\)\s*Spacer\(minLength: 0\)\s*meaning\.fixedSize\(\)\s*\}\s*VStack\(alignment: \.leading, spacing: 2\) \{\s*ask\.fixedSize\(horizontal: false, vertical: true\)\s*meaning\.fixedSize\(horizontal: false, vertical: true\)/,
  )
  expect(tap).toContain(
    'FeeChoice(label: "\\(tap.ask) \\(tap.short)", options: tap.options, selected: $selected)',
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

test('the approved destinations use a marked inline title', async () => {
  const destinations = {
    SituationViews: 2,
    EasyModeView: 1,
    WhoPaysView: 1,
    DayOneView: 1,
    BestSetupsView: 1,
    Here: 1,
    BillsView: 1,
    BigPurchaseView: 1,
    MySpendingView: 1,
    WhatChangedView: 1,
  }
  for (const [file, count] of Object.entries(destinations)) {
    const source = await swift('earnrate', `${file}.swift`)
    expect(source.match(/\.featureTitle\(/g), file).toHaveLength(count)
  }
  const compare = await swift('earnrate', 'CompareView.swift')
  expect(compare).toContain(
    'BarTitle(titles: titles, barWidth: barWidth, marked: true)',
  )
  const who = await swift('earnrate', 'WhoPaysView.swift')
  expect(who).toContain('Button(text?.done ?? "") { dismiss() }')
})

test('six decorative dots sit above the title without taking toolbar space', async () => {
  const components = await swift('earnrate', 'Components.swift')
  const dots = components.slice(
    components.indexOf('struct BrandDots: View'),
    components.indexOf('struct EarnrateWordmark: View'),
  )
  expect(dots).toContain('ForEach(0..<6')
  expect(dots).toContain('.foregroundStyle(Color("AccentColor"))')
  expect(dots).toContain('.accessibilityHidden(true)')

  const marks = components.slice(
    components.indexOf('private struct MarkedTitle: ViewModifier'),
    components.indexOf('struct RowChevron: View'),
  )
  expect(marks).toMatch(/\.overlay\(alignment: \.top\)\s*\{\s*BrandDots\(/)
  expect(marks).toContain('.navigationTitle(title)')
  expect(marks).toContain('.navigationBarTitleDisplayMode(.inline)')
  expect(marks).toMatch(/if .*fits.*\{\s*ToolbarItem\(placement: \.principal\)/)

  const app = await swift('earnrate', 'EarnrateApp.swift')
  expect(app).toContain(
    'EarnrateWordmark(title: welcome.title, font: .system(size: wordmarkSize))',
  )
  expect(app.match(/EarnrateWordmark\(/g)).toHaveLength(1)
  expect(app).not.toContain('Text(welcome.title)')
  expect(await swift('earnrate', 'AboutView.swift')).toContain(
    'EarnrateWordmark()',
  )
})

test('Compare and feature titles measure and draw at the same capped size', async () => {
  const components = await swift('earnrate', 'Components.swift')
  for (const name of ['BarTitle', 'FeatureTitle']) {
    const body = components.split(`struct ${name}:`)[1]?.split('\n}')[0]
    expect(body, name).toContain('let fontSize = min(scaledSize, 30)')
    expect(body, name).toMatch(/\.fits\(.*at: fontSize, width:/)
    expect(body, name).toContain('.system(size: fontSize, weight: .semibold)')
  }
})

test('marked titles start at phone width until geometry arrives', async () => {
  const components = await swift('earnrate', 'Components.swift')
  const title = components.split('struct FeatureTitle:')[1]
  expect(title).toContain('@State private var width: CGFloat = 390')
  expect(title).toContain(
    '.onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }',
  )
})

test('Compare and feature titles reserve the same toolbar space by default', async () => {
  const components = await swift('earnrate', 'Components.swift')
  expect(components).toContain('static let defaultReservedWidth: CGFloat = 104')
  expect(components).toContain('barWidth - FeatureTitle.defaultReservedWidth')
  expect(components).toContain(
    'reservedWidth: CGFloat = FeatureTitle.defaultReservedWidth',
  )
})

test('Welcome scales its 24-point bold wordmark independently of About', async () => {
  const app = await swift('earnrate', 'EarnrateApp.swift')
  expect(app).toContain(
    '@ScaledMetric(relativeTo: .title2) private var wordmarkSize = 24.0',
  )
  const components = await swift('earnrate', 'Components.swift')
  const wordmark = components
    .split('struct EarnrateWordmark: View')[1]
    ?.split('\n}')[0]
  expect(wordmark).toContain('var font: Font = .title')
  expect(wordmark).toContain('.font(font.bold())')
})

test('the answer eyebrow wraps beside a multiline tax cost', async () => {
  const deck = await swift('earnrate', 'Deck.swift')
  expect(deck).toMatch(
    /Text\(pick\.compact\?\.bonusLead[^}]*?\.fixedSize\(horizontal: false, vertical: true\)\s*WholeWords\(pick\.name/,
  )
})

test('the unknown store lead and question both wrap in the answer header', async () => {
  const answer = await swift('earnrate', 'AnswerScreen.swift')
  const ask = answer.slice(
    answer.indexOf('private struct KindsAsk'),
    answer.indexOf('KindChips(kinds:'),
  )
  expect(ask).toMatch(
    /Text\(lead\)[^}]*\.fixedSize\(horizontal: false, vertical: true\)/,
  )
  expect(ask).toMatch(
    /Text\(kinds\.prompt\)[^}]*\.fixedSize\(horizontal: false, vertical: true\)/,
  )
})

test('Who pays uses the native title between Share and Done from XXXL up', async () => {
  const who = await swift('earnrate', 'WhoPaysView.swift')
  expect(who).toContain(
    '.featureTitle(text?.title ?? model.home?.titles.whoPays ?? "", reservedWidth: size >= .xxxLarge ? .infinity : 208)',
  )
})
