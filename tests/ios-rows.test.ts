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
  expect(found.sort()).toEqual(['NextCardTab.swift', 'StoreTab.swift'])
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
  const tiles = page.slice(
    page.indexOf('private struct CreditTiles: View'),
    page.indexOf('private struct CreditTile: View'),
  )
  expect(tiles).toMatch(/min\(3, credits\.count, /)
  expect(tiles).toContain('CreditTile(credit: $0).frame(width: cell)')
  expect(tiles).toContain('Color.clear.frame(width: cell)')
})
