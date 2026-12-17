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
test('retry overlays pending changes including removed keys on restored amounts', () => {
  expect(swift('AppModel')).toContain(
    'for key in draft.pendingKeys { amounts[key] = draft.amounts[key] }',
  )
})
