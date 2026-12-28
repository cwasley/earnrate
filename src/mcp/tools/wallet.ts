import type { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import type { Catalog } from '../../schema/catalog.ts'
import {
  activationName,
  membershipsFor,
  needsAnniversary,
} from '../../engine/setup.ts'
import {
  ANNIVERSARY,
  capitalize,
  choiceName,
  pickCalled,
  creditCalled,
  currencyLabel,
  FREE_NIGHT_NAME,
  listed,
  lowerFirst,
  money,
  monthDay,
  pastCardMonths,
  shortDate,
  shortMonth,
  wholeDollars,
  words,
} from '../../engine/text.ts'
import { placedPurchase } from '../../engine/recommend.ts'
import { tracksUse } from '../../engine/credits.ts'
import {
  effectiveMemberships,
  membershipName,
  membershipText,
  pickRate,
} from '../../engine/memberships.ts'
import { profileText, VALUATION_PROFILES } from '../../engine/profiles.ts'
import { cardValuation, unpooledNotes } from '../../engine/valuation.ts'
import { checkoutOf } from '../../engine/checkout.ts'
import { creditName, optionName } from '../../engine/rule-text.ts'
import {
  currencyChanges,
  heldInHistoryLine,
} from '../../engine/wallet-change.ts'
import {
  capLabel,
  nextPicksText,
  walletSummary,
} from '../../engine/wallet-summary.ts'
import { lateWaiting } from '../../engine/wallet-on.ts'
import { checklist } from '../../engine/checklist.ts'
import { cardText, issuerName } from '../../format/card-text.ts'
import {
  formatChecklist,
  formatWalletSummary,
  pointValuesLine,
  recordedText,
  trackedBonus,
  subscriptionCredit,
  subscriptionText,
} from '../../format/wallet.ts'
import type { Wallet, WalletCard } from '../../schema/wallet.ts'
import { countedAs } from '../../merchants/resolve.ts'
import { fail, type Context } from '../context.ts'
import {
  CardChange,
  CardId,
  cardInput,
  ChannelInput,
  CountryInput,
  countryOf,
  DateInput,
  Merchant,
  PastCardsInput,
  pastCardInput,
  strictInput,
  type makeInputs,
} from '../inputs.ts'
import { HISTORY_DATES_NOTE } from '../phrases.ts'
import {
  RecordResultSchema,
  WalletChangeSchema,
  WalletSummarySchema,
} from '../schemas.ts'
import { runningText } from '../running.ts'
import type { ServerDeps } from '../server.ts'

const WRITE = { readOnlyHint: false, openWorldHint: false }

// "Saved wallet started 4 minutes ago": relative, since the server doesn't
// know the user's time zone, and precise enough to tell apart two wallets
// started the same day.
function startedText(started: string, now: number): string {
  const minutes = Math.floor((now - Date.parse(started)) / 60_000)
  const ago =
    minutes < 1
      ? 'just now'
      : minutes < 60
        ? `${String(minutes)} minute${minutes === 1 ? '' : 's'} ago`
        : minutes < 48 * 60
          ? `${String(Math.floor(minutes / 60))} hour${minutes < 120 ? '' : 's'} ago`
          : `on ${shortDate(started.slice(0, 10))}`
  return `It was started ${ago}.`
}

// Said for 30 days after a change, the user's own included: someone else may
// have made it.
const codeChangedText = (at: string) =>
  `The wallet's recovery code changed on ${shortDate(at.slice(0, 10))}. Tell the user; if it wasn't them, a browser that syncs this wallet on earnrate.dev can get a new one at https://earnrate.dev/connect, which ends the other.`

// What update_card changed, so the reply confirms the values it saved, in
// words rather than the ids it was given. `enrolledBefore` is the card's
// list before the change, so credits already enrolled aren't news; `has`
// is the wallet's effectiveMemberships, for a tier's rate on a pick.
function changes(
  catalog: Catalog,
  args: z.infer<typeof CardChange>,
  bonus: WalletCard['bonus'],
  enrolledBefore: readonly string[],
  has: readonly string[],
  today: string,
  held: Wallet | null, // as saved, for picks that don't count yet
): string[] {
  const card = catalog.cards.find((c) => c.id === args.cardId)
  const out: string[] = []
  const called = (id: string) =>
    card ? (checkoutOf(catalog, card.id, id)?.name ?? null) : null
  const credit = (id: string) => {
    const found = card?.credits.find((c) => c.id === id)
    const name = called(id)
    if (name !== null) return `the ${name}`
    return found
      ? `the ${creditCalled({ name: creditName(catalog, found) })}`
      : `the ${words(id)} credit`
  }
  // "the Dunkin' and Resy credits"; Uber Cash goes by its own name.
  const credits = (ids: string[]) =>
    ids.some((id) => called(id) !== null)
      ? listed(ids.map(credit))
      : `the ${listed(ids.map((id) => credit(id).replace(/^the | credit$/g, '')))} ${ids.length === 1 ? 'credit' : 'credits'}`
  const night = (id: string) =>
    card?.free_nights.length === 1 ? `its ${FREE_NIGHT_NAME}` : words(id)
  const saved = held?.cards.find((c) => c.id === args.cardId)
  const late = card && saved ? lateWaiting(card, saved, today) : null
  const waiting =
    late && Object.keys(args.picks ?? {}).some((id) => late.picks[id])
      ? late
      : null
  for (const [choice, options] of Object.entries(args.picks ?? {})) {
    if (waiting?.picks[choice]) continue
    const { rate, withYour } = card
      ? pickRate(catalog, card, choice, has, today)
      : { rate: choiceName(choice), withYour: null }
    out.push(
      `${pickCalled(rate, 2)}${withYour === null ? '' : ` ${withYour}`}: ${options.map((o) => (card ? optionName(catalog, card, choice, o) : words(o))).join('; ')}`,
    )
  }
  const next =
    held && (waiting !== null || args.nextPicks !== undefined)
      ? nextPicksText(catalog, held, args.cardId, today)
      : undefined
  if (next !== undefined) out.push(lowerFirst(next))
  else if (args.nextPicks !== undefined) out.push('no picks for next quarter')
  if (args.checkoutLabel === null) out.push('checkout name cleared')
  else if (args.checkoutLabel !== undefined)
    out.push(`checkout name "${args.checkoutLabel}"`)
  if (args.anniversary !== undefined)
    out.push(`${ANNIVERSARY} ${monthDay(args.anniversary)}`)
  if (args.opened === null) out.push('opening date cleared')
  else if (args.opened !== undefined)
    out.push(`opened ${shortDate(args.opened)}`)
  if (args.activated !== undefined)
    out.push(
      args.activated.length === 0
        ? 'nothing activated'
        : `activated: ${[
            ...new Set(
              args.activated.map((id) =>
                card && card.rules.some((r) => r.id === id)
                  ? activationName(catalog, card, id)
                  : words(id),
              ),
            ),
          ].join('; ')}`,
    )
  for (const [key, spent] of Object.entries(args.capSpent ?? {}))
    out.push(
      `${money(spent)} already spent on ${card ? capLabel(catalog, card, key) : words(key)} this period`,
    )
  for (const [id, spent] of Object.entries(args.milestoneSpent ?? {})) {
    const m = card?.milestones.find((x) => x.id === id)
    out.push(
      `${money(spent)} spent toward ${m ? `its ${wholeDollars(m.spend)} spend bonus` : words(id)} this ${m?.period === 'cardmember_year' ? 'cardmember year' : 'year'}`,
    )
  }
  if (args.enrolled !== undefined) {
    const now = args.enrolled
    const added = now.filter((id) => !enrolledBefore.includes(id))
    const kept = now.filter((id) => enrolledBefore.includes(id))
    const dropped = enrolledBefore.filter((id) => !now.includes(id))
    const already =
      kept.length === 0
        ? ''
        : `${credits(kept)} ${kept.length === 1 ? 'was' : 'were'} already`
    if (added.length > 0)
      out.push(
        `now enrolled in ${credits(added)}${already === '' ? '' : ` (${already})`}`,
      )
    else if (already !== '' && dropped.length === 0)
      out.push(`${already} enrolled`)
    if (dropped.length > 0)
      out.push(`no longer enrolled in ${credits(dropped)}`)
    if (now.length === 0 && dropped.length === 0)
      out.push('no credits enrolled')
  }
  for (const [id, used] of Object.entries(args.creditUsed ?? {})) {
    const found = card?.credits.find((c) => c.id === id)
    out.push(
      found && !tracksUse(found)
        ? `nothing kept for ${credit(id)}: it pays a subscription, counted in full each period`
        : `${money(used)} of ${credit(id)} used this period`,
    )
  }
  if (args.skippedCredits !== undefined)
    out.push(
      args.skippedCredits.length === 0
        ? 'every credit counted'
        : `not using ${credits(args.skippedCredits)}`,
    )
  for (const [id, dollars] of Object.entries(args.nightValues ?? {}))
    out.push(
      dollars === null
        ? `your value for ${night(id)} cleared`
        : `${night(id)} worth ${money(dollars)} to you`,
    )
  if (args.bonusReceived === null) out.push('bonus month forgotten')
  else if (args.bonusReceived === 'none') out.push('never paid a welcome bonus')
  else if (args.bonusReceived !== undefined)
    out.push(`welcome bonus posted in ${shortMonth(args.bonusReceived)}`)
  if (args.bonus !== undefined)
    out.push(
      bonus
        ? trackedBonus(bonus, card ? currencyLabel(catalog, card.currency) : '')
        : 'welcome bonus no longer tracked',
    )
  return out
}

export type ToolResult = {
  content: { type: 'text'; text: string }[]
  structuredContent?: Record<string, unknown>
  isError?: boolean
}

// A tool's input and what it does, shared by the MCP tool and the hosted
// server's wallet API, so both give the same answers and refusals.
export type Handler<S extends z.ZodType> = {
  input: S
  run: (args: z.infer<S>) => Promise<ToolResult>
}

// The saved wallet with its summary and to-do list, as list_wallet shows it.
export async function walletListing(deps: ServerDeps, ctx: Context) {
  const read = await ctx.readableWallet()
  if (typeof read === 'string') return read
  const started =
    deps.savedWallets === 'account' ? await deps.store.started() : null
  const codeChanged =
    deps.savedWallets === 'account' ? await deps.store.codeChanged() : null
  const base = walletSummary(deps.catalog, read.wallet, deps.today())
  const summary = {
    ...base,
    started,
    ...(codeChanged === null ? {} : { codeChanged }),
    checklist: checklist(
      deps.catalog,
      read.wallet,
      deps.today(),
      base,
      cardText(deps.catalog).shortName,
    ),
  }
  return { ...read, summary }
}

export function walletHandlers(
  deps: ServerDeps,
  ctx: Context,
  inputs: ReturnType<typeof makeInputs>,
) {
  const { catalog, store } = deps

  const listWallet = {
    input: z.object({}),
    run: async (): Promise<ToolResult> => {
      const found = await walletListing(deps, ctx)
      if (typeof found === 'string') return fail(found)
      const { start, summary } = found
      const running =
        deps.version === ''
          ? ''
          : ` Running earnrate ${runningText(deps.version, deps.build)}.`
      const when =
        summary.started === null
          ? `This is ${ctx.walletName}.${running}\n`
          : `This is ${ctx.walletName}. ${startedText(summary.started, Date.now())}${running}\n`
      const changed =
        summary.codeChanged === undefined
          ? ''
          : `${codeChangedText(summary.codeChanged)}\n`
      return {
        content: [
          {
            type: 'text',
            text: `${when}${changed}${start === null ? '' : `${start}\n`}${summary.cards.length === 0 ? '' : formatChecklist(summary.checklist)}${formatWalletSummary(summary, found.wallet)}`,
          },
        ],
        structuredContent: summary,
      }
    },
  }

  const RecordInput = z.object({
    cardId: z
      .string()
      .min(1)
      .describe(
        'The product id of the saved card that was used, e.g. amex-gold.',
      ),
    merchant: Merchant,
    amount: z.number().positive().describe('Amount spent in US dollars.'),
    channel: ChannelInput,
    country: CountryInput.describe(
      "Where the purchase was made, as a two-letter country code (FR, GB, JP), for a purchase abroad or in another currency: abroad, a credit that pays only in the U.S. isn't used up. Default US, or the country a store’s web address ends in (amazon.co.uk).",
    ),
    date: DateInput,
    category: inputs.RecordCategoryInput,
  })
  const recordPurchase: Handler<typeof RecordInput> = {
    input: RecordInput,
    run: async ({
      cardId,
      merchant,
      amount,
      channel,
      date,
      category,
      country,
    }) => {
      const w = await ctx.wallet()
      if (typeof w === 'string') return fail(w)
      if (!w.cards.some((c) => c.id === cardId))
        return fail(
          `"${cardId}" isn't in the wallet. Cards: ${w.cards.map((c) => c.id).join(', ')}.`,
        )
      if (date !== undefined && date > deps.today())
        return fail(
          `${date} is after today (${deps.today()}). record_purchase is for purchases already made; nothing was recorded.`,
        )
      const purchase = {
        cardId,
        merchant,
        amount,
        channel: channel ?? null,
        date: date ?? deps.today(),
      }
      const resolved = await ctx.resolve(
        merchant,
        purchase.channel,
        category ?? null,
        country,
      )
      if (resolved.merchant.cashLike && category !== undefined)
        resolved.merchant = countedAs(resolved.merchant, category)
      if (resolved.merchant.source === 'none')
        return fail(
          `earnrate doesn't recognize "${merchant}", so it can't tell which caps this purchase counts toward. Nothing was recorded. Call record_purchase again with category if you can tell what kind of business it is (a restaurant, a grocery store, a gas station), or ask the user. If nobody knows, category "other" records it toward a welcome bonus without touching any cap.`,
        )
      if (resolved.merchant.cashLike)
        return fail(
          `Many cards don't count "${merchant}" as a purchase. Nothing was recorded. If it paid a business, call record_purchase again with that business's category; if the card's statement shows it as a purchase, with category "other".`,
        )
      const { country: where } = placedPurchase(
        { country: countryOf(country) },
        resolved.merchant,
      )
      const result = await store.record(purchase, resolved.merchant, where)
      if (!result.ok) return fail(`Couldn't record it: ${result.error}`)
      const { cap: booking, bonus, milestones, credit, credits } = result
      const shortName =
        w.cards.find((c) => c.id === cardId)?.checkout_label ??
        cardText(catalog).shortName(cardId)
      const { paying, mark } = subscriptionCredit(
        catalog,
        w,
        cardId,
        resolved.merchant,
        purchase.date,
        where,
      )
      let marked = false
      if (paying && mark) {
        const held = w.cards.find((c) => c.id === cardId)
        const done = await store.updateCard(
          {
            id: cardId,
            enrolled: [...(held?.enrolled ?? []), paying.credit.id],
          },
          purchase.date,
        )
        marked = done.ok
      }
      const { recorded, text } = recordedText(
        catalog,
        w,
        purchase,
        result,
        subscriptionText(shortName, paying, marked),
        `Saved in ${ctx.walletName}.`,
      )
      const output = recorded
        ? {
            recorded: true,
            booking,
            bonus,
            milestones,
            credit,
            credits,
            message: text,
          }
        : {
            recorded: false,
            booking: null,
            bonus: null,
            milestones: [],
            credit: null,
            credits: [],
            message: text,
          }
      return {
        content: [
          {
            type: 'text',
            text: [output.message, ...resolved.notices].join('\n'),
          },
        ],
        structuredContent: output,
      }
    },
  }

  const addCard: Handler<typeof CardChange> = {
    input: CardChange,
    run: async (args) => {
      const result = await store.addCard(cardInput(args), deps.today())
      const started =
        !result.ok || !result.created
          ? ''
          : deps.savedWallets === 'account'
            ? ', the first card in your saved wallet'
            : `, starting a new wallet at ${store.where}`
      const card = catalog.cards.find((c) => c.id === args.cardId)
      const bonus = result.ok
        ? result.wallet.cards.find((c) => c.id === args.cardId)?.bonus
        : undefined
      const tracked =
        bonus && card
          ? ` ${capitalize(trackedBonus(bonus, currencyLabel(catalog, card.currency)))}.`
          : ''
      const next =
        args.nextPicks !== undefined && result.ok
          ? nextPicksText(catalog, result.wallet, args.cardId, deps.today())
          : undefined
      const needs = card?.requires_membership
      const more =
        result.ok &&
        needs !== undefined &&
        !result.wallet.memberships.includes(needs)
          ? [
              {
                kind: 'membership' as const,
                ids: [['memberships', [needs]] as const],
                text: `${ctx.cardName(args.cardId)} needs ${membershipText(catalog, needs)}, which isn't saved. Answers count it while the card is saved; if the user has it, save it with set_memberships so it stays saved.`,
              },
            ]
          : []
      return ctx.changed(
        result,
        `Added ${ctx.cardName(args.cardId)} (${args.cardId})${started}.${next === undefined ? '' : ` ${next}.`}${tracked}`,
        { cardId: args.cardId, more },
      )
    },
  }

  const updateCard: Handler<typeof CardChange> = {
    input: CardChange,
    run: async (args) => {
      const before = await ctx.wallet()
      const result = await store.updateCard(cardInput(args), deps.today())
      const what = changes(
        catalog,
        args,
        result.ok
          ? result.wallet.cards.find((c) => c.id === args.cardId)?.bonus
          : undefined,
        typeof before === 'string'
          ? []
          : (before.cards.find((c) => c.id === args.cardId)?.enrolled ?? []),
        typeof before === 'string'
          ? []
          : effectiveMemberships(
              catalog,
              before.memberships,
              before.cards.map((c) => c.id),
            ),
        deps.today(),
        result.ok ? result.wallet : null,
      )
      const card = catalog.cards.find((c) => c.id === args.cardId)
      const unused =
        args.anniversary !== undefined &&
        card &&
        !needsAnniversary(card) &&
        (card.annual_fee ?? 0) === 0
          ? " It has no annual fee and none of its caps reset on the account anniversary, so earnrate doesn't use it."
          : ''
      return ctx.changed(
        result,
        `Updated ${ctx.cardName(args.cardId)} (${args.cardId})${what.length > 0 ? `: ${what.join('; ')}` : ''}.${unused}`,
        { cardId: args.cardId },
      )
    },
  }

  const RemoveInput = z.object({
    cardId: CardId,
    keepHistory: z
      .boolean()
      .optional()
      .describe(
        "Whether the card stays in the user's card history, so offer answers can say when the bank lets them earn its welcome bonus again: the user's choice, for a card they closed. true keeps it, closed this month, with its opening date and bonus months; false or omitted removes it entirely.",
      ),
  })
  const removeCard = {
    input: RemoveInput,
    run: async (
      { cardId, keepHistory }: z.infer<typeof RemoveInput>,
      expectedBonus?: WalletCard['bonus'] | null,
    ) =>
      ctx.changed(
        await store.removeCard(
          cardId,
          keepHistory === true ? { today: deps.today() } : null,
          expectedBonus,
        ),
        `Removed ${ctx.cardName(cardId)} (${cardId})${keepHistory === true ? ', and kept it in your card history' : ''}.`,
        { notes: false },
      ),
  } satisfies Handler<typeof RemoveInput>

  // What a list that replaces the saved one dropped from it.
  const replacedText = (
    before: readonly string[],
    after: readonly string[],
    name: (id: string) => string,
  ) => {
    const gone = before.filter((id) => !after.includes(id))
    return gone.length === 0 ? '' : ` It removed: ${listed(gone.map(name))}.`
  }

  const HistoryInput = z.object({ pastCards: PastCardsInput })
  const setCardHistory: Handler<typeof HistoryInput> = {
    input: HistoryInput,
    run: async ({ pastCards }) => {
      const before = (await store.load().catch(() => null))?.past_cards ?? []
      const was = (p: (typeof before)[number]) => {
        const months = pastCardMonths({
          opened: p.opened ?? null,
          closed: p.closed ?? null,
          bonusReceived:
            p.bonus_received === false ? 'none' : (p.bonus_received ?? null),
          bonusMet: p.bonus_met ?? null,
        })
        return `${ctx.cardName(p.id)}${months.length === 0 ? '' : ` (${months.join(', ')})`}`
      }
      const replaced =
        before.length === 0
          ? ' There was no card history before.'
          : ` It replaced the earlier history: ${listed(before.map(was))}.`
      const result = await store.setPastCards(
        pastCards.map(pastCardInput),
        deps.today(),
      )
      const held = result.ok
        ? heldInHistoryLine(
            catalog,
            result.wallet,
            pastCards.map((p) => p.cardId),
          )
        : null
      return ctx.changed(
        result,
        pastCards.length === 0
          ? `Card history cleared${before.length === 0 ? '; there was none' : `; it had ${listed(before.map(was))}`}.`
          : `Card history set to ${listed(result.ok ? (result.wallet.past_cards ?? []).map(was) : pastCards.map((p) => ctx.cardName(p.cardId)))}.${replaced} Welcome offer answers now check each bank's repeat-bonus rule against it. ${HISTORY_DATES_NOTE}${held === null ? '' : `\n${held}`}`,
        { notes: false },
      )
    },
  }

  const MembershipsInput = z.object({
    memberships: inputs.AllMemberships.optional(),
    skippedIssuers: inputs.SkippedIssuers.optional().describe(
      "Issuers the user says they can't or won't get a new card from (for example Chase, over its 5/24 rule): left out of welcome-offer answers and of the cards that would add the most. Replaces the saved list; [] clears it.",
    ),
  })
  const setMemberships: Handler<typeof MembershipsInput> = {
    input: MembershipsInput,
    run: async ({ memberships, skippedIssuers }) => {
      if (memberships === undefined && skippedIssuers === undefined)
        return fail('Give memberships, skippedIssuers or both.')
      const before = await store.load().catch(() => null)
      let skipText = ''
      if (skippedIssuers !== undefined) {
        const skipped = await store.setSkippedIssuers(skippedIssuers)
        const now = skipped.ok
          ? (skipped.wallet.skipped_issuers ?? [])
          : skippedIssuers
        // The banks back in say so in the same sentence: a separate "It
        // removed:" reads as if they were memberships.
        const back = listed(
          (before?.skipped_issuers ?? [])
            .filter((i) => !now.includes(i))
            .map((i) => issuerName(catalog, i)),
        )
        skipText =
          now.length > 0
            ? `Next-card answers now leave out ${listed(now.map((i) => issuerName(catalog, i)))}${back === '' ? '' : `, and include ${back} again`}.`
            : back === ''
              ? 'Next-card answers include every bank.'
              : `Next-card answers include every bank again, ${back} included.`
        if (memberships === undefined || !skipped.ok)
          return ctx.changed(skipped, skipText, { notes: false })
      }
      if (memberships === undefined) return fail('Give memberships.')
      const result = await store.setMemberships(memberships)
      const used = new Set(
        (result.ok ? result.wallet.cards : []).flatMap((held) => {
          const card = catalog.cards.find((c) => c.id === held.id)
          return card ? membershipsFor(card) : []
        }),
      )
      const unused = memberships.filter((m) => !used.has(m))
      const savedSkips = result.ok ? (result.wallet.skipped_issuers ?? []) : []
      if (skipText === '' && savedSkips.length > 0)
        skipText = `Next-card answers leave out: ${listed(savedSkips.map((i) => issuerName(catalog, i)))}.`
      return ctx.changed(
        result,
        `${
          memberships.length > 0
            ? `Memberships set to ${listed(memberships.map((m) => membershipName(catalog, m)))}.`
            : 'Memberships cleared.'
        }${replacedText(
          before?.memberships ?? [],
          result.ok ? result.wallet.memberships : memberships,
          (m) => membershipName(catalog, m),
        )}${skipText === '' ? '' : ` ${skipText}`}${unused.length > 0 ? ` ${listed(unused.map((m) => membershipName(catalog, m)))} ${unused.length === 1 ? "doesn't" : "don't"} change any saved card's rates yet; kept for cards that use ${unused.length === 1 ? 'it' : 'them'}.` : ''}`,
        { notes: false },
      )
    },
  }

  const PointValuesInput = z.object({
    values: z
      .record(z.string(), z.number().nullable())
      .optional()
      .describe(
        'Cents per point by currency id, e.g. {"UR": 1.5, "MR": 1.6}. null goes back to the default.',
      ),
    profile: z
      .enum(['flat', 'points-heavy'])
      .optional()
      .describe(
        `A preset: flat (${profileText('flat')}) or points-heavy (${profileText('points-heavy')}). Values given too win over it.`,
      ),
  })
  const setPointValues: Handler<typeof PointValuesInput> = {
    input: PointValuesInput,
    run: async ({ values, profile }) => {
      const given = currencyChanges(catalog, values ?? {})
      if (!given.ok) return fail(given.error)
      const changes: Record<string, number | null> = {
        ...(profile ? VALUATION_PROFILES[profile] : {}),
        ...given.changes,
      }
      if (Object.keys(changes).length === 0)
        return fail('Give values (cents per point by currency) or a profile.')
      const result = await store.setValuations(changes)
      const set = Object.entries(changes).map(([id, cents]) =>
        cents === null
          ? `${currencyLabel(catalog, id)} back to earnrate's default, ${String(catalog.currencies.find((c) => c.id === id)?.value_cents ?? 1)}¢`
          : `${currencyLabel(catalog, id)} at ${String(cents)}¢`,
      )
      const saved = result.ok
        ? ` ${pointValuesLine(walletSummary(catalog, result.wallet, deps.today()).pointValues)}`
        : ''
      // A value saved for points a held card can't combine into yet.
      const unused = result.ok
        ? unpooledNotes(
            catalog,
            result.wallet.valuations,
            result.wallet.cards.flatMap((held) => {
              const card = catalog.cards.find((c) => c.id === held.id)
              return card
                ? [
                    {
                      cardId: card.id,
                      currency: cardValuation(catalog, result.wallet, card)
                        .currency,
                    },
                  ]
                : []
            }),
          ).map((note) => ` ${note}`)
        : []
      return ctx.changed(
        result,
        `Point values changed: ${set.join(', ')}.${saved}${unused.join('')}`,
        {
          notes: false,
        },
      )
    },
  }

  return {
    list_wallet: listWallet,
    record_purchase: recordPurchase,
    add_card: addCard,
    update_card: updateCard,
    remove_card: removeCard,
    set_card_history: setCardHistory,
    set_memberships: setMemberships,
    set_point_values: setPointValues,
  }
}

export function registerWalletTools(
  server: McpServer,
  deps: ServerDeps,
  ctx: Context,
  inputs: ReturnType<typeof makeInputs>,
) {
  const { catalog } = deps
  const tools = walletHandlers(deps, ctx, inputs)

  server.registerTool(
    'list_wallet',
    {
      title: 'List wallet',
      description: `Starts with a to-do list for the user's cards right now (bonuses to activate and their deadlines, categories to pick or confirm, caps nearly used up, welcome bonuses to finish and the weekly pace, yearly spend bonuses at least 75% of the way, statement credits to enroll in or use before they reset, whether the user uses a card's credits and yearly free night, and a fee card's renewal check in the month before its anniversary: whether it still pays for itself at typical spending; then, for 60 days, changes a bank made to the user's cards, with the old and new terms and the bank's page, and one line per card for earnrate's corrections to its own data about it, which are earnrate's mistakes and not the bank's): the answer to what to do with the cards this quarter, or what the user is forgetting. Then lists the user's cards: checkout label, network, rewards currency and its value, spending caps with how much is left this period, chosen bonus categories (and whether they're current), welcome-bonus progress, progress toward yearly spend bonuses, statement credits (enrolled or not, and what's left this period), yearly free nights (used or not, and what one is worth to the user if they said), which stores a store card works at, when each card's data was last verified, the point values the user saved, and (for the hosted wallet) when it was started. ${ctx.walletUse}`,
      outputSchema: WalletSummarySchema,
      annotations: {
        title: 'List wallet',
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    () => tools.list_wallet.run(),
  )

  server.registerTool(
    'record_purchase',
    {
      title: 'Record a purchase',
      description: `Records a purchase the user has already made, so spending caps, welcome-bonus progress, yearly spend bonuses and statement credits used stay accurate for future recommendations. It updates the user's saved wallet. It is for a purchase that has already happened (a later date is refused), and each request adds the amount again, so one purchase recorded twice is counted twice. Purchases with no cap, no open welcome bonus, no spend bonus and no enrolled statement credit are acknowledged and nothing is written. A merchant earnrate doesn't recognize isn't recorded without \`category\`, so caps aren't missed. ${ctx.walletUse}`,
      inputSchema: strictInput('record_purchase', tools.record_purchase.input),
      outputSchema: RecordResultSchema,
      annotations: {
        title: 'Record a purchase',
        ...WRITE,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: deps.llm !== null,
      },
    },
    (args) => tools.record_purchase.run(args),
  )

  server.registerTool(
    'add_card',
    {
      title: 'Add a card',
      description: `Adds a card the user holds to their wallet by its product id (such as amex-gold), creating the wallet if there isn't one. The reply says what the card still needs from the user (category picks, memberships, activations). It stores only the card's product id and settings, and takes no card numbers. ${ctx.walletUse}`,
      inputSchema: strictInput('add_card', tools.add_card.input),
      outputSchema: WalletChangeSchema,
      annotations: {
        title: 'Add a card',
        ...WRITE,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    (args) => tools.add_card.run(args),
  )

  server.registerTool(
    'update_card',
    {
      title: 'Update a card',
      description: `Changes settings on a card already in the wallet: its category picks for this period, checkout label, anniversary, opening date (optional; for first-year rates), activated categories, cap spending so far (capSpent), spending this year toward its spend bonuses (milestoneSpent), statement credits enrolled in and free nights used (enrolled), credits used this period (creditUsed), credits or free nights not used at all (skippedCredits), what a free night is worth to the user (nightValues, as the user says), or a welcome bonus to track. Picks replace the saved ones in each choice group given (other groups are kept) for the current period. It applies when the user picks new categories, such as each quarter on U.S. Bank Cash+. ${ctx.walletUse}`,
      inputSchema: strictInput('update_card', tools.update_card.input),
      outputSchema: WalletChangeSchema,
      annotations: {
        title: 'Update a card',
        ...WRITE,
        destructiveHint: true,
        idempotentHint: true,
      },
    },
    (args) => tools.update_card.run(args),
  )

  server.registerTool(
    'remove_card',
    {
      title: 'Remove a card',
      description: `Removes a card from the wallet, with its tracked cap usage, bonus progress and yearly spending. Memberships and point values stay, even when the last card goes. It is for a card the user says they no longer have or don't want considered. With keepHistory, a card they closed stays in their card history, so offer answers can say when its welcome bonus can be earned again. ${ctx.walletUse}`,
      inputSchema: strictInput('remove_card', tools.remove_card.input),
      outputSchema: WalletChangeSchema,
      annotations: {
        title: 'Remove a card',
        ...WRITE,
        destructiveHint: true,
        idempotentHint: true,
      },
    },
    (args) => tools.remove_card.run(args),
  )

  server.registerTool(
    'set_card_history',
    {
      title: 'Set card history',
      description: `Saves the cards the user used to have and no longer holds, with the months they know (opened, closed, when the welcome bonus posted). Welcome-offer answers then check each bank's published repeat-bonus rule against them and the saved cards: "Chase says you may not get this bonus again", or "Not before March 2027". Only the card id is needed; a month matters only where the bank's rule counts from one. Replaces the whole list: a card left out is dropped from the history, which the wallet listing shows. Only rules issuers publish are checked, so an unpublished one like Chase's 5/24 isn't: the wallet's separate list of banks to leave out (skippedIssuers) covers that. The dates this leads to say when a bank's rule allows a bonus again; they are not a reason to close a card. ${ctx.walletUse}`,
      inputSchema: strictInput(
        'set_card_history',
        tools.set_card_history.input,
      ),
      outputSchema: WalletChangeSchema,
      annotations: {
        title: 'Set card history',
        ...WRITE,
        destructiveHint: true,
        idempotentHint: true,
      },
    },
    (args) => tools.set_card_history.run(args),
  )

  server.registerTool(
    'set_memberships',
    {
      title: 'Set memberships',
      description: `Sets the memberships that unlock some cards' rates, such as amazon-prime for Prime Visa's 5% or a Bank of America Preferred Rewards tier, and costco for a Costco membership (so spending answers don't count its cost against Costco Anywhere). Replaces the whole list: a membership left out is removed. It saves them even with no cards saved, and every answer then uses them. With skippedIssuers, it also saves the banks the user can't or won't get a new card from (Chase over its 5/24 rule), which next-card answers leave out; either can be given alone. ${ctx.walletUse}`,
      inputSchema: strictInput('set_memberships', tools.set_memberships.input),
      outputSchema: WalletChangeSchema,
      annotations: {
        title: 'Set memberships',
        ...WRITE,
        destructiveHint: true,
        idempotentHint: true,
      },
    },
    (args) => tools.set_memberships.run(args),
  )

  server.registerTool(
    'set_point_values',
    {
      title: 'Set point values',
      description: `Saves what the user's points are worth to them, in cents per point, in their saved wallet; every answer then compares cards at those values unless a valuation profile is asked for. No saved cards are needed. It is for when the user says what their points are worth ("I value Chase points at 1.5¢") or that they transfer points to airlines and hotels (profile points-heavy). Values change only the currencies given; null goes back to earnrate's default. Currencies by id: ${catalog.currencies.map((c) => `${c.id} (${c.name})`).join(', ')}. ${ctx.walletUse}`,
      inputSchema: strictInput(
        'set_point_values',
        tools.set_point_values.input,
      ),
      outputSchema: WalletChangeSchema,
      annotations: {
        title: 'Set point values',
        ...WRITE,
        destructiveHint: true,
        idempotentHint: true,
      },
    },
    (args) => tools.set_point_values.run(args),
  )
}
