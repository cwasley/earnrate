import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const SWIFT = path.join(ROOT, 'ios/earnrate/earnrate')

async function sources(): Promise<[string, string[]][]> {
  const files = (await readdir(SWIFT)).filter((f) => f.endsWith('.swift'))
  return Promise.all(
    files.map(async (f): Promise<[string, string[]]> => [
      f,
      (await readFile(path.join(SWIFT, f), 'utf8')).split('\n'),
    ]),
  )
}

const ICON = /systemImage:|titleAndIcon|symbol: "|\} icon: \{/

test('a small row with the row arrow has no icon at its left', async () => {
  const found: string[] = []
  for (const [file, lines] of await sources())
    lines.forEach((line, i) => {
      if (!line.includes('RowChevron()') || file === 'Components.swift') return
      const before = lines.slice(Math.max(0, i - 7), i)
      // Next card's "Compare two cards" is one of that screen's main choices.
      if (before.some((l) => l.includes('next.compare.title'))) return
      if (before.some((l) => ICON.test(l)))
        found.push(`${file}:${String(i + 1)}`)
    })
  expect(found).toEqual([])
})

test("only a screen's main choices keep an icon beside the row arrow", async () => {
  const found: string[] = []
  for (const [file, lines] of await sources())
    lines.forEach((line, i) => {
      if (!/RowLink(To)?\(/.test(line) || line.includes('struct ')) return
      if (lines.slice(i, i + 6).some((l) => ICON.test(l))) found.push(file)
    })
  // Next card's Best setups and Big purchase, and At a store's search.
  expect(found.sort()).toEqual([
    'NextCardTab.swift',
    'NextCardTab.swift',
    'StoreTab.swift',
  ])
})

test('the fold-out rows in answers and card pages have no icon at their left', async () => {
  const answer = await readFile(path.join(SWIFT, 'AnswerScreen.swift'), 'utf8')
  const components = await readFile(
    path.join(SWIFT, 'Components.swift'),
    'utf8',
  )
  const body = (source: string, name: string) => {
    const start = source.indexOf(`struct ${name}: View`)
    return source.slice(start, source.indexOf('\n}\n', start))
  }
  for (const part of [
    body(answer, 'ProtectionDisclosure'),
    body(answer, 'SiteCreditDisclosure'),
    body(components, 'AssumesDisclosure'),
  ])
    expect(part).not.toMatch(ICON)
})

test("a card page's credit tiles fill a row they don't share and are sized at their column's width", async () => {
  const page = await readFile(path.join(SWIFT, 'CardPageView.swift'), 'utf8')
  const grid = page.slice(
    page.indexOf('struct CreditGrid<'),
    page.indexOf('private struct CreditTile: View'),
  )
  expect(grid).toMatch(/min\(3, items\.count, /)
  expect(page).not.toMatch(/CreditGrid\(items: credits,[^{]*columns:/)
  expect(grid).toContain('tile($0).frame(width: cell)')
  expect(grid).toContain('Color.clear.frame(width: cell)')
  expect(page).toMatch(/CreditGrid\(items: credits,/)
})

test("the score's credits step keeps two columns where they fit, so a card's lone credit takes half the row", async () => {
  const page = await readFile(path.join(SWIFT, 'CardPageView.swift'), 'utf8')
  const grid = page.slice(
    page.indexOf('struct CreditGrid<'),
    page.indexOf('private struct CreditTile: View'),
  )
  expect(grid).toContain('var columns = 1')
  expect(grid).toContain(
    'var n = max(1, min(3, items.count, fit), min(columns, fit))',
  )
  const step = await readFile(
    path.join(SWIFT, 'ScoreCreditsView.swift'),
    'utf8',
  )
  expect(step).toMatch(
    /CreditGrid\(items: tiles, [^{]*, columns: 2\) \{ tile in/,
  )
})

test('"Credits you use" in the fee section reuses card settings\' tiles and taps on the card page\'s grid, with no icon in its row', async () => {
  const settings = await readFile(
    path.join(SWIFT, 'CardSettingsView.swift'),
    'utf8',
  )
  const start = settings.indexOf('struct CreditUseDisclosure: View')
  const fold = settings.slice(start, settings.indexOf('\n}\n', start))
  expect(fold).toContain('let tiles = taps.shown(marks.tiles)')
  expect(fold).toContain('CreditGrid(items: tiles')
  expect(fold).toContain('CreditMarkTile(tile: tile')
  expect(fold).toContain('taps.tap(tile)')
  expect(fold).toContain('model.edit(id, edit)')
  expect(fold.slice(fold.indexOf('} label: {'))).not.toMatch(ICON)
  const section = settings.slice(
    settings.indexOf('private struct CreditsSection'),
    settings.indexOf('struct CreditMarkTaps'),
  )
  expect(section).toContain('taps.tap(tile)')
  expect(section).toContain('CreditMarkTile(tile: tile')
})

test('a card page has no Keep or replace: the fee reminder opens its fee section', async () => {
  const page = await readFile(path.join(SWIFT, 'CardPageView.swift'), 'utf8')
  expect(page).not.toMatch(/[Kk]eepOrReplace|keepAnswer/)
  const app = await readFile(path.join(SWIFT, 'EarnrateApp.swift'), 'utf8')
  expect(app).toContain(
    'case .keep(let id): CardPageView(id: id, feeFirst: true)',
  )
})
