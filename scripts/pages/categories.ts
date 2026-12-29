// /categories/<category>: what each issuer's bonus in a category covers and
// leaves out, side by side, quoted from the card files' evidence.
import { categoryMatches } from '../../src/engine/evaluate.ts'
import { listedRules } from '../../src/engine/named-companies.ts'
import {
  namedOnly,
  optionName,
  type ListedRule,
} from '../../src/engine/rule-text.ts'
import {
  activationLine,
  bareRate,
  possessive,
  capitalize,
  choicePhrase,
  listed,
  words,
} from '../../src/engine/text.ts'
import { findMerchant } from '../../src/merchants/resolve.ts'
import type { Card, Rule } from '../../src/schema/card.ts'
import type { GeneratedPage, PageContext } from './context.ts'
import { siteNames } from './travel-sites.ts'
import {
  chipLinks,
  esc,
  finePrint,
  fitDescription,
  fitTitle,
  SITE,
} from './site.ts'

// The categories people search definitions for, by the word they use.
const CATEGORY_PAGES: { slug: string; category: string }[] = [
  { slug: 'dining', category: 'dining' },
  { slug: 'groceries', category: 'grocery' },
  { slug: 'gas', category: 'gas' },
  { slug: 'travel', category: 'travel' },
  { slug: 'streaming', category: 'streaming' },
  { slug: 'transit', category: 'transit' },
]

// The definition page for a category or its parent, for links from stores.
export function categoryPageFor(category: string): string | null {
  return (
    CATEGORY_PAGES.find((p) => categoryMatches(p.category, category))?.slug ??
    null
  )
}

const related = (a: string, b: string) =>
  categoryMatches(a, b) || categoryMatches(b, a)

type Definition = {
  card: Card
  rule: Rule
  option: string | null // the pick that covers it, for a choice rule
  tiers: Rule[] // the same rule at a higher rate with a membership
}

// Rules that differ only by a membership tier (BofA's Preferred Rewards)
// read as one: the plain rule, with its best tier.
function foldTiers(defs: Definition[]): Definition[] {
  const kept: Definition[] = []
  for (const d of defs) {
    const same = kept.find(
      (k) =>
        k.card === d.card &&
        k.option === d.option &&
        JSON.stringify(k.rule.match) === JSON.stringify(d.rule.match),
    )
    if (!same) {
      kept.push(d)
      continue
    }
    if (
      same.rule.requires?.membership !== undefined &&
      d.rule.requires?.membership === undefined
    ) {
      same.tiers.push(same.rule)
      same.rule = d.rule
    } else same.tiers.push(d.rule)
  }
  return kept
}

// The quotes that say what's covered; ones that only state the rate or cap
// are on the card's page.
const RATE_ONLY = /\d%|\d+x\b|\$\d|\bbonus of\b|\btier\b/i
function definingQuotes(ctx: PageContext, card: Card, rule: ListedRule) {
  const all = (rule.ids ?? [rule.id]).flatMap((id) => ctx.quotesFor(card, id))
  const defining = all.filter((q) => !RATE_ONLY.test(q.quote))
  return defining.length > 0 ? defining : all.slice(0, 1)
}

// Words that name a pick's option: its categories' names and aliases and
// its stores, to tell which of a shared rule's quotes are about it.
function optionWords(
  ctx: PageContext,
  card: Card,
  choiceId: string,
  option: string,
) {
  const o = card.choices.find((c) => c.id === choiceId)?.options[option]
  const names = [
    ...words(option).split(' '),
    ...(o?.categories ?? []).flatMap((id) => {
      const cat = ctx.catalog.categories.find((c) => c.id === id)
      return cat ? [cat.name, ...cat.aliases] : []
    }),
    ...(o?.merchants ?? []).map(
      (id) => findMerchant(ctx.catalog, id)?.name ?? id,
    ),
  ]
  return [
    ...new Set(
      names
        // "stations" matches "station"; "gas" and "wireless" stay whole.
        .map((n) => n.toLowerCase().replace(/(?<=\w{3}[^s])s$/, ''))
        .filter((n) => n.length >= 3 && n !== 'the' && n !== 'and'),
    ),
  ]
}

// For a pick, what's said only about its other options (Business Gold's gas
// and advertising terms on the dining page) is left out.
function aboutOption(
  ctx: PageContext,
  card: Card,
  rule: Rule,
  option: string | null,
): (text: string, strict?: boolean) => boolean {
  const choice = card.choices.find((c) => c.id === rule.match.choice)
  if (option === null || !choice) return () => true
  const mine = optionWords(ctx, card, choice.id, option)
  const theirs = Object.keys(choice.options)
    .filter((o) => o !== option)
    .flatMap((o) => optionWords(ctx, card, choice.id, o))
    .filter((w) => !mine.includes(w))
  const has = (text: string, list: string[]) =>
    list.some((w) =>
      new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(
        text,
      ),
    )
  return (text, strict = false) =>
    has(text, mine) || (strict ? /\bcategor/i.test(text) : !has(text, theirs))
}

function definitions(ctx: PageContext, family: string): Definition[] {
  const found: Definition[] = []
  for (const card of ctx.catalog.cards) {
    if (card.applications_closed !== undefined) continue
    for (const rule of listedRules(ctx.catalog, card, ctx.today)) {
      if (rule.rate <= card.base_rate || rule.unverified !== undefined) continue
      if (rule.valid_to !== undefined && rule.valid_to < ctx.today) continue
      const m = rule.match
      if (m.choice !== undefined) {
        // A pick rule that names its categories pays only on those.
        if (m.categories && !m.categories.some((c) => related(c, family)))
          continue
        const choice = card.choices.find((c) => c.id === m.choice)
        const option = Object.entries(choice?.options ?? {}).find(([, o]) =>
          o.categories.some((c) => related(c, family)),
        )?.[0]
        if (option !== undefined) found.push({ card, rule, option, tiers: [] })
        continue
      }
      if (
        m.categories?.some((c) => related(c, family)) &&
        (!m.merchants?.length || namedOnly(rule))
      ) {
        found.push({ card, rule, option: null, tiers: [] })
        continue
      }
      const ms = m.merchants ?? []
      if (
        ms.length >= 3 &&
        !m.categories?.length &&
        ms.every((id) => {
          const cat = findMerchant(ctx.catalog, id)?.category
          return cat !== undefined && related(cat, family)
        })
      )
        found.push({ card, rule, option: null, tiers: [] })
    }
  }
  return foldTiers(found)
}

// A note's first sentence when it's short enough to read at a glance, and
// the rest.
const LEAD_WORDS = 16
function splitNote(note: string | undefined): { lead: string; rest: string } {
  if (note === undefined) return { lead: '', rest: '' }
  const end = note.search(/\.\s/)
  const first = end === -1 ? note : note.slice(0, end + 1)
  if (first.split(/\s+/).length > LEAD_WORDS) return { lead: '', rest: note }
  return { lead: first, rest: note.slice(first.length).trim() }
}

// One definition and the cards that share it: what it covers once, the
// cards and their rates as chips, the issuer's words behind a tap.
function definitionBlock(
  ctx: PageContext,
  defs: Definition[],
  family: string,
): string {
  const [first] = defs
  if (!first) return ''
  const { card, rule, option } = first
  const choice = card.choices.find((c) => c.id === rule.match.choice)
  const what =
    option && choice
      ? `${optionName(ctx.catalog, card, choice.id, option)} (${choicePhrase(choice, true)})`
      : ctx.ruleWhatRaw(card, rule)
  const about = aboutOption(ctx, card, rule, option)
  const activation =
    rule.requires?.activation === true
      ? activationLine(ctx.issuerName(card.issuer), rule, ctx.today)
      : null
  const lines = ctx
    .ruleConditions(card, rule, {}, family)
    .filter((l) => !/^Up to \$/.test(l) && (about(l) || l === activation))
  // A quote stays when it names this option or how the categories work,
  // each wording once for the cards that share it.
  const quotes = [
    ...new Map(
      defs.flatMap((d) =>
        definingQuotes(ctx, d.card, d.rule)
          .filter((q) =>
            aboutOption(ctx, d.card, d.rule, d.option)(q.quote, true),
          )
          .map((q) => [q.quote, q] as const),
      ),
    ).values(),
  ]
  const rateOf = (d: Definition) => {
    const top = [...d.tiers].sort((a, b) => b.rate - a.rate)[0]
    const earn = bareRate(d.rule.rate, d.card.currency)
    const membership = top?.requires?.membership
    return top && membership
      ? `${earn}, up to ${bareRate(top.rate, d.card.currency)} with ${ctx.membershipName(membership)}`
      : earn
  }
  const chips = `<ul class="rate-chips">${defs
    .map(
      (d) =>
        `<li><a href="/cards/${d.card.id}">${esc(ctx.shortName(d.card.id))}</a> <b>${esc(rateOf(d))}</b></li>`,
    )
    .join('')}</ul>`
  const words = `${possessive(ctx.issuerName(card.issuer))} words`
  // The note's first sentence shows when it's short; the rest of what the
  // bonus covers, the stores it leaves out by name and the issuer's quotes
  // open from "What counts".
  const shown = lines.filter((l) => !/^Not /.test(l))
  const named = lines.filter((l) => /^Not /.test(l))
  const { lead, rest } = splitNote(rule.note)
  const counts = `${rest === '' ? '' : `<p class="muted">${esc(rest)}</p>`}${shown.length > 0 ? `<ul>${shown.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}${named.map((l) => `<p class="muted">${esc(l)}.</p>`).join('')}${quotes.length > 0 ? `<p class="muted small">${esc(words)}:</p><ul class="quotes">${quotes.map((q) => `<li>${ctx.quoteHtml(q)}</li>`).join('')}</ul>` : ''}`
  return `<div class="definition"><p><strong>${esc(capitalize(what))}</strong></p>${chips}${lead === '' ? '' : `<p class="muted">${esc(lead)}</p>`}${finePrint(counts, 'What counts')}</div>`
}

export function categoryPages(
  ctx: PageContext,
  bestSlug: (category: string) => string | null,
  lastmod: (files: string[]) => string,
): GeneratedPage[] {
  const built = CATEGORY_PAGES.flatMap((p) => {
    // Personal cards first within each issuer; most readers hold those.
    const defs = definitions(ctx, p.category).sort(
      (a, b) => Number(a.card.business) - Number(b.card.business),
    )
    if (defs.length === 0) return []
    const byIssuer = new Map<string, Map<string, Definition[]>>()
    for (const d of defs) {
      // Cards whose rule reads the same share one block; their quotes are
      // pooled behind it.
      const key = JSON.stringify([
        d.option,
        ctx.ruleWhatRaw(d.card, d.rule),
        d.rule.note ?? '',
        ctx
          .ruleConditions(d.card, d.rule, {}, p.category)
          .filter((l) => !/^Up to \$/.test(l)),
      ])
      const issuer =
        byIssuer.get(d.card.issuer) ?? new Map<string, Definition[]>()
      issuer.set(key, [...(issuer.get(key) ?? []), d])
      byIssuer.set(d.card.issuer, issuer)
    }
    const issuers = [...byIssuer].sort((a, b) =>
      ctx.issuerName(a[0]).localeCompare(ctx.issuerName(b[0])),
    )
    const names = issuers.map(([id]) => ctx.issuerName(id))
    const label = p.slug
    const title = fitTitle([
      `What counts as ${label}? Each bank's terms`,
      `What counts as ${label}? Bank definitions`,
      `What counts as ${label}`,
    ])
    const description = fitDescription([
      `How ${listed(names)} define ${label} for their card bonuses, with what's left out, quoted from each card's terms.`,
      `How ${String(names.length)} banks define ${label} for their bonuses, with what's left out, quoted from each card's terms.`,
    ])
    const ranking = bestSlug(p.category)
    const path = `/categories/${p.slug}`
    const cardFiles = [
      ...new Set(defs.map((d) => `data/cards/${d.card.id}.yaml`)),
    ]
    // Travel rankings count the cards' own travel sites, named once here.
    const sites = p.category === 'travel' ? siteNames(ctx.catalog) : []
    const date = lastmod([
      ...cardFiles,
      'data/categories.yaml',
      ...(sites.length > 0 ? ['data/travel-sites.yaml'] : []),
    ])
    const body = `
      <h1>What counts as ${esc(label)}</h1>
      <p class="updated">${String(issuers.length)} banks · Updated ${esc(ctx.dayWords(date))}</p>
      <p>Each bank decides what its ${esc(label)} bonus covers, mostly by how the store's charge is coded.${ranking ? ` For which card earns the most, see the <a href="/best/${ranking}">${esc(label)} ranking</a>.` : ''}</p>${sites.length > 0 ? `<p class="muted">Rankings for flights, hotels, car rentals and cruises also count each card's own travel site where it earns more than booking direct: ${esc(listed(sites))}.</p>` : ''}
      <div class="issuers">${issuers
        .map(
          ([id, blocks]) =>
            `<section class="issuer"><h2>${esc(ctx.issuerName(id))}</h2>${[...blocks.values()].map((d) => definitionBlock(ctx, d, p.category)).join('')}</section>`,
        )
        .join('')}</div>
      <p class="muted">Open cards only. Caps and rates are on each card's page; rotating and limited-time bonuses show their dates.</p>
      <h2>Other categories</h2>
      ${chipLinks(
        CATEGORY_PAGES.filter((o) => o !== p).map(
          (o) => `<a href="/categories/${o.slug}">${esc(o.slug)}</a>`,
        ),
      )}`
    const page: GeneratedPage = {
      file: `categories/${p.slug}.html`,
      path,
      lastmod: date,
      html: ctx.layout({
        title,
        description,
        path,
        body,
        crumbs: [
          { name: 'Categories', path: '/categories/' },
          { name: capitalize(label), path },
        ],
        jsonLd: {
          '@context': 'https://schema.org',
          '@type': 'WebPage',
          name: title,
          description,
          url: `${SITE}${path}`,
          dateModified: date,
        },
      }),
    }
    return [
      {
        page,
        label,
        issuers: issuers.length,
        files: cardFiles,
      },
    ]
  })
  const indexDate = lastmod([
    ...new Set(built.flatMap((b) => b.files)),
    'data/categories.yaml',
  ])
  const title = fitTitle([
    'What each bank counts as dining, groceries and gas',
    'What each bank counts in a bonus category',
  ])
  const description = fitDescription([
    `What ${listed(built.map((b) => b.label))} mean to each bank, quoted side by side from their terms.`,
  ])
  const index: GeneratedPage = {
    file: 'categories/index.html',
    path: '/categories/',
    lastmod: indexDate,
    html: ctx.layout({
      title,
      description,
      path: '/categories/',
      crumbs: [{ name: 'Categories', path: '/categories/' }],
      body: `
      <h1>What each category covers</h1>
      <p class="updated">Updated ${esc(ctx.dayWords(indexDate))}</p>
      <p>The same word means different things to different banks. Each page puts their definitions and exclusions side by side, from the cards' terms.</p>
      <ul>${built.map((b) => `<li><a href="/categories/${b.page.path.split('/').at(-1) ?? ''}">${esc(capitalize(b.label))}</a>: what ${String(b.issuers)} banks count</li>`).join('')}</ul>`,
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        url: `${SITE}/categories/`,
      },
    }),
  }
  return [index, ...built.map((b) => b.page)]
}
