// The commit and data version a Worker build stamps into its bundle, so the
// live Worker can say what it was built from.
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import type { BuildStamp } from '../src/mcp/running.ts'

const run = promisify(execFile)

// A build from a tree with uncommitted changes isn't that commit.
export function stampedCommit(short: string, porcelain: string): string {
  return porcelain.trim() === '' ? short : `${short}-dirty`
}

export async function dataVersion(root: string): Promise<string> {
  return (await readFile(path.join(root, 'data', 'VERSION'), 'utf8')).trim()
}

// Without git or outside a checkout there is no commit to name.
export async function buildStamp(root: string): Promise<BuildStamp> {
  const git = async (...args: string[]) =>
    (await run('git', args, { cwd: root })).stdout
  const data = await dataVersion(root)
  try {
    const short = (await git('rev-parse', '--short', 'HEAD')).trim()
    const commit = stampedCommit(short, await git('status', '--porcelain'))
    return { commit, dataVersion: data }
  } catch {
    return { dataVersion: data }
  }
}
