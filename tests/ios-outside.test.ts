import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { beforeAll, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { home, useCatalog } from '../ios/engine/entry.ts'
import { ROOT } from './helpers.ts'

const APP = path.join(ROOT, 'ios', 'earnrate')

async function swift(...parts: string[]): Promise<string> {
  return readFile(path.join(APP, ...parts), 'utf8')
}

beforeAll(async () => {
  useCatalog(await loadCatalog())
})

test('Outside the app names every widget and the control by their own names', async () => {
  const { widgets, control } = home().outside
  const dir = path.join(APP, 'earnrateWidgets')
  const names: string[] = []
  for (const file of await readdir(dir)) {
    if (!file.endsWith('.swift')) continue
    const source = await readFile(path.join(dir, file), 'utf8')
    for (const m of source.matchAll(/\.configurationDisplayName\("([^"]+)"\)/g))
      names.push(m[1] ?? '')
  }
  expect(names.sort()).toEqual(
    [widgets.sheet, widgets.bonus, widgets.purchase].sort(),
  )
  expect(await swift('earnrateWidgets', 'CardForHereControl.swift')).toContain(
    `.displayName("${control.name}")`,
  )
})

test("each Siri phrase shown is one of the app's own, with a store Siri knows", async () => {
  const { phrases } = home().outside.siri
  const intents = await swift('earnrate', 'Intents.swift')
  const stores = home().siriStores.flatMap((s) => [s.name, ...s.also])
  for (const phrase of phrases) {
    const named = phrase.replace(/\bearnrate\b/, '\\(.applicationName)')
    const patterns = [
      named,
      ...stores
        .filter((s) => named.includes(s))
        .map((s) => named.replace(s, '\\(\\.$store)')),
    ]
    expect(
      patterns.some((p) => intents.includes(`"${p}"`)),
      phrase,
    ).toBe(true)
  }
})

test('Outside the app never says apple, as Siri-facing text must not', () => {
  expect(JSON.stringify(home().outside)).not.toMatch(/apple/i)
})
