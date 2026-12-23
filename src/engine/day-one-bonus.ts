import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet, WalletCard } from '../schema/wallet.ts'
import { BILL_CATEGORIES } from './bills.ts'
import { addMonths, bonusStatus, type BonusStatus } from './bonus.ts'
import { offerChecked } from './checked.ts'
import { categoryMatches, usableAt } from './evaluate.ts'
import { openingOffer } from './opening-offer.ts'
import { addDays, daysBetween } from './periods.ts'
import type { Spending } from './renewal.ts'
import { bonusEligibility, repeatRuleSentence } from './repeat-bonus.ts'
import { countedLines, typicalSpendLines } from './simulate.ts'
import { cardValuation } from './valuation.ts'
import { cardFields, type CardInput } from './wallet-change.ts'
import { reachesMinimum } from './welcome-offers.ts'

type Terms = Pick<
  NonNullable<CardInput['bonus']>,
  'opened' | 'by' | 'spend' | 'points' | 'dollars' | 'spent'
>

type PlanInput = {
  catalog: Catalog
  wallet: Wallet
  id: string
  today: string
  terms?: Terms
  spending: Spending & { source?: 'edited' | 'applied' | 'mixed' }
}

function interval(today: string, deadline: string) {
  const start = new Date(today)
  const end = new Date(deadline)
  let whole =
    (end.getUTCFullYear() - start.getUTCFullYear()) * 12 +
    end.getUTCMonth() -
    start.getUTCMonth()
  if (addMonths(today, whole) > deadline) whole--
  const anchor = addMonths(today, whole)
  const days = daysBetween(anchor, addMonths(today, whole + 1))
  return { units: whole * days + daysBetween(anchor, deadline), days }
}

function finishDate(today: string, remaining: number, monthly: number) {
  const whole = Math.floor(remaining / monthly)
  const anchor = addMonths(today, whole)
  const days = daysBetween(anchor, addMonths(today, whole + 1))
  return addDays(anchor, Math.ceil(((remaining % monthly) * days) / monthly))
}

function forecastFor(
  { catalog, spending, today }: PlanInput,
  card: Card,
  status: BonusStatus,
) {
  if (
    status.state !== 'open' ||
    !status.deadline ||
    !status.remaining ||
    !status.spend ||
    status.deadline <= today
  )
    return null
  const empty = spending.lines.every((l) => l.monthly === 0)
  const typical = spending.typical || empty
  const lines = empty ? typicalSpendLines(catalog) : spending.lines
  const counted = new Set(countedLines(catalog, lines))
  const excluded = []
  const bills = []
  let all = 0
  let food = 0
  for (const line of lines) {
    const { merchant, label, monthly } = line
    if (monthly <= 0) continue
    if (
      !counted.has(line) ||
      merchant.source === 'none' ||
      !usableAt(card, merchant, 'US')
    ) {
      excluded.push({ label, monthly })
      continue
    }
    all += monthly
    const category = merchant.category
    if (
      categoryMatches('grocery', category) ||
      categoryMatches('dining', category)
    )
      food += monthly
    if (BILL_CATEGORIES.some((id) => categoryMatches(id, category)))
      bills.push({ label, monthly })
  }

  // Keeping the interval as a fraction avoids rounding a whole cent up twice.
  const { units, days } = interval(today, status.deadline)
  const monthsLeft = units / days
  const remaining = Math.round(status.remaining * 100)
  const target = status.spend
  function scenario(amount: number) {
    const cents = Math.round(amount * 100)
    const projectedCents = (cents * units) / days
    const projected = projectedCents / 100
    const reaches = Number.isInteger(monthsLeft)
      ? reachesMinimum(
          { spend: remaining / 100, months: monthsLeft },
          projected,
          monthsLeft,
        )
      : cents * units >= remaining * days
    return {
      monthly: cents / 100,
      projected: Math.round(projectedCents) / 100,
      percent: Math.min(100, (100 * (status.spent + projected)) / target),
      reaches,
      finish: reaches ? finishDate(today, remaining, cents) : null,
    }
  }
  return {
    source: typical
      ? ('typical' as const)
      : (spending.source ?? ('edited' as const)),
    monthsLeft,
    requiredMonthly: Math.ceil((remaining * days) / units) / 100,
    all: scenario(all),
    groceriesAndDining: scenario(food),
    bills,
    excluded,
    assumptions: [
      'Future spending may differ from this month.',
      'The estimate assumes these purchases qualify. The issuer decides which count.',
    ],
  }
}

function personalBonus(
  catalog: Catalog,
  card: Card,
  held: WalletCard | undefined,
  terms: Terms | undefined,
  today: string,
) {
  if (!terms) return held?.bonus
  if ('statementCredit' in terms || 'statement_credit' in terms)
    return undefined
  const saved = held?.bonus?.opened === terms.opened ? held.bonus : undefined
  // cardFields snapshots a published reward. A variable maximum needs explicit confirmation.
  if (
    openingOffer(catalog, card, terms.opened)?.varies &&
    terms.points === undefined &&
    terms.dollars === undefined &&
    saved?.points === undefined &&
    saved?.dollars === undefined
  )
    return undefined
  const fields = cardFields(
    catalog,
    card,
    held ?? null,
    { id: card.id, opened: terms.opened, bonus: terms },
    today,
  )
  return typeof fields === 'string' ? undefined : (fields.bonus ?? undefined)
}

export function bonusPlan(input: PlanInput) {
  const { catalog, wallet, id, today, terms } = input
  const card = catalog.cards.find((c) => c.id === id)
  if (!card) throw new Error('Unknown card')
  const offer = card.welcome_offer
  const held = wallet.cards.find((c) => c.id === id)
  const eligibility = held ? null : bonusEligibility(catalog, wallet, id, today)
  const bonus = personalBonus(catalog, card, held, terms, today)
  const rewardSource =
    bonus?.points !== undefined || bonus?.dollars !== undefined
      ? bonus
      : !bonus || offer?.varies
        ? undefined
        : offer
  const reward =
    rewardSource?.points !== undefined && rewardSource.dollars === undefined
      ? { points: rewardSource.points }
      : rewardSource?.dollars !== undefined && rewardSource.points === undefined
        ? { dollars: rewardSource.dollars }
        : null
  const holding: WalletCard = {
    id,
    activated: [],
    cap_usage: {},
    ...held,
    opened: bonus?.opened ?? held?.opened,
    bonus,
  }
  const preview = held
    ? wallet
    : { ...wallet, cards: [...wallet.cards, holding] }
  const valuation = cardValuation(catalog, preview, card)
  const calculated = bonusStatus(catalog, preview, holding, today)
  const status =
    calculated === null
      ? {
          state: 'incomplete' as const,
          cardId: id,
          opened: null,
          spent: 0,
          spend: null,
          deadline: null,
          remaining: null,
          daysLeft: null,
          value: null,
        }
      : !reward ||
          calculated.opened > today ||
          (calculated.deadline !== null &&
            calculated.deadline < calculated.opened)
        ? { ...calculated, state: 'incomplete' as const, value: null }
        : calculated
  return {
    status,
    reward,
    eligibility,
    repeatRule: offer ? repeatRuleSentence(catalog, card) : null,
    published: offer ? { offer, checked: offerChecked(card, catalog) } : null,
    valuation:
      reward?.points !== undefined ||
      (reward?.dollars !== undefined &&
        !bonus?.statement_credit &&
        valuation.pooledFrom === 'cash')
        ? valuation
        : null,
    dueToday: status.state === 'open' && status.daysLeft === 0,
    forecast: status.state === 'open' ? forecastFor(input, card, status) : null,
  }
}
