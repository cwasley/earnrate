// Which link the share box hands out. The page names a short link itself,
// so its address is ready inside the tap that copies or shares it, and the
// report is saved after. A link that couldn't be made is forgotten, and
// the next tap names a new one.
import type { LinkUpdater } from '../app/report-link.ts'
import { DARK_QUERY } from '../report-ids.ts'
import { SHARED_LINK_TITLE, scoredTitle } from '../reports.ts'
import type { Source } from './source.ts'
import { shortUrl, type Saved, type Written } from './store.ts'

// Said after a tap that named a link which then couldn't be saved: its
// address may already be on the clipboard or sent, and it won't open.
export function notMade(result: Exclude<Written, 'ok'>): string {
  return result === 'full'
    ? "That link couldn't be made today, so it won't open. Try again tomorrow."
    : "That link couldn't be made just now, so it won't open. Try again in a minute."
}

export const DELETED =
  'Deleted. That link now says the report is gone, and nothing of it is kept.'

export const UNDELETED = "Couldn't delete the link: earnrate.dev didn't answer."

export type Target = {
  url: string
  fresh: Saved | null // named just now: its report still has to be saved
}

export function pickLink(
  origin: string,
  have: Saved | null,
  name: () => Saved,
): Target {
  if (have !== null) return { url: shortUrl(origin, have.id), fresh: null }
  const fresh = name()
  return { url: shortUrl(origin, fresh.id), fresh }
}

// The address handed out: ending in ?dark when the page is dark at the tap,
// so the link's preview is the dark score picture (site/reports.ts). The
// page it opens is the same either way, and the mode isn't stored.
export const inMode = (url: string, dark: boolean) =>
  dark ? `${url}${DARK_QUERY}` : url

// Share's title is the link preview's title, so the two agree.
export const shareTitle = (score: number | null) =>
  score === null ? SHARED_LINK_TITLE : scoredTitle(score)

// The score the link's preview carries: the page's own while it shows the
// saved wallet, otherwise the one last written to the link ("88 4x").
export function linkTitleScore(
  shown: { score: number } | null | undefined,
  edited: boolean,
  stored: string | null,
): number | null {
  if (!edited && shown !== undefined) return shown?.score ?? null
  const n = stored === null ? NaN : Number.parseInt(stored, 10)
  return Number.isInteger(n) ? n : null
}

// Only the visitor's own wallet has a link this browser keeps and updates:
// the saved one, or the one they start by tapping cards in. A shared report
// never does.
export function ownLink(source: Source, link: LinkUpdater): LinkUpdater | null {
  return source.kind === 'own' || source.kind === 'pick' ? link : null
}
