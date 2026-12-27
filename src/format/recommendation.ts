import {
  creditAssumedUsedText,
  creditCoversAll,
  capitalize,
  lowerFirst,
  categoryScope,
  categoryTitle,
  categoryUnranked,
  creditLeadText,
  creditPlus,
  creditLeftFigure,
  dollarsAndCents,
  money,
  pct,
  brandOnlyHeadline,
  rankedFigure,
  confidenceText,
  backWords,
  onlyCosts,
  rowDollars,
} from '../engine/text.ts'
import type { Catalog } from '../schema/catalog.ts'
import type {
  ExcludedCard,
  Purchase,
  RankedCard,
  Recommendation,
} from '../engine/types.ts'
import { noCardText, noteOnly } from '../engine/recommend.ts'

export type Style = (format: 'bold' | 'dim' | 'yellow', text: string) => string

export const plain: Style = (_format, text) => text

const TOP = 3

const label = (c: RankedCard | ExcludedCard) => c.checkoutLabel ?? c.cardName

// A card that leads on its credit shows what's left of it, not a percent.
const figure = (c: RankedCard) =>
  c.leadsOnCredit && c.credit?.left != null
    ? creditLeftFigure(c.credit.left, c.credit.called)
    : rankedFigure(c.effectiveReturnPct, c.brandOnly)

function header(
  catalog: Catalog,
  rec: Recommendation,
  purchase: Purchase,
): string {
  const m = rec.merchant
  const parts = [
    m.source === 'none'
      ? `"${m.resolvedName}"`
      : m.source === 'caller'
        ? `${m.resolvedName} (category given)`
        : m.source === 'category'
          ? categoryTitle(catalog, m)
          : m.source === 'llm'
            ? m.category === 'other'
              ? `"${m.resolvedName}" (Claude couldn't place it)`
              : `${m.resolvedName} (classified by Claude)`
            : `${m.resolvedName}${m.giftCard?.own && m.merchantId !== null ? ' gift card' : ''}`,
  ]
  if (purchase.amount !== null) parts.push(money(purchase.amount))
  if (m.channel) parts.push(m.channel === 'online' ? 'online' : 'in-store')
  return parts.join(' · ')
}

function cardLines(
  cards: (RankedCard & { rank: number })[],
  style: Style,
  bonusPick: string | null,
): string[] {
  const rankWidth = Math.max(...cards.map((c) => c.rank))
  const nameWidth = Math.max(...cards.map((c) => label(c).length))
  const pctWidth = Math.max(...cards.map((c) => figure(c).length))
  const lines: string[] = []
  const under = ' '.repeat(String(rankWidth).length + 4)
  cards.forEach((c) => {
    const earned =
      (c.earned === null || c.brandOnly ? '' : rowDollars(c.earned)) +
      (c.milestoneBonus === null
        ? ''
        : ` + ${money(c.milestoneBonus.dollars)} spend bonus`) +
      (c.credit?.dollars
        ? ` + ${money(c.credit.dollars)} ${c.credit.called ?? 'credit'}`
        : '')
    const pick =
      c.cardId === bonusPick ? '  ← the pick, for its welcome bonus' : ''
    lines.push(
      `  ${String(c.rank).padStart(String(rankWidth).length)}. ${label(c).padEnd(nameWidth)}  ${figure(c).padStart(pctWidth)}${earned}${pick}`,
    )
    for (const r of c.reasoning) lines.push(style('dim', `${under}${r}`))
    for (const w of c.warnings) lines.push(style('yellow', `${under}! ${w}`))
  })
  return lines
}

function excludedLines(excluded: ExcludedCard[]): string[] {
  const byReason = new Map<string, string[]>()
  for (const e of excluded) {
    byReason.set(e.reason, [...(byReason.get(e.reason) ?? []), label(e)])
  }
  return [...byReason].map(
    ([reason, names]) => `Can't use here: ${names.join(', ')}. ${reason}`,
  )
}

export function formatRecommendation(
  rec: Recommendation,
  purchase: Purchase,
  catalog: Catalog,
  {
    all = false,
    style = plain,
    notices = [],
    protectionsNote = null,
  }: {
    all?: boolean
    style?: Style
    notices?: string[]
    protectionsNote?: string | null
  } = {},
): string {
  const scope =
    rec.merchant.source === 'category' &&
    !categoryUnranked(catalog, rec.merchant.category)
      ? categoryScope(catalog, rec.merchant.category)
      : null
  const lines = [header(catalog, rec, purchase), ...(scope ? [scope] : []), '']
  const assumptions = rec.assumptions.filter((a) => a !== scope)
  const top =
    rec.ranked.find((r) => r.cardId === rec.decision?.cardId) ?? rec.ranked[0]
  const noCard = noCardText(rec.merchant.resolvedName)

  if (noteOnly(rec)) {
    if (rec.categoryNote !== null) lines.push(rec.categoryNote, '')
    const said = [...rec.warnings, ...notices].map((w) =>
      style('yellow', `! ${w}`),
    )
    const after = [...said, ...assumptions.map((a) => style('dim', a))]
    return `${[...lines, ...after].join('\n').trimEnd()}\n`
  }
  // With an amount, what a balance like Uber Cash pays goes right under the
  // pick; the notes have it too, for surfaces that show only those.
  const balanceLine =
    rec.balance && !rec.creditLead && rec.notes.includes(rec.balance.text)
      ? rec.balance.text
      : null
  if (rec.decision && top && rec.creditLead) {
    const { detail, after } = rec.creditLead
    lines.push(
      [
        style(
          'bold',
          top.credit?.from
            ? `${detail}.`
            : creditLeadText(label(top), detail, null),
        ),
        ...(after === null ? [] : [after]),
        confidenceText(rec.decision.confidence, rec.merchant, catalog),
      ].join(' '),
    )
  } else if (rec.decision && top) {
    const earned =
      top.earned === null
        ? ''
        : `, about ${dollarsAndCents(Math.abs(top.earned))}`
    const milestone =
      top.milestoneBonus === null
        ? ''
        : `, plus a spend bonus worth about ${money(top.milestoneBonus.dollars)}`
    const credit = top.credit?.dollars
      ? `, plus ${creditPlus(top.credit, top.credit.dollars)}`
      : top.credit?.assumedUsed
        ? `, ${creditAssumedUsedText(top.credit)}`
        : ''
    const confidence = rec.decision.confidence
    const why = rec.bonus ? ' for its welcome bonus' : ''
    // A credit at checkout that pays it all leaves nothing to earn on.
    const covered =
      creditCoversAll(top) && top.credit?.dollars
        ? `${capitalize(creditPlus(top.credit, top.credit.dollars))} covers all of it`
        : null
    const figure =
      covered ??
      (rec.taxNet
        ? lowerFirst(rec.taxNet.headline)
        : (brandOnlyHeadline(top.effectiveReturnPct, top.brandOnly) ??
          `${backWords(top.effectiveReturnPct)}${pct(top.effectiveReturnPct) === '0%' ? '' : earned}${milestone}${credit}`))
    lines.push(
      `${style('bold', onlyCosts(rec) ? `${label(top)} ${figure}.` : `Use ${label(top)}${why}: ${figure}.`)} ${confidenceText(confidence, rec.merchant, catalog)}`,
    )
    if (rec.bonus && rec.notes[0]) lines.push(rec.notes[0])
  } else {
    lines.push(style('bold', rec.noneSpendable ?? noCard))
  }
  const firstLines = [rec.activateFirst, rec.pickFirst].flatMap((l) =>
    l ? [l.text] : [],
  )
  lines.push(...firstLines)
  if (rec.categoryNote !== null) lines.push(rec.categoryNote)
  if (balanceLine) lines.push(balanceLine)
  for (const p of rec.perks) lines.push(p.text)
  for (const e of rec.ifEnrolled) lines.push(e.text)
  for (const p of rec.protections) lines.push(p.text)
  if (protectionsNote !== null && rec.protections.length > 0)
    lines.push(protectionsNote)

  const bonusPick = rec.bonus?.cardId ?? null
  const ranked = rec.ranked.map((c, i) => ({ ...c, rank: i + 1 }))
  const shown = all
    ? ranked
    : ranked.filter((c, i) => i < TOP || c.cardId === bonusPick)
  if (shown.length > 0) lines.push('', ...cardLines(shown, style, bonusPick))
  const hidden = rec.ranked.length - shown.length
  if (hidden > 0) {
    lines.push(
      style(
        'dim',
        `  + ${String(hidden)} more ${hidden === 1 ? 'card' : 'cards'} (--all lists them)`,
      ),
    )
  }

  const notes = (rec.bonus ? rec.notes.slice(1) : rec.notes).filter(
    (n) => n !== balanceLine && !firstLines.includes(n),
  )
  const extras = [...notes, ...excludedLines(rec.excluded)]
  if (extras.length > 0) lines.push('', ...extras)

  const warnings = [...rec.warnings.filter((w) => w !== noCard), ...notices]
  if (warnings.length > 0) {
    lines.push('', ...warnings.map((w) => style('yellow', `! ${w}`)))
  }
  const assumes = rec.sensitivity
    ? [rec.sensitivity, ...assumptions]
    : assumptions
  if (assumes.length > 0) {
    lines.push('', ...assumes.map((a) => style('dim', a)))
  }
  return `${lines.join('\n')}\n`
}
