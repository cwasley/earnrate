import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

test('the available Wallet pass discloses its transfer and any point-value difference before the button', async () => {
  const swift = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/SheetPicture.swift'),
    'utf8',
  )
  expect(swift.match(/Text\(sheet\.pass\.note\)/g)).toHaveLength(1)
  expect(swift).toContain(
    'let canAddPass = PKAddPassesViewController.canAddPasses()',
  )
  expect(swift).toMatch(
    /if canAddPass \{\s*VStack\([^\n]+\) \{\s*Text\(sheet\.pass\.note\)\s*if let values = sheet\.pass\.values \{\s*Text\(values\)\s*\}/,
  )
  expect(swift.indexOf('Text(sheet.pass.note)')).toBeLessThan(
    swift.indexOf('AddPassButton('),
  )
  expect(swift).toMatch(/if canAddPass \{\s*ZStack \{\s*AddPassButton\(/)
})
