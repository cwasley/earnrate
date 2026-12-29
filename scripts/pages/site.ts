// What every static page shares: escaping, the page frame (header,
// breadcrumbs, footer, JSON-LD, social tags), the drawn cards and the
// title and description lengths search results show.
import type { Catalog } from '../../src/schema/catalog.ts'
import { cardArtSvg, cardColor } from '../../src/format/card-art.ts'
import { APP_BANNER, APP_STORE_URL } from '../../site/app-store.ts'
import { homeScreenScript } from '../../site/home-screen.ts'
import { slugify } from '../../src/engine/site-paths.ts'
import { wholeDollars } from '../../src/engine/text.ts'
import { TIP_ICON, TIP_URL } from '../../site/tip.ts'

export const SITE = 'https://earnrate.dev'
const ICON = '/favicon.svg?v=2'

// The footer every page shares, the home page and the policy pages
// included (site/vite.config.ts fills their <!--earnrate:footer-->).
const FOOTER_GROUPS: [string, [string, string][]][] = [
  [
    'Cards and tools',
    [
      ['/best/', 'Best card for every store'],
      ['/cards/', 'All cards'],
      ['/compare/', 'Card comparisons'],
      ['/welcome-offers', 'Best welcome offers'],
      ['/bonus-rules', 'Getting a bonus again'],
      ['/quarterly/', "This quarter's 5% categories"],
      ['/year-end/', 'Credits that end Dec 31'],
      ['/statement', 'Check a statement'],
      ['/rate', 'Your earnrate score'],
      ['/bills', 'Which card for each bill'],
      ['/abroad', 'Cards for spending abroad'],
      ['/best/phone-protection', 'Cell phone protection'],
      ['/best/rental-car-coverage', 'Rental car coverage'],
    ],
  ],
  [
    'How it works',
    [
      ['/categories/', 'What each category covers'],
      ['/how-stores-code', 'How stores code'],
      ['/changes', 'Card term changes'],
      ['/#claude', 'Use it in Claude or ChatGPT'],
      [APP_STORE_URL, 'iPhone app'],
      ['https://github.com/cwasley/earnrate', 'Source code'],
    ],
  ],
  [
    'earnrate',
    [
      ['/support', 'Support'],
      [TIP_URL, 'Leave a tip'],
      ['/companies', 'For companies'],
      ['/privacy', 'Privacy'],
      ['/terms', 'Terms'],
    ],
  ],
]

const footerLink = (href: string, label: string) =>
  href === TIP_URL
    ? `<a class="footer-tip" href="${href}">${TIP_ICON}${esc(label)}</a>`
    : `<a href="${href}">${esc(label)}</a>`

export const siteFooter = (before = '') =>
  `<footer>${before}<nav class="footer-cols" aria-label="More from earnrate">${FOOTER_GROUPS.map(
    ([head, links]) =>
      `<div><p class="footer-head">${head}</p><ul>${links.map(([href, label]) => `<li${href === APP_STORE_URL ? ' data-iphone-offer' : ''}>${footerLink(href, label)}</li>`).join('')}</ul></div>`,
  ).join(
    '',
  )}</nav><p>Free, no affiliate links, made by Collin Wasley. Information, not financial advice. Code MIT; card data CC BY-NC 4.0, free for personal use and <a href="/companies">licensed</a> for commercial use.</p></footer>`

// Search results cut titles and descriptions past about these lengths;
// tests/pages.test.ts holds every page to them.
export const TITLE_MAX = 60
export const DESCRIPTION_MAX = 155

export const esc = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

export { slugify }

// A yearly figure that can fall below zero, said without a minus: what the
// card costs. "Costs $599"
export const yearFigure = (n: number) =>
  Math.round(n) < 0 ? `Costs ${wholeDollars(-n)}` : wholeDollars(n)

// A cost figure's HTML, marked `data-cost`: pages.css shows every one muted,
// never in the reward color. `html` must already be escaped.
export const costHtml = (html: string, cost: boolean) =>
  cost ? `<span data-cost>${html}</span>` : html

export const yearFigureHtml = (n: number) =>
  costHtml(esc(yearFigure(n)), Math.round(n) < 0)

// The header's calls to action, beside the wordmark (which links home): the
// iPhone app at every width, and AI apps as a plain link beside it on a
// wider screen. On Android the app's place is Add to Home Screen's
// (site/home-screen.ts).
export const PHONE_CTA = 'Get the iPhone app'
export const ANDROID_CTA = 'Add to Home Screen'
export const AI_LINK = 'AI apps'
const APP_NAV = `<nav class="app-nav" aria-label="earnrate apps" data-add-spot><a class="nav-link" href="/#claude">${AI_LINK}</a><a class="header-cta" data-iphone-offer href="${APP_STORE_URL}">${PHONE_CTA}</a><button class="header-cta" type="button" data-add-home hidden>${ANDROID_CTA}</button></nav>`

// The stylesheet link, after the page-to-page fade's opt-in. Chromium can
// decide on the fade at a page's first inline script, before /pages.css has
// applied, and then throws on the new page; inline, the opt-in is always in.
export const PAGES_CSS_LINK = '<link rel="stylesheet" href="/pages.css" />'
export const PAGES_CSS = `<style>@media (prefers-reduced-motion: no-preference) { @view-transition { navigation: auto; } }</style>
    ${PAGES_CSS_LINK}`

// The wordmark and the link home, on every static page and the statement
// check.
export const PAGE_HEADER = `<header><a class="wordmark" href="/"><svg class="mark" viewBox="0 -20 120 120" aria-hidden="true"><rect x="24" y="8" width="88" height="56" rx="10" fill="none" stroke="currentColor" stroke-width="7" opacity=".35"/><rect x="8" y="22" width="92" height="58" rx="10" fill="currentColor"/><rect x="20" y="38" width="18" height="13" rx="3" fill="var(--surface)"/></svg>earnrate</a>${APP_NAV}</header>`

const BRAND = ' | earnrate'

// The first candidate that fits, with the brand if there's room. Candidates
// go longest first; when none fits the last is used and the length test
// fails, so a new long name gets a shorter wording.
export function fitTitle(candidates: string[]): string {
  for (const c of candidates) {
    if (c.length + BRAND.length <= TITLE_MAX) return c + BRAND
    if (c.length <= TITLE_MAX) return c
  }
  return candidates.at(-1) ?? ''
}

export const fitDescription = (candidates: string[]): string =>
  candidates.find((c) => c.length <= DESCRIPTION_MAX) ?? candidates.at(-1) ?? ''

// A description that leads with the first wording of `lead` that fits, then
// adds each later sentence, in order, in the first wording that still fits.
// A group of lead wordings that say the same thing (a long and a short card
// name) counts as one, and the one that leaves room to say the most wins.
export function fitSentences(
  lead: (string | string[])[],
  more: string[][],
): string {
  const extend = (start: string) => {
    let text = start
    let added = 0
    for (const wordings of more) {
      const next = wordings.find(
        (w) => w !== '' && text.length + 1 + w.length <= DESCRIPTION_MAX,
      )
      if (next === undefined) continue
      text = `${text} ${next}`
      added += next.length
    }
    return { text, added }
  }
  for (const group of lead) {
    const fits = (typeof group === 'string' ? [group] : group).filter(
      (w) => w.length <= DESCRIPTION_MAX,
    )
    const best = fits
      .map(extend)
      .reduce<{ text: string; added: number } | null>(
        (a, b) => (a === null || b.added > a.added ? b : a),
        null,
      )
    if (best) return best.text
  }
  const last = lead.at(-1)
  return (typeof last === 'string' ? last : last?.at(-1)) ?? ''
}

// Links as a row of chips, where a list would run on as a sentence.
export const chipLinks = (links: string[]) =>
  `<ul class="chip-links">${links.map((l) => `<li>${l}</li>`).join('')}</ul>`

// The issuers' quotes, notes and exclusions, one tap away.
export const finePrint = (html: string, label = 'Fine print') =>
  html === ''
    ? ''
    : `<details class="fine"><summary>${esc(label)}</summary>${html}</details>`

// Safari on a Mac, iPhone or iPad, and not another browser that also says
// "Safari" (Chrome, Edge, Firefox and Opera on iOS, the Google app).
const SAFARI = /Safari\//
const APPLE = /Macintosh|iPhone|iPad/
const NOT_SAFARI = /Chrome|CriOS|FxiOS|EdgiOS|Edg\/|OPR|GSA\//

export const safariOnApple = (ua: string) =>
  SAFARI.test(ua) && APPLE.test(ua) && !NOT_SAFARI.test(ua)

// Shows the line just before it; reads only the user agent.
export const NOTIFY_SCRIPT = `(() => {
  const tip = document.currentScript?.previousElementSibling
  const ua = navigator.userAgent
  if (tip && tip.hasAttribute('data-notify-tip') && ${String(SAFARI)}.test(ua) && ${String(APPLE)}.test(ua) && !${String(NOT_SAFARI)}.test(ua)) tip.hidden = false
})()`

// A line about Safari's Notify Me, shown only in Safari on Apple devices.
// Safari 26 and older don't have it, so the wording says it can, not that
// it will.
export const notifyTip = (text: string) =>
  `<p class="muted" data-notify-tip hidden>${esc(text)}</p><script>${NOTIFY_SCRIPT}</script>`

// Shows the line just before it on an iPhone; reads only the user agent.
export const APP_TIP_SCRIPT = `(() => {
  const tip = document.currentScript?.previousElementSibling
  if (tip && tip.hasAttribute('data-app-tip') && /iPhone|iPod/.test(navigator.userAgent)) tip.hidden = false
})()`

// "The iPhone app can tell you …", linked to the App Store, shown only on
// an iPhone. `rest` must say only what the app really notifies about.
export const appTip = (rest: string) =>
  `<p class="muted" data-app-tip hidden>The <a href="${APP_STORE_URL}">iPhone app</a> ${esc(rest)}</p><script>${APP_TIP_SCRIPT}</script>`

export type Crumb = { name: string; path: string }

export type PageSpec = {
  title: string
  description: string
  path: string // "/best/costco"
  body: string
  jsonLd: object
  // Home comes first on its own; the last crumb is this page.
  crumbs: Crumb[]
  image?: string // a path under the site, 1200 x 630
  styles?: string // CSS only this kind of page needs
  noindex?: boolean
  // Another page that says the same and is the one to index ("/year-end/"
  // for this year's dated address).
  canonical?: string
}

export function pageKit(
  catalog: Catalog,
  context: { dataVersion: string; todayWords: string },
) {
  const art = (cardId: string, width?: number) =>
    `<span class="card-art">${cardArtSvg(cardColor(catalog, cardId), width)}</span>`

  function crumbsHtml(crumbs: Crumb[]): string {
    const all = [{ name: 'earnrate', path: '/' }, ...crumbs]
    const items = all.map((c, i) =>
      i === all.length - 1
        ? `<li aria-current="page">${esc(c.name)}</li>`
        : `<li><a href="${c.path}">${esc(c.name)}</a></li>`,
    )
    return `<nav class="crumbs" aria-label="Breadcrumb"><ol>${items.join('')}</ol></nav>`
  }

  const crumbsLd = (crumbs: Crumb[]) => ({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [{ name: 'earnrate', path: '/' }, ...crumbs].map(
      (c, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        name: c.name,
        item: `${SITE}${c.path}`,
      }),
    ),
  })

  const ld = (o: object) =>
    `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`

  function layout(page: PageSpec): string {
    const canonical = `${SITE}${page.canonical ?? page.path}`
    const image = `${SITE}${page.image ?? '/og.png'}`
    return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${esc(page.title)}</title>
${page.noindex ? '    <meta name="robots" content="noindex, follow" />\n' : ''}    <meta name="description" content="${esc(page.description)}" />
    <meta name="color-scheme" content="light dark" />
    <link rel="canonical" href="${canonical}" />
    <meta property="og:type" content="article" />
    <meta property="og:site_name" content="earnrate" />
    <meta property="og:url" content="${canonical}" />
    <meta property="og:title" content="${esc(page.title)}" />
    <meta property="og:description" content="${esc(page.description)}" />
    <meta property="og:image" content="${image}" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:image" content="${image}" />
    <meta name="theme-color" content="#9a5020" />
    <link rel="apple-touch-icon" href="/apple-touch-icon.png?v=2" />
    ${APP_BANNER}
    <link rel="icon" href="${ICON}" />
    ${PAGES_CSS}${page.styles === undefined ? '' : `\n    <style>${page.styles}</style>`}
    ${homeScreenScript({ storage: true })}
    ${ld(page.jsonLd)}${page.crumbs.length > 0 ? `\n    ${ld(crumbsLd(page.crumbs))}` : ''}
  </head>
  <body>
    <main>
      ${PAGE_HEADER}
      ${page.crumbs.length > 0 ? crumbsHtml(page.crumbs) : ''}
${page.body}
      <aside class="next" aria-label="Use it with your own cards">
        <p class="actions" data-add-spot><a class="button" data-iphone-offer href="${APP_STORE_URL}">${PHONE_CTA}</a><button class="button" type="button" data-add-home hidden>${ANDROID_CTA}</button><a class="button quiet" href="/#wallet">Add my cards</a><a class="button quiet" href="/#claude">Ask in Claude or ChatGPT</a></p>
        <p class="muted">Rates from each bank's terms, card data ${esc(context.dataVersion)}. Rates change; check before you apply. <a href="/support">Wrong rate?</a></p>
      </aside>
      ${siteFooter()}
    </main>
  </body>
</html>
`
  }

  return { art, layout }
}
