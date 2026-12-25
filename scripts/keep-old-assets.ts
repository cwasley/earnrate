// Run between `yarn site:build` and the upload (yarn site:deploy). For about
// a minute after a deploy some of Cloudflare's locations still serve the
// previous build's pages, whose /assets files the new build doesn't have.
// This copies those files from the live site into site-dist/assets.
//
// Only what the live pages name is copied, never what the last deploy copied,
// so a deploy carries one earlier build's files and they don't pile up.
import { appendFile, readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const SITE = 'https://earnrate.dev'
const TRIES = 3

// A quoted (or CSS url()) reference to a file Vite named by its contents. A
// file without the hash is never copied: its name would bring old contents
// back under an address the new build may use.
const HASHED =
  /["'`(](?:\/?assets\/|\.\/)([\w.-]+-[\w-]{8}\.[a-z0-9]+)(?=["'`)])/g

export const hashedNames = (text: string) => [
  ...new Set([...text.matchAll(HASHED)].map((m) => m[1] ?? '')),
]

const TYPES: Record<string, RegExp> = {
  js: /javascript/,
  css: /^text\/css/,
}
// An error page answered with a 200 isn't a script, whatever its address says.
const typeFits = (name: string, type: string) =>
  TYPES[name.slice(name.lastIndexOf('.') + 1)]?.test(type) ??
  !/^(text|application\/json)\b/.test(type)

const addressOf = (file: string) =>
  `/${file
    .split(path.sep)
    .join('/')
    .replace(/\.html$/, '')}`.replace(/\/index$/, '/')

export type Kept = { kept: string[]; bytes: number; problems: string[] }

export async function keepOldAssets(options: {
  site: string
  dir: string
  retryMs?: number
}): Promise<Kept> {
  const { site, dir, retryMs = 1000 } = options
  const problems: string[] = []

  // null when the site has no such file. The body is read here so a download
  // cut short is tried again.
  const get = async (
    address: string,
  ): Promise<{ type: string; body: Buffer } | null> => {
    for (let tried = 1; ; tried++) {
      let why: string
      try {
        const response = await fetch(`${site}${address}`, {
          redirect: 'manual',
          signal: AbortSignal.timeout(20_000),
        })
        if (response.ok)
          return {
            type: response.headers.get('content-type') ?? '',
            body: Buffer.from(await response.arrayBuffer()),
          }
        await response.body?.cancel()
        if (response.status === 404) return null
        why = `answered ${String(response.status)}`
      } catch (e) {
        why = e instanceof Error ? e.message : String(e)
      }
      if (tried === TRIES) throw new Error(`${address}: ${why}`)
      await wait(retryMs)
    }
  }
  const attempt = async (job: () => Promise<void>) => {
    try {
      await job()
    } catch (e) {
      problems.push(e instanceof Error ? e.message : String(e))
    }
  }

  const assets = path.join(dir, 'assets')
  const built = new Set(await readdir(assets))
  const pages: string[] = []
  for (const file of await readdir(dir, { recursive: true }))
    if (
      file.endsWith('.html') &&
      hashedNames(await readFile(path.join(dir, file), 'utf8')).length > 0
    )
      pages.push(addressOf(file))

  const named = new Set<string>()
  await Promise.all(
    pages.map((address) =>
      attempt(async () => {
        const page = await get(address)
        for (const name of page ? hashedNames(page.body.toString('utf8')) : [])
          named.add(name)
      }),
    ),
  )
  if (named.size === 0 && problems.length === 0)
    problems.push('the live pages name no built files')

  // A file both builds have names only files both builds have, so only the
  // missing ones are read for the files they load in turn.
  const kept: string[] = []
  let bytes = 0
  const seen = new Set<string>()
  let next = [...named]
  while (next.length > 0) {
    const missing = next.filter((name) => !built.has(name) && !seen.has(name))
    for (const name of missing) seen.add(name)
    const found = new Set<string>()
    await Promise.all(
      missing.map((name) =>
        attempt(async () => {
          const file = await get(`/assets/${name}`)
          if (!file) throw new Error(`/assets/${name}: answered 404`)
          const { type, body } = file
          if (!typeFits(name, type))
            throw new Error(
              `/assets/${name}: answered with ${type || 'no type'}`,
            )
          await writeFile(path.join(assets, name), body)
          kept.push(name)
          bytes += body.length
          if (/\.(js|css)$/.test(name))
            for (const n of hashedNames(body.toString('utf8'))) found.add(n)
        }),
      ),
    )
    next = [...found]
  }
  return { kept: kept.sort(), bytes, problems }
}

export function keptLines({ kept, bytes, problems }: Kept): {
  said: string
  warning: string | null
} {
  const said =
    kept.length === 0
      ? 'Previous build: no files to keep.'
      : `Previous build: kept ${String(kept.length)} of its files (${(bytes / 1e6).toFixed(1)} MB) for pages still open or cached.`
  if (problems.length === 0) return { said, warning: null }
  const more =
    problems.length > 3 ? `; and ${String(problems.length - 3)} more` : ''
  return {
    said,
    warning: `NOT ALL OF THE PREVIOUS BUILD'S FILES WERE KEPT (${problems.slice(0, 3).join('; ')}${more}). For a minute or so after this deploy, some visitors may get a page whose scripts don't load.`,
  }
}

// Never stops a deploy: without the old files it is only as rough as every
// deploy was before this step, and the deploy may be the fix for whatever
// keeps the live site from answering.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = await keepOldAssets({
    site: SITE,
    dir: path.join(import.meta.dirname, '..', 'site-dist'),
  }).catch((e: unknown): Kept => ({
    kept: [],
    bytes: 0,
    problems: [e instanceof Error ? e.message : String(e)],
  }))
  const { said, warning } = keptLines(result)
  console.log(said)
  if (warning !== null) {
    console.warn(`WARNING: ${warning}`)
    // `yarn deploy` repeats it in its summary.
    const notes = process.env.EARNRATE_DEPLOY_NOTES
    if (notes) await appendFile(notes, `${warning}\n`)
  }
}
