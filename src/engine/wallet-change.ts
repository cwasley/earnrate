import type { Card } from '../schema/card.ts'
import { CARD_NUMBER_LABEL, labelHasCardNumber } from '../schema/card-number.ts'
import type { Catalog } from '../schema/catalog.ts'
import { IsoDate } from '../schema/common.ts'
import {
  WALLET_VERSION,
  WalletSchema,
  WelcomeDollarsInput,
  WelcomePointsInput,
  type PastCard,
  type Wallet,
  type WalletCard,
} from '../schema/wallet.ts'
import { addMonths, bonusTerms, postedBeforeMet } from './bonus.ts'
import { picksAhead } from './dated-actions.ts'
import { cardOn, creditsOn } from './account-terms.ts'
import { capByKey } from './evaluate.ts'
import {
  openingDeadline,
  openingOffer,
  savedAtOffer,
  savedOffer,
} from './opening-offer.ts'
import {
  addDays,
  choicePeriod,
  daysBetween,
  isAnniversary,
  olderThan,
  periodKey,
  type Period,
} from './periods.ts'
import { creditKind } from './checkout.ts'
import { periodAmount, tracksUse } from './credits.ts'
import { creditName } from './rule-text.ts'
import {
  knownMemberships,
  searchCards,
  setupNotes,
  type SetupNote,
} from './setup.ts'
import {
  alreadyCounting,
  ANNIVERSARY,
  type Counted,
  countedName,
  CREDIT_PERIODS,
  CREDIT_THIS_PERIOD,
  idList,
  listed,
  money,
  periodKeyWords,
  shortCardName,
  shortDate,
} from './text.ts'
import { heldBefore, heldOn, listedPicks, nextChosen } from './wallet-on.ts'

// Node-free: earnrate.dev runs these on the wallet it keeps in the browser.

// The most a free night can be worth to someone, in dollars: past this it's
// surely a typo.
export const MAX_NIGHT_VALUE = 5000

export type CardInput = {
  id: string
  // YYYY-MM-DD the card was first saved; adding a card sets today, so only a
  // card put back after a removal gives it.
  added?: string
  checkoutLabel?: string | null // null goes back to the card's name
  picks?: Record<string, string[]> // choice id → option ids; [] clears one
  // The same for next quarter, once the issuer lets it be chosen.
  nextPicks?: Record<string, string[]>
  // Choice id → the day its picks counted from before they were cleared to
  // pick again, one at a time: the new ones count from it too.
  pickStarts?: Record<string, string>
  // The wallet's own chosen and next_chosen, with the periods they're for, when
  // a card is put back or two wallets are combined.
  chosen?: NonNullable<WalletCard['chosen']>
  nextChosen?: NonNullable<WalletCard['next_chosen']>
  anniversary?: string // MM-DD
  // YYYY-MM-DD the account opened, for intro rates; null removes it.
  opened?: string | null
  activated?: string[] // replaces the list
  // Cap key → dollars already spent on it this period, e.g. on a card added
  // partway through a quarter.
  capSpent?: Record<string, number>
  // Spend milestone id → dollars already spent on the card this period.
  milestoneSpent?: Record<string, number>
  // Statement credit ids the cardholder has enrolled in, or, for ones that
  // need no enrolling and free nights, says they use; replaces the list.
  enrolled?: string[]
  // Credit id → dollars of that credit already received this period.
  creditUsed?: Record<string, number>
  // Statement credit and free night ids the cardholder doesn't use;
  // replaces the list.
  skippedCredits?: string[]
  // Free night id → dollars a year it's worth to the cardholder, counted
  // instead of its point cap; null clears one. Others are kept.
  nightValues?: Record<string, number | null>
  // A supplied reward replaces both saved units. Null stops tracking.
  bonus?: {
    opened: string // YYYY-MM-DD the account opened
    spent?: number // dollars toward it so far
    spend?: number // dollars needed, when the offer differs
    by?: string // YYYY-MM-DD deadline, when the offer differs
    points?: number
    dollars?: number
    statementCredit?: boolean
    met?: string // YYYY-MM the spend was reached
    // A corrected opening date: keep the spending and any terms of the
    // person's own the wallet holds when the change is written, never a
    // caller's copy. Terms that are all the old date's offer become the new
    // date's; otherwise only a deadline that followed an offer's window moves.
    // A new date with no terms and no keepTerms does the same, but a deadline
    // of the person's own moves too.
    keepTerms?: boolean
  } | null
  // YYYY-MM the welcome bonus posted, or 'none' when the card never paid
  // one; null forgets it.
  bonusReceived?: string | null
}

// A card the person used to have. Months are YYYY-MM; bonusReceived is
// 'none' when it never paid a bonus, and bonusMet is the month a tracked
// bonus's spend was reached, carried over from the wallet.
export type PastCardInput = {
  id: string
  opened?: string
  closed?: string
  bonusReceived?: string
  bonusMet?: string
}

export const pastCardInputOf = (p: PastCard): PastCardInput => ({
  id: p.id,
  ...(p.opened === undefined ? {} : { opened: p.opened }),
  ...(p.closed === undefined ? {} : { closed: p.closed }),
  ...(p.bonus_received === undefined
    ? {}
    : {
        bonusReceived: p.bonus_received === false ? 'none' : p.bonus_received,
      }),
  ...(p.bonus_met === undefined ? {} : { bonusMet: p.bonus_met }),
})

const NO_BONUS = 'none'
const receivedOf = (month: string): string | false =>
  month === NO_BONUS ? false : month

type BonusFields = NonNullable<WalletCard['bonus']>

export type CardFields = {
  added?: string
  checkout_label?: string | null // null removes it
  anniversary?: string
  opened?: string | null // null removes it
  chosen?: { period: string; picks: Record<string, string[]> } | null // null removes it
  next_chosen?: NonNullable<WalletCard['next_chosen']> | null // null removes it
  activated?: string[]
  cap_usage?: Record<string, { period: string; spent: number }>
  milestone_usage?: Record<string, { period: string; spent: number }>
  enrolled?: string[]
  credit_usage?: Record<string, { period: string; used: number }>
  skipped_credits?: string[]
  night_values?: Record<string, number> // the whole map; {} removes it
  bonus?: BonusFields | null // null removes it
  bonus_received?: string | false | null // null removes it
}

export type WalletChange =
  | {
      ok: true
      wallet: Wallet
      fields: CardFields // what changed on the card, for file edits
      notes: SetupNote[] // what the changed card still needs
    }
  | { ok: false; error: string }

const failed = (error: string) => ({ ok: false as const, error })

export function findCatalogCard(
  catalog: Catalog,
  id: string,
  today: string,
): Card | string {
  const card = catalog.cards.find((c) => c.id === id)
  if (card) return card
  const near = searchCards(catalog, id, null, today).cards.map((c) => c.id)
  return near.length > 0
    ? `No card '${id}' in earnrate. Closest: ${idList(near)}.`
    : `No card '${id}' in earnrate. Search the catalog to find its id.`
}

const isDate = (d: string) => IsoDate.safeParse(d).success
const positive = (n: number) => Number.isFinite(n) && n > 0

function pickKey(card: Card, today: string): string | null {
  const period = choicePeriod(card)
  return period === null ? null : periodKey(period, today, null)
}

// The deadline as long after `to` as `by` is after `from`: in months when it's
// a whole number of them, in days otherwise.
function movedDeadline(by: string, from: string, to: string): string {
  const month = (date: string) =>
    Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7))
  const months = month(by) - month(from)
  return months > 0 && addMonths(from, months) === by
    ? addMonths(to, months)
    : addDays(to, daysBetween(from, by))
}

export function cardFields(
  catalog: Catalog,
  card: Card,
  held: WalletCard | null,
  input: CardInput,
  today: string,
  savedBonus?: WalletCard['bonus'],
): CardFields | string {
  const problems: string[] = []
  const fields: CardFields = {}
  if (input.added !== undefined) {
    if (!isDate(input.added))
      problems.push(`"${input.added}" isn't a date. Use YYYY-MM-DD.`)
    else if (input.added > today)
      problems.push('The day the card was added is in the future.')
    fields.added = input.added
  }
  if (input.checkoutLabel === null) fields.checkout_label = null
  else if (input.checkoutLabel !== undefined) {
    if (input.checkoutLabel.trim() === '')
      problems.push('The checkout label is empty.')
    if (labelHasCardNumber(input.checkoutLabel))
      problems.push(CARD_NUMBER_LABEL)
    fields.checkout_label = input.checkoutLabel.trim()
  }
  if (input.anniversary !== undefined) {
    if (!isAnniversary(input.anniversary)) {
      problems.push(
        `"${input.anniversary}" isn't an anniversary. Use MM-DD, like 03-15.`,
      )
    }
    fields.anniversary = input.anniversary
  }
  if (input.opened === null) fields.opened = null
  else if (input.opened !== undefined) {
    if (!isDate(input.opened))
      problems.push(`"${input.opened}" isn't a date. Use YYYY-MM-DD.`)
    else if (input.opened > today)
      problems.push("The account's opening date is in the future.")
    fields.opened = input.opened
  }
  if (input.activated !== undefined) {
    const needing = card.rules
      .filter((r) => r.requires?.activation)
      .map((r) => r.id)
    for (const id of input.activated) {
      if (!needing.includes(id)) {
        problems.push(
          card.credits.some((c) => c.id === id)
            ? `'${id}' is a credit on ${card.id}, not a rule: mark it with enrolled.`
            : needing.length > 0
              ? `'${id}' isn't a ${card.id} rule that needs activating. Those are: ${idList(needing)}.`
              : `${card.id} has no rules that need activating.`,
        )
      }
      // The to-do reminds from the day activation opens, and a mark saved
      // before then would end that reminder.
      const opens = card.rules.find((r) => r.id === id)?.activate_from
      if (
        opens !== undefined &&
        opens > today &&
        !(held?.activated.includes(id) ?? false)
      )
        problems.push(
          `'${id}' can't be activated until ${shortDate(opens)}; mark it once you have.`,
        )
    }
    fields.activated = [...new Set(input.activated)]
  }
  // The picks in force today, which may have been made ahead: saving over
  // either set must not lose or bring back the other's.
  const base = held && heldBefore(card, held, today)
  const on = base && heldOn(card, base, today)
  const checkPicks = (given: Record<string, string[]>) => {
    for (const [choiceId, picks] of Object.entries(given)) {
      const choice = card.choices.find((c) => c.id === choiceId)
      if (!choice) {
        problems.push(
          card.choices.length > 0
            ? `${card.id} has no '${choiceId}' pick. Its picks are: ${idList(card.choices.map((c) => c.id))}.`
            : `${card.id} has no categories to pick.`,
        )
        continue
      }
      const options = Object.keys(choice.options)
      for (const p of picks) {
        if (!options.includes(p)) {
          problems.push(
            `'${p}' isn't a ${choiceId} option for ${card.id}. Options: ${idList(options)}.`,
          )
        }
      }
      if (picks.length > choice.pick) {
        problems.push(
          `${choiceId} takes ${choice.pick === 1 ? '1 pick' : `up to ${String(choice.pick)} picks`}, not ${String(picks.length)}.`,
        )
      }
    }
  }
  if (input.picks !== undefined) {
    const given = input.picks
    checkPicks(given)
    const period = pickKey(card, today)
    if (period === null) {
      problems.push(
        `${card.id} has picks on different schedules; edit the wallet by hand.`,
      )
    } else if (
      base !== held &&
      held?.chosen &&
      picksAhead(catalog, card.id, today) === null
    ) {
      problems.push(
        `${shortCardName(card.name)} already has its picks for ${periodKeyWords(held.chosen.period)}, so none were saved for ${periodKeyWords(period)}.`,
      )
    } else {
      const kept = on?.chosen?.period === period ? on.chosen.picks : {}
      const saved = base?.next_chosen
      const same = saved?.period === period ? saved : undefined
      // Picks made late and still waiting: a change keeps their day.
      const lateDay = (id: string) => {
        const day = same?.picks[id] ? same.starts?.[id] : input.pickStarts?.[id]
        return !kept[id] &&
          day !== undefined &&
          day > today &&
          pickKey(card, day) === period
          ? day
          : undefined
      }
      const late = Object.entries(given).flatMap(([id, ids]) => {
        const day = lateDay(id)
        return day ? [{ id, day, ids: [...new Set(ids)] }] : []
      })
      const now = Object.fromEntries(
        Object.entries(given).filter(([id]) => !late.some((l) => l.id === id)),
      )
      let was = saved
      if (late.length > 0) {
        const all = {
          ...same?.picks,
          ...Object.fromEntries(late.map((l) => [l.id, l.ids])),
        }
        fields.next_chosen = nextChosen(
          period,
          Object.fromEntries(
            Object.entries(all).filter(([, ids]) => ids.length > 0),
          ),
          {
            ...same?.starts,
            ...Object.fromEntries(late.map((l) => [l.id, l.day])),
          },
        )
        was = fields.next_chosen ?? undefined
      }
      if (late.length === 0 || Object.keys(now).length > 0) {
        const picks = Object.fromEntries(
          Object.entries({ ...kept, ...now }).filter(
            ([, ids]) => ids.length > 0,
          ),
        )
        fields.chosen = Object.keys(picks).length > 0 ? { period, picks } : null
        if (was?.period === period) {
          const { next_chosen: _, ...rest } = base ?? newHolding(card.id)
          const ahead = heldOn(
            card,
            { ...rest, next_chosen: was },
            today,
          ).next_chosen
          const waiting = Object.entries(ahead?.picks ?? {}).filter(
            ([id]) => !Object.hasOwn(now, id) && !Object.hasOwn(picks, id),
          )
          // With none waiting, the last period's stay for its own purchases.
          const last =
            base?.chosen && base.chosen.period < period ? base.chosen : null
          fields.next_chosen =
            nextChosen(period, Object.fromEntries(waiting), ahead?.starts) ??
            (fields.chosen ? last : null)
        } else if (was && was.period < period && !fields.chosen)
          fields.next_chosen = null
      }
    }
  }
  if (input.chosen !== undefined) {
    const { period, picks } = input.chosen
    const listed = card.choices
      .map((c): [string, string[]] => [c.id, listedPicks(c, picks[c.id] ?? [])])
      .filter(([, ids]) => ids.length > 0)
    if (listed.length > 0)
      fields.chosen = { period, picks: Object.fromEntries(listed) }
  }
  if (input.nextChosen !== undefined && base === held) {
    fields.next_chosen = input.nextChosen
    if (on?.chosen && on !== held && fields.chosen === undefined)
      fields.chosen = on.chosen
  }
  if (input.nextPicks !== undefined) {
    const given = input.nextPicks
    const ahead = picksAhead(catalog, card.id, today)
    if (ahead === null)
      problems.push(`${card.id} has no categories to pick ahead.`)
    else if (!ahead.open)
      problems.push(
        `${card.id}'s categories for next quarter can be picked from ${shortDate(ahead.from)}.`,
      )
    else {
      checkPicks(given)
      const { period, quarterStart, starts } = ahead
      const was = fields.next_chosen ?? base?.next_chosen
      const before = was?.period === period ? was : undefined
      const picks = Object.entries({ ...before?.picks, ...given })
        .filter(([, ids]) => ids.length > 0)
        .map(([id, ids]): [string, string[]] => [id, [...new Set(ids)]])
      const days = picks.flatMap(([id]): [string, string][] => {
        // A change corrects what was saved: the choice keeps its first day.
        const first = input.pickStarts?.[id]
        const day = before?.picks[id]
          ? before.starts?.[id]
          : first !== undefined &&
              first >= quarterStart &&
              first <= (starts ?? quarterStart)
            ? first
            : starts
        return day && day !== quarterStart ? [[id, day]] : []
      })
      fields.next_chosen = nextChosen(
        period,
        Object.fromEntries(picks),
        Object.fromEntries(days),
      )
      if (on?.chosen && on !== held && fields.chosen === undefined)
        fields.chosen = on.chosen
    }
  }
  // Saving either set beside a later one moves both.
  if (
    base !== held &&
    (input.picks !== undefined || input.nextPicks !== undefined)
  ) {
    if (fields.chosen === undefined) fields.chosen = base?.chosen ?? null
    if (fields.next_chosen === undefined)
      fields.next_chosen = base?.next_chosen ?? null
  }
  // Another device, its day already turned, may be counting the next period.
  const counting = (
    what: Counted,
    kind: Period,
    saved: { period: string } | undefined,
    period: string,
    anniversary: string | null,
  ): boolean => {
    if (!olderThan(saved, period)) return false
    // A corrected anniversary can leave a later year on file.
    if (
      kind === 'cardmember_year' &&
      saved.period !== periodKey(kind, addDays(today, 1), anniversary)
    )
      return false
    const [later, now] =
      kind === 'cardmember_year'
        ? ['the next year', 'this one']
        : [periodKeyWords(saved.period), periodKeyWords(period)]
    const problem = `${alreadyCounting('Its', [countedName(what)], later)}, so nothing was saved for ${now}.`
    if (!problems.includes(problem)) problems.push(problem)
    return true
  }
  if (input.capSpent !== undefined) {
    const usage = { ...held?.cap_usage }
    const anniversary = fields.anniversary ?? held?.anniversary ?? null
    for (const [key, spent] of Object.entries(input.capSpent)) {
      const cap = capByKey(card, key)
      if (!cap) {
        const keys = [
          ...card.caps.map((c) => c.id),
          ...card.rules
            .filter((r) => typeof r.cap === 'object')
            .map((r) => r.id),
        ]
        problems.push(
          keys.length > 0
            ? `${card.id} has no cap '${key}'. Its caps are: ${idList(keys)}.`
            : `${card.id} has no spending caps.`,
        )
        continue
      }
      if (!(spent >= 0)) problems.push('Spending on a cap must be $0 or more.')
      const period = periodKey(cap.period, today, anniversary)
      if (period === null) {
        problems.push(
          `The '${key}' cap resets on the card's ${ANNIVERSARY}, so add the ${ANNIVERSARY} too.`,
        )
        continue
      }
      if (
        counting({ kind: 'cap' }, cap.period, usage[key], period, anniversary)
      )
        continue
      usage[key] = { period, spent }
    }
    fields.cap_usage = usage
  }
  if (input.milestoneSpent !== undefined) {
    const usage = { ...held?.milestone_usage }
    const anniversary = fields.anniversary ?? held?.anniversary ?? null
    for (const [id, spent] of Object.entries(input.milestoneSpent)) {
      const milestone = card.milestones.find((m) => m.id === id)
      if (!milestone) {
        problems.push(
          card.milestones.length > 0
            ? `${card.id} has no spend bonus '${id}'. Its milestones are: ${idList(card.milestones.map((m) => m.id))}.`
            : `${card.id} has no spend bonuses.`,
        )
        continue
      }
      if (!(spent >= 0))
        problems.push('Spending toward a spend bonus must be $0 or more.')
      const period = periodKey(milestone.period, today, anniversary)
      if (period === null) {
        problems.push(
          `The '${id}' spend bonus resets on the card's ${ANNIVERSARY}, so add the ${ANNIVERSARY} too.`,
        )
        continue
      }
      if (
        counting(
          { kind: 'milestone' },
          milestone.period,
          usage[id],
          period,
          anniversary,
        )
      )
        continue
      usage[id] = { period, spent }
    }
    fields.milestone_usage = usage
  }
  const { credits } = cardOn(catalog, card, today)
  // Free nights are marked used or skipped beside the credits.
  const unknownCredit = (id: string) => {
    const ids = [
      ...credits.map((c) => c.id),
      ...card.free_nights.map((n) => n.id),
    ]
    if (ids.includes(id)) return
    const what =
      card.free_nights.length === 0
        ? 'credits are'
        : credits.length === 0
          ? 'free nights are'
          : 'credits and free nights are'
    problems.push(
      ids.length > 0
        ? `${card.id} has no credit '${id}'. Its ${what}: ${idList(ids)}.`
        : `${card.id} has no statement credits.`,
    )
  }
  if (input.enrolled !== undefined) {
    input.enrolled.forEach(unknownCredit)
    fields.enrolled = [...new Set(input.enrolled)]
  }
  if (input.skippedCredits !== undefined) {
    input.skippedCredits.forEach(unknownCredit)
    fields.skipped_credits = [...new Set(input.skippedCredits)]
  }
  if (input.nightValues !== undefined) {
    const values: Record<string, number> = { ...held?.night_values }
    const cleared = new Set<string>()
    for (const [id, dollars] of Object.entries(input.nightValues)) {
      if (!card.free_nights.some((n) => n.id === id)) {
        problems.push(
          card.free_nights.length > 0
            ? `${card.id} has no free night '${id}'. Its free nights are: ${idList(card.free_nights.map((n) => n.id))}.`
            : `${card.id} has no yearly free night.`,
        )
        continue
      }
      if (dollars === null) {
        cleared.add(id)
        continue
      }
      if (!(dollars > 0 && dollars <= MAX_NIGHT_VALUE)) {
        problems.push(
          `What a free night is worth to you must be more than $0 and at most ${money(MAX_NIGHT_VALUE)}.`,
        )
        continue
      }
      values[id] = dollars
      // Saying what a night is worth says it's used, even beside an enrolled
      // list that leaves it out, unless this change says it isn't used.
      if (!(input.skippedCredits ?? []).includes(id)) {
        const enrolled = fields.enrolled ?? held?.enrolled ?? []
        if (!enrolled.includes(id)) fields.enrolled = [...enrolled, id]
      }
      if (input.skippedCredits === undefined) {
        const skipped = fields.skipped_credits ?? held?.skipped_credits ?? []
        if (skipped.includes(id))
          fields.skipped_credits = skipped.filter((s) => s !== id)
      }
    }
    fields.night_values = Object.fromEntries(
      Object.entries(values).filter(([id]) => !cleared.has(id)),
    )
  }
  if (input.creditUsed !== undefined) {
    const usage = { ...held?.credit_usage }
    const anniversary = fields.anniversary ?? held?.anniversary ?? null
    const own = creditsOn(
      catalog,
      card,
      withFields(held ?? newHolding(card.id), fields),
      today,
    )
    for (const [id, used] of Object.entries(input.creditUsed)) {
      // Its amount can depend on when the account opened.
      const credit =
        own.find((c) => c.id === id) ?? credits.find((c) => c.id === id)
      if (!credit) {
        problems.push(
          credits.length > 0
            ? `${card.id} has no credit '${id}'. Its credits are: ${idList(credits.map((c) => c.id))}.`
            : `${card.id} has no statement credits.`,
        )
        continue
      }
      // Paid in full each period: what's used of it isn't kept.
      if (!tracksUse(credit)) continue
      const period = periodKey(credit.period, today, anniversary)
      const most = periodAmount(credit, period)
      if (!(used >= 0 && used <= most))
        problems.push(
          `The '${id}' credit is ${money(most)} ${most === credit.amount ? CREDIT_PERIODS[credit.period] : CREDIT_THIS_PERIOD[credit.period]}, so what's used must be $0 to ${money(most)}.`,
        )
      if (period === null) {
        problems.push(
          `The '${id}' credit resets on the card's ${ANNIVERSARY}, so add the ${ANNIVERSARY} too.`,
        )
        continue
      }
      if (
        counting(
          {
            kind: 'credit',
            name: creditName(catalog, credit),
            called: creditKind(catalog, card, credit).called,
          },
          credit.period,
          usage[id],
          period,
          anniversary,
        )
      )
        continue
      usage[id] = { period, used }
    }
    fields.credit_usage = usage
  }
  const b = savedBonus ?? input.bonus
  const validOpening = !!b && isDate(b.opened)
  if (b) {
    if (!validOpening)
      problems.push(`"${b.opened}" isn't a date. Use YYYY-MM-DD.`)
    else if (b.opened > today)
      problems.push("The account's opening date is in the future.")
    if (b.spent !== undefined && (!Number.isFinite(b.spent) || b.spent < 0))
      problems.push('Spending toward the bonus must be $0 or more.')
    if (b.met !== undefined) {
      const problem = monthProblem(b.met, today)
      if (problem) problems.push(problem)
    }
  }
  if (savedBonus) fields.bonus = savedBonus
  else if (b === null) fields.bonus = null
  else if (b !== undefined) {
    // The terms are saved with the bonus, so a later change to the published
    // offer, or a wallet exported and imported again, keeps the user's own.
    const offer = openingOffer(catalog, card, b.opened)
    const dateOnly =
      input.bonus?.keepTerms !== true &&
      held?.bonus !== undefined &&
      held.bonus.opened !== b.opened &&
      b.spend === undefined &&
      b.by === undefined &&
      b.points === undefined &&
      b.dollars === undefined &&
      input.bonus?.statementCredit === undefined
    const saved =
      dateOnly || input.bonus?.keepTerms === true ? held?.bonus : undefined
    const savedAt =
      saved &&
      (savedOffer(catalog, card, saved, today) ??
        openingOffer(catalog, card, saved.opened))
    const refilled =
      offer !== undefined &&
      saved !== undefined &&
      savedAt !== undefined &&
      savedAtOffer(catalog, card, savedAt, saved)
    const kept = refilled ? undefined : saved
    if (
      input.bonus?.keepTerms === true &&
      (b.spend !== undefined ||
        b.by !== undefined ||
        b.points !== undefined ||
        b.dollars !== undefined ||
        input.bonus.statementCredit !== undefined)
    )
      problems.push('Keeping the saved terms takes no new ones.')
    const before =
      kept ?? (held?.bonus?.opened === b.opened ? held.bonus : undefined)
    // The offer whose window the kept deadline follows: the one public on the
    // saved date, or the card's own, which older versions saved for any date.
    const keptOffer =
      kept === undefined || kept.opened === b.opened
        ? undefined
        : [savedAt, card.welcome_offer].find(
            (o) =>
              o !== undefined &&
              openingDeadline(catalog, card, o, kept.opened) === kept.by,
          )
    const windowOf = keptOffer ?? offer
    const spent = b.spent ?? held?.bonus?.spent ?? 0
    const spend = b.spend ?? before?.spend ?? offer?.spend
    const by =
      b.by ??
      (keptOffer
        ? undefined
        : dateOnly && validOpening && kept?.by !== undefined
          ? movedDeadline(kept.by, kept.opened, b.opened)
          : before?.by) ??
      (validOpening && windowOf
        ? openingDeadline(catalog, card, windowOf, b.opened)
        : undefined)
    const override = b.points !== undefined || b.dollars !== undefined
    const savedReward =
      before?.points !== undefined || before?.dollars !== undefined
        ? before
        : undefined
    const statementCredit = override
      ? input.bonus?.statementCredit
      : savedReward?.statement_credit
    if (input.bonus?.statementCredit && b.dollars === undefined)
      problems.push('A fixed statement credit needs a dollar reward.')
    const reward = override ? b : (savedReward ?? offer)
    const { points, dollars } = reward ?? {}
    if (!offer && (spend === undefined || by === undefined))
      problems.push(
        'Without a published welcome offer, give the spending needed and deadline.',
      )
    if (b.points !== undefined && b.dollars !== undefined)
      problems.push('Give the welcome reward in points or dollars, not both.')
    if (b.points !== undefined && card.currency === 'cash')
      problems.push('Give the welcome reward for a cash back card in dollars.')
    if (
      b.points !== undefined &&
      !WelcomePointsInput.safeParse(b.points).success
    )
      problems.push(
        'Give a whole number of points or miles from 1 to 999,999,999.',
      )
    if (
      b.dollars !== undefined &&
      !WelcomeDollarsInput.safeParse(b.dollars).success
    )
      problems.push(
        'Give a welcome reward from $0.01 to $9,999,999.99 in whole cents.',
      )
    if (
      (b.spend !== undefined && !positive(b.spend)) ||
      (override && spend !== undefined && !positive(spend))
    )
      problems.push('The spending needed must be more than $0.')
    const met = b.met ?? held?.bonus?.met
    fields.bonus = {
      opened: b.opened,
      spent,
      ...(spend === undefined ? {} : { spend }),
      ...(by === undefined ? {} : { by }),
      ...(points === undefined ? {} : { points }),
      ...(dollars === undefined ? {} : { dollars }),
      ...(statementCredit ? { statement_credit: true } : {}),
      ...(met === undefined ? {} : { met }),
    }
  }
  if (fields.bonus) {
    const { spent, met } = fields.bonus
    const { spend, by } = validOpening
      ? bonusTerms(catalog, card, fields.bonus)
      : fields.bonus
    if (by !== undefined && (!isDate(by) || by < fields.bonus.opened))
      problems.push(`"${by}" isn't a deadline on or after the opening date.`)
    if (
      met !== undefined &&
      ((held?.bonus?.met !== undefined && met !== held.bonus.met) ||
        (validOpening && met < fields.bonus.opened.slice(0, 7)) ||
        (by !== undefined && isDate(by) && met > by.slice(0, 7)) ||
        (spend !== undefined && spent < spend))
    )
      problems.push(
        'These terms conflict with the month the bonus spending was reached.',
      )
  }
  if (input.bonusReceived === null) fields.bonus_received = null
  else if (input.bonusReceived !== undefined) {
    const month = receivedOf(input.bonusReceived)
    const problem = month === false ? null : monthProblem(month, today)
    if (problem) problems.push(problem)
    fields.bonus_received = month
  }
  const opened =
    fields.opened === undefined ? (held?.opened ?? null) : fields.opened
  const bonusOpened =
    fields.bonus === undefined
      ? (held?.bonus?.opened ?? null)
      : fields.bonus?.opened
  if (opened !== null && bonusOpened != null && opened !== bonusOpened)
    problems.push(
      `The card's opening date (${opened}) and its welcome bonus's (${bonusOpened}) differ; give the same date for both.`,
    )
  return problems.length > 0 ? problems.join('\n') : fields
}

const newHolding = (id: string): WalletCard => ({
  id,
  cap_usage: {},
  activated: [],
})

const withFields = (
  {
    bonus,
    checkout_label,
    opened,
    night_values,
    chosen,
    next_chosen,
    bonus_received,
    ...held
  }: WalletCard,
  f: CardFields,
): WalletCard => ({
  ...held,
  ...(bonus_received !== undefined && f.bonus_received === undefined
    ? { bonus_received }
    : {}),
  ...(f.bonus_received != null ? { bonus_received: f.bonus_received } : {}),
  ...(night_values !== undefined && f.night_values === undefined
    ? { night_values }
    : {}),
  ...(f.night_values !== undefined && Object.keys(f.night_values).length > 0
    ? { night_values: f.night_values }
    : {}),
  ...(opened !== undefined && f.opened === undefined ? { opened } : {}),
  ...(f.opened ? { opened: f.opened } : {}),
  ...(bonus && f.bonus === undefined ? { bonus } : {}),
  ...(checkout_label !== undefined && f.checkout_label === undefined
    ? { checkout_label }
    : {}),
  ...(f.checkout_label ? { checkout_label: f.checkout_label } : {}),
  ...(f.anniversary === undefined ? {} : { anniversary: f.anniversary }),
  ...(chosen && f.chosen === undefined ? { chosen } : {}),
  ...(f.chosen ? { chosen: f.chosen } : {}),
  ...(next_chosen && f.next_chosen === undefined ? { next_chosen } : {}),
  ...(f.next_chosen ? { next_chosen: f.next_chosen } : {}),
  ...(f.activated === undefined ? {} : { activated: f.activated }),
  ...(f.cap_usage === undefined ? {} : { cap_usage: f.cap_usage }),
  ...(f.milestone_usage === undefined
    ? {}
    : { milestone_usage: f.milestone_usage }),
  ...(f.enrolled === undefined ? {} : { enrolled: f.enrolled }),
  ...(f.credit_usage === undefined ? {} : { credit_usage: f.credit_usage }),
  ...(f.skipped_credits === undefined
    ? {}
    : { skipped_credits: f.skipped_credits }),
  ...(f.bonus ? { bonus: f.bonus } : {}),
  ...(f.added === undefined ? {} : { added: f.added }),
})

// `wallet` is null when there isn't one yet; adding a card starts it.
export function addToWallet(
  catalog: Catalog,
  wallet: Wallet | null,
  input: CardInput,
  today: string,
  savedBonus?: WalletCard['bonus'],
): WalletChange {
  const card = findCatalogCard(catalog, input.id, today)
  if (typeof card === 'string') return failed(card)
  if (wallet?.cards.some((c) => c.id === card.id)) {
    return failed(`${card.id} is already in the wallet. Update it instead.`)
  }
  const given = cardFields(catalog, card, null, input, today, savedBonus)
  if (typeof given === 'string') return failed(given)
  const fields: CardFields = { added: today, ...given }
  const held = withFields(newHolding(card.id), fields)
  const next: Wallet = wallet
    ? { ...wallet, cards: [...wallet.cards, held] }
    : {
        version: WALLET_VERSION,
        valuations: {},
        memberships: [],
        cards: [held],
      }
  if (savedBonus && !WalletSchema.safeParse(next).success)
    return failed('The saved card is invalid.')
  return {
    ok: true,
    wallet: next,
    fields,
    notes: setupNotes(catalog, next, held, today),
  }
}

export function updateInWallet(
  catalog: Catalog,
  wallet: Wallet,
  input: CardInput,
  today: string,
): WalletChange {
  const held = wallet.cards.find((c) => c.id === input.id)
  const card = catalog.cards.find((c) => c.id === input.id)
  if (!held || !card) {
    return failed(
      `${input.id} isn't in the wallet. Cards: ${idList(wallet.cards.map((c) => c.id))}.`,
    )
  }
  const fields = cardFields(catalog, card, held, input, today)
  if (typeof fields === 'string') return failed(fields)
  if (Object.keys(fields).length === 0) return failed('Nothing to change.')
  const updated = withFields(held, fields)
  const next = {
    ...wallet,
    cards: wallet.cards.map((c) => (c.id === held.id ? updated : c)),
  }
  return {
    ok: true,
    wallet: next,
    fields,
    notes: setupNotes(catalog, next, updated, today),
  }
}

// With `keep`, the card stays in the wallet's card history, closed this
// month, for issuers' repeat-bonus rules.
export function removeFromWallet(
  wallet: Wallet,
  id: string,
  keep: { today: string } | null = null,
): WalletChange {
  const held = wallet.cards.find((c) => c.id === id)
  if (!held) {
    return failed(
      `${id} isn't in the wallet. Cards: ${idList(wallet.cards.map((c) => c.id))}.`,
    )
  }
  const cards = wallet.cards.filter((c) => c.id !== id)
  return {
    ok: true,
    wallet: keep
      ? {
          ...wallet,
          cards,
          past_cards: [
            ...(wallet.past_cards ?? []),
            pastFromHeld(held, keep.today),
          ],
        }
      : { ...wallet, cards },
    fields: {},
    notes: [],
  }
}

export function pastFromHeld(held: WalletCard, today: string): PastCard {
  const opened = (held.opened ?? held.bonus?.opened)?.slice(0, 7)
  return {
    id: held.id,
    ...(opened === undefined ? {} : { opened }),
    closed: today.slice(0, 7),
    ...(held.bonus_received === undefined || postedBeforeMet(held)
      ? {}
      : { bonus_received: held.bonus_received }),
    ...(held.bonus?.met === undefined ? {} : { bonus_met: held.bonus.met }),
  }
}

const isMonth = (m: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m)

function monthProblem(month: string, today: string): string | null {
  if (!isMonth(month)) return `"${month}" isn't a month. Use YYYY-MM.`
  if (month > today.slice(0, 7)) return `${month} is in the future.`
  return null
}

// The cards the person used to have, replacing the list; [] clears it.
export function withPastCards(
  catalog: Catalog,
  wallet: Wallet,
  list: PastCardInput[],
  today: string,
): WalletChange {
  const problems: string[] = []
  const past: PastCard[] = []
  for (const p of list) {
    if (!catalog.cards.some((c) => c.id === p.id)) {
      const found = findCatalogCard(catalog, p.id, today)
      problems.push(typeof found === 'string' ? found : `No card '${p.id}'.`)
      continue
    }
    const received =
      p.bonusReceived === undefined ? undefined : receivedOf(p.bonusReceived)
    for (const m of [p.opened, p.closed, received, p.bonusMet])
      if (typeof m === 'string') {
        const problem = monthProblem(m, today)
        if (problem) problems.push(`${p.id}: ${problem}`)
      }
    if (p.opened && p.closed && p.closed < p.opened)
      problems.push(
        `${p.id}: closed (${p.closed}) is before opened (${p.opened}).`,
      )
    if (p.opened && typeof received === 'string' && received < p.opened)
      problems.push(
        `${p.id}: the bonus (${received}) is before the card opened (${p.opened}).`,
      )
    // A tracked bonus's met month carries over while the card stays listed,
    // for callers that leave it out.
    const met =
      p.bonusMet ??
      (wallet.past_cards ?? []).find(
        (c) =>
          c.id === p.id && c.opened === p.opened && c.bonus_met !== undefined,
      )?.bonus_met
    past.push({
      id: p.id,
      ...(p.opened === undefined ? {} : { opened: p.opened }),
      ...(p.closed === undefined ? {} : { closed: p.closed }),
      ...(received === undefined ? {} : { bonus_received: received }),
      ...(met === undefined ? {} : { bonus_met: met }),
    })
  }
  if (problems.length > 0) return failed(problems.join('\n'))
  const { past_cards: _, ...rest } = wallet
  return {
    ok: true,
    wallet: past.length > 0 ? { ...rest, past_cards: past } : rest,
    fields: {},
    notes: [],
  }
}

// The card history may list a card the wallet holds now (closed and opened
// again); set_card_history and `earnrate history` say so in one line.
export function heldInHistoryLine(
  catalog: Catalog,
  wallet: Wallet,
  ids: string[],
): string | null {
  const held = [...new Set(ids)].filter((id) =>
    wallet.cards.some((c) => c.id === id),
  )
  if (held.length === 0) return null
  const names = held.map(
    (id) => catalog.cards.find((c) => c.id === id)?.name ?? id,
  )
  const one = held.length === 1
  return `${listed(names)} ${one ? 'is' : 'are'} in your wallet now, so offer answers treat ${one ? 'it' : 'them'} as held.`
}

export function withMemberships(
  catalog: Catalog,
  wallet: Wallet,
  memberships: string[],
): WalletChange {
  const known = knownMemberships(catalog)
  const unknown = memberships.filter((m) => !known.includes(m))
  if (unknown.length > 0) {
    return failed(
      `No card uses ${unknown.map((m) => `'${m}'`).join(', ')}. Memberships earnrate knows: ${idList(known)}.`,
    )
  }
  return {
    ok: true,
    wallet: { ...wallet, memberships: [...new Set(memberships)] },
    fields: {},
    notes: [],
  }
}

// Issuers to leave out of next-card answers. [] clears the list.
export function withSkippedIssuers(
  catalog: Catalog,
  wallet: Wallet,
  issuers: string[],
): WalletChange {
  const known = [...new Set(catalog.cards.map((c) => c.issuer))].sort()
  const unknown = issuers.filter((i) => !known.includes(i))
  if (unknown.length > 0)
    return failed(
      `No card earnrate knows is from ${unknown.map((i) => `'${i}'`).join(', ')}. Banks: ${idList(known)}.`,
    )
  const { skipped_issuers: _, ...rest } = wallet
  const list = [...new Set(issuers)]
  return {
    ok: true,
    wallet: list.length > 0 ? { ...rest, skipped_issuers: list } : rest,
    fields: {},
    notes: [],
  }
}

// Point values in cents per point, by currency id; null goes back to
// earnrate's default for that currency.
export function withValuations(
  catalog: Catalog,
  wallet: Wallet,
  changes: Record<string, number | null>,
): WalletChange {
  const unknown = Object.keys(changes).filter(
    (id) => !catalog.currencies.some((c) => c.id === id),
  )
  if (unknown.length > 0)
    return failed(
      `Unknown currency ${unknown.map((id) => `'${id}'`).join(', ')}. Currencies: ${idList(catalog.currencies.map((c) => c.id))}.`,
    )
  const odd = Object.entries(changes).filter(
    ([, cents]) => cents !== null && !(cents > 0 && cents <= MAX_CENTS),
  )
  if (odd.length > 0)
    return failed(
      `A point is worth more than 0¢ and at most ${String(MAX_CENTS)}¢; check ${odd.map(([id]) => id).join(', ')}.`,
    )
  // A value set again keeps its place, so an export after a set and a
  // restore matches the one before; a new one goes last.
  type Value = Wallet['valuations'][string]
  const valuations: Wallet['valuations'] = Object.fromEntries([
    ...Object.entries(wallet.valuations).flatMap(
      ([id, old]): [string, Value][] => {
        if (!(id in changes)) return [[id, old]]
        const cents = changes[id]
        return cents === null || cents === undefined ? [] : [[id, cents]]
      },
    ),
    ...Object.entries(changes).flatMap(([id, cents]): [string, Value][] =>
      cents === null || id in wallet.valuations ? [] : [[id, cents]],
    ),
  ])
  return { ok: true, wallet: { ...wallet, valuations }, fields: {}, notes: [] }
}

// Higher than any program's points are worth, even transferred.
const MAX_CENTS = 5

// Point values keyed the way people say them ("ur", "Ultimate Rewards",
// "Chase points"), turned into currency ids. A key that could mean more
// than one currency is refused rather than guessed.
export function currencyChanges(
  catalog: Catalog,
  changes: Record<string, number | null>,
):
  | { ok: true; changes: Record<string, number | null> }
  | { ok: false; error: string } {
  const out: Record<string, number | null> = {}
  for (const [key, cents] of Object.entries(changes)) {
    const matches = currenciesFor(catalog, key)
    const only = matches[0]
    if (matches.length > 1)
      return failed(
        `'${key}' could be ${matches.map((c) => `${c.id} (${c.name})`).join(' or ')}; give the currency id.`,
      )
    if (only === undefined)
      return failed(
        `Unknown currency '${key}'. Currencies: ${catalog.currencies.map((c) => `${c.id} (${c.name})`).join(', ')}.`,
      )
    if (only.id in out)
      return failed(`More than one value was given for ${only.name}.`)
    out[only.id] = cents
  }
  return { ok: true, changes: out }
}

const IGNORED_WORDS = new Set(['points', 'point', 'pts', 'miles', 'mile'])

const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w !== '' && !IGNORED_WORDS.has(w))

const sameWords = (a: string[], b: string[]) =>
  a.length === b.length && a.every((w, i) => w === b[i])

function currenciesFor(catalog: Catalog, key: string) {
  const exact = catalog.currencies.find((c) => c.id === key)
  if (exact) return [exact]
  const k = words(key)
  if (k.length === 0) return []
  const byId = catalog.currencies.filter((c) => sameWords(words(c.id), k))
  if (byId.length > 0) return byId
  const byName = catalog.currencies.filter((c) => sameWords(words(c.name), k))
  if (byName.length > 0) return byName
  return catalog.currencies.filter((c) => {
    const name = words(c.name)
    return name.some((_, i) => sameWords(name.slice(i, i + k.length), k))
  })
}
