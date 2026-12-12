// Reads site/app-news.yaml and checks it for scripts/build-app-catalog.ts,
// which sends its current entries as `news` in catalog-version.json.
import { existsSync } from 'node:fs'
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

// A page in the built site `out` or in the site's own files, as
// tests/pages.test.ts looks for one; yarn site:build builds the pages first.
export const sitePathExists =
  (out: string) =>
  (href: string): boolean => {
    const p = decodeURIComponent(href.split(/[?#]/)[0] ?? '')
    if (p === '/') return true
    const candidates = p.endsWith('/')
      ? [path.join(out, p, 'index.html')]
      : [
          path.join(out, `${p}.html`),
          path.join(out, p),
          path.join(ROOT, 'site', `${p}.html`),
          path.join(ROOT, 'site/public', p),
        ]
    return candidates.some((c) => existsSync(c))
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
