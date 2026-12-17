import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

const swift = (name: string) =>
  readFileSync(`ios/earnrate/earnrate/${name}.swift`, 'utf8')
const editor = swift('MySpendingView')

test('Replace submits the dialog preview and reloads a rejected revision', () => {
  expect(editor).toContain(
    'apply(c.keys, preview: c.result.preview, policy: choice.policy)',
  )
  expect(editor).toMatch(/case \.review:\s+expanded = true\s+await load\(\)/)
})
