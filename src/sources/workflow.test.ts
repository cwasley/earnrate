import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'

it('comments only nonempty repeat failures on the open card-sources issue', () => {
  const workflow = readFileSync('.github/workflows/check-sources.yml', 'utf8')
  const repeat = workflow.slice(workflow.indexOf('  repeat-failures:'))
  expect(repeat).toContain('GH_TOKEN: ${{ github.token }}')
  expect(repeat).toMatch(
    /if \[ -s weekly-summary\.md \]; then\s+number=\$\(gh issue list --label card-sources --state open .*\)\s+if \[ -n "\$number" \]; then\s+gh issue comment "\$number" --body-file weekly-summary\.md/,
  )
})

it('skips an incomplete week before accessing the checks branch', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'weekly-parts-'))
  try {
    writeFileSync(path.join(dir, 'other.json'), '{}')
    const output = execFileSync(
      'sh',
      [path.resolve('scripts/push-source-checks.sh'), dir, 'test', 'weekly'],
      {
        cwd: dir,
        env: { PATH: process.env.PATH },
        encoding: 'utf8',
      },
    )
    expect(output).toContain('Missing amex.json')
    expect(output).toContain('Skipping weekly history')
    expect(readFileSync(path.join(dir, 'weekly-summary.md'), 'utf8')).toBe('')
  } finally {
    rmSync(dir, { recursive: true })
  }
})
