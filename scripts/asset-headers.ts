// The last step of `yarn site:build`: turns the /assets/* rule in
// site-dist/_headers into one rule per built file. Cloudflare applies a
// _headers rule to its 404s too, so the wildcard told browsers to keep a
// missing file's 404 for a year. Files that scripts/keep-old-assets.ts adds
// later get no rule, only Cloudflare's default (checked on every use).
import { readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Cloudflare reads 100 rules and skips the rest with only a warning.
export const MAX_RULES = 90

const WILDCARD = /^\/assets\/\*\n((?:[ \t]+\S.*\n)+)/m
const HASHED = /^[\w.-]+-[\w-]{8}\.[a-z0-9]+$/

export function withAssetRules(
  headers: string,
  files: string[],
): { text: string; rules: number } {
  const fields = WILDCARD.exec(headers)?.[1]
  if (fields === undefined) throw new Error('_headers has no /assets/* rule')
  if (files.length === 0) throw new Error('site-dist/assets has no built files')
  const unhashed = files.filter((name) => !HASHED.test(name))
  if (unhashed.length > 0)
    throw new Error(
      `not named by their contents, so not safe to cache for good: ${unhashed.join(', ')}`,
    )
  const block = files
    .toSorted()
    .map((name) => `/assets/${name}\n${fields}`)
    .join('')
  const text = headers.replace(WILDCARD, () => block)
  const rules = text.match(/^(?:\/|https:\/\/)/gm)?.length ?? 0
  if (rules > MAX_RULES)
    throw new Error(
      `_headers would have ${String(rules)} rules. Cloudflare reads only 100, and this build stops at ${String(MAX_RULES)}: build fewer /assets files (codeSplitting in site/vite.config.ts) or cache them another way.`,
    )
  return { text, rules }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dist = path.join(import.meta.dirname, '..', 'site-dist')
  const file = path.join(dist, '_headers')
  const { text, rules } = withAssetRules(
    await readFile(file, 'utf8'),
    await readdir(path.join(dist, 'assets')),
  )
  await writeFile(file, text)
  console.log(
    `Wrote _headers (${String(rules)} rules of ${String(MAX_RULES)}).`,
  )
}
