import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const APP = path.join(ROOT, 'ios', 'earnrate')

// Where Swift gives App Intents the words Siri, Shortcuts and Spotlight show:
// titles, descriptions, parameters, dialogs, summaries, phrases, widget
// configuration, and a control's name and label.
const METADATA =
  /\b(?:title|description|shortTitle|requestValueDialog|name|subtitle)\s*[:=]|IntentDescription\(|TypeDisplayRepresentation\(|DisplayRepresentation\(|Summary\(|IntentDialog\(|\.configurationDisplayName\(|\.displayName\(|\.description\(|\bLabel\(/

// Files that declare intents, entities, shortcuts, widgets or controls.
// In-app text in other files may say Apple Pay.
const DECLARES =
  /:\s*(?:AppIntent|OpenIntent|AppEntity|AppShortcutsProvider|WidgetConfigurationIntent|Widget|ControlWidget)\b/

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
  expect(texts).toContain('Welcome bonus')
  expect(texts).toContain('Spending toward each welcome bonus you track.')
})

test('the scan reaches Card for here: its intent, shortcut and control', async () => {
  const found = await intentStrings()
  const texts = found.map((s) => s.text)
  expect(texts).toContain('Card for Here')
  expect(
    texts.some((t) => t.startsWith('Opens earnrate at Card for here')),
  ).toBe(true)
  expect(texts).toContain('Which card here in \\(.applicationName)')
  const control = found
    .filter((s) => s.file.endsWith('CardForHereControl.swift'))
    .map((s) => s.text)
  expect(control).toEqual(
    expect.arrayContaining([
      'Card for Here',
      "Finds the store you're in and the card to use there.",
    ]),
  )
  expect(control.filter((t) => t === 'Card for Here')).toHaveLength(2)
})

test('no intent metadata says Apple, which App Store processing refuses', async () => {
  const offending = (await intentStrings()).filter((s) => /apple/i.test(s.text))
  expect(offending).toEqual([])
})
