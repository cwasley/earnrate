import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('comments only nonempty repeat failures on the open card-sources issue', () => {
  const workflow = readFileSync('.github/workflows/check-sources.yml', 'utf8')
  const repeat = workflow.slice(workflow.indexOf('  repeat-failures:'))
  expect(repeat).toContain('GH_TOKEN: ${{ github.token }}')
  expect(repeat).toMatch(
    /if \[ -s weekly-summary\.md \]; then\s+number=\$\(gh issue list --label card-sources --state open .*\)\s+if \[ -n "\$number" \]; then\s+gh issue comment "\$number" --body-file weekly-summary\.md/,
  )
})
