import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

test('the bonus pill under the front card keeps to one line until the accessibility sizes', async () => {
  const source = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/WalletTab.swift'),
    'utf8',
  )
  const controls = source.slice(source.indexOf('private struct FrontControls'))
  const note = controls.slice(
    controls.indexOf('if let note = held.note'),
    controls.indexOf('} else if held.ask'),
  )
  expect(note).toContain('.lineLimit(size.isAccessibilitySize ? nil : 1)')
  expect(note).toMatch(
    /\.minimumScaleFactor\(size\.isAccessibilitySize \? 1 : 0\.\d+\)/,
  )
})
