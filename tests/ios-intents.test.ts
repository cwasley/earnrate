import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const APP = path.join(ROOT, 'ios', 'earnrate')

// Where Swift gives App Intents the words Siri, Shortcuts and Spotlight show:
// titles, descriptions, parameters, dialogs, summaries, phrases and widget
// configuration.
const METADATA =
  /\b(?:title|description|shortTitle|requestValueDialog|name|subtitle)\s*[:=]|IntentDescription\(|TypeDisplayRepresentation\(|DisplayRepresentation\(|Summary\(|IntentDialog\(|\.configurationDisplayName\(|\.description\(/

// Files that declare intents, entities, shortcuts or widgets. In-app text in
// other files may say Apple Pay.
const DECLARES =
  /:\s*(?:AppIntent|OpenIntent|AppEntity|AppShortcutsProvider|WidgetConfigurationIntent|Widget)\b/

async function swiftFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true })
  return entries
    .filter((e) => e.isFile() && e.name.endsWith('.swift'))
    .map((e) => path.join(e.parentPath, e.name))
}

function stripComments(source: string): string {
  return source
    .split('\n')
    .map((line) => line.replace(/^\s*\/\/.*$/, '').replace(/\s\/\/\s.*$/, ''))
    .join('\n')
}

// Each string literal on a metadata line, and each one in an AppShortcut's
// phrases list.
async function intentStrings(): Promise<{ file: string; text: string }[]> {
  const found: { file: string; text: string }[] = []
  for (const file of await swiftFiles(APP)) {
    const source = await readFile(file, 'utf8')
    if (!DECLARES.test(source)) continue
    const lines = stripComments(source).split('\n')
    let inPhrases = false
    for (const line of lines) {
      if (/phrases:\s*\[/.test(line)) inPhrases = true
      if (inPhrases || METADATA.test(line)) {
        for (const m of line.matchAll(/"((?:[^"\\]|\\.)*)"/g)) {
          found.push({ file: path.relative(ROOT, file), text: m[1] ?? '' })
        }
      }
      if (/^\s*\],?\s*$/.test(line)) inPhrases = false
    }
  }
  return found
}

test('the scan reaches every kind of intent metadata', async () => {
  const texts = (await intentStrings()).map((s) => s.text)
  expect(texts).toContain('Log a Purchase')
  expect(texts).toContain('Which Card')
  expect(texts).toContain('Which card at \\(\\.$store)')
  expect(
    texts.some((t) => t.startsWith('Ask \\(.applicationName) which card')),
  ).toBe(true)
  expect(texts.some((t) => t.startsWith('Logs a purchase toward'))).toBe(true)
  expect(texts).toContain('The card to use for one kind of purchase.')
  expect(texts).toContain('Cheat sheet')
})

test('no intent metadata says Apple, which App Store processing refuses', async () => {
  const offending = (await intentStrings()).filter((s) => /apple/i.test(s.text))
  expect(offending).toEqual([])
})
