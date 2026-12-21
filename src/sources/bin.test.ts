import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { fetchSnapshots } from './fetch.ts'

vi.mock('./fetch.ts', () => ({
  fetchSnapshots: vi.fn().mockResolvedValue(new Map()),
}))
vi.mock(import('./coverage.ts'), async (original) => ({
  ...(await original()),
  readSourceFiles: () => Promise.resolve(new Map([['new.json', {}]])),
}))

it('reports coverage gaps after reading pages and saving results', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'source-check-'))
  const report = path.join(dir, 'report.md')
  const results = path.join(dir, 'results.json')
  const part = path.join(dir, 'part.json')
  const { argv, exitCode } = process
  vi.spyOn(process.stdout, 'write').mockReturnValue(true)
  try {
    process.argv = [
      ...argv.slice(0, 2),
      '--issuer',
      'amex',
      '--report',
      report,
      '--results',
      results,
      '--weekly-part',
      part,
    ]
    await import('./bin.ts')
    expect(fetchSnapshots).toHaveBeenCalled()
    expect(await readFile(report, 'utf8')).toContain(
      'new.json: no sources or explicit reason',
    )
    expect(await readFile(results, 'utf8')).toContain('amex')
    expect(await readFile(part, 'utf8')).toContain('failures')
    expect(process.exitCode).toBe(4)
  } finally {
    process.argv = argv
    process.exitCode = exitCode
    vi.restoreAllMocks()
    await rm(dir, { recursive: true })
  }
})
