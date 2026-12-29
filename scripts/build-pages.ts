// Plain HTML from the same engine as the app, so search engines and AI
// answer tools can read it without running JavaScript.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DATA_DIR,
  checksFile,
  loadCatalog,
  loadChanges,
  loadTaxPayments,
} from '../src/data/load.ts'
import {
  creditsOn,
  earlierAccountsText,
  sideLine,
  sideOf as secondCurrency,
} from '../src/engine/account-terms.ts'
import {
  ALL_PERSONAL_CARDS,
  exploreCards,
  membersOnlyLines,
  rankedForMember,
  topOf,
  type Exploration,
  type ExploreEntry,
  type ExploreQuery,
} from '../src/engine/explore.ts'
import { EPSILON } from '../src/engine/compare.ts'
import { afterIrsFee } from '../src/engine/irs-fee.ts'
import { noteOnly } from '../src/engine/recommend.ts'
import {
  membershipText,
  membershipUpgradeText,
} from '../src/engine/memberships.ts'
import { findMerchant, onlineCategory } from '../src/merchants/resolve.ts'
import {
  addDays,
  currentPeriodEnd,
  inEffect,
  localToday,
} from '../src/engine/periods.ts'
import {
  activationLine,
  capSentence,
  capitalize,
  CATEGORY_CARDS_LEAD,
  categoryCards,
  categoryAs,
  categoryAsMany,
  categoryPhrase,
  creditGroupTitle,
  creditsOnlyIf,
  currencyName,
  earnText,
  setUpFirst,
  hostname,
  ifCreditsUsedText,
  linesCountSitesText,
  listed,
  listedCreditText,
  longDate,
  money,
  num,
  pct,
  PAYMENT_PHRASES,
  PICK_PERIODS,
  shortDate,
  wholeDollars,
  words,
  foreignFeeText,
  bareRate,
  feeText,
  inOrder,
  NETWORK_NAMES,
  freeNightText,
  freeNightValueText,
  costsBelowZero,
  returnFigure,
  NIGHT_NO_CAP,
  midSentence,
  likeAssumption,
  onlineAssumption,
  possessive,
  sellsOnline,
  shortCardName,
  withArticle,
  lowerFirst,
} from '../src/engine/text.ts'
import { cardProtections, protectionFor } from '../src/engine/protections.ts'
import { protectionLabel, protectionTerms } from '../site/protection-text.ts'
import { allCreditsYear, nightValue } from '../src/engine/credits.ts'
import {
  cardPerks,
  checkoutOf,
  creditSetup,
  creditSummary,
  perkSummary,
} from '../src/engine/checkout.ts'
import { cardColor } from '../src/format/card-art.ts'
import type { Card, Rule } from '../src/schema/card.ts'
import { pairMemberRates } from '../src/engine/wallet-summary.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import type { Merchant } from '../src/schema/merchant.ts'
import {
  OFFERS_MAY_DIFFER,
  offerTerms,
  withOfferDays,
} from '../src/engine/offers.ts'
import { repeatRuleText } from '../src/engine/repeat-bonus.ts'
import { milestoneStarts, milestoneWhat } from '../src/engine/milestones.ts'
import {
  yearlyPointsCounted,
  yearlyPointsText,
  yearlyPointsWorth,
} from '../src/engine/yearly-points.ts'
import {
  creditName,
  introWhat,
  mergeSiteRules,
  namedOnly,
  pickName,
  rulePreposition,
  ruleWhat as shortRuleWhat,
  type ListedRule,
  type MergedRule,
} from '../src/engine/rule-text.ts'
import { listedRules } from '../src/engine/named-companies.ts'
import {
  CARDS_INDEX,
  cardIndexName,
  cardsIndexLead,
} from '../src/engine/card-search.ts'
import {
  abroadContentDate,
  changeDates,
  entryDates,
  latest,
} from './lastmod.ts'
import { pageContext, type GeneratedPage } from './pages/context.ts'
import { bonusRulesPage } from './pages/bonus-rules.ts'
import { ABROAD_NAME, ABROAD_PATH, abroadPage } from './pages/abroad.ts'
import {
  PROTECTION_LINKS,
  protectionLink,
  protectionPage,
} from './pages/protections.ts'
import {
  HUB_PATH as WELCOME_OFFERS,
  offerCardIds,
  welcomeOffersHub,
} from './pages/welcome-offers.ts'
import { LIFE_EVENTS } from '../src/engine/life-events.ts'
import { eventPath, lifeEventPage } from './pages/life-events.ts'
import { rankedOffers } from '../src/engine/welcome-offers.ts'
import { categoryPageFor, categoryPages } from './pages/categories.ts'
import {
  cardIssuerAttr,
  cardNames,
  cardSearchText,
  filterBox,
  filterScript,
  NO_FOREIGN_FEE,
  searchText,
} from './pages/filter.ts'
import {
  changesFeed,
  changesPage,
  recentChangesSection,
} from './pages/changes.ts'
import {
  hasCodingNotes,
  howItCodes,
  howStoresCodePage,
} from './pages/coding.ts'
import { TRANSFER_VALUES } from '../src/engine/fee-worth.ts'
import { cardPills, currencyKind } from '../src/engine/card-pills.ts'
import { PILLS_CSS, pillsHtml } from './pages/card-pills.ts'
import { cardWorthSection } from './pages/worth.ts'
import { hasFeeCheck } from '../src/engine/fee-check.ts'
import { offerHistorySection } from './pages/offer-history.ts'
import { button, pageActions, textLink, type Visitor } from './pages/actions.ts'
import { categoryIndexed, storeHref, storeIndexing } from './pages/indexing.ts'
import { drawImages, type OgImage } from './pages/og.ts'
import { quarterlyCardIds, quarterlyPages } from './pages/quarterly.ts'
import {
  yearEndLinks,
  yearEndPages,
  yearEndRedirects,
} from './pages/year-end.ts'
import {
  chipLinks,
  costHtml,
  esc,
  fitDescription,
  fitSentences,
  fitTitle,
  appTip,
  SITE,
  slugify,
  yearFigureHtml,
} from './pages/site.ts'
import { categoryAddress } from '../src/engine/site-paths.ts'
import { ownCards } from './pages/store-cards.ts'
import {
  bookedDirectHeading,
  tiedReminder,
  viaSite,
  viaSites,
} from './pages/travel-sites.ts'
import {
  bookedThroughAssumptions,
  countedForKinds,
  siteCreditLines,
} from '../src/engine/travel-sites.ts'
import { EVERYDAY_PURCHASES } from '../src/engine/cheat-sheet.ts'
import {
  comparePairs,
  comparisonRedirects,
  comparer,
  type CompareCell,
  type ComparePair,
  type CompareRow,
  type Comparison,
} from './compare.ts'
import { transferText } from '../src/engine/card-vs-card.ts'
import { closedText } from '../src/engine/closed.ts'
import {
  loadPageStatus,
  loadWeeklyPages,
  pageCheckedOn,
  pagesFileBeside,
} from '../src/sources/pages.ts'
import { pageKey } from '../src/sources/text.ts'
import {
  countsTravelSites,
  type Simulation,
  spendLineFor,
  TYPICAL_MONTHLY_SPEND,
  typicalSpendLines,
} from '../src/engine/simulate.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
// Tests build into a temporary directory.
const OUT = process.env.EARNRATE_PAGES_OUT ?? path.join(ROOT, 'site-dist')
const TOP = 10
const RELATED = 8

const catalog = await loadCatalog()
const releases = await loadChanges()
const taxPayments = await loadTaxPayments()
const dataVersion = (await readFile(`${DATA_DIR}VERSION`, 'utf8')).trim()
const today = process.env.EARNRATE_PAGES_TODAY ?? localToday()
const weeklyPages = await loadWeeklyPages()
const checks = checksFile()
const pageStatus = await loadPageStatus(
  checks === null ? null : pagesFileBeside(checks),
)
const ctx = pageContext(catalog, {
  today,
  dataVersion,
  pageCheckedOn: (url) =>
    pageCheckedOn(
      weeklyPages.find((p) => p.url === pageKey(url)),
      pageStatus,
    ),
})
const { thisQuarter, dayWords, art, layout } = ctx
const { ruleWhat, ruleWhatRaw, ruleConditions, evidenceFor, quoteHtml } = ctx
const { exclusionLine } = ctx
const { merchantName, readsOn } = ctx
const {
  cards,
  shortName,
  feeLabel,
  requirementLines,
  requirementClause,
  membershipName,
  issuerName,
} = ctx

// Memberships worth calling out on a search page: the ones most people would
// know, which the site asks about too.
const HIGHLIGHTED = catalog.memberships
  .filter((m) => m.ask !== undefined)
  .map((m) => m.id)

function untilText(entry: ExploreEntry): string | null {
  const rule = cards
    .get(entry.cardId)
    ?.rules.find((r) => r.id === entry.matchedRule)
  if (rule?.valid_to === undefined) return null
  return longDate(rule.valid_to)
}

// The same in a page's own short date format, for its lists and tables.
function untilShort(entry: ExploreEntry): string | null {
  const end = ruleEnd(entry)
  return end === null ? null : shortDate(end)
}

// The last day of the rule that gives an entry its rate, if it has one.
const ruleEnd = (entry: ExploreEntry) =>
  cards.get(entry.cardId)?.rules.find((r) => r.id === entry.matchedRule)
    ?.valid_to ?? null

const isUnverified = (e: ExploreEntry) =>
  cards.get(e.cardId)?.rules.find((r) => r.id === e.matchedRule)?.unverified !==
  undefined

type Page = {
  slug: string
  label: string // "Whole Foods Market" or "groceries"
  phrase: string // for sentences: "Whole Foods Market" or "supermarkets"
  query: ExploreQuery
  categoryId: string
  merchant: Merchant | null
}

// Booking-portal variants ("Hotel through Amex Travel") answer the same
// question as their portal page, so they don't get pages of their own.
const skipMerchant = (m: Merchant) => m.kind === 'booking'

// A kind of purchase by the name the app's chips give it ("groceries",
// "dining"), so a page's heading matches what the visitor tapped; sentences
// keep the category's own name ("at supermarkets").
const EVERYDAY_LABELS = new Map(
  EVERYDAY_PURCHASES.flatMap((i) =>
    'category' in i
      ? [[i.category, (i.search ?? i.label).toLowerCase()] as const]
      : [],
  ),
)
const categoryLabel = (id: string) =>
  EVERYDAY_LABELS.get(id) ?? categoryPhrase(catalog, id)

function pages(c: Catalog): Page[] {
  const byId = new Map<string, Merchant>()
  for (const m of [...c.merchants.seed, ...c.merchants.overrides])
    byId.set(m.id, m)
  const list: Page[] = []
  for (const m of byId.values()) {
    if (skipMerchant(m)) continue
    list.push({
      slug: m.id,
      label: m.name,
      phrase: m.name,
      query: {
        merchant: m.name,
        category: null,
        amount: null,
        channel: null,
        date: today,
      },
      categoryId: m.category,
      merchant: m,
    })
  }
  for (const cat of c.categories) {
    if (cat.page !== undefined) continue
    list.push({
      slug: categoryAddress(cat),
      label: categoryLabel(cat.id),
      phrase: categoryPhrase(c, cat.id),
      query: {
        merchant: null,
        category: cat.id,
        amount: null,
        channel: null,
        date: today,
      },
      categoryId: cat.id,
      merchant: null,
    })
  }
  const seen = new Set<string>()
  for (const p of list) {
    if (seen.has(p.slug)) throw new Error(`two pages want /best/${p.slug}`)
    seen.add(p.slug)
  }
  return list
}

// A kind of travel counts each card's own travel site, as the app does.
const options = {
  filters: ALL_PERSONAL_CARDS,
  memberships: [],
  valuations: {},
  travelSites: true,
}

// The cards that earn as much as the first, in ranking order.
const tiedAtTop = (r: Exploration) =>
  tiedIn(r.ranked.filter((e) => !isUnverified(e)))

// The ranking a card's own page places it in: for a card that needs a
// membership, the one a member sees.
const rankingFor = (r: Exploration, card: Card) =>
  (card.requires_membership === undefined
    ? r.ranked
    : rankedForMember(r, card.requires_membership)
  ).filter((e) => !isUnverified(e))

const isAvailableNoFee = (e: ExploreEntry) =>
  !e.activationClosed &&
  !isUnverified(e) &&
  e.annualFee === 0 &&
  !cards.get(e.cardId)?.requires_membership

// "With no annual fee, 3 cards tie at 3%, including Capital One Savor
// Rewards." when other no-fee cards earn what the first one does.
function noFeeLine(
  r: Exploration,
  noFee: ExploreEntry,
  name: (id: string) => string,
  text: (s: string) => string,
): string {
  const rate = `${pct(noFee.effectiveReturnPct)}${text(viaSite(noFee))}`
  const tied = r.ranked.filter(
    (e) =>
      isAvailableNoFee(e) &&
      viaSite(e) === viaSite(noFee) &&
      Math.abs(e.effectiveReturnPct - noFee.effectiveReturnPct) < EPSILON,
  ).length
  return tied > 1
    ? `With no annual fee, ${String(tied)} cards tie at ${rate}, including ${name(noFee.cardId)}.`
    : `With no annual fee, ${name(noFee.cardId)} earns ${rate}.`
}

const tiedIn = (list: ExploreEntry[]) => {
  const [top] = list
  return top
    ? list.filter(
        (e) =>
          Math.abs(e.effectiveReturnPct - top.effectiveReturnPct) < EPSILON,
      )
    : []
}

function tiedFees(tied: ExploreEntry[]): string {
  const free = tied.filter((e) => e.annualFee === 0).length
  return free === tied.length
    ? `${tied.length === 2 ? 'Neither' : 'None of them'} has an annual fee.`
    : free > 0
      ? `${String(free)} of them ${free === 1 ? 'has' : 'have'} no annual fee.`
      : ''
}

// "6 cards tie for the most at Gap: 2% cash back, all with no annual fee."
// The list below names them.
function tieText(tied: ExploreEntry[], where: string): string {
  const [top] = tied
  if (!top) return ''
  const cash = tied.every((e) => e.currency === 'cash')
  const free = tied.filter((e) => e.annualFee === 0).length
  const fees =
    free === tied.length
      ? `, ${tied.length === 2 ? 'both' : 'all'} with no annual fee`
      : free > 0
        ? `; ${String(free)} of them ${free === 1 ? 'has' : 'have'} no annual fee`
        : ''
  return `${String(tied.length)} cards tie for the most ${where}: ${pct(top.effectiveReturnPct)}${cash ? ' cash back' : ' back'}${fees}.`
}

// The cards a members-only line names below the table.
const membersShown = (r: Exploration) =>
  topOf(
    {
      ...r,
      ranked: r.ranked.filter((e) => !isUnverified(e)),
      membersOnly: r.membersOnly.filter((e) => !isUnverified(e)),
    },
    TOP,
  ).membersOnly

// What a store page says about the store's own cards in the catalog, as a
// sentence with links and as plain text. Null when the catalog holds none,
// which says nothing about whether the store has one.
function ownCardLine(
  page: Page,
  r: Exploration,
  shown: ExploreEntry[],
): { html: string; text: string } | null {
  const own = page.merchant && ownCards(catalog, page.merchant)
  if (!own) return null
  const whose = possessive(own.owner)
  const name = (id: string) => {
    const short = shortName(id)
    return short === own.owner || short === page.label
      ? (cards.get(id)?.name ?? short)
      : short
  }
  // A card in the list below is linked there.
  const inList = new Set(shown.map((e) => e.cardId))
  const link = (id: string) =>
    inList.has(id)
      ? esc(name(id))
      : `<a href="/cards/${id}">${esc(name(id))}</a>`
  const both = (f: (n: (id: string) => string) => string) => ({
    html: f(link),
    text: f(name),
  })
  const ids = own.cards.map((c) => c.id)
  const many = ids.length > 1
  const tied = tiedAtTop(r).filter((e) => ids.includes(e.cardId))
  if (tied.length > 0) {
    const what =
      tied.length === ids.length
        ? `${tied.length > 1 ? 'are' : 'is'} ${whose} own ${many ? 'cards' : 'card'}`
        : `${tied.length > 1 ? 'are among' : 'is one of'} ${whose} own cards`
    return both((n) => `${listed(tied.map((e) => n(e.cardId)))} ${what}.`)
  }
  // A card whose rates count on top of something else, or whose better
  // rate here needs a membership the ranking didn't assume, is named
  // without a placement: the ranking would understate it.
  const entryOf = (id: string) =>
    [...r.ranked, ...r.membersOnly].find((e) => e.cardId === id)
  const caveated = ids.filter(
    (id) =>
      cards.get(id)?.rates_note !== undefined ||
      (entryOf(id)?.withMembership.length ?? 0) > 0,
  )
  const plain = ids.filter((id) => !caveated.includes(id))
  const named = (list: string[], also: boolean) =>
    both((n) =>
      also
        ? `${listed(list.map(n))} ${list.length > 1 ? 'are also among' : 'is also one of'} ${whose} own cards.`
        : `${whose} own ${list.length > 1 ? 'cards are' : 'card is'} ${listed(list.map(n))}.`,
    )
  const placed = [...shown, ...membersShown(r)]
    .filter((e) => plain.includes(e.cardId))
    .sort((a, b) => b.effectiveReturnPct - a.effectiveReturnPct)
  const [best] = placed
  const placement = (() => {
    if (plain.length === 0) return null
    const several = plain.length > 1
    if (!best)
      return both(
        (n) =>
          `${whose} own ${several ? 'cards' : 'card'}, ${listed(plain.map(n))}, ${several ? "aren't" : "isn't"} among the top ${String(TOP)} here.`,
      )
    const same = tiedIn(placed)
    const needs = best.needsMembership
    const rate = `${pct(best.effectiveReturnPct)}${needs === null ? '' : ` with ${membershipName(needs)}`}`
    const at = `${pct(best.effectiveReturnPct)} here${needs === null ? '' : ` with ${membershipName(needs)}`}`
    const verb = same.length > 1 ? 'earn' : 'earns'
    const sameNames = (n: (id: string) => string) =>
      listed(same.map((e) => n(e.cardId)))
    if (same.length === plain.length)
      return both(
        (n) =>
          `${whose} own ${several ? 'cards' : 'card'}, ${sameNames(n)}, ${verb} ${at}.`,
      )
    if (caveated.length > 0)
      return both(
        (n) =>
          `${whose} own ${same.length > 1 ? 'cards' : 'card'} ${sameNames(n)} ${verb} ${at}.`,
      )
    return both(
      (n) =>
        `Of ${whose} own cards, ${sameNames(n)} ${verb} the most here: ${rate}.`,
    )
  })()
  const rest = caveated.length > 0 ? named(caveated, placement !== null) : null
  const parts = [placement, rest].filter((p) => p !== null)
  return {
    html: parts.map((p) => p.html).join(' '),
    text: parts.map((p) => p.text).join(' '),
  }
}

// The top card or how many tie, then what the list below doesn't say: how
// the store codes, its own cards, and the best card with no fee or with a
// membership.
function answer(page: Page, r: Exploration, shown: ExploreEntry[]): string {
  if (r.categoryNote !== null) {
    const cards = categoryCards(catalog, r.merchant.category).map(
      (id) => `<a href="/cards/${id}">${esc(shortName(id))}</a>`,
    )
    return `<p class="answer">${esc(r.categoryNote)}</p>${cards.length === 0 ? '' : `\n      <p>${CATEGORY_CARDS_LEAD} ${listed(cards)}.</p>`}`
  }
  const [top] = shown
  if (!top) return `<p>No card in earnrate's data earns a bonus here.</p>`
  const tied = tiedAtTop(r)
  const where = `${page.merchant === null && (page.categoryId === 'other' || readsOn(page.categoryId)) ? 'on' : 'at'} ${esc(page.phrase)}`
  const codes =
    page.merchant === null || r.merchant.source === 'none'
      ? ''
      : `${esc(page.label)} usually counts ${esc(categoryAs(catalog, r.merchant.category))}.${onlineAssumption(catalog, r.merchant, null) === null ? '' : ` These rates are for buying online, ${esc(sellsOnline(page.label))}.`}`
  const credit = r.credits[0]
  const own = ownCardLine(page, r, shown)
  const parts: string[] = []
  const needs =
    page.merchant === null && tied.length === 1
      ? requirementClause(
          top.cardId,
          top.requirements,
          untilShort(top),
          page.phrase,
        )
      : ''
  if (tied.length > 1)
    parts.push(tieText(tied, `${where}${credit ? ' by rate' : ''}`))
  else
    parts.push(
      `<strong>${esc(shortName(top.cardId))}</strong> earns the most ${where}${credit ? ' by rate' : ''}: ${pct(top.effectiveReturnPct)}${esc(viaSite(top))}${esc(needs ?? '')}.`,
    )
  if (needs === null)
    for (const line of requirementLines(
      top.cardId,
      top.requirements,
      untilShort(top),
    ))
      parts.push(`${esc(line)}.`)
  if (codes !== '') parts.push(codes)
  if (own) parts.push(own.html)
  const noFee = shown.find(isAvailableNoFee)
  if (noFee && noFee !== top && !tied.includes(noFee))
    parts.push(
      noFeeLine(
        r,
        noFee,
        (id) => `<strong>${esc(shortName(id))}</strong>`,
        esc,
      ),
    )
  const membership = shown
    .flatMap((e) => e.withMembership.map((m) => ({ entry: e, ...m })))
    .filter((m) => HIGHLIGHTED.includes(m.membership))
    .sort((a, b) => b.effectiveReturnPct - a.effectiveReturnPct)[0]
  if (
    membership &&
    membership.effectiveReturnPct >= (noFee ?? top).effectiveReturnPct
  )
    parts.push(
      `With ${membershipName(membership.membership)}, <strong>${esc(shortName(membership.entry.cardId))}</strong> earns ${pct(membership.effectiveReturnPct)}${membership.entry.annualFee === 0 && membership.entry !== noFee ? ', also with no annual fee' : ''}.`,
    )
  const like = likeAssumption(r.merchant)
  if (like !== null) parts.push(esc(like))
  return parts.length === 0 ? '' : `<p class="answer">${parts.join(' ')}</p>`
}

function gotchas(r: Exploration, merchant: Merchant | null): string {
  // "How it codes" below already gives the store's own notes.
  const coding = merchant !== null && hasCodingNotes(merchant)
  const shownBelow = [merchant?.note, merchant?.ambiguity?.note].filter(
    (n) => n !== undefined,
  )
  const items: string[] = []
  for (const w of r.warnings)
    if (!coding || !shownBelow.some((n) => w.includes(n))) items.push(esc(w))
  const reasons = new Map<string, number>()
  for (const e of r.excluded)
    reasons.set(e.reason, (reasons.get(e.reason) ?? 0) + 1)
  for (const [reason, count] of reasons)
    items.push(
      `${esc(reason)} ${count === 1 ? 'One card is' : `${String(count)} cards are`} left out.`,
    )
  if (r.merchant.merchantId !== null && !coding) {
    const note = findMerchant(catalog, r.merchant.merchantId)?.note
    if (note) items.push(esc(note))
  }
  return items.length === 0
    ? ''
    : `<h2>Good to know</h2><ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>`
}

// A statement credit at the travel site a card's rate needs, which a kind
// of travel's answer never ranks on: its line, and what it means for the
// rate counted on the whole booking.
function siteCredit(e: ExploreEntry) {
  const card = cards.get(e.cardId)
  return e.through && card
    ? siteCreditLines(
        catalog,
        card,
        null,
        shortName(e.cardId),
        e.through.merchantId,
        today,
        'US',
      )
    : null
}

function table(r: Exploration, shown: ExploreEntry[]): string {
  const rows = shown
    .map((e, i) => {
      const lines = [
        ...(e.reminder === undefined ? [] : [e.reminder]),
        ...requirementLines(e.cardId, e.requirements, untilShort(e)),
      ]
      const left = afterIrsFee(catalog, r.merchant, e, null)
      const upgrade = membershipUpgradeText(catalog, left.withMembership)
      if (upgrade) lines.push(upgrade)
      return `<li><span class="rank">${String(i + 1)}</span>${art(e.cardId)}<div><span class="row-head"><a class="row-link" href="/cards/${e.cardId}">${esc(shortName(e.cardId))}</a> <span class="rate">${costHtml(returnFigure(left.effectiveReturnPct), costsBelowZero(left.effectiveReturnPct))}</span></span><span class="muted row-note">${esc(issuerName(e.issuer))} · ${esc(feeLabel(e.cardId))}</span>${lines.length > 0 ? `<ul>${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}</div></li>`
    })
    .join('')
  return `<ol class="cards">${rows}</ol>`
}

function sources(shown: ExploreEntry[]): string {
  const items = shown
    .slice(0, 3)
    .filter((e) => e.evidence)
    .map((e) => {
      const card = cards.get(e.cardId)
      const ev = e.evidence
      if (!ev || !card) return ''
      const host = hostname(ev.url)
      return `<li><strong><a href="/cards/${e.cardId}">${esc(shortName(e.cardId))}</a>:</strong> “${esc(ev.quote)}” <a href="${esc(ev.url)}" rel="nofollow noopener">${esc(host)}</a>, checked ${esc(shortDate(ctx.cardChecked(card).day))}.</li>`
    })
    .join('')
  return items === ''
    ? ''
    : `<details class="fine section-fine"><summary>From the banks' terms</summary><ul class="quotes">${items}</ul></details>`
}

// A category page lists every store that usually counts as it, so it can
// answer for stores whose own pages aren't indexed: those are rows that
// other pages link to by the store's id, not links.
const STORES_OPEN = 24

// Opens the closed list when the address names a row in it, before the
// browser scrolls there, and again when the address changes on the page.
const STORE_ROW_SCRIPT = `(() => {
  const list = document.currentScript?.previousElementSibling
  if (!list) return
  const show = (scroll) => {
    const id = decodeURIComponent(location.hash.slice(1))
    const row = id === '' ? null : document.getElementById(id)
    if (!row || !list.contains(row)) return
    const box = row.closest('details')
    if (box && !box.open) box.open = true
    if (scroll) row.scrollIntoView({ block: 'center' })
  }
  show(false)
  addEventListener('hashchange', () => show(true))
})()`

// The stores a category page lists, and whether each has a link (its own
// page, or its parent store's) or is answered there, by its row.
const storesOf = (page: Page) =>
  all
    .filter(
      (p) => p.merchant !== null && categorySlug(p.categoryId) === page.slug,
    )
    .sort((a, b) => a.label.localeCompare(b.label))
const linkedStore = (p: Page) =>
  pageHref(p) !== storeHref(p.slug, false, categorySlug(p.categoryId))

// Stores a category page answers for whose top cards aren't its own (the
// clothing brands one card names), by their answer.
function apartOf(page: Page): Map<string, Page[]> {
  const own = answerKey(page)
  const apart = new Map<string, Page[]>()
  for (const p of storesOf(page))
    if (!linkedStore(p) && answerKey(p) !== own)
      apart.set(answerKey(p), [...(apart.get(answerKey(p)) ?? []), p])
  return apart
}
const answersApart = (page: Page) => apartOf(page).size > 0

function categoryStores(page: Page): string {
  const stores = storesOf(page)
  if (stores.length === 0) return ''
  const heading = `${String(stores.length)} ${stores.length === 1 ? `store that usually counts ${esc(categoryAs(catalog, page.categoryId))}` : `stores that usually count ${esc(categoryAsMany(catalog, page.categoryId))}`}`
  const chip = (p: Page) =>
    linkedStore(p)
      ? `<a href="${pageHref(p)}">${esc(p.label)}</a>`
      : `<span class="store-row" id="${p.slug}">${esc(p.label)}</span>`
  // Those answered apart are listed under the card that leads there.
  const apart = apartOf(page)
  const grouped = new Set([...apart.values()].flat())
  const main = stores.filter((p) => !grouped.has(p))
  const rows = main.filter((p) => !linkedStore(p)).length
  const note =
    rows === 0
      ? ''
      : `<p class="muted">${rows === main.length ? `At ${main.length === 1 ? 'this store' : 'each of these'}, the top cards are the ones above.` : 'At stores without a link, the top cards are the ones above. A linked store has its own answer.'}</p>`
  // A named hotel or airline ranks booked direct where its kind of travel
  // counts travel sites.
  const kind = results.get(page.slug)
  const sites = kind !== undefined && ranked(kind)[0]?.through !== undefined
  const groups = [...apart.values()].map((list) => {
    const [first] = list
    const r = first && results.get(first.slug)
    const tied = r ? tiedAtTop(r) : []
    const [top] = tied
    const booked = sites && !top?.through ? ' booked direct' : ''
    const lead = top
      ? `At ${list.length === 1 ? 'this store' : `these ${String(list.length)}`}, ${esc(listed(tied.map((e) => shortName(e.cardId))))} ${tied.length > 1 ? 'tie for the most' : 'earns the most'}${booked}: ${pct(top.effectiveReturnPct)}.`
      : ''
    return `<p class="muted">${lead}</p>${chipLinks(list.map(chip))}`
  })
  const chips = `${note}${main.length > 0 ? chipLinks(main.map(chip)) : ''}${groups.join('')}`
  const script =
    rows === 0 && apart.size === 0 ? '' : `<script>${STORE_ROW_SCRIPT}</script>`
  return stores.length > STORES_OPEN
    ? `<h2>Stores</h2><details class="group"><summary><span>${heading}</span></summary>${chips}</details>${script}`
    : `<h2>${capitalize(heading)}</h2><div>${chips}</div>${script}`
}

// A page's answer as the store-index rule compares them: its top three
// cards and their rates.
const answerKey = (p: Page) => {
  const r = results.get(p.slug)
  return r
    ? ranked(r)
        .slice(0, 3)
        .map((e) => `${e.cardId}:${e.effectiveReturnPct.toFixed(4)}`)
        .join(',')
    : ''
}

// "The top cards are the same at its brands: Hampton Inn and DoubleTree."
// for the parent store whose page answers for its brands.
function brandsLine(page: Page): string {
  const brands = all.filter(
    (p) =>
      p.merchant !== null &&
      page.merchant !== null &&
      storeIndex.get(p.merchant.id)?.parent === page.merchant.id &&
      !isIndexed(p),
  )
  return brands.length === 0
    ? ''
    : `<p class="small">The top cards are the same at its ${brands.length === 1 ? 'brand' : 'brands'}: ${esc(listed(brands.map((p) => p.label).sort((a, b) => a.localeCompare(b))))}.</p>`
}

// One line, under the personal ranking, for the business card that earns
// more here than any personal card: a single ranking for most readers, and
// the answer for a business.
function businessLine(lead: ExploreEntry | null): string {
  if (!lead) return ''
  const lines = requirementLines(
    lead.cardId,
    lead.requirements,
    untilShort(lead),
  )
  return `<p class="small">For a business: <a href="/cards/${lead.cardId}">${esc(shortName(lead.cardId))}</a>, ${pct(lead.effectiveReturnPct)}${lines.length > 0 ? `. ${esc(lines.join('. '))}` : ''}.</p>`
}

// Where a link to a search page goes: a store's own page when it's indexed,
// otherwise its parent store's page or its row on its category page.
const pageHref = (p: Page) => {
  const store = p.merchant && storeIndex.get(p.merchant.id)
  return p.merchant === null
    ? `/best/${p.slug}`
    : storeHref(
        p.slug,
        store?.indexed ?? false,
        categorySlug(p.categoryId),
        store?.parent ?? null,
      )
}

function related(page: Page, all: Page[]): string {
  if (page.merchant === null) return categoryStores(page)
  const category = all.find(
    (p) => p.merchant === null && p.slug === categorySlug(page.categoryId),
  )
  const siblings = all.filter(
    (p) =>
      p !== page && p.merchant !== null && p.categoryId === page.categoryId,
  )
  // Stores with pages of their own first.
  const shown = [
    ...siblings.filter(isIndexed),
    ...siblings.filter((p) => !isIndexed(p)),
  ].slice(0, RELATED)
  const links = [
    ...(category && category !== page
      ? [
          `<a href="/best/${category.slug}">${esc(capitalize(category.label))}</a>`,
        ]
      : []),
    ...shown.map((p) => `<a href="${pageHref(p)}">${esc(p.label)}</a>`),
  ]
  return links.length === 0 ? '' : `<h2>Related</h2>${chipLinks(links)}`
}

// Cards with a statement credit at the store, before the ranking: dollars,
// never a percentage.
function creditGroup(r: Exploration): string {
  if (r.credits.length === 0) return ''
  const rows = r.credits
    .map((c) => {
      const ev = c.evidence
      return `<li>${art(c.cardId)}<div><span class="row-head"><a class="row-link" href="/cards/${c.cardId}">${esc(shortName(c.cardId))}</a> <span class="rate">${esc(money(c.amount))} ${esc(c.called ?? (c.checkout ? 'off' : 'back'))}</span></span><span class="muted row-note">${esc(issuerName(c.issuer))} · ${esc(feeLabel(c.cardId))}</span><ul><li>${esc(capitalize(c.text))}${c.enroll ? `. ${esc(capitalize(setUpFirst(c.setup)))}` : ''}.</li>${c.note ? `<li>${esc(c.note)}</li>` : ''}</ul>${ev ? `<p class="muted">“${esc(ev.quote)}” <a href="${esc(ev.url)}" rel="nofollow noopener">${esc(hostname(ev.url))}</a></p>` : ''}</div></li>`
    })
    .join('')
  return `<h2>${esc(creditGroupTitle(r.credits))}</h2><ol class="cards credits">${rows}</ol>`
}

const ranked = (r: Exploration) =>
  r.ranked.filter((e) => !isUnverified(e)).slice(0, TOP)

// "With a Verizon wireless or Fios account, Verizon Visa earns 4%." for
// the cards that need one and would have placed in the table.
function membersOnly(r: Exploration): string {
  const lines = membersOnlyLines(
    catalog,
    membersShown(r),
    (e) => shortName(e.cardId),
    { payment: r.merchant, amount: null },
  )
  return lines.map((l) => `<p class="small">${esc(l)}</p>`).join('')
}

// Under a ranking that counts travel sites, the cards that earn the most
// booked direct; for a hotel, airline or rental company, the site booking
// that would earn more; for a travel site, its bookings that do, after the
// kind of booking it's ranked as. From the engine's lines, except the
// booked-direct one, which the list replaces.
function travelSiteLines(page: Page, r: Exploration): string {
  const [top] = ranked(r)
  const direct = directResults.get(page.slug)
  const notes = (r.notes ?? []).slice(top?.through && direct ? 1 : 0)
  const list = direct
    ? `<p class="small"><strong>${esc(bookedDirectHeading(r.merchant.category))}:</strong></p><ul class="rate-chips">${ranked(
        direct,
      )
        .slice(0, 3)
        .map(
          (e) =>
            `<li><a href="/cards/${e.cardId}">${esc(shortName(e.cardId))}</a> <b>${esc(pct(e.effectiveReturnPct))}</b></li>`,
        )
        .join('')}</ul>`
    : ''
  const line = (n: string) => `<p class="small">${esc(n)}</p>`
  // A travel site's own page can list a line per kind of booking.
  const [first, ...rest] = notes
  const credits = ranked(r).flatMap((e, i) => {
    const c = siteCredit(e)
    return c ? [c.note, ...(i === 0 ? [c.assumption] : [])] : []
  })
  const assumed = r.merchant.bookedThrough?.assumed
    ? bookedThroughAssumptions(catalog, r.merchant)
    : []
  return `${list}${assumed.map(line).join('')}${first ? line(first) : ''}${rest.length > 1 ? finePrint(rest.map(line), `${String(rest.length)} more kinds of booking`) : rest.map(line).join('')}${credits.length > 0 ? finePrint([`<ul>${credits.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>`], 'Travel-site credits') : ''}`
}

function renderPage(page: Page, all: Page[], r: Exploration): string {
  const hidden = r.ranked.filter(isUnverified)
  const shown = ranked(r)
  const top = shown[0]
  const subject = page.label
  const store = page.merchant !== null
  const only = noteOnly(r)
  // "Best credit cards for gas" is how people ask about a kind of purchase;
  // for a store it's one card.
  const best = store ? 'Best credit card' : 'Best credit cards'
  const heading = only
    ? `Paying ${subject} by credit card`
    : store
      ? `Best credit card to use at ${subject}`
      : `${best} for ${subject}`
  const where = `${!store && (page.categoryId === 'other' || readsOn(page.categoryId)) ? 'on' : 'at'} ${page.phrase}`
  const tied = tiedAtTop(r)
  const lead = businessLead(page)
  const own = ownCardLine(page, r, shown)
  const owned = page.merchant ? ownCards(catalog, page.merchant) : null
  const ownIds = new Set((owned?.cards ?? []).map((c) => c.id))
  // A tie's title and description name the store's own card, if it's one of
  // them.
  const ownTied = tied.find((e) => ownIds.has(e.cardId))
  const named = ownTied ?? top
  // A rate with an end date (a rotating quarter, a promotion) is named in a
  // title only with its quarter, since search results keep a title for weeks
  // after the rate ends; otherwise the title leaves the rate out.
  const ends = (tied.length > 1 ? tied : top ? [top] : []).map(ruleEnd)
  const limited = ends.length > 0 && ends.every((d) => d !== null)
  const quarterEnd = currentPeriodEnd('quarter', today, null)
  const rateTitles =
    !limited || ends.every((d) => d === quarterEnd)
      ? limited
        ? ` in ${thisQuarter}`
        : ''
      : null
  const net = (e: ExploreEntry) => afterIrsFee(catalog, r.merchant, e, null)
  const left = top && net(top)
  const rate = left ? pct(left.effectiveReturnPct) : ''
  const afterFee = left === top ? '' : ' after the IRS fee'
  // A rate that needs a travel site says which, and the rows say only what.
  const via = viaSites(tied.length > 1 ? tied : top ? [top] : [])
  const titleRate = `${rate}${afterFee}${via}${rateTitles ?? ''}`
  const shortest = (id: string) => cards.get(id)?.short_name ?? shortName(id)
  const answerTitles =
    top === undefined || only || rateTitles === null
      ? []
      : tied.length > 1
        ? [
            // The page's first card leads, so a store card ranked below it
            // on the tie is named second.
            ...(ownTied === undefined
              ? []
              : ownTied.cardId === top.cardId
                ? [
                    `${best} for ${subject}: ${shortName(ownTied.cardId)} ties at ${titleRate}`,
                    `Best card for ${subject}: ${shortName(ownTied.cardId)} ties at ${titleRate}`,
                    `Best card for ${subject}: ${shortest(ownTied.cardId)} ties at ${titleRate}`,
                  ]
                : [
                    `${best} for ${subject}: ${shortName(top.cardId)} and ${shortName(ownTied.cardId)} tie at ${titleRate}`,
                    `Best card for ${subject}: ${shortName(top.cardId)} and ${shortName(ownTied.cardId)} tie at ${titleRate}`,
                    `Best card for ${subject}: ${shortest(top.cardId)} and ${shortest(ownTied.cardId)} tie at ${titleRate}`,
                  ]),
            `${best} for ${subject}: ${String(tied.length)} cards tie at ${titleRate}`,
            `Best card for ${subject}: ${String(tied.length)} cards tie at ${titleRate}`,
            ...(via === ''
              ? []
              : [
                  `Best for ${subject}: ${String(tied.length)} cards tie at ${titleRate}`,
                ]),
          ]
        : [
            `${best} for ${subject}: ${shortName(top.cardId)}, ${titleRate}`,
            `Best card for ${subject}: ${shortName(top.cardId)}, ${titleRate}`,
            `Best card for ${subject}: ${shortest(top.cardId)}, ${titleRate}`,
            ...(via === ''
              ? []
              : [`${shortest(top.cardId)} for ${subject}: ${titleRate}`]),
            `The best credit card for ${subject} earns ${titleRate}`,
            `The best card for ${subject} earns ${titleRate}`,
          ]
  const title = fitTitle(
    only
      ? [heading]
      : [
          ...answerTitles,
          `${best} for ${subject} (${thisQuarter})`,
          `${best} for ${subject}`,
          `Best card for ${subject}`,
        ],
  )
  const count = String(r.ranked.length)
  const back = (e: ExploreEntry) =>
    afterFee || (e.currency === 'cash' ? ' cash back' : ' in points')
  const credit = r.credits[0]
  const noFee = shown.find(isAvailableNoFee)
  const conditions = top
    ? requirementLines(top.cardId, top.requirements, null)
    : []
  // Said with the lead, so a description never names a site's rate alone.
  const reminder = tiedReminder(tied.length > 1 ? tied : top ? [top] : [])
  const withReminder = (lead: string) =>
    reminder === null ? lead : `${lead} ${reminder}`
  // "This rate runs through December 31, 2026", right after the answer.
  const until =
    top && limited
      ? requirementLines(
          top.cardId,
          {
            ...top.requirements,
            pick: null,
            activation: null,
            membership: null,
            cap: null,
          },
          untilText(top),
        )
      : []
  const ranking = !top
    ? fitDescription([
        `Which credit card earns the most ${where}, compared across ${String(catalog.cards.length)} cards from bank terms.`,
        `Which credit card earns the most ${where}.`,
      ])
    : fitSentences(
        (tied.length > 1
          ? [
              `${String(tied.length)} of ${count} credit cards tie for the most ${where}: ${rate}${afterFee || (tied.every((e) => e.currency === 'cash') ? ' cash back' : ' back')}, including ${ownTied && owned ? `${owned.cards.length > 1 ? 'one of ' : ''}${possessive(owned.owner)} own ${owned.cards.length > 1 ? 'cards' : 'card'}, ` : ''}${shortName(named?.cardId ?? top.cardId)}.`,
              `${String(tied.length)} credit cards tie for the most ${where}: ${rate}${afterFee}.`,
            ]
          : [
              `${shortName(top.cardId)} earns the most of ${count} credit cards ${where}: ${rate}${back(top)}.`,
              `${shortName(top.cardId)} earns the most ${where}: ${rate}${back(top)}.`,
            ]
        ).map(withReminder),
        [
          until.map((l) => `${l}.`),
          lead
            ? [
                `For a business, ${shortName(lead.cardId)} ${afterFee ? 'nets' : 'earns'} ${pct(net(lead).effectiveReturnPct)}.`,
              ]
            : [],
          own && !(tied.length > 1 && ownTied) ? [own.text] : [],
          credit
            ? [
                credit.called
                  ? `${shortName(credit.cardId)} gives ${credit.back} ${where}.`
                  : `${shortName(credit.cardId)} gives ${credit.back} ${where} with its ${credit.checkout ? 'credit' : 'statement credit'}.`,
              ]
            : [],
          tied.length > 1
            ? [tiedFees(tied)].filter((s) => s !== '')
            : [
                `${conditions.join('. ')}.`,
                ...(conditions.length > 1 ? [`${conditions[0] ?? ''}.`] : []),
              ].filter((c) => c !== '.'),
          top.through && r.notes?.[0] ? [r.notes[0]] : [],
          noFee && noFee !== top && !tied.includes(noFee)
            ? [noFeeLine(r, noFee, shortName, (s) => s)]
            : [],
          ["Each rate is quoted from the bank's terms."],
        ],
      )
  const description =
    r.categoryNote === null
      ? ranking
      : fitDescription([
          r.categoryNote,
          r.categoryNote.split(/(?<=\.)\s+/)[0] ?? '',
          `What to know before paying for ${subject} by credit card.`,
        ])
  const canonical = `${SITE}/best/${page.slug}`
  const definitions = categoryPageFor(page.categoryId)
  const appLink = `/#wallet=${encodeURIComponent(page.merchant?.name ?? catalog.categories.find((c) => c.id === page.categoryId)?.name ?? page.label).replace(/%20/g, '+')}`
  const updated = pageDates.get(page.slug) ?? dataDate
  const shownIds = shown.map((e) => e.cardId)
  const reviewed = ctx.lastReviewed(shownIds)
  const protectionKind = protectionFor(r.merchant.category)
  const body = only
    ? `
      <h1>${esc(heading)}</h1>
      ${ctx.updatedHtml(updated, shownIds)}
      ${answer(page, r, shown)}
      ${related(page, all)}`
    : `
      <h1>${esc(heading)}</h1>
      ${ctx.updatedHtml(updated, shownIds)}
      ${answer(page, r, shown)}
      ${pageActions([
        {
          when: ['none'],
          html: button(
            appLink,
            `Add my cards to see which to use${page.merchant === null ? '' : ' here'}`,
          ),
        },
        {
          when: ['other', 'holds'],
          html: button(appLink, 'Check with your own cards'),
        },
      ])}
      ${creditGroup(r)}
      <h2>Top ${String(shown.length)} cards${r.credits.length > 0 ? ' by rate' : ''} ${page.merchant === null ? 'for' : 'at'} ${esc(subject)}</h2>
      ${table(r, shown)}
      ${travelSiteLines(page, r)}
      ${membersOnly(r)}
      ${r.perks.map((p) => `<p>${esc(p.text)}</p>`).join('')}
      ${r.protections.map((p) => `<p>${esc(p.text)}</p>`).join('')}
      ${protectionKind === null || r.protections.length === 0 ? '' : `<p>Every card with ${protectionLink(protectionKind)}</p>`}
      ${businessLine(lead)}
      ${brandsLine(page)}
      ${hidden.length > 0 ? `<p class="muted">Not ranked: ${hidden.map((e) => esc(shortName(e.cardId))).join(', ')}, whose rate here isn't confirmed against the bank's terms yet.</p>` : ''}
      ${gotchas(r, page.merchant)}
      ${page.merchant ? howItCodes(ctx, page.merchant, categoryPageFor, r.categoryNote === null && r.merchant.source !== 'none' && shown.length > 0) : ''}
      ${sources(shown)}
      <p class="muted"><a href="/best/#how-ranked">How these are ranked</a></p>
      ${related(page, all)}
      ${definitions ? `<p>What counts as ${esc(definitions)} for each bank: <a href="/categories/${definitions}">their definitions, side by side</a>.</p>` : ''}`
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: title,
    description,
    url: canonical,
    dateModified: updated,
    ...(reviewed === null ? {} : { lastReviewed: reviewed }),
    ...(only
      ? {}
      : {
          mainEntity: {
            '@type': 'ItemList',
            name: `Best credit cards ${page.merchant === null ? 'for' : 'at'} ${subject}`,
            itemListElement: shown.map((e, i) => ({
              '@type': 'ListItem',
              position: i + 1,
              name: cards.get(e.cardId)?.name ?? e.cardId,
              description: `${returnFigure(net(e).effectiveReturnPct)}${afterFee || ' back'}${viaSite(e)}; ${feeLabel(e.cardId)}`,
            })),
          },
        }),
  }
  // The image names the top card, which a note says not to lead with.
  const image = top !== undefined && r.categoryNote === null
  if (image)
    images.push({
      file: `og/best/${page.slug}.jpg`,
      color: cardColor(catalog, top.cardId),
      kicker: `Best card ${page.merchant === null ? 'for' : 'at'}`,
      name: page.merchant?.name ?? capitalize(subject),
      line: `${shortName(top.cardId)}: ${rate}${top.through ? viaSite(top) : back(top)}`,
    })
  return layout({
    title,
    description,
    path: `/best/${page.slug}`,
    body,
    jsonLd,
    crumbs: [
      { name: 'Best cards', path: '/best/' },
      {
        name: page.merchant?.name ?? capitalize(subject),
        path: `/best/${page.slug}`,
      },
    ],
    ...(image ? { image: `/og/best/${page.slug}.jpg` } : {}),
    noindex: !isIndexed(page),
  })
}

// The cheat sheet's everyday purchases first, as big chips, where most
// visitors are headed.
function everydayChips(): string {
  const links = EVERYDAY_PURCHASES.flatMap((item) => {
    const href =
      'category' in item ? categoryHref(item.category) : bestHref(item.merchant)
    return href === null
      ? []
      : [`<a href="${href}">${esc(item.search ?? item.label)}</a>`]
  })
  return `<div class="everyday">${chipLinks(links)}</div>`
}

const storeCount = (n: number) => `${String(n)} ${n === 1 ? 'store' : 'stores'}`

function renderIndex(all: Page[]): string {
  const byLabel = (a: Page, b: Page) => a.label.localeCompare(b.label)
  const stores = new Map<string, Page[]>()
  for (const p of all) {
    if (p.merchant === null) continue
    const slug = categorySlug(p.categoryId)
    if (slug === null)
      throw new Error(`/best/${p.slug} has no category page to list it under`)
    stores.set(slug, [...(stores.get(slug) ?? []), p])
  }
  const words = (p: Page) =>
    searchText([
      p.label,
      p.phrase,
      ...((p.merchant
        ? p.merchant.aliases
        : catalog.categories.find((c) => c.id === p.categoryId)?.aliases) ??
        []),
    ])
  const category = (cat: Page) => {
    const list = (stores.get(cat.slug) ?? []).sort(byLabel)
    const name = esc(capitalize(cat.label))
    if (list.length === 0)
      return `<div class="cat" data-section><h2><a href="/best/${cat.slug}" data-q="${words(cat)}">${name}</a></h2></div>`
    const count = storeCount(list.length)
    return `<details class="cat" data-section><summary><h2>${name}</h2><span class="cat-count" data-all="${count}">${count}</span></summary><ul class="link-list"><li class="cat-all" data-q="${words(cat)}"><a href="/best/${cat.slug}">Best cards for ${esc(cat.label)}</a></li>${list
      .map(
        (p) =>
          `<li data-q="${words(p)}" data-store><a href="${pageHref(p)}">${esc(p.label)}</a></li>`,
      )
      .join('')}</ul></details>`
  }
  const body = `
      <h1>Best credit card for every store and category</h1>
      <p class="updated">Updated ${esc(dayWords(dataDate))}</p>
      <p>Which of ${String(catalog.cards.length)} U.S. credit cards earns the most, store by store, from each bank's own terms.</p>
      ${everydayChips()}
      ${filterBox('Find a store or category', 'Costco, gas, Netflix…')}
      <p id="no-match" class="next" hidden>No page for that yet. <a href="/#best" data-ask>Ask earnrate.dev</a>, which also knows stores without a page.</p>
      <details class="all-cats"><summary>All ${String(all.filter((p) => p.merchant === null).length)} kinds of purchase</summary><div class="cats" data-filtered>${all
        .filter((p) => p.merchant === null)
        .sort(byLabel)
        .map(category)
        .join('')}</div></details>
      ${filterScript()}
      <h2>Protections</h2>
      ${chipLinks(PROTECTION_LINKS)}
      <h2 id="how-ranked">How these are ranked</h2>
      <p>Every open personal card, each set up at its best, with travel booked through its own travel site where that earns more. Annual fees aren't subtracted.</p>
      <details class="fine"><summary>Fine print</summary><p>Each page ranks every personal card earnrate tracks that's open to new applicants, each set up at its best for that purchase: the right bonus-category pick, any activation done, and no spending cap used up yet. For a kind of travel (flights, hotels, car rentals, cruises), each card's rate through its own travel site counts where it earns more than booking direct, and the card's line says which site; a named airline, hotel or rental company is ranked booked direct. Where a business card earns more than all of them, the page names it on a line of its own. Points are counted at what each program's points are worth as cash or travel credit (1¢ for most); transferring them to airlines or hotels can be worth more. Annual fees aren't subtracted; to weigh them against your own spending, see <a href="/#spending">Best setups</a>.</p></details>`
  return layout({
    title: fitTitle(['Best credit card for every store and category']),
    description: `Which credit card earns the most at ${String(all.filter((p) => p.merchant).length)} stores and ${String(all.filter((p) => !p.merchant).length)} spending categories, from bank terms. No affiliate links.`,
    path: '/best/',
    body,
    crumbs: [{ name: 'Best cards', path: '/best/' }],
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      url: `${SITE}/best/`,
    },
  })
}

// A note short enough for one line stays beside the rate; a longer one goes
// in the row's fine print, with what the rule leaves out and the quote.
const SHORT_NOTE = 70
const shortNote = (note: string | undefined) =>
  note !== undefined && note.length <= SHORT_NOTE && !/\.\s/.test(note)

function finePrint(parts: string[], summary = 'Fine print'): string {
  const shown = parts.filter((p) => p !== '')
  return shown.length === 0
    ? ''
    : `<details class="fine"><summary>${summary}</summary>${shown.join('')}</details>`
}

// A note and the issuer's quote under a credit, free night or other line:
// the note shown when short, both in the fine print otherwise.
function noteAndQuote(card: Card, id: string, note?: string): string {
  const short = shortNote(note)
  return `${note && short ? `<br /><span class="muted">${esc(note)}</span>` : ''}${finePrint(
    [
      note && !short ? `<p class="muted">${esc(note)}</p>` : '',
      evidenceFor(card, id),
    ],
  )}`
}

type RuleOmit = { cap?: boolean; activation?: boolean; dates?: boolean }

function ruleRow(card: Card, rule: ListedRule, omit: RuleOmit) {
  const excluded = exclusionLine(card, rule)
  const lines = ruleConditions(card, rule, {
    ...omit,
    membership: true,
  }).filter((l) => l !== excluded)
  const short = shortNote(rule.note)
  // A long list of stores of one kind is titled by the kind ("Select
  // streaming services"), with every store named in the fine print.
  const every = ruleWhat(card, rule)
  const title = capitalize(shortRuleWhat(catalog, rule, card))
  const rate = bareRate(rule.rate, card.currency)
  const member = rule.requires?.membership
  const needs = member === undefined ? '' : `With ${membershipName(member)}`
  return {
    html: `<li><div><span class="row-head"><strong>${esc(title)}${needs === '' ? '' : ` <span class="rate-with">${esc(needs)}</span>`}</strong> <span class="rate">${esc(rate)}</span></span>${rule.note && short ? `<span class="muted row-note">${esc(rule.note)}</span>` : ''}${lines.length > 0 ? `<ul>${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}</div></li>`,
    fine: rowFine(
      `${title} ${rate}${needs === '' ? '' : ` ${lowerFirst(needs)}`}`,
      [
        title === every ? '' : `<p class="muted">${esc(every)}.</p>`,
        rule.note && !short ? `<p class="muted">${esc(rule.note)}</p>` : '',
        excluded ? `<p class="muted">${esc(excluded)}.</p>` : '',
        ...(rule.ids ?? [rule.id]).map((id) => evidenceFor(card, id)),
      ],
    ),
  }
}

// One row's part of its section's single fine print: its title, then its
// notes and quotes.
function rowFine(title: string, parts: string[]): string {
  const shown = parts.filter((p) => p !== '')
  return shown.length === 0
    ? ''
    : `<div class="fine-row"><p><strong>${esc(title)}</strong></p>${shown.join('')}</div>`
}

// A rotating card's quarters each get a heading that says the dates, the
// activation and the shared cap once; its lasting rates follow.
function quarterLabel(from: string, to: string): string {
  if (from <= today && today <= to) return 'This quarter'
  if (to < today) return 'Ended'
  const end = currentPeriodEnd('quarter', today, null)
  return end !== null && from === addDays(end, 1) ? 'Next quarter' : 'Coming up'
}

function rulesList(card: Card): string {
  const byRate = <R extends Rule>(list: readonly R[]) =>
    [...list].sort((a, b) => b.rate - a.rate)
  const rotating = card.caps.find((c) => c.rotating)
  const quarters = new Map<string, Card['rules']>()
  const lasting: ListedRule[] = []
  // A store that earns nothing except by another of the card's rules is that
  // rule's row, whose terms say so: never a second row at 0x.
  const shown = listedRules(catalog, card, today).filter(
    (r) =>
      r.rate > 0 ||
      !card.rules.some(
        (o) =>
          o.rate > 0 && JSON.stringify(o.match) === JSON.stringify(r.match),
      ),
  )
  for (const rule of shown) {
    if (
      rotating &&
      rule.cap === rotating.id &&
      rule.valid_from !== undefined &&
      rule.valid_to !== undefined
    ) {
      const key = `${rule.valid_from}|${rule.valid_to}`
      quarters.set(key, [...(quarters.get(key) ?? []), rule])
    } else lasting.push(rule)
  }
  const baseRate = bareRate(card.base_rate, card.currency)
  const base = {
    html: `<li><div><span class="row-head"><strong>Everything else</strong> <span class="rate">${esc(baseRate)}</span></span></div></li>`,
    fine: rowFine(`Everything else ${baseRate}`, [
      evidenceFor(card, 'base_rate'),
    ]),
  }
  // A rate that needs a membership sits right above the card's own rate it
  // improves, as in answers' rate lists.
  const list = (
    rules: ListedRule[],
    omit: RuleOmit,
    extra: { html: string; fine: string } | null = null,
  ) => {
    const row = (r: MergedRule) => ({
      rate: r.rate,
      rules: [r],
      ...ruleRow(card, r, omit),
    })
    const own = [
      ...byRate(
        mergeSiteRules(
          catalog,
          rules.filter((r) => r.requires?.membership === undefined),
        ),
      ).map(row),
      ...(extra === null
        ? []
        : [{ rate: card.base_rate, rules: [] as Rule[], ...extra }]),
    ]
    const members = byRate(
      mergeSiteRules(
        catalog,
        rules.filter((r) => r.requires?.membership !== undefined),
      ),
    ).map(row)
    const rows = pairMemberRates(own, members)
    return `<ol class="cards rules">${rows.map((r) => r.html).join('')}</ol>${finePrint(rows.map((r) => r.fine))}`
  }
  if (!rotating || quarters.size === 0) return list(lasting, {}, base)
  const issuer = issuerName(card.issuer)
  const ended = (key: string) => Number(key.slice(key.indexOf('|') + 1) < today)
  const groups = [...quarters]
    .sort(([a], [b]) => ended(a) - ended(b) || a.localeCompare(b))
    .map(([key, rules]) => {
      const [from = '', to = ''] = key.split('|')
      const activations = [
        ...new Set(
          rules.map((r) =>
            r.requires?.activation === true
              ? activationLine(issuer, r, today)
              : '',
          ),
        ),
      ]
      const once = activations.length === 1 && activations[0] !== ''
      const cap = capSentence(
        rotating,
        earnText(catalog, rotating.then_rate, card.currency),
        'spending',
        ' across these',
      )
      const said = [...(once ? [activations[0] ?? ''] : []), cap]
      return `<h3>${esc(`${quarterLabel(from, to)} · ${shortDate(from)} to ${shortDate(to)}`)}</h3><p class="muted rate-group">${esc(said.join('. '))}.</p>${list(rules, { cap: true, activation: once, dates: true })}`
    })
  return `${groups.join('')}<h3>Every quarter</h3>${list(lasting, {}, base)}`
}

function choicesText(card: Card): string {
  if (card.choices.length === 0) return ''
  const items = card.choices.map((c) => {
    const name = (o: string) => pickName(catalog, card, c.id, o)
    const options = Object.keys(c.options).map(name).join('; ')
    const when = PICK_PERIODS[c.period]
    return c.automatic
      ? `<li>${esc(capitalize(`${issuerName(card.issuer)} applies it to ${c.pick === 1 ? 'the one' : `the ${String(c.pick)}`} with the most spending ${when}`))}, of: ${esc(options)}. Set the one you expect in your wallet.</li>`
      : `<li>Pick ${String(c.pick)} of: ${esc(options)} (${esc(when)})${c.default ? `. If you don't pick, it's ${esc(listed(c.default.map(name)))}` : ''}.</li>`
  })
  const heading = card.choices.every((c) => c.automatic)
    ? 'Categories chosen by your spending'
    : 'Categories you choose'
  return `<h2>${heading}</h2><ul>${items.join('')}</ul>`
}

// Bonuses paid once a year after a spending total. Only the points count in
// rankings, and only once tracked spending reaches the total.
function milestonesText(card: Card): string {
  if (card.milestones.length === 0) return ''
  const items = card.milestones.map(
    (m) =>
      `<li><strong>${esc(capitalize(`${milestoneWhat(m).replace(/^the /, '')}${milestoneStarts(m, today)}`))}</strong>${noteAndQuote(card, m.id, m.note)}</li>`,
  )
  return `<h2>Spend bonuses</h2><p>Every purchase on the card counts toward the total.</p><ul>${items.join('')}</ul>${finePrint(["<p>earnrate adds the bonus points to the purchase that reaches the total, once you track your spending on earnrate.dev, in Claude or ChatGPT, or with the command line; status, night credits and free nights aren't given a value.</p>"], 'How earnrate counts them')}`
}

function creditsText(card: Card): string {
  const credits = creditsOn(catalog, card, null, today)
  const earlier = earlierAccountsText(catalog, card, today)
  if (credits.length === 0) {
    const said = [sideLine(catalog, card, null, today), earlier]
      .filter((t) => t !== null)
      .join(' ')
    return said === '' ? '' : `<h2>Credits</h2><p>${esc(said)}</p>`
  }
  const items = credits.map((c) => {
    const short = shortNote(c.note)
    return `<li><strong>${esc(capitalize(creditSummary(catalog, card, c)))}</strong>${c.enroll ? ` (${esc(setUpFirst(creditSetup(catalog, card.id, c.id)))})` : ''}${c.note && short ? `<br /><span class="muted">${esc(c.note)}</span>` : ''}</li>`
  })
  const fine = credits.map((c) =>
    rowFine(capitalize(creditName(catalog, c)), [
      c.note && !shortNote(c.note) ? `<p class="muted">${esc(c.note)}</p>` : '',
      evidenceFor(card, c.id),
      ...(secondCurrency(catalog, c)?.evidence ?? []).map(
        (e) => `<p class="muted">${quoteHtml({ rule: c.id, ...e })}</p>`,
      ),
    ]),
  )
  const checkout = credits.some(
    (c) =>
      checkoutOf(catalog, card.id, c.id) !== undefined ||
      secondCurrency(catalog, c) !== null,
  )
  const all = allCreditsYear(catalog, card, today, {})
  const year = all.yearly - all.nights
  const yearEndLine = yearEnd.get(card.id)
  const unmatched = credits.filter((c) => c.listed)
  const names = listed(unmatched.map((c) => creditName(catalog, c)))
  // The year's total up front; how earnrate counts them one tap away.
  const one = unmatched.length === 1
  const fee = (card.annual_fee ?? 0) > 0
  const counted = one
    ? fee
      ? 'it only counts against the annual fee'
      : "it isn't counted toward any purchase"
    : fee
      ? 'they only count against the annual fee'
      : "they aren't counted toward any purchase"
  const counting =
    unmatched.length === credits.length
      ? `${unmatched.every((c) => secondCurrency(catalog, c)) ? 'Dollars to spend' : 'Dollars back'} on these purchases. ${one ? listedCreditText(card) : `earnrate can't tell which purchases they cover, so ${counted}`}. With your cards saved, earnrate counts ${one ? 'it if you use it; say in your wallet whether you do.' : "the ones you use; say in your wallet which you use and which you don't."}`
      : `Dollars back for spending at these stores or on these purchases, on top of what the purchase earns. With your cards saved, earnrate counts one toward a purchase until it's used up for the period, once you mark it enrolled where the bank asks for that, and counts the ones you use against the annual fee. You can mark any you don't use.${
          unmatched.length === 0
            ? ''
            : ` earnrate can't tell which purchases the ${names} ${one ? `credit covers, so ${counted}; say in your wallet whether you use it.` : `credits cover, so ${counted}; say in your wallet which you use.`}`
        }`
  return `<h2>${checkout ? 'Credits' : 'Statement credits'}</h2><p>${esc(wholeDollars(year))} a year in credits, if you use them all.</p><ul>${items.join('')}</ul>${earlier === null ? '' : `<p class="muted">${esc(earlier)}</p>`}${finePrint(fine)}${finePrint([`<p>${esc(counting)}</p>`], 'How earnrate counts them')}${yearEndLine?.credits ? yearEndLine.html : ''}`
}

// Memberships the card includes at a store (DashPass): no dollar value, so
// never in the card's figures.
function perksSection(card: Card): string {
  const perks = cardPerks(catalog, card.id)
  if (perks.length === 0) return ''
  // The perk and where in bold; its terms and the quote one tap away.
  const items = perks.map(({ perk, card: part }) => {
    const [quote] = part.evidence
    const summary = perkSummary(catalog, perk, part)
    const cut = summary.indexOf(' (')
    const head = cut === -1 ? summary : summary.slice(0, cut)
    return `<li><strong>${esc(head)}</strong>${finePrint([
      cut === -1 ? '' : `<p>${esc(summary)}</p>`,
      quote
        ? `<p class="muted">${quoteHtml({ ...quote, rule: perk.id })}</p>`
        : '',
    ])}</li>`
  })
  return `<h2>Perks</h2><p class="muted">Not counted in the card's figures: the store gives them no dollar value.</p><ul>${items.join('')}</ul>${finePrint(["<p>Memberships the card includes at a store. The store publishes no dollar value for them, so earnrate never counts them in the card's figures; answers at the store say when paying with another card gives one up.</p>"], 'How earnrate counts them')}`
}

// Cell phone protection and rental car coverage: named in answers for a
// phone bill or a car rental, never counted in the card's figures.
function protectionsSection(card: Card): string {
  const lines = cardProtections(
    catalog,
    card.id,
    card.short_name ?? shortCardName(card.name),
  )
  if (lines.length === 0) return ''
  const rows = lines.map((l) => {
    const e =
      l.kind === 'cell_phone'
        ? catalog.protections?.cell_phone.find((x) => x.card === card.id)
        : catalog.protections?.car_rental.find((x) => x.card === card.id)
    const coverage =
      l.kind === 'car_rental'
        ? (catalog.protections?.car_rental.find((x) => x.card === card.id)
            ?.coverage ?? null)
        : null
    const terms = protectionTerms(l.kind, {
      max: e?.max ?? null,
      deductible: e?.deductible ?? null,
      claims: e?.claims ?? null,
    })
    const value = [
      ...(coverage === null ? [] : [capitalize(coverage)]),
      ...(terms === '' ? [] : [coverage === null ? capitalize(terms) : terms]),
    ].join(' · ')
    return `<div><dt>${esc(protectionLabel(l.kind, null))}</dt><dd>${esc(value === '' ? 'Included' : value)}</dd></div>`
  })
  const fine = lines.flatMap((l) => [
    `<p>${esc(l.text)}</p>`,
    ...l.evidence.map(
      (q) => `<p class="muted">${quoteHtml({ ...q, rule: l.kind })}</p>`,
    ),
  ])
  return `<h2>Protections</h2><dl class="facts">${rows.join('')}</dl>${finePrint(fine)}<p>Every card with ${lines.map((l) => protectionLink(l.kind)).join(' or ')}</p>`
}

// Valued like points: the night's cap at earnrate's default point value.
function freeNightsText(card: Card): string {
  if (card.free_nights.length === 0) return ''
  const currency = catalog.currencies.find((c) => c.id === card.currency)
  const cents = currency?.value_cents ?? 1
  const items = card.free_nights.map((n) => {
    const what = freeNightText(n.points, currency?.name ?? card.currency)
    const value = nightValue(catalog, {}, card, n)
    const worth =
      value === null
        ? NIGHT_NO_CAP
        : `${freeNightValueText(value, cents)}, earnrate's default`
    return `<li><strong>${esc(capitalize(what))}</strong> (${esc(worth)})${noteAndQuote(card, n.id, n.note)}</li>`
  })
  const capped = card.free_nights.some((n) => n.points !== undefined)
  return `<h2>Free night</h2><p>A free night each year after the account anniversary, with no spending needed. ${capped ? "It's worth the most at a hotel that costs its full point cap, on a stay you'd make anyway. With your cards saved, earnrate counts it against the annual fee once you say you use it, and you can mark it as one you don't." : "With your cards saved, earnrate counts it against the annual fee once you say what it's worth to you, and you can mark it as one you don't."}</p><ul>${items.join('')}</ul>`
}

// Valued at earnrate's default point value, like the rest of the page.
function yearlyPointsSection(card: Card): string {
  if (card.yearly_points.length === 0) return ''
  const currency = catalog.currencies.find((c) => c.id === card.currency)
  const name = currency?.name ?? card.currency
  const cents = currency?.value_cents ?? 1
  const items = card.yearly_points.map((y) => {
    const what = capitalize(yearlyPointsText(y, name))
    return `<li><strong>${esc(what)}</strong> (${esc(yearlyPointsWorth(y, cents))} at ${esc(num(cents))}¢ a point, earnrate's default)${noteAndQuote(card, y.id, y.note)}</li>`
  })
  const it = card.yearly_points.length === 1 ? 'it' : 'them'
  return `<h2>Points every year</h2><p>Every cardholder gets ${it}, with nothing to enroll in and no spending needed. earnrate counts ${it} in the card's yearly figures, including whether the annual fee is worth it, but never in what a single purchase earns.</p><ul>${items.join('')}</ul>`
}

function introRatesText(card: Card): string {
  if (card.intro_rates.length === 0) return ''
  const items = card.intro_rates.map(
    (i) =>
      `<li><strong>${esc(capitalize(introWhat(catalog, card, i)))}</strong>${noteAndQuote(card, i.id, i.note)}</li>`,
  )
  return `<h2>For new accounts</h2><p>Rates that apply only for a stretch after the account opens. Give earnrate the card's opening date and it ranks the card at them; without one, answers mention them instead.</p><ul>${items.join('')}</ul>`
}

const earnsNothing = (card: Card) =>
  cardPills(catalog, card)[0]?.kind === 'none'

function foreignFeeSection(card: Card): string {
  const fee = card.foreign_transaction_fee
  const usOnly = [
    ...new Set(
      listedRules(catalog, card, today)
        .filter((r) => r.geography === 'us_only')
        .map((r) => ruleWhatRaw(card, r)),
    ),
  ]
  const rates = earnsNothing(card)
    ? 'Purchases outside the U.S. earn nothing either.'
    : usOnly.length === 0
      ? 'Purchases outside the U.S. earn its usual rates.'
      : `Its ${usOnly.length === 1 ? 'rate' : 'rates'} on ${listed(usOnly)} ${usOnly.length === 1 ? 'counts' : 'count'} only in the U.S.; elsewhere those purchases earn its other rates.`
  const using =
    fee === null
      ? "The bank's pages earnrate reads don't state it; check before using the card abroad."
      : fee === 0
        ? rates
        : `Abroad, earnrate subtracts the ${pct(fee)} from what each purchase earns before ranking it.`
  const feeValue = fee === null ? 'Not stated' : fee === 0 ? 'None' : pct(fee)
  const homeOnly =
    usOnly.length === 0
      ? []
      : [
          `<div><dt>Bonus only in the U.S.</dt><dd>${esc(capitalize(listed(usOnly)))}</dd></div>`,
        ]
  return `<h2>Paying abroad</h2><dl class="facts"><div><dt>Foreign transaction fee</dt><dd>${esc(feeValue)}</dd></div>${homeOnly.join('')}</dl>${finePrint([`<p>${esc(foreignFeeText(fee))}. ${esc(using)}</p>`, evidenceFor(card, 'foreign_transaction_fee')])}<p><a href="${ABROAD_PATH}">${esc(ABROAD_NAME)}, ranked</a></p>`
}

// A card page's line under its name: issuer and kind, then when it was last
// checked; after a source check, how and where it was checked and its full
// review are behind a tap.
function checkedHead(card: Card, lead: string): string {
  const checked = ctx.cardChecked(card)
  return checked.by === 'review'
    ? `<p class="updated">${esc(`${lead} · ${ctx.checkedLine(card)}`)}</p>`
    : `<details class="updated checked-on"><summary>${esc(`${lead} · Checked ${shortDate(checked.day)}`)}</summary><p>${esc(ctx.checkedDetail(card))}</p></details>`
}

function offerText(card: Card): string {
  const o = card.welcome_offer
  const history = offerHistorySection(ctx, card)
  if (!o || !inEffect(o, today)) return history
  const offer = `${esc(offerTerms(withOfferDays(catalog, card.id, o), currencyName(catalog, card.currency)))}${o.valid_to ? `, through ${esc(shortDate(o.valid_to))}` : ''}, ${esc(ctx.offerSeen(card))}.`
  // Who can get it is fine print: the offer line says what it is.
  const tip = appTip('can tell you when this offer goes up.')
  const again = `<p><b>Can you get it again?</b> ${esc(repeatRuleText(catalog, card))} <a href="/bonus-rules">Every card's rule</a></p>${o.repeat ? finePrint([evidenceFor(card, 'repeat')], "The bank's words") : ''}<p><a href="${WELCOME_OFFERS}">Every card's welcome offer, ranked</a></p>`
  return `<h2>Public welcome offer</h2><p>${offer} ${esc(OFFERS_MAY_DIFFER)}</p>${tip}${again}${o.note ? finePrint([`<p>${esc(o.note)}</p>`], 'Who can get it') : ''}${history}`
}

function placements(
  card: Card,
  all: Page[],
  byPage: Map<string, Exploration>,
): Placement[] {
  const found: Placement[] = []
  for (const page of all) {
    const r = byPage.get(page.slug)
    if (!r || r.categoryNote !== null) continue
    const list = rankingFor(r, card).slice(0, TOP)
    const i = list.findIndex((e) => e.cardId === card.id)
    const entry = list[i]
    if (
      entry &&
      i < 3 &&
      entry.effectiveReturnPct > card.base_rate * entry.centsPerUnit + EPSILON
    )
      found.push({
        page,
        rank: i + 1,
        pct: entry.effectiveReturnPct,
        via: viaSite(entry),
      })
  }
  return found.sort((a, b) => a.rank - b.rank || b.pct - a.pct)
}

// `via` names the travel site a placement's rate needs (" via Citi Travel").
type Placement = { page: Page; rank: number; pct: number; via: string }

// A card's placements grouped by kind of purchase and by whether it's the
// best there or in the top 3, each a collapsible row ("Groceries · Best ·
// 2% · 62 stores") of chips: open when there are few, and past the six
// biggest, folded under one more row. A row of one store is a link to it.
const SHOWN_GROUPS = 6

// Rows go by the category's own name ("Restaurants"), as the card's rates
// below do, not the home page's chip ("Dining").
function placementGroups(list: Placement[], all: Page[]): string {
  const nameOf = (categoryId: string) =>
    capitalize(categoryPhrase(catalog, categoryId))
  const groups = new Map<string, Placement[]>()
  for (const w of list) {
    const key = `${w.rank === 1 ? 'a' : 'b'}|${nameOf(w.page.categoryId)}`
    groups.set(key, [...(groups.get(key) ?? []), w])
  }
  const open = list.length <= 8
  const rows = [...groups]
    .sort(
      (a, b) =>
        a[0].slice(0, 1).localeCompare(b[0].slice(0, 1)) ||
        b[1].length - a[1].length ||
        a[0].localeCompare(b[0]),
    )
    .map(([key, ws]) => {
      const name = key.slice(2)
      const best = key.startsWith('a')
      const pill = `<span class="pill${best ? '' : ' pill-top'}">${best ? 'Best' : 'Top 3'}</span>`
      const pcts = [...new Set(ws.map((w) => w.pct))].sort((a, b) => a - b)
      const low = pcts[0] ?? 0
      const high = pcts.at(-1) ?? low
      const rate = low === high ? pct(low) : `${pct(low)}–${pct(high)}`
      const [only] = ws
      if (ws.length === 1 && only?.page.merchant)
        return `<a class="group group-link" href="${pageHref(only.page)}">${pill}<span>${esc(only.page.label)}</span><span class="group-meta">${rate}${esc(only.via)}</span></a>`
      const stores = ws.filter((w) => w.page.merchant !== null).length
      const meta = `${rate}${stores > 0 ? ` · ${String(stores)} ${stores === 1 ? 'store' : 'stores'}` : ''}`
      // The kind of purchase's own page first, then its stores.
      const ordered = [
        ...ws.filter((w) => w.page.merchant === null),
        ...ws.filter((w) => w.page.merchant !== null),
      ]
      const chips = ordered.map(
        (w) =>
          `<a href="${pageHref(w.page)}">${esc(w.page.merchant === null ? `All ${categoryPhrase(catalog, w.page.categoryId)}` : w.page.label)}${low === high && w.via === '' ? '' : ` <span class="muted">${esc([low === high ? '' : pct(w.pct), w.via.trim()].filter((t) => t !== '').join(' '))}</span>`}</a>`,
      )
      const categoryPage = all.find(
        (p) => p.merchant === null && nameOf(p.categoryId) === name,
      )
      const more =
        categoryPage && !ws.some((w) => w.page === categoryPage)
          ? `<p class="small"><a href="/best/${categoryPage.slug}">Best cards for ${esc(categoryPage.label)}</a></p>`
          : ''
      return `<details class="group"${open ? ' open' : ''}><summary>${pill}<span>${esc(name)}</span><span class="group-meta">${meta}</span></summary>${chipLinks(chips)}${more}</details>`
    })
  const stores = list.filter((w) => w.page.merchant !== null).length
  const kinds = new Set(list.map((w) => nameOf(w.page.categoryId))).size
  const count =
    list.length > 8 && kinds > 1
      ? `<p class="muted">${String(stores)} stores in ${String(kinds)} kinds of purchase.</p>`
      : ''
  const rest = rows.slice(SHOWN_GROUPS)
  return `${count}<div class="groups">${rows.slice(0, SHOWN_GROUPS).join('')}${
    rest.length > 0
      ? `<details class="more-groups"><summary>${String(rest.length)} more</summary><div class="groups">${rest.join('')}</div></details>`
      : ''
  }</div>`
}

const isPortal = (id: string) => findMerchant(catalog, id)?.kind !== undefined

// "on hotels and car rentals booked through Capital One Travel" for a rule
// at one site's bookings (fewer of them for a short description), else the
// rule as the rates list says it.
function siteRuleWhat(
  card: Card,
  rule: Card['rules'][number],
): { parts: string[]; say: (parts: string[]) => string } {
  const sites = (rule.match.merchants ?? []).map((id) =>
    (catalog.travelSites ?? []).find((s) => s.merchant === id),
  )
  const whats = sites.flatMap((s) => (s?.what ? [s.what] : []))
  const names = new Set(sites.map((s) => s?.site))
  const [name] = names
  if (whats.length !== sites.length || names.size !== 1 || !name) {
    const what = `${rulePreposition(catalog, [rule])} ${ruleWhatRaw(card, rule)}`
    return { parts: [what], say: () => what }
  }
  const all = sites.every((s) => s?.prepaid === true)
  const each = whats.map((w, i) =>
    !all && sites[i]?.prepaid === true ? `prepaid ${w}` : w,
  )
  return {
    parts: each,
    say: (parts) =>
      `on ${all ? 'prepaid ' : ''}${inOrder(parts)} booked through ${name}`,
  }
}

// Whether a travel site is the card's own (Chase Travel for a Chase card,
// Bilt Travel for a Bilt card) rather than a partner's (Capital One Travel
// for a Discover card): its first word names the card or its issuer.
function ownSite(card: Card, site: string): boolean {
  const word = site.split(' ')[0]?.toLowerCase() ?? ''
  const issuer = catalog.issuers.find((i) => i.id === card.issuer)
  return [card.name, issuer?.name ?? '', ...(issuer?.search ?? [])].some((n) =>
    n
      .toLowerCase()
      .split(/[\s/]+/)
      .includes(word),
  )
}

type Clause = {
  rate: number
  text: string
  // What it's for, in parts, to name fewer of them: "at restaurants", "on
  // hotels booked through …".
  parts: string[]
  say: (parts: string[]) => string
  // A travel site's rate; the card's rate on everything (else); a partner
  // travel site's rate after it.
  kind: 'bonus' | 'site' | 'base' | 'partner'
}

// What the stores of a member's rate earn without the membership: "3%
// without it", or, where only some of them do, one store from each rule that
// says so: "3% at Amazon and Whole Foods Market without it".
function withoutMembership(card: Card, rules: Rule[], member: Rule[]) {
  const stores = new Set(member.flatMap((r) => r.match.merchants ?? []))
  const found = rules.filter(
    (r) =>
      r.requires === undefined &&
      !r.match.categories?.length &&
      r.match.merchants?.length &&
      r.match.merchants.every((id) => stores.has(id)) &&
      r.rate > card.base_rate,
  )
  const rate = Math.max(...found.map((r) => r.rate))
  const pays = found.filter((r) => r.rate === rate)
  if (pays.length === 0) return null
  const covered = new Set(pays.flatMap((r) => r.match.merchants ?? []))
  const names = pays.flatMap((r) => r.match.merchants?.slice(0, 1) ?? [])
  return {
    rate,
    what:
      covered.size === stores.size
        ? 'without it'
        : `at ${listed(names.map((id) => merchantName(id) ?? id))} without it`,
  }
}

// The card's best everyday categories, its best single-store bonus (Prime
// Visa at Amazon) and its best rate through its own travel site, which
// answers about a kind of travel count; the rest stay in the full list
// below. A travel site's rate follows the card's other bonuses, never ahead
// of a brand's own or the everyday ones; a partner's site comes after the
// card's flat rate, or not at all beside other bonuses. The first clause
// names the currency; the rest give the rate alone.
function headlineFor(card: Card): Clause[] {
  const current = mergeSiteRules(
    catalog,
    listedRules(catalog, card, today).filter((r) => r.valid_to === undefined),
  )
  const everyday = current
    .filter(
      (r) =>
        r.requires?.membership === undefined &&
        (r.match.categories?.length || r.match.choice !== undefined) &&
        (!r.match.merchants?.length || namedOnly(r)) &&
        // A kind of store that pays only when bought online isn't everyday.
        (r.channel !== 'online' ||
          r.match.categories?.some((c) => onlineCategory(catalog, c))),
    )
    .sort((a, b) => b.rate - a.rate)
    .slice(0, 4)
  const byRate = new Map<number, string[]>()
  for (const r of everyday) {
    const phrase = `${rulePreposition(catalog, [r])} ${ruleWhatRaw(card, r)}`
    const phrases = byRate.get(r.rate) ?? []
    if (!phrases.includes(phrase)) byRate.set(r.rate, [...phrases, phrase])
  }
  type Raw = {
    rate: number
    what: string
    parts?: string[]
    say?: (parts: string[]) => string
    kind?: Clause['kind']
  }
  const clauses: Raw[] = [...byRate].map(([rate, whats]) => ({
    rate,
    what: listed(whats),
    parts: whats,
    say: listed,
  }))

  const stores = current
    .filter(
      (r) =>
        r.match.merchants?.length &&
        !r.match.categories?.length &&
        r.match.merchants.every((id) => !isPortal(id)) &&
        r.rate > card.base_rate &&
        r.rate > (everyday[0]?.rate ?? 0),
    )
    .sort((a, b) => b.rate - a.rate)
  const best = stores[0]
  if (best) {
    const same = stores.filter(
      (r) =>
        r.rate === best.rate &&
        r.requires?.membership === best.requires?.membership &&
        r.requires?.payment === best.requires?.payment,
    )
    const names = [
      ...new Set(
        same.flatMap((r) =>
          (r.match.merchants ?? []).map((id) => merchantName(id) ?? id),
        ),
      ),
    ]
    const membership = best.requires?.membership
    const payment = best.requires?.payment
    clauses.unshift({
      rate: best.rate,
      what: `at ${listed(names)}${membership ? ` with ${membershipName(membership)}` : ''}${payment ? ` ${PAYMENT_PHRASES[payment]}` : ''}`,
    })
    const plain = membership ? withoutMembership(card, current, same) : null
    if (plain) clauses.splice(1, 0, plain)
  }
  const sites = current
    .filter(
      (r) =>
        r.match.merchants?.length &&
        !r.match.categories?.length &&
        r.match.merchants.every(isPortal) &&
        r.match.merchants.some((id) => countedForKinds(catalog, id)) &&
        r.unverified === undefined &&
        r.requires?.payment === undefined &&
        r.rate > card.base_rate &&
        r.rate > (everyday[0]?.rate ?? 0) &&
        current.every((x) => !x.match.any || r.rate > x.rate),
    )
    .sort((a, b) => b.rate - a.rate)
  const site = sites[0]
  const siteClause: Raw | null = (() => {
    if (!site) return null
    const { parts, say } = siteRuleWhat(card, site)
    const membership = site.requires?.membership
    const said = (p: string[]) =>
      `${say(p)}${membership ? ` with ${membershipName(membership)}` : ''}`
    return { rate: site.rate, what: said(parts), parts, say: said }
  })()
  const own =
    site !== undefined &&
    (site.match.merchants ?? []).every((id) => {
      const name = (catalog.travelSites ?? []).find(
        (t) => t.merchant === id,
      )?.site
      return name === undefined || ownSite(card, name)
    })
  for (const r of current)
    if (
      r.match.any &&
      r.requires?.payment !== undefined &&
      r.rate > card.base_rate
    )
      clauses.push({ rate: r.rate, what: PAYMENT_PHRASES[r.requires.payment] })

  const rotating = card.caps.find((c) => c.rotating)
  const rotatingRates = rotating
    ? card.rules.filter((r) => r.cap === rotating.id).map((r) => r.rate)
    : []
  // The rate most of the quarters' rules pay: one that stacks on an everyday
  // rate (Freedom Flex's Q4 2026 dining, 3% + 4%) isn't the rotating rate.
  const rotatingRate = [...new Set(rotatingRates)].sort(
    (a, b) =>
      rotatingRates.filter((r) => r === b).length -
        rotatingRates.filter((r) => r === a).length || a - b,
  )[0]
  if (rotatingRate !== undefined)
    clauses.unshift({
      rate: rotatingRate,
      what: 'on categories that rotate each quarter',
    })

  // A partner's site beside the card's flat rate alone: "1.5x on
  // everything and 5x on hotels … booked through Capital One Travel".
  const after = siteClause !== null && !own && clauses.length === 0
  if (siteClause && own) clauses.push({ ...siteClause, kind: 'site' })
  if (!card.only_at || clauses.length === 0)
    clauses.push({
      rate: card.base_rate,
      what: `on everything${clauses.length > 0 ? ' else' : ''}`,
      kind: 'base',
    })
  if (siteClause && after) clauses.push({ ...siteClause, kind: 'partner' })
  return clauses.map((c, i) => ({
    rate: c.rate,
    text: `${i === 0 ? earnText(catalog, c.rate, card.currency) : bareRate(c.rate, card.currency)} ${c.what}`,
    parts: c.parts ?? [c.what],
    say: c.say ?? (() => c.what),
    kind: c.kind ?? 'bonus',
  }))
}

// A card's headline, shorter each time, for a description that must also
// say its travel-site rate: without "everything else" when it has bonuses
// of its own, then naming fewer bookings, then fewer kinds of purchase in
// each bonus (the last first), never dropping one. Last, the headline
// without the site, since its everyday bonuses come first.
function shorterHeadlines(card: Card, clauses: Clause[]): string[] {
  const at = clauses.findIndex((c) => c.kind === 'site' || c.kind === 'partner')
  if (at === -1) return []
  const say = (list: { c: Clause; n: number }[]) =>
    inOrder(
      list.map(
        ({ c, n }, i) =>
          `${i === 0 ? earnText(catalog, c.rate, card.currency) : bareRate(c.rate, card.currency)} ${c.say(c.parts.slice(0, n))}`,
      ),
    )
  let list = clauses.map((c) => ({ c, n: c.parts.length }))
  const out: string[] = []
  if (list.some((x) => x.c.kind === 'bonus')) {
    list = list.filter((x) => x.c.kind !== 'base')
    out.push(say(list))
  }
  const shorten = (x: { c: Clause; n: number }) => {
    while (x.n > 1) {
      x.n--
      out.push(say(list))
    }
  }
  for (const x of list) if (x.c.kind !== 'bonus') shorten(x)
  for (const x of [...list].reverse()) if (x.c.kind === 'bonus') shorten(x)
  const rest = clauses.filter((_, i) => i !== at)
  if (at > 0)
    out.push(
      inOrder(
        rest.map(
          (c, i) =>
            `${i === 0 ? earnText(catalog, c.rate, card.currency) : bareRate(c.rate, card.currency)} ${c.say(c.parts)}`,
        ),
      ),
    )
  return out
}

// Where its everyday rate is the most any card earns: a flat 2% card at
// stores where no card pays a bonus.
function topAtBase(
  card: Card,
  all: Page[],
  byPage: Map<string, Exploration>,
): Page[] {
  return all.filter((page) => {
    const r = byPage.get(page.slug)
    const entry =
      r?.categoryNote === null
        ? tiedIn(rankingFor(r, card)).find((e) => e.cardId === card.id)
        : undefined
    return (
      entry !== undefined &&
      entry.effectiveReturnPct <= card.base_rate * entry.centsPerUnit + EPSILON
    )
  })
}

// Kinds of purchase first, then stores.
const pageLinks = (list: Page[], n: number) =>
  [
    ...list.filter((p) => p.merchant === null),
    ...list.filter((p) => p.merchant !== null),
  ]
    .slice(0, n)
    .map((p) => `<a href="${pageHref(p)}">${esc(p.label)}</a>`)

// Where it's the best card and in the top 3, at earnrate's default point
// values and, for Amex and Chase points, at their transfer value behind a
// switch; and where a flat rate ties for the most any card earns. The
// switch is two radio buttons and CSS: no script, and the default view is
// the one shown wherever :has() isn't supported.
function rankSection(
  card: Card,
  all: Page[],
  byPage: Map<string, Exploration>,
  transferByPage: Map<string, Exploration>,
): string {
  const kind = card.business ? 'business card' : 'personal card'
  const where = placements(card, all, byPage)
  const firsts = where.filter((w) => w.rank === 1)
  const intro =
    card.requires_membership === undefined
      ? ''
      : `<p>Ranked for someone with ${esc(withArticle(membershipName(card.requires_membership)))}, which it needs. Without one, earnrate's rankings name it after the cards anyone can get.</p>`

  const flat = topAtBase(card, all, byPage)
  const flatText =
    flat.length > 0
      ? `Its ${esc(earnText(catalog, card.base_rate, card.currency))} on everything ties for the most any ${kind} earns at ${String(flat.length)} ${flat.length === 1 ? 'store or kind of purchase' : 'stores and kinds of purchase'}, including ${listed(pageLinks(flat, 3))}.`
      : ''

  const cents = TRANSFER_VALUES[card.currency]
  const moved = cents === undefined ? [] : placements(card, all, transferByPage)
  const movedFirsts = moved.filter((w) => w.rank === 1)
  const gains =
    movedFirsts.length > firsts.length || moved.length > where.length
  const program = currencyName(catalog, card.currency)
  const defaultCents =
    catalog.currencies.find((c) => c.id === card.currency)?.value_cents ?? 1

  const atDefault =
    where.length === 0
      ? `<p>${
          flatText !== ''
            ? flatText
            : earnsNothing(card)
              ? `Other ${kind}s earn more at every store and kind of purchase earnrate ranks.`
              : `At earnrate's default of ${num(defaultCents)}¢ a point, other ${kind}s earn as much or more at every store and kind of purchase earnrate ranks.${gains ? ' Counted at the transfer value, it moves up.' : ' Its bonus rates are below.'}`
        }</p>`
      : `${placementGroups(where, all)}${flatText !== '' ? `<p>${flatText}</p>` : ''}`
  if (!gains || cents === undefined)
    return `<h2>Where it ranks</h2>${intro}${atDefault}`
  const option = (value: string, label: string, checked: boolean) =>
    `<label><input type="radio" name="rank-value" value="${value}"${checked ? ' checked' : ''} />${esc(label)}</label>`
  return `<h2>Where it ranks</h2>${intro}<div class="ranks"><div class="seg" role="radiogroup" aria-label="Count points at">${option('default', `Points at ${num(defaultCents)}¢`, true)}${option('transfer', `If you transfer (${num(cents)}¢)`, false)}</div><div class="rank-view" data-view="default">${atDefault}</div><div class="rank-view" data-view="transfer"><p class="muted">${esc(program)} at ${num(cents)}¢ each, what transferring them to airlines and hotels can be worth, with other Amex and Chase points counted the same way.</p>${placementGroups(moved, all)}</div></div>`
}

// What a visitor does next from a card page, by what their browser has
// saved: someone researching the card sees it on their spending, someone
// with cards sees what it adds, and someone who holds it opens it. A card
// closed to applicants can only be added.
function cardActions(card: Card): string {
  const id = card.id
  const add = `/#wallet&add=${id}`
  const open = {
    when: ['holds'] as Visitor[],
    html: button(`/#wallet&card=${id}`, 'Open it in your wallet'),
  }
  if (card.applications_closed !== undefined)
    return pageActions(
      [
        {
          when: ['none', 'other'],
          html: button(add, 'Have it? Add it to your wallet'),
        },
        open,
      ],
      id,
    )
  return pageActions(
    [
      {
        when: ['none'],
        html: `${button(`/#spending&card=${id}`, 'See where it ranks on your spending')} ${textLink(add, 'Already have it? Add it to your wallet')}`,
      },
      {
        when: ['other'],
        html: `${button(`/#wallet&whatif=${id}`, 'See what it adds to your cards')} ${textLink(add, 'Add it to your wallet')}`,
      },
      open,
    ],
    id,
  )
}

function renderCard(
  card: Card,
  all: Page[],
  byPage: Map<string, Exploration>,
  transferByPage: Map<string, Exploration>,
): string {
  // A store card's short name is the store's ("Kohl's").
  const { name, spoken, abbreviated } = cardNames(card, shortName)
  const issuer = issuerName(card.issuer)
  const currency = catalog.currencies.find((c) => c.id === card.currency)
  const clauses = headlineFor(card)
  const nothing = earnsNothing(card)
  const headline = nothing ? 'no rewards' : inOrder(clauses.map((c) => c.text))
  const firstClause = nothing ? headline : (clauses[0]?.text ?? headline)
  const closed = card.applications_closed !== undefined && !card.only_at
  // The figure Where it ranks switches to, where there is one.
  const transferCents = TRANSFER_VALUES[card.currency]
  const more =
    transferCents !== undefined
      ? `; transferred to airlines or hotels, about ${num(transferCents)}¢`
      : currency?.range
        ? currencyKind(catalog, card.currency) === 'travel'
          ? `; transferred to airlines or hotels, up to about ${String(currency.range[1])}¢`
          : `; a published estimate is about ${String(currency.range[1])}¢`
        : ''
  const pointValue =
    currency && card.currency !== 'cash'
      ? `${String(currency.value_cents)}¢ each as earnrate counts them${more}`
      : null
  const pointSentence =
    currency && card.currency !== 'cash'
      ? `earnrate counts its points at ${String(currency.value_cents)}¢ each${more}.`
      : null
  const annualFee = card.annual_fee
  const feeShort = feeText({ annualFee: annualFee ?? null, firstYearFee: null })
  const needs =
    card.requires_membership === undefined
      ? ''
      : ` and needs ${membershipText(catalog, card.requires_membership)}`
  const feeSentence = `${
    annualFee === undefined
      ? "Its annual fee isn't on file"
      : annualFee === 0
        ? 'It has no annual fee'
        : `It has ${withArticle(feeText({ annualFee, firstYearFee: card.first_year_fee ?? null }))}`
  }${needs}.`
  // The headline's rates, highest first; a partner travel site's rate
  // isn't the card's pitch.
  const rateList = [
    ...new Set(clauses.filter((c) => c.kind !== 'partner').map((c) => c.rate)),
  ].sort((a, b) => b - a)
  const ratesWords =
    rateList.length > 4
      ? `up to ${bareRate(rateList[0] ?? 0, card.currency)}`
      : listed(rateList.map((r) => bareRate(r, card.currency)))
  const cash = card.currency === 'cash'
  const flat = earnText(catalog, rateList[0] ?? card.base_rate, card.currency)
  const names = [...new Set([card.name, name, card.short_name ?? name])]
  // "Fidelity Rewards rates", not "Fidelity Rewards rewards rates".
  const rates = /rewards$/i.test(name) ? 'rates' : 'rewards rates'
  // A card with a fee whose page weighs it answers "is it worth it".
  const fee =
    hasFeeCheck(catalog, card) && card.annual_fee
      ? wholeDollars(card.annual_fee)
      : null
  const title = fitTitle([
    ...(fee
      ? [
          `${name}: earning rates and is the ${fee} fee worth it?`,
          `${name}: rates and is the ${fee} fee worth it?`,
          `${name}: is the ${fee} fee worth it?`,
        ]
      : // A rotating quarter's rate ends with the quarter.
        card.caps.some((c) => c.rotating)
        ? []
        : rateList.length === 1
          ? names.flatMap((n) => [
              `${n}: ${firstClause}, ${feeShort}`,
              `${n}: ${flat}, ${feeShort}`,
            ])
          : names.flatMap((n) =>
              cash
                ? [
                    `${n} cash back rates: ${ratesWords}, ${feeShort}`,
                    `${n}: ${ratesWords} cash back, ${feeShort}`,
                    `${n} cash back rates: ${ratesWords}`,
                  ]
                : [
                    `${n} earning rates: ${ratesWords}, ${feeShort}`,
                    `${n} earning rates: ${ratesWords}`,
                  ],
            )),
    `${name} ${rates} and annual fee (${thisQuarter})`,
    `${name} ${rates} and annual fee`,
    `${name} ${rates} and fee`,
    name,
  ])
  const theName = (n: string) => (n.startsWith('The ') ? n : `The ${n}`)
  const fx = card.foreign_transaction_fee
  const fxPhrase =
    fx === null
      ? null
      : fx === 0
        ? 'no foreign transaction fee'
        : withArticle(foreignFeeText(fx))
  // An abbreviation ("NFCU cashRewards") only once every shorter wording
  // with the spoken names is too long.
  const leads = (says: string, ns: string[]) => [
    ...new Set(
      ns.flatMap((n) => [
        `${theName(n)} earns ${says}.`,
        `${n} earns ${says}.`,
      ]),
    ),
  ]
  const [top, ...lower] = rateList
  const sayings = [
    headline,
    ...shorterHeadlines(card, clauses),
    firstClause,
    ...(top !== undefined && lower.length > 0 && !card.only_at
      ? [
          `${earnText(catalog, top, card.currency)} in its bonus categories and ${bareRate(card.base_rate, card.currency)} on everything else`,
        ]
      : []),
    `up to ${flat}`,
  ]
  const description = fitSentences(
    [
      ...sayings.map((s) => leads(s, spoken)),
      ...(abbreviated.length > 0
        ? sayings.map((s) => leads(s, abbreviated))
        : []),
    ],
    [
      [
        ...(annualFee !== undefined && fxPhrase !== null
          ? [
              `It has ${annualFee === 0 ? 'no annual fee' : withArticle(feeText({ annualFee, firstYearFee: card.first_year_fee ?? null }))} and ${fxPhrase}${needs === '' ? '' : `,${needs}`}.`,
            ]
          : []),
        feeSentence,
      ],
      fxPhrase === null ? [`${foreignFeeText(fx)}.`] : [],
      pointSentence === null ? [] : [pointSentence],
      [`Every rate is quoted from ${possessive(issuer)} terms.`],
    ],
  )
  const canonical = `${SITE}/cards/${card.id}`
  const rotates = quarterly.has(card.id)
  const facts: [string, string][] = [
    [
      'Annual fee',
      annualFee === 0 ? 'None' : (feeLabel(card.id).split('; needs ')[0] ?? ''),
    ],
    ...(card.requires_membership === undefined
      ? []
      : [
          [
            'Membership needed',
            capitalize(membershipText(catalog, card.requires_membership)),
          ] as [string, string],
        ]),
    [
      'Foreign transaction fee',
      fx === null ? 'Not on file' : fx === 0 ? 'None' : pct(fx),
    ],
    [
      'Rewards',
      nothing ? 'None' : cash ? 'Cash back' : (currency?.name ?? card.currency),
    ],
    ...(pointValue === null
      ? []
      : [['Point value', capitalize(pointValue)] as [string, string]]),
    ['Network', capitalize(NETWORK_NAMES[card.network] ?? card.network)],
  ]
  const pills = cardPills(catalog, card, card.name)
  const saysBusiness = pills.some((p) => p.text === 'Business')
  const body = `
      <div class="card-head">${art(card.id, 112)}<h1>${esc(card.name)}</h1></div>
      ${pillsHtml(pills)}
      ${checkedHead(card, saysBusiness ? issuer : `${issuer} · ${card.business ? 'Business card' : 'Personal card'}`)}
      <p class="answer">${esc(theName(name))} earns <strong>${esc(headline)}</strong>. ${esc(feeSentence)}${closed ? ` ${esc(closedText(catalog, card) ?? '')}; cardholders keep earning.` : ''}${card.only_at ? ` It works only at ${esc(listed(card.only_at.map((id) => merchantName(id) ?? words(id))))}.` : ''}</p>
      <dl class="facts">${facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      ${cardActions(card)}
      ${cardWorthSection(ctx, card)}
      ${closed ? '' : rankSection(card, all, byPage, transferByPage)}
      <h2>Earning rates</h2>
      ${rulesList(card)}
      ${choicesText(card)}
      ${milestonesText(card)}
      ${rotates ? `<p>Its categories quarter by quarter, with deadlines: <a href="/quarterly/">this quarter's bonus categories</a>.</p>` : ''}
      ${yearEnd.get(card.id)?.credits === false ? (yearEnd.get(card.id)?.html ?? '') : ''}
      ${introRatesText(card)}
      ${creditsText(card)}
      ${perksSection(card)}
      ${protectionsSection(card)}
      ${freeNightsText(card)}
      ${yearlyPointsSection(card)}
      ${foreignFeeSection(card)}
      ${offerText(card)}
      ${recentChangesSection(ctx, releases, card.id)}
      ${comparedWith(card, comparisons)}
      <h2>Sources</h2>
      <ul>${card.source_urls.map((u) => `<li><a href="${esc(u)}" rel="nofollow noopener">${esc(hostname(u) + new URL(u).pathname)}</a></li>`).join('')}</ul>
      <p class="muted">Rankings compare ${card.business ? 'business' : 'personal'} cards, each set up at its best for the purchase, with points at earnrate's default value.</p>`
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'CreditCard',
    name: card.name,
    url: canonical,
    provider: { '@type': 'BankOrCreditUnion', name: issuer },
    feesAndCommissionsSpecification: feeLabel(card.id),
    description: `${capitalize(headline)}.`,
    dateModified: cardDate(card),
  }
  images.push({
    file: `og/cards/${card.id}.jpg`,
    color: cardColor(catalog, card.id),
    kicker: `${issuer} · ${feeLabel(card.id).split(';')[0] ?? ''}`,
    name: card.short_name ?? name,
    line: capitalize(firstClause),
  })
  return layout({
    title,
    description,
    path: `/cards/${card.id}`,
    styles: PILLS_CSS,
    body,
    jsonLd,
    crumbs: [
      { name: 'Cards', path: '/cards/' },
      { name: card.short_name ?? name, path: `/cards/${card.id}` },
    ],
    image: `/og/cards/${card.id}.jpg`,
  })
}

function renderCardIndex(): string {
  const byIssuer = new Map<string, Card[]>()
  for (const card of catalog.cards)
    byIssuer.set(card.issuer, [...(byIssuer.get(card.issuer) ?? []), card])
  const sections = [...byIssuer]
    .sort((a, b) => issuerName(a[0]).localeCompare(issuerName(b[0])))
    .map(
      ([issuer, list]) =>
        `<section data-section><h2>${esc(issuerName(issuer))}</h2><ul class="card-grid">${list
          .map(
            (c) =>
              `<li data-q="${cardSearchText(catalog, c, shortName)}"${cardIssuerAttr(catalog, c, shortName)}${c.foreign_transaction_fee === 0 ? ' data-no-fx' : ''}><a href="/cards/${c.id}">${art(c.id, 44)}<span>${esc(cardIndexName(c, shortName))}</span></a></li>`,
          )
          .join('')}</ul></section>`,
    )
    .join('')
  return layout({
    title: fitTitle(['Credit card rewards rates, from bank terms']),
    description: `Earning rates, caps and annual fees for ${String(catalog.cards.length)} U.S. credit cards, each quoted from the bank's own terms. No affiliate links.`,
    path: '/cards/',
    crumbs: [{ name: 'Cards', path: '/cards/' }],
    body: `
      <h1>${esc(CARDS_INDEX.title)}</h1>
      <p class="updated">Updated ${esc(dayWords(dataDate))}</p>
      <p>${esc(cardsIndexLead(catalog.cards.length))}, and where each card beats the others.</p>
      <p><a href="${ABROAD_PATH}">${esc(ABROAD_NAME)}</a>, ranked by what they earn outside the U.S.</p>
      <p>Cards with ${protectionLink('cell_phone')} or ${protectionLink('car_rental')}</p>
      ${filterBox(CARDS_INDEX.filterLabel, CARDS_INDEX.placeholder, NO_FOREIGN_FEE)}
      <p id="no-match" hidden>${esc(CARDS_INDEX.none)}</p>
      <div data-filtered>${sections}</div>
      <p class="muted">${esc(CARDS_INDEX.art)}</p>
      ${filterScript()}`,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      url: `${SITE}/cards/`,
    },
  })
}

// /rate's report lives in the link's fragment, which previews never see, so
// it has one image for every link.
const images: OgImage[] = [
  {
    file: 'og/rate.jpg',
    color: '#9a5020',
    kicker: 'Your earnrate score',
    name: 'What your cards earn in a year',
    line: 'Next to one flat-rate card and the best two cards for the same spending',
  },
]
const quarterly = new Set(quarterlyCardIds(catalog))
const yearEnd = yearEndLinks(ctx)
const sideOf = (c: Comparison, side: 'a' | 'b') => ({
  card: c[side],
  sim: c.year[side],
  value: c.value[side],
  cell: (row: CompareRow) => row[side],
})

// "after its $325 annual fee", "with no annual fee", plus any membership the
// simulation counted.
function costText(sim: Simulation): string {
  const fee =
    sim.annualFees === 0
      ? 'with no annual fee'
      : `after its ${wholeDollars(sim.annualFees)} annual fee`
  const m = listed(
    sim.memberships
      .filter((x) => x.annualFee > 0)
      .map((x) => `the ${wholeDollars(x.annualFee)} ${x.name} it needs`),
  )
  return m === ''
    ? fee
    : sim.annualFees === 0
      ? `after ${m}`
      : `${fee} and ${m}`
}

function valueText(c: Comparison): string {
  const programs = [
    ...new Map(
      (['a', 'b'] as const)
        .map((s) => c.value[s])
        .filter((v) => v.currency !== 'cash')
        .map((v) => [v.currency, v]),
    ).values(),
  ]
  if (programs.length === 0)
    return earnsNothing(c.a) || earnsNothing(c.b) ? '' : 'Both earn cash back.'
  const kinds = programs.map((v) => currencyKind(catalog, v.currency))
  const moving = programs.filter((_, i) => kinds[i] === 'travel')
  const cash = kinds.some((k) => k === 'brand' || k === 'store')
    ? ''
    : ", what they're worth as cash or travel credit"
  const more =
    moving.length === 0
      ? ''
      : `; transferring ${moving.length === programs.length ? 'them' : listed(moving.map((v) => currencyName(catalog, v.currency)))} to airlines or hotels can be worth more`
  return `Points are counted at ${listed(programs.map((v) => `${num(v.centsPerUnit)}¢ each for ${currencyName(catalog, v.currency)}`))}${cash}${more}.`
}

// The verdict in one sentence, then each card's year as a tile; for Amex
// and Chase points, a switch (radio buttons and CSS, as on card pages) to
// the tiles at transfer value when that changes the winner or moves the gap
// a lot.
const MOVES_A_LOT = 50 // dollars a year
function compareAnswer(c: Comparison): string {
  const [x, y] = (['a', 'b'] as const).map((s) => sideOf(c, s)) as [
    ReturnType<typeof sideOf>,
    ReturnType<typeof sideOf>,
  ]
  const gap = Math.round(x.sim.net) - Math.round(y.sim.net)
  const n = (s: typeof x) => esc(shortName(s.card.id))
  // The verdict from the same figures as the tiles under it.
  const verdict = (at: string) =>
    gap === 0
      ? `the ${n(x)} and the ${n(y)} come out even${at}`
      : `the <strong>${n(gap > 0 ? x : y)}</strong> nets ${wholeDollars(Math.abs(gap))} a year more${at}`
  const lead = `At typical U.S. spending, ${verdict('')}.`
  const tiles = (nets: [number, number]) => {
    const g = Math.round(nets[0]) - Math.round(nets[1])
    const costs = nets.some((v) => Math.round(v) < 0)
    return `<div class="vs-tiles"${costs ? ' data-costs' : ''}>${[x, y]
      .map((s, i) => {
        const ahead = g !== 0 && (i === 0 ? g > 0 : g < 0)
        return `<div${ahead ? ' class="ahead"' : ''}><span class="tile-name">${n(s)}</span><span class="tile-num">${yearFigureHtml(nets[i] ?? 0)}<small> a year</small></span><span class="muted">${esc(capitalize(costText(s.sim)))}</span></div>`
      })
      .join('')}</div>`
  }
  const atDefault = tiles([x.sim.net, y.sim.net])
  const t = c.transfer
  const points = pointsWords(c)
  const moved =
    t === null ? 0 : Math.abs(Math.round(t.a.net) - Math.round(t.b.net) - gap)
  const flips =
    t !== null &&
    Math.sign(Math.round(t.a.net) - Math.round(t.b.net)) !== Math.sign(gap)
  if (t === null || (!flips && moved < MOVES_A_LOT))
    return `<p class="answer">${lead}</p>${atDefault}${points === '' ? '' : `<p class="muted">${esc(points)}</p>`}`
  const option = (value: string, label: string, checked: boolean) =>
    `<label><input type="radio" name="rank-value" value="${value}"${checked ? ' checked' : ''} />${esc(label)}</label>`
  const defaults = [
    ...new Set(
      (['a', 'b'] as const)
        .map((s) => c.value[s])
        .filter((v) => v.currency !== 'cash')
        .map((v) => v.centsPerUnit),
    ),
  ]
  const defaultLabel =
    defaults.length === 1
      ? `Points at ${num(defaults[0] ?? 1)}¢`
      : "Points at earnrate's defaults"
  // One headline with both point values; the switch moves only the tiles.
  const at =
    defaults.length === 1
      ? ` with points at ${num(defaults[0] ?? 1)}¢`
      : " at earnrate's point values"
  const tg = Math.round(t.a.net) - Math.round(t.b.net)
  const transferWin = tg >= 0 ? x : y
  const transferClause =
    tg === 0
      ? 'they come out even'
      : flips || gap === 0
        ? `the <strong>${n(transferWin)}</strong> nets ${wholeDollars(Math.abs(tg))} more`
        : `${wholeDollars(Math.abs(tg))} more`
  const headline = `At typical U.S. spending, ${verdict(at)}; if you transfer (${num(t.cents)}¢), ${transferClause}.`
  return `<p class="answer">${headline}</p><div class="ranks"><div class="seg" role="radiogroup" aria-label="Count points at">${option('default', defaultLabel, true)}${option('transfer', `If you transfer (${num(t.cents)}¢)`, false)}</div><div class="rank-view" data-view="default">${atDefault}</div><div class="rank-view" data-view="transfer">${tiles([t.a.net, t.b.net])}<p class="muted">${esc(transferWords(c))}</p></div></div>`
}

// "Points at 1¢ each, earnrate's default." Empty when both earn cash back.
function pointsWords(c: Comparison): string {
  const programs = [
    ...new Map(
      (['a', 'b'] as const)
        .map((s) => c.value[s])
        .filter((v) => v.currency !== 'cash')
        .map((v) => [v.currency, v]),
    ).values(),
  ]
  if (programs.length === 0) return ''
  const cents = [...new Set(programs.map((v) => v.centsPerUnit))]
  return cents.length === 1
    ? `Points at ${num(cents[0] ?? 1)}¢ each, earnrate's default.`
    : `Points at earnrate's defaults: ${listed(programs.map((v) => `${currencyName(catalog, v.currency)} ${num(v.centsPerUnit)}¢`))}.`
}

// "Amex Membership Rewards and Chase Ultimate Rewards at 1.7¢ each, what
// transferring them to airlines and hotels can be worth."
function transferWords(c: Comparison): string {
  const t = c.transfer
  if (!t) return ''
  const programs = [
    ...new Set(
      [c.a, c.b]
        .filter((k) => TRANSFER_VALUES[k.currency] !== undefined)
        .map((k) => currencyName(catalog, k.currency)),
    ),
  ]
  const others = [
    ...new Set(
      (['a', 'b'] as const)
        .map((s) => c.value[s])
        .filter(
          (v) =>
            v.currency !== 'cash' && TRANSFER_VALUES[v.currency] === undefined,
        )
        .map(
          (v) =>
            `${currencyName(catalog, v.currency)} stay at ${num(v.centsPerUnit)}¢`,
        ),
    ),
  ]
  return `${listed(programs)} at ${num(t.cents)}¢ each, what transferring them to airlines and hotels can be worth${others.length > 0 ? ` (${listed(others)})` : ''}.`
}

// The verdict with both figures and fees, for the fine print.
function compareVerdict(c: Comparison): string {
  const [x, y] = (['a', 'b'] as const).map((s) => sideOf(c, s)) as [
    ReturnType<typeof sideOf>,
    ReturnType<typeof sideOf>,
  ]
  const gap = Math.round(x.sim.net) - Math.round(y.sim.net)
  const [win, lose] = gap >= 0 ? [x, y] : [y, x]
  const n = (s: typeof x) => esc(shortName(s.card.id))
  const costs = (s: typeof x) => Math.round(s.sim.net) < 0
  const amount = (s: typeof x) => wholeDollars(Math.abs(s.sim.net))
  const year = wholeDollars(Math.abs(gap))
  if (gap === 0)
    return costs(x)
      ? `At typical U.S. spending, the ${n(x)} and the ${n(y)} come out even: each costs about ${amount(x)} a year after fees.`
      : `At typical U.S. spending, the ${n(x)} and the ${n(y)} come out even: about ${amount(x)} a year each after fees.`
  if (costs(win))
    return `At typical U.S. spending, both cost more than they earn. The ${n(win)} costs less: about ${amount(win)} a year ${esc(costText(win.sim))}, against ${amount(lose)} for the ${n(lose)} ${esc(costText(lose.sim))}. That's ${year} a year less.`
  return costs(lose)
    ? `At typical U.S. spending, the ${n(win)} earns more: about ${amount(win)} a year ${esc(costText(win.sim))}, while the ${n(lose)} costs about ${amount(lose)} a year ${esc(costText(lose.sim))}. That's ${year} a year apart.`
    : `At typical U.S. spending, the ${n(win)} earns more: about ${amount(win)} a year ${esc(costText(win.sim))}, against ${amount(lose)} for the ${n(lose)} ${esc(costText(lose.sim))}. That's ${year} a year more.`
}

// "groceries", "streaming (Netflix)", "Amazon": a typical line mid-sentence,
// lower-cased unless it's a store's own name.
function lineWords(what: string): string {
  const line = spendLineFor(catalog, what, 1)
  return line.merchant === null || line.label !== undefined
    ? midSentence(what)
    : what
}

// How the verdict is figured, below the rates: the spending, point values
// and what credits would add.
function compareBasis(c: Comparison): string {
  const [x, y] = (['a', 'b'] as const).map((s) => sideOf(c, s)) as [
    ReturnType<typeof sideOf>,
    ReturnType<typeof sideOf>,
  ]
  const spend = TYPICAL_MONTHLY_SPEND.map(
    (t) => `${lineWords(t.what)} ${wholeDollars(t.monthly)}`,
  ).join(', ')
  const credits = [x, y].flatMap((s) =>
    s.sim.credits
      .filter((k) => !k.held)
      .map((k) =>
        ifCreditsUsedText(
          k,
          s.sim.netIfCreditsUsed,
          'nets',
          `the ${possessive(shortName(s.card.id))}`,
        ),
      ),
  )
  const unheld = [x, y].flatMap((s) => s.sim.credits.filter((k) => !k.held))
  const onlyIf = creditsOnlyIf({
    yearly: 0,
    names: unheld.flatMap((k) => k.names),
    nightIds: unheld.flatMap((k) => k.nightIds),
  })
  const creditsText =
    credits.length === 0 ? '' : ` ${esc([...credits, onlyIf].join(' '))}`
  const yearly = [x, y].flatMap((s) => {
    const counted = yearlyPointsCounted(catalog, s.card)
    return counted === null
      ? []
      : [` The ${possessive(shortName(s.card.id))} figure counts ${counted}.`]
  })
  const sites = linesCountSitesText(
    typicalSpendLines(catalog)
      .filter((l) => countsTravelSites(catalog, l))
      .map((l) => l.label),
  )
  return `<details class="fine section-fine"><summary>How this is worked out</summary><p>${compareVerdict(c)}${transferText(
    catalog,
    c,
    {
      esc,
      name: (id) => esc(shortName(id)),
      strong: (t) => `<strong>${t}</strong>`,
    },
  )}</p><p>Typical spending here is ${wholeDollars(c.year.spend)} a year (a month: ${esc(spend)}), each card used on its own for everything, with its best bonus picks.${esc(yearly.join(''))}${sites.map((t) => ` ${esc(t)}`).join('')} ${esc(valueText(c))}${creditsText}</p></details>`
}

const unverifiedEntry = (e: ExploreEntry | null) =>
  e !== null && isUnverified(e)

// A cell's rate and what it needs, with its spending cap one tap away.
function rateCell(cell: CompareCell, win: boolean): string {
  const e = cell.entry
  if (!e)
    return `<td class="muted">${cell.excluded ? 'Not accepted' : 'Not usable'}</td>`
  const lines = [
    // A reminder already says what the rate is for.
    ...(e.reminder
      ? [e.reminder.replace(/\.$/, '')]
      : cell.where
        ? [capitalize(cell.where)]
        : []),
    ...requirementLines(
      e.cardId,
      { ...e.requirements, cap: null },
      untilShort(e),
    ),
  ]
  const cap = e.requirements.cap
    ? requirementLines(
        e.cardId,
        {
          ...e.requirements,
          pick: null,
          activation: null,
          membership: null,
        },
        null,
      )
    : []
  if (unverifiedEntry(e)) lines.push('Not yet confirmed')
  return `<td${win ? ' class="win"' : ''}><span class="rate">${pct(e.effectiveReturnPct)}</span>${win ? '<span class="visually-hidden"> (earns more)</span>' : ''}${lines.length > 0 ? `<span class="cell-note">${lines.map(esc).join('. ')}</span>` : ''}${cap.length > 0 ? `<details class="fine cell-fine"><summary>Cap</summary><span class="cell-note">${cap.map(esc).join('. ')}</span></details>` : ''}</td>`
}

// The everyday purchases every comparison has, then the rest folded.
function compareTable(c: Comparison): string {
  const head = (card: Card) =>
    `<th scope="col"><a href="/cards/${card.id}">${esc(shortName(card.id))}</a></th>`
  const row = (r: CompareRow) =>
    `<tr><th scope="row">${esc(r.label)}</th>${rateCell(r.a, r.winner === 'a')}${rateCell(r.b, r.winner === 'b')}</tr>`
  const last = c.rows.at(-1)
  const everyday = c.rows.filter((r) => r.weight === 2 || r === last)
  const more = c.rows.filter((r) => !everyday.includes(r))
  const table = (rows: CompareRow[]) =>
    `<div class="table-box"><table class="compare"><thead><tr><th scope="col">Purchase</th>${head(c.a)}${head(c.b)}</tr></thead><tbody>${rows.map(row).join('')}</tbody></table></div>`
  const reasons = [
    ...new Set(
      c.rows.flatMap((r) =>
        [r.a.excluded, r.b.excluded].filter((x) => x !== null),
      ),
    ),
  ]
  // Said once under the table, not in every cell the membership raises.
  const members = (['a', 'b'] as const).flatMap((side) => {
    const best = c.rows
      .flatMap((r) => r[side].entry?.withMembership.slice(0, 1) ?? [])
      .sort((x, y) => y.effectiveReturnPct - x.effectiveReturnPct)[0]
    return best
      ? [
          `With ${membershipName(best.membership)}, the ${shortName(c[side].id)} earns more, up to ${pct(best.effectiveReturnPct)}.`,
        ]
      : []
  })
  const likes = c.rows.flatMap((r) =>
    r.like === undefined
      ? []
      : [
          `Rates ${r.where} are for one like ${r.like}. Banks differ on which ones count.`,
        ],
  )
  return `${table(everyday)}${
    more.length > 0
      ? `<details class="more-groups more-rows"><summary>${String(more.length)} more ${more.length === 1 ? 'purchase' : 'purchases'}</summary>${table(more)}</details>`
      : ''
  }
      <p class="muted">What each purchase earns back, with each card set up at its best for it (the right bonus pick, any activation done, no cap used up yet). The higher rate is highlighted.${[...reasons, ...likes, ...members].map((t) => ` ${esc(t)}`).join('')}</p>`
}

// What each card does better, as chips under its name: its leading bonus
// rates, a flat rate that beats the other's, no annual fee, no foreign
// transaction fee. The table below has the other card's rates.
function suits(c: Comparison): string {
  const chips: Record<'a' | 'b', string[]> = { a: [], b: [] }
  const rate = (r: number, where: string) =>
    `<b>${esc(pct(r))}</b> ${esc(where)}`
  for (const side of ['a', 'b'] as const) {
    const me = c[side]
    // Only where its rate is a bonus: winning at 1% because the other card
    // isn't taken suits no one.
    const bonus = (r: CompareRow) => {
      const e = r[side].entry
      return (
        e !== null &&
        e.effectiveReturnPct > me.base_rate * e.centsPerUnit + EPSILON
      )
    }
    const wins = c.rows
      .filter((r) => r.winner === side && bonus(r))
      .map((r) => {
        const mine = r[side].entry?.effectiveReturnPct ?? 0
        const theirs = (side === 'a' ? r.b : r.a).entry?.effectiveReturnPct
        return { r, mine, margin: mine - (theirs ?? 0) }
      })
      .sort((x, y) => y.r.weight - x.r.weight || y.margin - x.margin)
      .slice(0, 3)
    chips[side].push(
      ...wins.map((w) =>
        rate(
          w.mine,
          `${w.r[side].where ?? w.r.where}${viaSite(w.r[side].entry ?? undefined)}`,
        ),
      ),
    )
  }
  // A flat rate that beats the other card's everyday rate suits someone who
  // doesn't want to track categories, though it's no bonus.
  const rest = c.rows.at(-1)
  for (const side of ['a', 'b'] as const) {
    const mine = rest?.[side].entry
    const theirs = rest?.[side === 'a' ? 'b' : 'a'].entry
    if (rest?.winner === side && mine && theirs)
      chips[side].push(rate(mine.effectiveReturnPct, rest.where))
  }
  const [a, b] = [c.a, c.b]
  const free = [a, b].find((k) => k.annual_fee === 0)
  const paid = free === a ? b : a
  if (free && paid.annual_fee !== undefined && paid.annual_fee > 0)
    chips[free === a ? 'a' : 'b'].push('No annual fee')
  const fx = (k: Card) => k.foreign_transaction_fee
  if (fx(a) !== null && fx(b) !== null && fx(a) !== fx(b)) {
    const low = (fx(a) ?? 0) < (fx(b) ?? 0) ? 'a' : 'b'
    chips[low].push(
      fx(c[low]) === 0
        ? 'No foreign transaction fee'
        : `${esc(pct(fx(c[low]) ?? 0))} foreign transaction fee`,
    )
  }
  const rows = (['a', 'b'] as const)
    .filter((side) => chips[side].length > 0)
    .map(
      (side) =>
        `<div class="definition"><p><strong>${esc(shortName(c[side].id))}</strong></p><ul class="rate-chips">${chips[side].map((h) => `<li>${h}</li>`).join('')}</ul></div>`,
    )
  return rows.length === 0
    ? ''
    : `<h2>Who each card suits</h2><div class="issuer-lists suits">${rows.join('')}</div>`
}

function feesTable(c: Comparison): string {
  const row = (label: string, f: (k: Card) => string) =>
    `<tr><th scope="row">${label}</th><td>${esc(f(c.a))}</td><td>${esc(f(c.b))}</td></tr>`
  const head = (k: Card) => `<th scope="col">${esc(shortName(k.id))}</th>`
  return `<h2>Fees</h2><div class="table-box"><table class="compare"><thead><tr><th scope="col"></th>${head(c.a)}${head(c.b)}</tr></thead><tbody>${row(
    'Annual fee',
    (k) => feeLabel(k.id).split('; needs ')[0] ?? '',
  )}${row('Foreign transaction fee', (k) => {
    const f = k.foreign_transaction_fee
    return f === null ? 'Not on file' : f === 0 ? 'None' : pct(f)
  })}${row('Membership needed', (k) =>
    k.requires_membership === undefined
      ? 'None'
      : capitalize(membershipText(catalog, k.requires_membership)),
  )}</tbody></table></div>`
}

const compareReviewed = (c: Comparison) => ctx.lastReviewed([c.a.id, c.b.id])

// "Updated Nov 20, 2026" with no checks; else "Checked Dec 4, 2026 · Last
// changed Nov 20, 2026", Checked the earlier of the two cards' dates, so it
// holds for both.
function compareDates(c: Comparison): string {
  const changed = compareDate(c.pair)
  const a = ctx.cardChecked(c.a)
  const b = ctx.cardChecked(c.b)
  if (a.by === 'review' && b.by === 'review')
    return `Updated ${dayWords(changed)}`
  return `Checked ${dayWords(a.day < b.day ? a.day : b.day)} · Last changed ${dayWords(changed)}`
}

function compareOffers(c: Comparison): string {
  const items = [c.a, c.b].map((card) => {
    const o = card.welcome_offer
    const name = `<strong>${esc(shortName(card.id))}:</strong>`
    if (!o || !inEffect(o, today))
      return `<li>${name} no public welcome offer on its bank's page.</li>`
    return `<li>${name} ${esc(offerTerms(withOfferDays(catalog, card.id, o), currencyName(catalog, card.currency)))}${o.valid_to ? `, through ${esc(shortDate(o.valid_to))}` : ''}, ${esc(ctx.offerSeen(card))}.</li>`
  })
  return `<h2>Public welcome offers</h2><ul>${items.join('')}</ul><p class="muted">${esc(OFFERS_MAY_DIFFER)}</p>`
}

function compareQuotes(c: Comparison): string {
  const block = (side: 'a' | 'b') => {
    const card = c[side]
    const ruleIds = [
      ...new Set(
        c.rows
          .map((r) => r[side].entry?.matchedRule)
          .filter((id): id is string => typeof id === 'string'),
      ),
      'base_rate',
      'foreign_transaction_fee',
    ]
    const quotes = [
      ...new Map(
        ruleIds
          .map((id) => card.evidence.find((e) => e.rule === id))
          .filter((e) => e !== undefined)
          .map((e) => [`${e.quote}|${e.url}`, e]),
      ).values(),
    ]
    return `<h3><a href="/cards/${card.id}">${esc(card.name)}</a></h3><p class="muted">${esc(ctx.checkedLine(card))}.</p><ul class="quotes">${quotes
      .map(
        (e) =>
          `<li>“${esc(e.quote)}” <a href="${esc(e.url)}" rel="nofollow noopener">${esc(hostname(e.url))}</a></li>`,
      )
      .join('')}</ul>`
  }
  return `<details class="fine section-fine"><summary>From the banks' terms</summary><div class="issuer-quotes">${block('a')}${block('b')}</div></details>`
}

function renderCompare(c: Comparison): string {
  const [na, nb] = [shortName(c.a.id), shortName(c.b.id)]
  const title = fitTitle([
    `${na} vs ${nb}: rewards, fees and which earns more (${thisQuarter})`,
    `${na} vs ${nb}: rewards, fees and which earns more`,
    `${na} vs ${nb}: which earns more`,
    `${na} vs ${nb}`,
    `${c.a.short_name ?? na} vs ${c.b.short_name ?? nb}`,
  ])
  const gap = Math.round(c.year.a.net) - Math.round(c.year.b.net)
  const [sa, sb] = [c.a.short_name ?? na, c.b.short_name ?? nb]
  // "A vs B" in the names people search for; the winner again by its short
  // name. A dollar figure always comes with the spending it assumes: past
  // 155 characters "after fees" goes first, then the figure.
  const winner = gap > 0 ? sa : sb
  const gapDollars = wholeDollars(Math.abs(gap))
  const verdicts =
    gap === 0
      ? [
          Math.round(c.year.a.net) < 0
            ? `they come out even at typical U.S. spending, each costing about ${wholeDollars(-c.year.a.net)} a year after fees.`
            : `they come out even at typical U.S. spending, about ${wholeDollars(c.year.a.net)} a year each after fees.`,
          Math.round(c.year.a.net) < 0
            ? `they come out even at typical U.S. spending.`
            : `they come out even at typical U.S. spending, about ${wholeDollars(c.year.a.net)} a year each.`,
          'they come out even at typical U.S. spending.',
        ]
      : [
          `the ${winner} earns ${gapDollars} a year more at typical U.S. spending, after fees.`,
          `the ${winner} earns ${gapDollars} a year more at typical U.S. spending.`,
          `the ${winner} earns more at typical U.S. spending.`,
        ]
  const description = fitSentences(
    [
      ...verdicts.map((v) => `${na} vs ${nb}: ${v}`),
      ...(sa === na && sb === nb
        ? []
        : [`${sa} vs ${sb}: ${verdicts.at(-1) ?? ''}`]),
    ],
    [
      [
        "Rates by purchase, fees and welcome offers come from the banks' terms.",
        "Every rate is quoted from the banks' terms.",
      ],
    ],
  )
  const canonical = `${SITE}/compare/${c.pair.slug}`
  const body = `
      <div class="vs-head">${art(c.a.id, 96)}<span class="vs">vs</span>${art(c.b.id, 96)}</div>
      <h1>${esc(na)} vs ${esc(nb)}</h1>
      <p class="updated">${esc(compareDates(c))} · ${esc(c.a.issuer === c.b.issuer ? issuerName(c.a.issuer) : `${issuerName(c.a.issuer)} and ${issuerName(c.b.issuer)}`)} · ${c.a.business ? 'Business cards' : 'Personal cards'}</p>
      ${compareAnswer(c)}
      ${pageActions([
        {
          when: ['none'],
          html: button(
            `/#spending&card=${c.a.id}&card=${c.b.id}`,
            'See where they rank on your spending',
          ),
        },
        {
          when: ['other', 'holds'],
          html: `${button(`/#spending&card=${c.a.id}&card=${c.b.id}`, 'See where they rank on your spending')} ${textLink(`/#wallet&whatif=${c.a.id}&whatif=${c.b.id}`, 'See what each adds to your cards')}`,
        },
      ])}
      ${suits(c)}
      <h2>Rates by purchase</h2>
      ${compareTable(c)}
      ${feesTable(c)}
      ${compareOffers(c)}
      ${compareBasis(c)}
      ${compareQuotes(c)}
      <h2>Each card in full</h2>
      ${chipLinks([`<a href="/cards/${c.a.id}">${esc(c.a.name)}</a>`, `<a href="/cards/${c.b.id}">${esc(c.b.name)}</a>`, '<a href="/compare/">Every comparison</a>'])}
      <p class="muted">Typical spending, point values and fees come from earnrate's data.</p>`
  const cardLd = (k: Card) => ({
    '@type': 'CreditCard',
    name: k.name,
    url: `${SITE}/cards/${k.id}`,
    provider: { '@type': 'BankOrCreditUnion', name: issuerName(k.issuer) },
    feesAndCommissionsSpecification: feeLabel(k.id),
  })
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: title,
    description,
    url: canonical,
    dateModified: compareDate(c.pair),
    ...(compareReviewed(c) === null
      ? {}
      : { lastReviewed: compareReviewed(c) }),
    about: [cardLd(c.a), cardLd(c.b)],
  }
  return layout({
    title,
    description,
    path: `/compare/${c.pair.slug}`,
    body,
    jsonLd,
    crumbs: [
      { name: 'Comparisons', path: '/compare/' },
      { name: `${na} vs ${nb}`, path: `/compare/${c.pair.slug}` },
    ],
  })
}

function comparedWith(card: Card, pairs: ComparePair[]): string {
  const mine = pairs.filter((p) => p.a === card.id || p.b === card.id)
  if (mine.length === 0) return ''
  return `<h2>Compared with</h2>${chipLinks(
    mine.map((p) => {
      const other = p.a === card.id ? p.b : p.a
      return `<a href="/compare/${p.slug}">${esc(shortName(other))}</a>`
    }),
  )}`
}

function renderCompareIndex(pairs: ComparePair[]): string {
  const byIssuer = new Map<string, Card[]>()
  for (const card of catalog.cards)
    if (pairs.some((p) => p.a === card.id || p.b === card.id))
      byIssuer.set(card.issuer, [...(byIssuer.get(card.issuer) ?? []), card])
  const sections = [...byIssuer]
    .sort((a, b) => issuerName(a[0]).localeCompare(issuerName(b[0])))
    .map(
      ([issuer, list]) =>
        `<h2>${esc(issuerName(issuer))}</h2><ul class="compare-list">${list
          .map((card) => {
            const links = pairs
              .filter((p) => p.a === card.id || p.b === card.id)
              .map(
                (p) =>
                  `<a href="/compare/${p.slug}">vs ${esc(shortName(p.a === card.id ? p.b : p.a))}</a>`,
              )
            return `<li>${art(card.id, 36)}<div><strong>${esc(shortName(card.id))}</strong>${chipLinks(links)}</div></li>`
          })
          .join('')}</ul>`,
    )
    .join('')
  return layout({
    title: fitTitle(['Credit card comparisons, from bank terms']),
    description: fitDescription([
      `${String(pairs.length)} side-by-side credit card comparisons: rates by purchase, fees, welcome offers and which earns more at typical spending, from the banks' terms. No affiliate links.`,
      `${String(pairs.length)} side-by-side credit card comparisons: rates, fees, welcome offers and which earns more, from the banks' terms.`,
    ]),
    path: '/compare/',
    crumbs: [{ name: 'Comparisons', path: '/compare/' }],
    body: `
      <h1>Credit cards compared</h1>
      <p class="updated">Updated ${esc(dayWords(dataDate))}</p>
      <p>${String(pairs.length)} side-by-side comparisons from the banks' own terms. A comparison pairs two of one bank's cards that earn the same rewards, or two cards from different banks that people often weigh against each other. Business cards are compared only with business cards.</p>
      ${sections}`,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      url: `${SITE}/compare/`,
    },
  })
}

// lastmod is when a page's facts last changed, not when it was built: a
// card page follows its card file, a store or category page the entries it
// shows (pageDate below), the lists of every page all of data/, and the
// static pages their own source. A dated rule, credit or offer that
// started or ended changes the pages on that day though no file did. Pages
// show it as their "Updated" date too.
const abroadSource = 'scripts/pages/abroad.ts'
const changed = changeDates(ROOT, ['data', 'site', abroadSource], today)
function datedChange(card: Card): string {
  const dates = [
    ...card.rules,
    ...card.credits,
    ...(card.welcome_offer ? [card.welcome_offer] : []),
  ].flatMap((t) => [
    ...('valid_from' in t && t.valid_from ? [t.valid_from] : []),
    ...(t.valid_to ? [addDays(t.valid_to, 1)] : []),
  ])
  for (const t of catalog.perks?.account_terms?.cards ?? [])
    if (t.card === card.id) dates.push(t.from)
  return latest(dates.filter((d) => d <= today))
}
const changedOn = (file: string) => {
  const id = /^data\/cards\/(.+)\.yaml$/.exec(file)?.[1]
  const card = id === undefined ? undefined : cards.get(id)
  return latest([changed(file), card ? datedChange(card) : ''])
}
const dataFiles = (await readdir(DATA_DIR, { recursive: true }))
  .filter((f) => /\.ya?ml$/.test(f))
  .map((f) => path.join('data', f))
const dataDate = latest(dataFiles.map(changedOn))
const filesDate = (files: string[]) => latest(files.map(changedOn))
const merchantsDate = filesDate(
  dataFiles.filter((f) => f.startsWith('data/merchants/')),
)
// The annual-fee section weighs a card against the baseline cards, with
// its perks and brand from perks.yaml.
const feeCheckFiles = [
  'data/perks.yaml',
  ...(catalog.perks?.fee_baseline?.cards ?? []).map(
    (id) => `data/cards/${id}.yaml`,
  ),
]
// What a travel site books decides where a card's rule there counts.
const sitesDate = changed('data/travel-sites.yaml')
const namesSite = (c: Card) =>
  c.rules.some((r) => r.match.merchants?.some(isPortal))
const cardDate = (c: Card) =>
  latest([
    changedOn(`data/cards/${c.id}.yaml`),
    changed('data/currencies.yaml'),
    ...(namesSite(c) ? [sitesDate] : []),
    ...(hasFeeCheck(catalog, c) ? feeCheckFiles.map(changedOn) : []),
  ])
const compareDate = (p: ComparePair) =>
  latest([
    changedOn(`data/cards/${p.a}.yaml`),
    changedOn(`data/cards/${p.b}.yaml`),
    changed('data/currencies.yaml'),
    ...([p.a, p.b].some((id) => {
      const c = cards.get(id)
      return c !== undefined && namesSite(c)
    })
      ? [sitesDate]
      : []),
  ])

const comparisons = comparePairs(catalog)
const all = pages(catalog)
const categorySlug = (id: string): string | null => {
  const page = catalog.categories.find((c) => c.id === id)?.page ?? id
  return (
    all.find((p) => p.merchant === null && p.categoryId === page)?.slug ?? null
  )
}
const bestHref = (merchantId: string) => {
  const page = all.find((p) => p.merchant?.id === merchantId)
  return page ? pageHref(page) : null
}
const categoryHref = (id: string) => {
  const slug = categorySlug(id)
  return slug === null ? null : `/best/${slug}`
}
const results = new Map(
  all.map((p) => [p.slug, exploreCards(catalog, p.query, options)]),
)
const businessResults = new Map(
  all.map((p) => [
    p.slug,
    exploreCards(catalog, p.query, {
      ...options,
      filters: { ...ALL_PERSONAL_CARDS, business: true },
    }),
  ]),
)
// A kind of travel whose top card needs its travel site, ranked booked
// direct too.
const directResults = new Map(
  all.flatMap((p) => {
    const r = results.get(p.slug)
    return r && ranked(r)[0]?.through
      ? [
          [
            p.slug,
            exploreCards(catalog, p.query, { ...options, travelSites: false }),
          ] as const,
        ]
      : []
  }),
)
const categoryPageOf = (p: Page) => {
  const slug = categorySlug(p.categoryId)
  return all.find((c) => c.merchant === null && c.slug === slug)
}

// The best business card where it earns more than every personal card, for
// the one line a page gives it under its personal ranking.
function businessLead(p: Page): ExploreEntry | null {
  const r = results.get(p.slug)
  const b = businessResults.get(p.slug)
  if (!r || !b || r.categoryNote !== null) return null
  const [top] = ranked(r)
  const [lead] = ranked(b)
  return lead &&
    (!top || lead.effectiveReturnPct > top.effectiveReturnPct + EPSILON)
    ? lead
    : null
}

const storeIndex = storeIndexing(
  catalog,
  all.flatMap((p) => {
    const store = results.get(p.slug)
    if (p.merchant === null || !store) return []
    const category = categoryPageOf(p)
    return [
      {
        merchant: p.merchant,
        store,
        category: category && results.get(category.slug),
      },
    ]
  }),
  ranked,
)
const everydayPage = all.find(
  (p) => p.merchant === null && p.categoryId === 'other',
)
const categoryIndex = new Map(
  all
    .filter((p) => p.merchant === null)
    .map((p) => {
      const r = results.get(p.slug)
      return [
        p.slug,
        r !== undefined &&
          categoryIndexed(
            r,
            everydayPage && results.get(everydayPage.slug),
            ranked,
            businessLead(p) !== null || answersApart(p),
          ),
      ]
    }),
)
const isIndexed = (p: Page) =>
  p.merchant === null
    ? (categoryIndex.get(p.slug) ?? false)
    : (storeIndex.get(p.merchant.id)?.indexed ?? false)

// A store or category page follows the entries behind what it shows: the
// cards it ranks or names (their files), its store and category, the stores
// it lists, and the currencies, issuers and memberships its rows name.
const entryDate = (() => {
  const files = [
    'data/merchants/seed.yaml',
    'data/merchants/overrides.yaml',
    'data/categories.yaml',
    'data/currencies.yaml',
    'data/issuers.yaml',
    'data/memberships.yaml',
  ]
  const dated = files.map((f) => entryDates(ROOT, f, today))
  return (id: string) => latest(dated.map((d) => d(id) ?? ''))
})()
function pageDate(p: Page): string {
  const r = results.get(p.slug)
  if (!r) return dataDate
  const lead = businessLead(p)
  const entries = [
    ...ranked(r),
    ...r.ranked.filter(isUnverified),
    ...membersShown(r),
    ...(lead ? [lead] : []),
  ]
  const id = p.merchant?.id
  const naming = (rule: Card['rules'][number]) =>
    id !== undefined &&
    [
      rule.match.merchants,
      rule.exclude?.merchants,
      rule.named?.earning,
      rule.named?.not_earning,
    ].some((list) => list?.includes(id))
  const cardIds = new Set([
    ...entries.map((e) => e.cardId),
    ...r.credits.map((c) => c.cardId),
    ...r.excluded.map((e) => e.cardId),
    ...(p.merchant ? (ownCards(catalog, p.merchant)?.cards ?? []) : []).map(
      (c) => c.id,
    ),
    ...(r.categoryNote === null
      ? []
      : categoryCards(catalog, r.merchant.category)),
    ...catalog.cards.filter((c) => c.rules.some(naming)).map((c) => c.id),
  ])
  const listed =
    p.merchant === null
      ? all.filter(
          (s) => s.merchant !== null && categorySlug(s.categoryId) === p.slug,
        )
      : []
  const ids = [
    ...(p.merchant
      ? [p.merchant.id, ...(p.merchant.brand_of ? [p.merchant.brand_of] : [])]
      : []),
    ...listed.map((s) => s.slug),
    p.categoryId,
    r.merchant.category,
    ...[...cardIds].flatMap((c) => {
      const card = cards.get(c)
      return card ? [card.currency, card.issuer] : []
    }),
    ...entries.flatMap((e) => [
      ...(e.requirements.membership ? [e.requirements.membership] : []),
      ...(e.needsMembership ? [e.needsMembership] : []),
      ...e.withMembership.map((m) => m.membership),
    ]),
  ]
  return latest([
    ...[...cardIds].map((c) => changedOn(`data/cards/${c}.yaml`)),
    ...ids.map(entryDate),
    ...(entries.some((e) => e.through) || (r.notes ?? []).length > 0
      ? [sitesDate]
      : []),
  ])
}
const pageDates = new Map(all.map((p) => [p.slug, pageDate(p)]))
// The same rankings with Amex and Chase points at their transfer value, for
// card pages' "If you transfer" placements.
const transferOptions = { ...options, valuations: TRANSFER_VALUES }
const transferResults = new Map(
  all.map((p) => [p.slug, exploreCards(catalog, p.query, transferOptions)]),
)
const businessTransfer = new Map(
  all.map((p) => [
    p.slug,
    exploreCards(catalog, p.query, {
      ...transferOptions,
      filters: { ...ALL_PERSONAL_CARDS, business: true },
    }),
  ]),
)
await mkdir(path.join(OUT, 'best'), { recursive: true })
await mkdir(path.join(OUT, 'cards'), { recursive: true })
for (const page of all) {
  const r = results.get(page.slug)
  if (!r) continue
  await writeFile(
    path.join(OUT, 'best', `${page.slug}.html`),
    renderPage(page, all, r),
  )
}
await writeFile(path.join(OUT, 'best', 'index.html'), renderIndex(all))
for (const card of catalog.cards) {
  await writeFile(
    path.join(OUT, 'cards', `${card.id}.html`),
    renderCard(
      card,
      all,
      card.business ? businessResults : results,
      card.business ? businessTransfer : transferResults,
    ),
  )
}
await writeFile(path.join(OUT, 'cards', 'index.html'), renderCardIndex())
await mkdir(path.join(OUT, 'compare'), { recursive: true })
const compare = comparer(catalog, today)
for (const pair of comparisons)
  await writeFile(
    path.join(OUT, 'compare', `${pair.slug}.html`),
    renderCompare(compare(pair)),
  )
await writeFile(
  path.join(OUT, 'compare', 'index.html'),
  renderCompareIndex(comparisons),
)
// Either order of the two cards reaches the one page, and a category
// answered by another's page sends its own address there. So does the
// address of a category's own name ("car-rentals"), which its page had
// before its address came from an alias.
const categoryRedirects = catalog.categories.flatMap((cat) => {
  const to = categorySlug(cat.page ?? cat.id)
  if (to === null) return []
  const from = [
    ...(cat.page === undefined ? [] : [categoryAddress(cat)]),
    slugify(cat.name),
  ]
  return from.filter((f) => f !== to).map((f) => [f, to] as const)
})
const taken = new Set(all.map((p) => p.slug))
const redirected = new Set<string>()
await writeFile(
  path.join(OUT, '_redirects'),
  [
    ...categoryRedirects.flatMap(([from, to]) => {
      if (taken.has(from) || redirected.has(from)) return []
      redirected.add(from)
      return [`/best/${from} /best/${to}`]
    }),
    ...comparisonRedirects(catalog, comparisons),
    ...yearEndRedirects(ctx),
  ]
    .map((line) => `${line} 301\n`)
    // My wallet, with the way to use its cards in another app first. 302: it
    // may become a page of its own.
    .concat('/connect /#wallet&connect 302\n')
    .join(''),
)
await writeFile(
  path.join(OUT, '404.html'),
  layout({
    title: 'Page not found | earnrate',
    description: "This page doesn't exist.",
    path: '/',
    crumbs: [],
    noindex: true,
    body: `
      <h1>That page doesn't exist</h1>
      <p>Try the <a href="/#best">card comparison</a>, or the <a href="/best/">best card for every store and category</a>.</p>`,
    jsonLd: { '@context': 'https://schema.org', '@type': 'WebPage' },
  }),
)

// Ranking pages follow the card files whose offers or rankings
// they show, and the store, category, currency, issuer and membership
// entries those name.
const offers = rankedOffers(catalog, today)
const rankingDate = (cardIds: string[], ids: string[]) =>
  latest([
    ...cardIds.map((id) => changedOn(`data/cards/${id}.yaml`)),
    ...[
      ...ids,
      ...cardIds.flatMap((id) => {
        const card = cards.get(id)
        return card
          ? [
              card.currency,
              card.issuer,
              ...(card.requires_membership ? [card.requires_membership] : []),
            ]
          : []
      }),
    ].map(entryDate),
  ])
const indexedCategory = (id: string) => {
  const slug = categorySlug(id)
  return slug !== null && categoryIndex.get(slug) === true
    ? `/best/${slug}`
    : null
}
const generated: GeneratedPage[] = [
  welcomeOffersHub(
    ctx,
    offers,
    [...LIFE_EVENTS.map((e) => ({ path: eventPath(e), name: e.name }))],
    rankingDate(offerCardIds(offers), []),
  ),
  ...LIFE_EVENTS.map((e) =>
    lifeEventPage(
      ctx,
      e,
      offers,
      { category: indexedCategory, store: bestHref },
      e.taxes
        ? (cardIds, ids) =>
            latest([
              rankingDate(cardIds, ids),
              filesDate(['data/tax-payments.yaml']),
            ])
        : rankingDate,
      taxPayments,
    ),
  ),
  ...quarterlyPages(
    ctx,
    { category: categoryHref, merchant: bestHref },
    filesDate,
  ),
  howStoresCodePage(
    ctx,
    bestHref,
    latest([
      merchantsDate,
      filesDate(catalog.cards.map((c) => `data/cards/${c.id}.yaml`)),
    ]),
  ),
  ...categoryPages(ctx, categorySlug, filesDate),
  bonusRulesPage(
    ctx,
    filesDate(
      catalog.cards
        .filter((c) => c.welcome_offer !== undefined)
        .map((c) => `data/cards/${c.id}.yaml`),
    ),
  ),
  changesPage(ctx, releases),
  ...yearEndPages(ctx, filesDate),
  abroadPage(ctx, (entries) =>
    latest([
      changed(abroadSource),
      abroadContentDate(ROOT, today),
      rankingDate(
        catalog.cards.map((c) => c.id),
        entries,
      ),
    ]),
  ),
  ...(['cell_phone', 'car_rental'] as const).map((kind) =>
    protectionPage(ctx, kind, categoryHref, (cardIds, ids) =>
      latest([filesDate(['data/protections.yaml']), rankingDate(cardIds, ids)]),
    ),
  ),
]
for (const page of generated) {
  if (page.image) images.push(page.image)
  await mkdir(path.dirname(path.join(OUT, page.file)), { recursive: true })
  await writeFile(path.join(OUT, page.file), page.html)
}
await writeFile(path.join(OUT, 'changes.xml'), changesFeed(catalog, releases))
const changesDate = generated.find((g) => g.path === '/changes')?.lastmod ?? ''
const urls: [string, string][] = [
  [`${SITE}/`, latest([dataDate, changed('site/index.html')])],
  [`${SITE}/best/`, dataDate],
  ...all
    .filter(isIndexed)
    .map((p): [string, string] => [
      `${SITE}/best/${p.slug}`,
      pageDates.get(p.slug) ?? dataDate,
    ]),
  [`${SITE}/cards/`, dataDate],
  ...catalog.cards.map((c): [string, string] => [
    `${SITE}/cards/${c.id}`,
    cardDate(c),
  ]),
  ...generated
    .filter((g) => !g.noindex && g.canonical === undefined)
    .map((g): [string, string] => [`${SITE}${g.path}`, g.lastmod]),
  [`${SITE}/compare/`, dataDate],
  ...comparisons.map((p): [string, string] => [
    `${SITE}/compare/${p.slug}`,
    compareDate(p),
  ]),
  ...['privacy', 'terms', 'support', 'statement', 'rate', 'bills'].map(
    (page): [string, string] => [
      `${SITE}/${page}`,
      changed(`site/${page}.html`),
    ],
  ),
  // Its freshness line and recent changes follow the change record.
  [`${SITE}/companies`, latest([changed('site/companies.html'), changesDate])],
]
await writeFile(
  path.join(OUT, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(([u, date]) => `  <url><loc>${u}</loc><lastmod>${date}</lastmod></url>`).join('\n')}
</urlset>
`,
)
await writeFile(
  path.join(OUT, 'robots.txt'),
  `User-agent: *
Content-Signal: search=yes, ai-input=yes, ai-train=yes
Allow: /

Sitemap: ${SITE}/sitemap.xml
`,
)
const drawn =
  process.env.EARNRATE_OG === 'off' ? null : await drawImages(ROOT, OUT, images)
console.log(
  `Wrote ${String(all.length)} search pages (${String(all.filter((p) => !isIndexed(p)).length)} noindex), ${String(catalog.cards.length)} card pages, ${String(comparisons.length)} card comparisons, ${String(generated.length)} other pages, sitemap.xml, _redirects and robots.txt.${drawn ? ` ${String(images.length)} preview images (${String(drawn.drawn)} redrawn), ${(drawn.bytes / 1e6).toFixed(1)} MB.` : ''}`,
)
