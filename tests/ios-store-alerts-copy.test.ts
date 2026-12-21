import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import ts from 'typescript'
import { expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const ios = path.join(ROOT, 'ios')
const oldName = /\bnudges?\b|\bwatch stores\b/i

const internalCopy = new Map<string, string[]>([
  ['engine/entry.ts', ['nudge']],
  ['earnrate/Watch/NudgeHandoffs.swift', ['watch-nudge-handoffs.json']],
  ['earnrate/earnrate/NudgeDeliveries.swift', ['nudge-deliveries.json']],
  ['earnrate/earnrate/Reminders.swift', ['nudge']],
  [
    'earnrate/earnrate/ShoppingChecks.swift',
    [
      'nudges.json',
      'missing nudge state looked unreadable',
      'corrupt nudge state looked empty',
      'unreadable nudge state looked empty',
    ],
  ],
  [
    'earnrate/earnrate/StoreNudges.swift',
    [
      'nudge',
      'nudge.\\(place)',
      'store-nudges.json',
      'store nudges entered',
      'store nudges look',
      'test store nudge',
    ],
  ],
  ['earnrate/earnrate/WalletTab.swift', ['nudge-intro']],
])

function engineStrings(file: string, source: string): string[] {
  const strings: string[] = []
  function visit(node: ts.Node) {
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node))
      strings.push(node.text)
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true))
  return strings
}

function swiftStrings(source: string): string[] {
  const tokens =
    /\/\/[^\n]*|\/\*[\s\S]*?\*\/|#*"""([\s\S]*?)"""#*|#*"((?:[^"\\\n]|\\.)*)"#*/g
  return [...source.matchAll(tokens)].flatMap(([, block, line]) => {
    const string = block ?? line
    return string === undefined ? [] : [string]
  })
}

test('iPhone and Watch copy use Store alerts', async () => {
  const files = (await readdir(ios, { withFileTypes: true, recursive: true }))
    .filter((file) => file.isFile())
    .map((file) => path.relative(ios, path.join(file.parentPath, file.name)))
    .filter(
      (file) =>
        !file.split(path.sep).includes('DerivedData') &&
        (file.endsWith('.swift') ||
          file.endsWith('/project.xcproj') ||
          (file.startsWith('engine/') && file.endsWith('.ts'))),
    )

  const offending = await Promise.all(
    files.map(async (file) => {
      const source = await readFile(path.join(ios, file), 'utf8')
      const strings = file.endsWith('.ts')
        ? engineStrings(file, source)
        : swiftStrings(source)
      return strings
        .filter(
          (string) =>
            oldName.test(string) && !internalCopy.get(file)?.includes(string),
        )
        .map((string) => ({ file, string }))
    }),
  )
  expect(offending.flat()).toEqual([])
})
