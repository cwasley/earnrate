import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const APP = path.join(ROOT, 'ios', 'earnrate')

test('the app compares a file protection class as a typed value, never by raw value', async () => {
  const entries = await readdir(APP, { withFileTypes: true, recursive: true })
  const found: string[] = []
  for (const e of entries) {
    if (!e.isFile() || !e.name.endsWith('.swift')) continue
    const text = await readFile(path.join(e.parentPath, e.name), 'utf8')
    text.split('\n').forEach((line, i) => {
      if (/fileProtection\??\.rawValue|protection\.rawValue/.test(line))
        found.push(`${e.name}:${String(i + 1)}`)
    })
  }
  expect(found).toEqual([])
})
