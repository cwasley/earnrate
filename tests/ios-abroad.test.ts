import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const read = (file: string) =>
  readFile(path.join(ROOT, 'ios/earnrate/earnrate', file), 'utf8')

const body = (source: string, start: string) => {
  const from = source.indexOf(start)
  expect(from).toBeGreaterThan(-1)
  return source.slice(from, source.indexOf('\n    }\n', from))
}

test('abroad mode set by hand holds through a lookup in the U.S.', async () => {
  const source = await read('Abroad.swift')
  const saw = body(source, 'func saw(region code: String)')
  const us = saw.indexOf('if code == "US" {')
  const held = saw.indexOf('if on, until != nil { return false }')
  expect(us).toBeGreaterThan(-1)
  expect(held).toBeGreaterThan(us)
  expect(saw.indexOf('stored = false')).toBeGreaterThan(held)
})
