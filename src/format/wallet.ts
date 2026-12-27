import { firstPurchaseBonus } from '../engine/bonus.ts'
import type { ChecklistItem } from '../engine/checklist.ts'
import type {
  BonusBooking,
  BookedPurchase,
  CapBooking,
  CreditBooking,
  MilestoneBooking,
} from '../engine/record.ts'
import {
  counts,
  creditAt,
  tracksUse,
  type CreditState,
} from '../engine/credits.ts'
import { checkedLine } from '../engine/checked.ts'
import { pickedCategories } from '../engine/evaluate.ts'
import { choicePeriod, periodKey } from '../engine/periods.ts'
import type { MerchantResolution } from '../engine/types.ts'
import { heldOn, lateWaiting } from '../engine/wallet-on.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet, WalletCard } from '../schema/wallet.ts'
import { cardText } from './card-text.ts'
import {
  ANNIVERSARY,
  CAP_PERIODS,
  capitalize,
  listed,
  introAdjective,
  introSince,
  money,
  monthDay,
  NETWORK_NAMES,
  capNamed,
  idsLine,
  periodKeyWords,
  pastCardMonths,
  periodPhrase,
  roundCents,
  shortDate,
  creditCalled,
  possessive,
  subscriptionPaidText,
} from '../engine/text.ts'
import {
  walletSummary,
  type PastCardSummary,
  type WalletSummary,
} from '../engine/wallet-summary.ts'

// "To do now", above the card details; nothing when all's done.
export function formatChecklist(items: ChecklistItem[]): string {
  return items.length === 0
    ? 'To do now: nothing right now.\n\n'
    : `To do now:\n${items.map((i) => `- ${i.text}`).join('\n')}\n\n`
}

export function formatPastCards(past: PastCardSummary[]): string {
  return past
    .map((p) => {
      const known = pastCardMonths(p)
      const again =
        p.bonusAgain === null
          ? ''
          : p.bonusAgain.state === 'eligible'
            ? ` Its bonus is available again under ${possessive(p.issuerName)} rule.`
            : ` ${p.bonusAgain.text ?? ''}`
      return `- ${p.cardName} (${p.cardId})${known.length > 0 ? `: ${known.join(', ')}` : ''}.${again}`
    })
    .join('\n')
}

// Every point value the wallet saves, as list_wallet and set_point_values
// say them.
export const pointValuesLine = (values: WalletSummary['pointValues']) =>
  values.length > 0
    ? `Point values in the wallet: ${values.map((v) => `${v.name} at ${String(v.centsPerUnit)}¢${v.redemption === null ? '' : ` (redeemed ${v.redemption})`}`).join(', ')}. Others use earnrate's defaults.`
    : "Point values: earnrate's defaults."

// BonusStatus.value is a valuation, which can change with the wallet's
// point values. Only the saved terms have the reward in its original units.
export function savedReward(
  bonus: NonNullable<WalletCard['bonus']>,
  currency: string,
): string {
  if (bonus.points !== undefined) {
    const unit = /miles\b/i.test(currency) ? 'mile' : 'point'
    return `Saved reward: ${bonus.points.toLocaleString('en-US')} ${unit}${bonus.points === 1 ? '' : 's'}`
  }
  return bonus.dollars === undefined
    ? 'Reward amount not saved'
    : `Saved reward: ${money(bonus.dollars)}`
}

export function trackedBonus(
  bonus: NonNullable<WalletCard['bonus']>,
  currency: string,
) {
  const target =
    bonus.spend === undefined ? '' : ` toward ${money(bonus.spend)}`
  const deadline = bonus.by === undefined ? '' : ` by ${shortDate(bonus.by)}`
  return `welcome bonus tracked from ${shortDate(bonus.opened)}, ${money(bonus.spent)} spent so far${target}${deadline}. ${savedReward(bonus, currency)}`
}

export function formatWalletSummary(
  summary: WalletSummary,
  wallet?: Wallet,
): string {
  const cards = summary.cards.map((c) => {
    const label = c.checkoutLabel
      ? `, shown at checkout as "${c.checkoutLabel}"`
      : ''
    const lines = [
      `- ${c.cardName} (${c.cardId})${label}: ${NETWORK_NAMES[c.network] ?? c.network}, ${c.currencyName} at ${String(c.centsPerUnit)}¢. ${c.checked !== undefined && c.checkedBy !== undefined && c.checkedBy !== 'review' ? checkedLine({ day: c.checked, by: c.checkedBy, reviewed: c.lastVerified }, c.issuerName) : `Reviewed ${shortDate(c.checked ?? c.lastVerified)}`}${c.dataIsStale ? ` (old; check with ${c.issuerName})` : ''}.`,
    ]
    if (c.rates.length > 0) lines.push(`  Earns: ${c.rates.join('; ')}.`)
    if (c.onlyAt) lines.push(`  Works only at ${c.onlyAt.join(', ')}.`)
    if (c.chosen && (c.chosen.current || !c.nextChosen?.now)) {
      const picks = Object.entries(c.chosen.pickNames)
        .map(([choice, names]) => `${choice}: ${names.join(', ')}`)
        .join('; ')
      const until = c.chosen.until
        ? `, through ${shortDate(c.chosen.until)}`
        : ''
      lines.push(
        !c.chosen.current
          ? `  ${c.chosen.automatic ? 'Expected categories are' : 'Picks are'} for ${c.chosen.periodName}, which is over: ask for this period's ${c.chosen.automatic ? 'expected ones' : 'picks'}.`
          : c.chosen.until === null
            ? `  Picks: ${picks}. They stay until the user changes them.`
            : c.chosen.automatic
              ? `  Expected for ${c.chosen.periodName}${until}: ${picks}. ${c.issuerName} applies the bonus where the most is spent; set the expected category again after that.`
              : `  Picks for ${c.chosen.periodName}${until}: ${picks}.${c.nextChosen ? '' : ' Pick again after that.'}`,
      )
    }
    if (c.nextChosen) lines.push(`  ${c.nextChosen.text}.`)
    if (c.activatedNow.length > 0)
      lines.push(`  Activated: ${c.activatedNow.join('; ')}.`)
    if (c.toActivate.length > 0)
      lines.push(
        `  Not activated yet: ${c.toActivate.join('; ')}. Activating once with ${c.issuerName} covers each group.`,
      )
    if (c.rotationGap !== null)
      lines.push(
        `  Rotating categories for ${periodKeyWords(c.rotationGap)} aren't in earnrate yet.`,
      )
    for (const cap of c.caps)
      lines.push(
        cap.remaining === null
          ? `  Cap on ${cap.label}: ${money(cap.amount)} ${CAP_PERIODS[cap.period]}; give the card's anniversary to track it.`
          : `  Cap on ${cap.label}: ${money(Math.min(cap.spent, cap.amount))} of ${money(cap.amount)} used ${periodPhrase(cap.period, cap.currentPeriod ?? '')}${cap.until === null ? '' : `, through ${shortDate(cap.until)}`}${cap.spent > cap.amount ? `; the ${money(cap.spent - cap.amount)} past it earned ${cap.afterCap}` : ''}.`,
      )
    for (const m of c.milestones) lines.push(`  Spend bonus: ${m.text}`)
    for (const credit of c.credits) lines.push(`  Credit: ${credit.text}`)
    for (const night of c.freeNights) lines.push(`  Free night: ${night.text}`)
    if (c.usedCreditsText !== null) lines.push(`  ${c.usedCreditsText}`)
    if (c.anniversary !== null)
      lines.push(`  ${capitalize(ANNIVERSARY)}: ${monthDay(c.anniversary)}.`)
    if (c.intro?.state === 'active' && c.intro.until !== null)
      lines.push(
        `  Opened ${c.opened === null ? '' : shortDate(c.opened)}: ${introAdjective(c.intro.days)} rates through ${shortDate(c.intro.until)}.`,
      )
    else if (c.intro?.state === 'no-date')
      lines.push(
        `  Has ${introAdjective(c.intro.days)} rates for new accounts; give its opening date if it opened ${introSince(c.intro.days)}.`,
      )
    else if (c.opened !== null) lines.push(`  Opened ${shortDate(c.opened)}.`)
    const b = c.bonus
    if (b) {
      const saved = wallet?.cards.find((held) => held.id === c.cardId)?.bonus
      const reward = saved ? ` ${savedReward(saved, c.currencyName)}.` : ''
      const progress =
        b.state !== 'open' || b.deadline === null || b.spend === null
          ? b.state
          : firstPurchaseBonus(b)
            ? `qualifying purchase due ${shortDate(b.deadline)}`
            : `${money(b.spent)} of ${money(b.spend)} spent, due ${shortDate(b.deadline)}`
      lines.push(`  Welcome bonus: ${progress}.${reward}`)
    }
    const ids = idsLine([
      ...Object.entries(c.chosen?.picks ?? {}).map(
        ([choice, options]) => [`${choice} picks`, options] as const,
      ),
      ...Object.entries(c.nextChosen?.picks ?? {}).map(
        ([choice, options]) => [`next ${choice} picks`, options] as const,
      ),
      ['activated', c.activated],
      ['to activate', c.toActivateIds],
      ['cap keys', c.caps.map((cap) => cap.key)],
      ['spend bonuses', c.milestones.map((m) => m.id)],
      ['credits', c.credits.map((credit) => credit.id)],
      ['free nights', c.freeNights.map((night) => night.id)],
    ])
    if (ids !== null) lines.push(`  ${ids}`)
    return lines.join('\n')
  })
  return [...cards, ...savedLines(summary), ...history(summary)].join('\n')
}

// What the wallet saves besides cards, in words, then the ids set_memberships
// takes.
export function savedLines(
  summary: Pick<
    WalletSummary,
    'memberships' | 'membershipNames' | 'skippedIssuers' | 'pointValues'
  >,
): string[] {
  const memberships =
    summary.memberships.length > 0
      ? `Memberships: ${summary.memberships.map((id, i) => summary.membershipNames[i] ?? id).join(', ')}.`
      : 'Memberships: none saved.'
  const skipped =
    summary.skippedIssuers.length > 0
      ? [
          `Next-card answers leave out: ${summary.skippedIssuers.map((i) => i.name).join(', ')}.`,
        ]
      : []
  const ids = idsLine([
    ['memberships', summary.memberships],
    ['issuers left out', summary.skippedIssuers.map((i) => i.id)],
  ])
  return [
    memberships,
    ...skipped,
    pointValuesLine(summary.pointValues),
    ...(ids === null ? [] : [ids]),
  ]
}

const history = (summary: WalletSummary) =>
  summary.pastCards.length > 0
    ? [
        `Cards you've had, for banks' repeat-bonus rules:\n${formatPastCards(summary.pastCards)}`,
      ]
    : []

export function formatBooking(
  amount: number,
  name: string, // the card's short name
  cap: CapBooking | null,
  bonus: BonusBooking | null,
  milestones: MilestoneBooking[] = [],
  credits: CreditBooking[] = [],
  capLabel: string | null = null, // what the cap covers, in words
  afterCap: string | null = null, // what spending past it earns: "1% cash back"
  // How to count spending from before tracking began.
  addTotal = 'say the total spent so far',
): string {
  const messages: string[] = []
  for (const credit of credits)
    messages.push(
      `Used ${money(roundCents(credit.after - credit.before))} of ${possessive(credit.label)} ${creditCalled(credit)}: ${money(credit.after)} of ${money(credit.amount)} ${periodPhrase(credit.periodKind, credit.period)}, ${money(roundCents(Math.max(0, credit.amount - credit.after)))} left.`,
    )
  if (cap) {
    const left = Math.max(0, cap.capAmount - cap.after)
    messages.push(
      `Recorded ${money(amount)} on ${name} toward ${capNamed('its', capLabel ?? cap.capKey)}: ${money(Math.min(cap.before, cap.capAmount))} → ${money(Math.min(cap.after, cap.capAmount))} of ${money(cap.capAmount)} ${periodPhrase(cap.periodKind, cap.period)}, ${money(left)} left${cap.after > cap.capAmount ? `; the ${money(cap.after - Math.max(cap.before, cap.capAmount))} past the cap earns ${afterCap ?? "the card's rate after it"}` : ''}.`,
    )
  }
  if (bonus?.spend === 0) {
    messages.push(`Welcome bonus on ${name}: qualifying purchase recorded.`)
  } else if (bonus) {
    const left = Math.max(0, bonus.spend - bonus.after)
    messages.push(
      left === 0
        ? `Welcome bonus spend met on ${name}: ${money(bonus.after)} of ${money(bonus.spend)}.`
        : `Welcome bonus on ${name}: ${money(bonus.after)} of ${money(bonus.spend)} spent, ${money(left)} to go by ${bonus.deadline === null ? 'the deadline' : shortDate(bonus.deadline)}.`,
    )
  }
  // Every milestone counts the same purchases, so one line covers them.
  const first = milestones[0]
  if (first) {
    const reached = milestones.filter(
      (m) => m.before < m.spend && m.after >= m.spend,
    )
    const next = milestones.find((m) => m.after < m.spend)
    const period =
      first.periodKind === 'cardmember_year' ? 'cardmember year' : 'year'
    messages.push(
      [
        first.started
          ? `Started tracking spend on ${name} this ${period} with this purchase: ${money(first.after)}. Spending on it earlier this ${period} isn't counted; ${addTotal} to include it.`
          : `Spend on ${name} this ${period}: ${money(first.after)}.`,
        ...reached.map(
          (m) => `That reaches its ${money(m.spend)} spend bonus.`,
        ),
        ...(next && !first.started
          ? [
              `${money(next.spend - next.after)} to go for the ${money(next.spend)} spend bonus.`,
            ]
          : []),
      ].join(' '),
    )
  }
  return messages.join(' ')
}

// A purchase from an earlier period than the picks on file can't be matched
// to that period's categories, so nothing is recorded.
export function stalePicksText(
  catalog: Catalog,
  wallet: Wallet,
  cardId: string,
  date: string,
): string | null {
  const card = catalog.cards.find((c) => c.id === cardId)
  const saved = wallet.cards.find((c) => c.id === cardId)
  if (!card || !saved) return null
  const held = heldOn(card, saved, date)
  const { staleChoice } = pickedCategories(card, held, date)
  const period = choicePeriod(card)
  if (staleChoice === null || period === null) return null
  // Picks made late don't count on that day, so nothing needs matching.
  const late = lateWaiting(card, saved, date)
  if (late && card.choices.every((c) => c.default || late.picks[c.id]))
    return null
  const key = periodKey(period, date, null) ?? ''
  return `Nothing was recorded: ${possessive(held.checkout_label ?? cardText(catalog).shortName(cardId))} category picks on file are ${periodPhrase(period, staleChoice)}, and this purchase is from ${periodPhrase(period, key).replace(/^for /, '')}, so it can't be matched to that period's picks or cap.`
}

// "its cap is already counting Q1 2027", for what a late purchase wasn't
// counted toward because the wallet already tracks a later period.
function staleText(stale: BookedPurchase['stale'], whose: string): string {
  const counting = new Map<string, string[]>()
  for (const s of stale) {
    const words =
      s.periodKind === 'cardmember_year'
        ? 'this cardmember year'
        : periodPhrase(s.periodKind, s.counting).replace(/^for /, '')
    const name =
      s.kind === 'cap'
        ? 'cap'
        : s.kind === 'milestone'
          ? 'spend bonus'
          : creditCalled(s)
    counting.set(words, [...(counting.get(words) ?? []), name])
  }
  return listed(
    [...counting].map(
      ([words, names], i) =>
        `${i === 0 ? whose : 'its'} ${listed(names)} ${names.length === 1 ? 'is' : 'are'} already counting ${words}`,
    ),
  )
}

// A subscription credit pays in full each period, so nothing is booked
// against it. Paying for one that needs no enrolling says the cardholder
// uses its credit, unless they said they don't (`mark`).
export function subscriptionCredit(
  catalog: Catalog,
  wallet: Wallet,
  cardId: string,
  merchant: MerchantResolution,
  date: string,
  country = 'US',
): { paying: CreditState | null; mark: boolean } {
  const held = wallet.cards.find((c) => c.id === cardId)
  const card = catalog.cards.find((c) => c.id === cardId)
  const paying =
    held && card ? creditAt(catalog, card, held, merchant, date, country) : null
  return {
    paying,
    mark:
      paying !== null &&
      held !== undefined &&
      !tracksUse(paying.credit) &&
      paying.credit.enroll !== true &&
      !paying.confirmed &&
      !(held.skipped_credits ?? []).includes(paying.credit.id),
  }
}

export function subscriptionText(
  name: string, // the card's short name
  paying: CreditState | null,
  marked: boolean,
): string | null {
  return paying && !tracksUse(paying.credit) && (marked || counts(paying))
    ? `${marked ? `Marked ${possessive(name)} ${paying.name} credit as one you use. ` : ''}${subscriptionPaidText(name, paying)}`
    : null
}

// What recording a purchase did, from the wallet as it was before; `saved`
// says where it went ("Saved in your saved wallet.") when something was.
// `short` heads the app's confirmation, with `text` as its details.
export function recordedText(
  catalog: Catalog,
  wallet: Wallet,
  purchase: { cardId: string; amount: number; date: string },
  booked: Pick<
    BookedPurchase,
    'cap' | 'bonus' | 'milestones' | 'credit' | 'credits' | 'stale'
  >,
  subscription: string | null,
  saved: string,
  addTotal?: string,
): { recorded: boolean; text: string; short: string | null } {
  const { cap, bonus, milestones, credit, credits, stale } = booked
  const shortName =
    wallet.cards.find((c) => c.id === purchase.cardId)?.checkout_label ??
    cardText(catalog).shortName(purchase.cardId)
  if (cap || bonus || milestones.length > 0 || credit) {
    const capSummary = cap
      ? walletSummary(catalog, wallet, purchase.date)
          .cards.find((c) => c.cardId === purchase.cardId)
          ?.caps.find((c) => c.key === cap.capKey)
      : undefined
    return {
      recorded: true,
      short: `Recorded ${money(purchase.amount)} on ${shortName}.`,
      text: `${formatBooking(purchase.amount, shortName, cap, bonus, milestones, credits, capSummary?.label ?? null, capSummary?.afterCap ?? null, addTotal)}${stale.length === 0 ? '' : ` ${capitalize(staleText(stale, 'its'))}, so this purchase from ${shortDate(purchase.date)} wasn't added to ${stale.length === 1 ? 'it' : 'them'}.`}${subscription === null ? '' : ` ${subscription}`} ${saved}`,
    }
  }
  return {
    recorded: false,
    short: null,
    text:
      stalePicksText(catalog, wallet, purchase.cardId, purchase.date) ??
      (stale.length > 0
        ? `Nothing was recorded: ${staleText(stale, possessive(shortName))}, and this purchase is from ${shortDate(purchase.date)}.`
        : null) ??
      (subscription === null
        ? `Nothing to track: ${shortName} has no spending cap, open welcome bonus, spend bonus or enrolled statement credit for this purchase, so the wallet wasn't changed.`
        : `${subscription} The wallet wasn't changed.`),
  }
}
