import {
  membersOnlyLines,
  shownCategoryNote,
  topOf,
  topRanked,
  type Exploration,
  type ExploreEntry,
  type Picks,
} from '../engine/explore.ts'
import { noteOnly } from '../engine/recommend.ts'
import {
  byNet,
  directBookingListText,
  gainOrder,
  type CatalogSimulation,
  type Simulation,
  type WalletWhatIf,
} from '../engine/simulate.ts'
import {
  ifMemberLines,
  membershipUpgradeText,
  pickRate,
  placedAmong,
} from '../engine/memberships.ts'
import {
  capitalize,
  choiceName,
  pickCalled,
  creditGroupTitle,
  LIKELY_ANSWER,
  purchaseScope,
  afterFeesText,
  costsFigure,
  categoryTitleMid,
  CREDITS_APART,
  setUpFirst,
  HELD_CREDITS_COUNTED,
  ifCreditsShort,
  perksTotal,
  hostname,
  feeText,
  gainYearText,
  returnFigure,
  wholeDollars,
  words,
  listed,
  leftOutLines,
  earnsYearlyText,
  groupedNotes,
  heldCardsCost,
  heldCardsEarn,
  rowDollars,
  nameInSentence,
  withArticle,
} from '../engine/text.ts'
import { pickName } from '../engine/rule-text.ts'
import type { Catalog } from '../schema/catalog.ts'

const TOP_BEST = 10

const unheld = (s: Simulation, cardId?: string) =>
  perksTotal(
    s.credits.filter(
      (c) => !c.held && (cardId === undefined || c.cardId === cardId),
    ),
  )

export function formatExploration(
  r: Exploration,
  catalog: Catalog,
  all: boolean,
  protectionsNote: string | null = null,
): string {
  const m = r.merchant
  const title =
    m.source === 'category'
      ? categoryTitleMid(catalog, m)
      : m.source === 'none'
        ? `"${m.input}"`
        : m.resolvedName
  const bought =
    m.giftCard?.own && m.merchantId !== null
      ? withArticle(`${title} gift card`)
      : title
  const midSentence =
    m.source === 'category' || m.source === 'none'
      ? title
      : nameInSentence(catalog, m)
  // The title and what it ranks lead, then a category's note, as a single
  // answer's do.
  const scope =
    m.source === 'category' && !noteOnly(r) ? purchaseScope(catalog, m) : null
  const likely = r.assumptions.includes(LIKELY_ANSWER) ? LIKELY_ANSWER : null
  const leftOut = leftOutLines(r.excluded)
  const shown = all ? r.ranked : topRanked(r.ranked, TOP_BEST)
  const categoryNote = shownCategoryNote(catalog, r, shown)
  const lead = [
    ...(categoryNote === null ? [] : [categoryNote, '']),
    ...(leftOut.length === 0 ? [] : [...leftOut, '']),
  ]
  if (noteOnly(r) && r.membersOnly.length === 0)
    return `${[...lead, ...r.assumptions].join('\n').trimEnd()}\n`
  if (r.ranked.length === 0)
    return `${[...lead, `No cards match at ${midSentence}.`, ...membersOnlyLines(catalog, r.membersOnly)].join('\n')}\n`
  const width = Math.max(...shown.map((e) => e.cardName.length))
  const lines = [
    `Best cards for ${bought}`,
    ...(scope === null ? [] : [scope]),
    ...(likely === null ? [] : [likely]),
    '',
    ...lead,
    ...(r.credits.length === 0
      ? []
      : [
          `${creditGroupTitle(r.credits)} at ${midSentence}:`,
          '',
          ...r.credits.flatMap((c) => [
            `- ${c.cardName}: ${c.text}${c.enroll ? ` (${setUpFirst(c.setup)})` : ''}. ${capitalize(feeText(c))}.`,
            ...(c.evidence
              ? [`    "${c.evidence.quote}" (${hostname(c.evidence.url)})`]
              : []),
          ]),
          '',
        ]),
    ...(r.credits.length === 0 ? [] : ['By rate:', '']),
  ]
  const perks = r.perks.map((p) => p.text)
  shown.forEach((e: ExploreEntry, i) => {
    const earned = e.earned === null ? '' : rowDollars(e.earned)
    lines.push(
      `${String(i + 1).padStart(2)}. ${e.cardName.padEnd(width)}  ${returnFigure(e.effectiveReturnPct).padStart(5)}${earned}  ${feeText(e)}`,
    )
    for (const c of e.conditions) lines.push(`    ${c}`)
    const upgrade = membershipUpgradeText(catalog, e.withMembership)
    if (upgrade) lines.push(`    ${upgrade}.`)
    for (const w of e.warnings) lines.push(`    ! ${w}`)
  })
  if (r.ranked.length > shown.length)
    lines.push(
      `  + ${String(r.ranked.length - shown.length)} more (--all lists them)`,
    )
  if (r.notes && r.notes.length > 0) lines.push('', ...r.notes)
  const members = membersOnlyLines(
    catalog,
    all ? r.membersOnly : topOf(r, TOP_BEST).membersOnly,
  )
  if (members.length > 0) lines.push('', ...members)
  if (perks.length > 0) lines.push('', ...perks)
  const protections = r.protections.map((p) => p.text)
  if (protections.length > 0)
    lines.push(
      '',
      ...protections,
      ...(protectionsNote === null ? [] : [protectionsNote]),
    )
  for (const w of r.warnings) lines.push('', `! ${w}`)
  lines.push('', ...r.assumptions.filter((a) => a !== scope && a !== likely))
  return `${lines.join('\n')}\n`
}

// The memberships a simulation counted (effectiveMemberships') and its
// start date, so a tier's rate on a pick says so.
export type SimulatedMembers = { has: readonly string[]; today: string }

function picksText(
  catalog: Catalog,
  cardId: string,
  picks: Picks,
  members: SimulatedMembers,
): string {
  const card = catalog.cards.find((c) => c.id === cardId)
  const parts = Object.entries(picks).map(([choice, options]) => {
    const { rate, withYour } = card
      ? pickRate(catalog, card, choice, members.has, members.today)
      : { rate: choiceName(choice), withYour: null }
    return `${listed(options.map((o) => (card ? pickName(catalog, card, choice, o) : words(o))))} as its ${pickCalled(rate, options.length)}${withYour === null ? '' : `, ${withYour}`}`
  })
  return parts.length === 0 ? '' : ` (with ${parts.join('; ')})`
}

function cardNamer(catalog: Catalog) {
  return (id: string) => catalog.cards.find((c) => c.id === id)?.name ?? id
}

function splitText(sim: Simulation, name: (id: string) => string): string[] {
  const byCard = new Map<string, string[]>()
  for (const line of sim.lines) {
    const first = line.cards[0]
    if (first === undefined) continue
    const site = line.through?.find((t) => t.cardId === first)?.site
    const label =
      site === undefined ? line.label : `${line.label} (through ${site})`
    byCard.set(first, [...(byCard.get(first) ?? []), label])
  }
  return [...byCard].map(([id, labels]) => `${labels.join(', ')} → ${name(id)}`)
}

export const TOP_SIMULATED = 5

export function formatCatalogSimulation(
  r: CatalogSimulation,
  catalog: Catalog,
  all: boolean,
  counted: SimulatedMembers,
): string {
  const name = cardNamer(catalog)
  const top = all ? 20 : TOP_SIMULATED
  const members = ifMemberLines(
    catalog,
    placedAmong(r.membersOnly, r.singles, top, byNet).map((s) => ({
      membership: s.membership,
      text: `${name(s.cards[0]?.cardId ?? '')} ${earnsYearlyText(s.net)}`,
    })),
  )
  const first = r.singles[0]
  if (!first) return `${['No cards match.', ...members].join('\n')}\n`
  const lines = [
    `A year of this spending: ${wholeDollars(first.spend)}.`,
    '',
    'Best single cards (rewards minus annual fee, per year):',
  ]
  r.singles.slice(0, top).forEach((s, i) => {
    const card = s.cards[0]
    if (!card) return
    lines.push(
      `${String(i + 1).padStart(2)}. ${name(card.cardId)}  ${costsFigure(s.net)}  (${wholeDollars(s.rewards)} rewards, ${wholeDollars(s.annualFees)} fee)${ifCreditsShort(unheld(s), s.netIfCreditsUsed)}${picksText(catalog, card.cardId, card.picks, counted)}`,
    )
  })
  const pairs = r.pairs.slice(0, top)
  if (pairs.length > 0) {
    lines.push('', 'Best two-card pairs:')
    pairs.forEach((s, i) => {
      lines.push(
        `${String(i + 1).padStart(2)}. ${s.cards.map((c) => `${name(c.cardId)}${picksText(catalog, c.cardId, c.picks, counted)}`).join(' + ')}  ${costsFigure(s.net)}${ifCreditsShort(unheld(s), s.netIfCreditsUsed, '', 'their')}`,
      )
      if (s.alternatives.length > 0)
        lines.push(
          `    Same result with ${listed(s.alternatives.map(name), 'or')} as the second card.`,
        )
      for (const split of splitText(s, name)) lines.push(`    ${split}`)
    })
    const bestPair = r.pairs[0]
    if (bestPair && bestPair.net <= first.net)
      lines.push(
        '',
        `One card is enough here: no pair beats ${name(first.cards[0]?.cardId ?? '')}.`,
      )
  }
  if (members.length > 0) lines.push('', ...members)
  const notes = groupedNotes([
    ...r.singles.slice(0, top).flatMap((s) => s.notes),
    ...pairs.flatMap((s) => s.notes),
  ])
  if (notes.length > 0) lines.push('', ...notes)
  lines.push(
    '',
    `Assumes each card's best picks, activations done each quarter, and no welcome bonuses. ${CREDITS_APART}`,
  )
  return `${lines.join('\n')}\n`
}

export function formatAdditions(
  r: WalletWhatIf,
  catalog: Catalog,
  all: boolean,
  counted: SimulatedMembers,
  named = false,
): string {
  const name = cardNamer(catalog)
  const { rewards } = r.current
  const lines = [
    `${Math.round(rewards) < 0 ? heldCardsCost(named) : heldCardsEarn(named)} about ${wholeDollars(Math.abs(rewards))} a year on this spending${r.current.annualFees > 0 ? `, with ${wholeDollars(r.current.annualFees)} in annual fees${r.current.heldCredits > 0 ? ` and ${wholeDollars(r.current.heldCredits)} of ${r.current.credits.some((c) => c.held && c.nights > 0) ? 'credits and free nights' : 'credits'} you use` : ''}: ${afterFeesText(r.current.net)}` : ''}.`,
  ]
  for (const split of splitText(r.current, name)) lines.push(`  ${split}`)
  const gains = r.additions.filter((a) => a.gain > 0)
  if (gains.length === 0) {
    lines.push('', 'No card would add more than its annual fee costs.')
  } else {
    lines.push('', 'Cards that would add the most (after their annual fee):')
    gains.slice(0, all ? 20 : TOP_SIMULATED).forEach((a, i) => {
      lines.push(
        `${String(i + 1).padStart(2)}. ${name(a.cardId)}  ${gainYearText(a.gain)}  (+${wholeDollars(a.extraRewards)} rewards, ${wholeDollars(a.annualFee)} fee)${ifCreditsShort(unheld(a.simulation, a.cardId), a.gainIfCreditsUsed, '+')}${picksText(catalog, a.cardId, a.picks, counted)}`,
      )
    })
  }
  const shown = all ? 20 : TOP_SIMULATED
  const members = ifMemberLines(
    catalog,
    placedAmong(
      r.membersOnly.filter((a) => a.gain > 0),
      gains,
      shown,
      gainOrder,
    ).map((a) => ({
      membership: a.membership,
      text: `${name(a.cardId)} adds ${wholeDollars(a.gain)} a year`,
    })),
  )
  if (members.length > 0) lines.push('', ...members)
  const listed = gains.slice(0, shown).map((a) => a.cardId)
  const direct = directBookingListText(
    r.direct.filter((d) => listed.includes(d.cardId)),
  )
  const notes = new Set([
    ...r.current.notes,
    ...(r.current.assumed === undefined ? [] : [r.current.assumed]),
    ...(direct === null ? [] : [direct]),
  ])
  if (notes.size > 0) lines.push('', ...notes)
  lines.push(
    '',
    `Assumes your picks carry over, rotating categories get activated, and caps start fresh. ${r.current.heldCredits > 0 ? `${HELD_CREDITS_COUNTED} ` : ''}${CREDITS_APART} Perks like lounge access aren't counted. Each kind of spending lists the card that earns the most on it over the whole year, so a one-quarter bonus may not show.`,
  )
  return `${lines.join('\n')}\n`
}
