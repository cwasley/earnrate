// Reads site/app-news.yaml and checks it for scripts/build-app-catalog.ts,
// which sends its current entries as `news` in catalog-version.json.
import { readdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'
import { parsePart } from '../src/data/catalog-file.ts'
import {
  AppNewsSchema,
  appNewsProblems,
  currentNews,
  idsIn,
  type AppNews,
} from '../src/schema/app-news.ts'
import type { Catalog } from '../src/schema/catalog.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
export const APP_NEWS_FILE =
  process.env.EARNRATE_APP_NEWS ?? path.join(ROOT, 'site/app-news.yaml')

export async function readAppNews(file = APP_NEWS_FILE): Promise<AppNews> {
  const raw: unknown = parse(await readFile(file, 'utf8')) ?? []
  return parsePart('site/app-news.yaml', raw, AppNewsSchema)
}

// A page of the built site `out`: an .html file or a folder's index.html,
// matched by exact name even on a case-insensitive disk.
export const sitePathExists =
  (out: string) =>
  (href: string): boolean => {
    const p = decodeURIComponent(href)
    if (p === '/') return true
    const parts = p.split('/').slice(1)
    const folder = parts.at(-1) === ''
    if (folder) parts.pop()
    if (parts.some((s) => s === '' || s === '.' || s === '..')) return false
    const hasEntry = (dir: string, name: string, wantDir: boolean) => {
      try {
        return readdirSync(dir, { withFileTypes: true }).some(
          (e) => e.name === name && (wantDir ? e.isDirectory() : e.isFile()),
        )
      } catch {
        return false
      }
    }
    let dir = out
    for (const s of parts.slice(0, -1)) {
      if (!hasEntry(dir, s, true)) return false
      dir = path.join(dir, s)
    }
    const last = parts.at(-1) as string
    if (folder || hasEntry(dir, last, true))
      return (
        hasEntry(dir, last, true) &&
        hasEntry(path.join(dir, last), 'index.html', false)
      )
    return hasEntry(dir, `${last}.html`, false)
  }

// The entries to send on `today`, or a throw naming every rule broken.
export function newsToSend(
  news: AppNews,
  catalog: Catalog,
  out: string,
  today: string,
): AppNews {
  const problems = appNewsProblems(
    news,
    {
      cards: new Set(catalog.cards.map((c) => c.id)),
      ids: idsIn(catalog),
      hasPath: sitePathExists(out),
    },
    today,
  )
  if (problems.length > 0)
    throw new Error(`site/app-news.yaml has problems:\n${problems.join('\n')}`)
  return currentNews(news, today)
}
