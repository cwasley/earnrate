import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { beforeAll, describe, expect, test } from 'vitest'
import { travel, useCatalog } from '../ios/engine/entry.ts'
import { loadCatalog } from '../src/data/load.ts'
import { ROOT } from './helpers.ts'

const SWIFT = path.join(ROOT, 'ios/earnrate/earnrate')

const sources = new Map<string, string>()

beforeAll(async () => {
  useCatalog(await loadCatalog())
  for (const file of await readdir(SWIFT))
    if (file.endsWith('.swift'))
      sources.set(file, await readFile(path.join(SWIFT, file), 'utf8'))
})

const swift = (file: string) => {
  const source = sources.get(file)
  if (source === undefined) throw new Error(`No ${file}`)
  return source
}

function block(source: string, head: string): string {
  const start = source.indexOf(head)
  if (start < 0) throw new Error(`No ${head}`)
  let depth = 0
  for (let i = source.indexOf('{', start); i < source.length; i++) {
    if (source[i] === '{') depth++
    if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1)
  }
  throw new Error(`${head} never closes`)
}

describe('every sheet closes with the one ✕, at its top left', () => {
  test('it reads Close', () => {
    const close = block(swift('SheetChrome.swift'), 'struct SheetClose')
    expect(close).toContain('ToolbarItem(placement: .cancellationAction)')
    expect(close).toContain('Button("Close", systemImage: "xmark"')
  })

  test('no sheet draws its own, and none has a button at the top right', () => {
    for (const [file, source] of sources) {
      if (file === 'SheetChrome.swift') continue
      expect(source, file).not.toContain('placement: .cancellationAction')
      expect(source, file).not.toContain('placement: .confirmationAction')
    }
  })

  test('the sheets that save as you go have only the ✕', () => {
    const settings = swift('WalletSettingsSheet.swift')
    expect(settings).toContain('SheetClose { dismiss() }')
    expect(settings).not.toContain('.sheetBar')
    const who = swift('WhoPaysView.swift')
    expect(who).toContain('SheetClose { dismiss() }')
    expect(who).not.toContain('.sheetBar')
  })

  test('a sheet still saving keeps its ✕ off', () => {
    expect(swift('LinkSheets.swift')).toContain(
      'SheetClose(disabled: saving) { dismiss() }',
    )
    expect(swift('NudgeViews.swift')).toContain(
      'SheetClose(disabled: nudges.setupPending) { dismiss() }',
    )
  })
})

describe('one filled button at the bottom', () => {
  test('the bar is the system one, above the keyboard and the home indicator', () => {
    const bar = block(swift('SheetChrome.swift'), 'func sheetBar')
    expect(bar).toContain('safeAreaBar(edge: .bottom')
  })

  test.each([
    ['AnswerOptions.swift', 'private struct AmountSheet'],
    ['AnswerOptions.swift', 'struct RecordSheet'],
    ['CardSettingsView.swift', 'private struct DaySheet'],
    ['DayOneBonusView.swift', 'struct OpenedDaySheet'],
    ['DayOneCreditView.swift', 'struct DayOneCreditSheet'],
    ['DayOneOfferView.swift', 'struct DayOneOfferView'],
    ['MovingUpView.swift', 'private struct MovingUpSheet'],
    ['ScoreShare.swift', 'private struct ScoreShareSheet'],
    ['TripDates.swift', 'struct TripDatesSheet'],
    ['WhoPaysPicker.swift', 'struct WhoPaysPicker'],
  ])('%s, %s', (file, head) => {
    const sheet = block(swift(file), head)
    expect(sheet).toContain('SheetClose { dismiss() }')
    expect(sheet.match(/\.sheetBar\b/g)).toHaveLength(1)
    expect(sheet.match(/SheetButtonStyle\(\)/g)).toHaveLength(1)
  })

  test('each waits for what it always waited for', () => {
    const options = swift('AnswerOptions.swift')
    expect(block(options, 'private struct AmountSheet')).toMatch(
      /SheetButtonStyle\(\)\)\s*\.disabled\(value == nil\)/,
    )
    expect(block(options, 'struct RecordSheet')).toMatch(
      /SheetButtonStyle\(\)\)\s*\.disabled\(amount == nil \|\| working\)/,
    )
    expect(swift('TripDates.swift')).toMatch(
      /SheetButtonStyle\(\)\)\s*\.disabled\(cruise \? ports\.isEmpty : country == nil\)/,
    )
    expect(swift('DayOneOfferView.swift')).toMatch(
      /SheetButtonStyle\(\)\)\s*\.disabled\(saving\)/,
    )
    expect(swift('ScoreShare.swift')).toMatch(
      /SheetButtonStyle\(\)\)\s*\.disabled\(ready == nil \|\| opening\)/,
    )
  })

  test("My offer's Save steps aside while a field is typed in, and every field has Done and scrolls clear of it", () => {
    const file = swift('DayOneOfferView.swift')
    const sheet = block(file, 'struct DayOneOfferView')
    expect(sheet).toMatch(
      /keyboardWillShowNotification\)\) \{ _ in typing = true \}/,
    )
    expect(sheet).toMatch(
      /keyboardWillHideNotification\)\) \{ _ in typing = false \}/,
    )
    expect(sheet).toContain('.sheetBar(!typing) {')
    expect(sheet).toMatch(
      /if rewardFocused \{\s*ToolbarItemGroup\(placement: \.keyboard\) \{\s*Spacer\(\)\s*Button\("Done"\) \{ rewardFocused = false \}/,
    )
    expect(sheet).toContain('RevealsFields(rewardFocused: rewardFocused)')
    const reveals = block(file, 'private struct RevealsFields')
    expect(reveals).toContain('.environment(\\.revealField, reveal)')
    expect(reveals).toContain('reveal(Self.reward)')
  })

  test("My offer keeps each reward type's own figure", () => {
    const sheet = block(
      swift('DayOneOfferView.swift'),
      'struct DayOneOfferView',
    )
    expect(sheet).toMatch(
      /\.onChange\(of: draft\.unit\) \{ old, new in\s*\(rewardText, otherRewards\) = Self\.switched\(rewardText, from: old, to: new, others: otherRewards\)/,
    )
  })

  test('a recorded purchase leaves only the ✕, with Undo in the page', () => {
    const record = block(swift('AnswerOptions.swift'), 'struct RecordSheet')
    expect(record).toContain('.sheetBar(receipt == nil)')
    expect(record).toMatch(
      /recorded\.canUndo && !undoneHere \{\s*Button\(ask\.undo\) \{ Task \{ await undo\(recorded\) \} \}\s*\.disabled\(working\)/,
    )
  })
})

describe('trip dates', () => {
  test('its button says Save trip', () => {
    const { sheet } = travel({
      wallet: { cards: [] },
      today: '2027-03-01',
      trip: null,
    }).trip
    expect(sheet.done).toBe('Save trip')
  })

  test('a saved one has Remove trip in view under Save trip, and it still asks', () => {
    const sheet = block(swift('TripDates.swift'), 'struct TripDatesSheet')
    const bar = block(sheet, '.sheetBar')
    expect(bar).toMatch(
      /if saved != nil \{[^{]*Button\(sheet\.remove, role: \.destructive\) \{ removing = true \}\s*\.buttonStyle\(SheetChoiceStyle\(\)\)\s*\.confirmationDialog\(sheet\.removeAsk, isPresented: \$removing/,
    )
    expect(sheet.match(/model\.setTrip\(nil\)/g)).toHaveLength(1)
    expect(block(bar, '.confirmationDialog(')).toContain('model.setTrip(nil)')
  })

  test('it and the lists behind it sit on the warm canvas', () => {
    const trip = swift('TripDates.swift')
    for (const head of [
      'struct TripDatesSheet',
      'private struct TripCountryList',
      'private struct CruiseLineList',
    ])
      expect(block(trip, head), head).toContain('.canvasList()')
    expect(trip).not.toContain('secondarySystemGroupedBackground')
  })
})
