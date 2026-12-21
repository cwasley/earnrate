import { checkoutChannel } from '../../src/engine/checkout-channel.ts'
import { EPSILON } from '../../src/engine/compare.ts'
import { membershipName } from '../../src/engine/memberships.ts'
import {
  protectionCategory,
  protectionFor,
} from '../../src/engine/protections.ts'
import {
  amountUnknownText,
  capitalize,
  channelWhere,
  creditLeadLine,
  FOR_WELCOME_BONUS,
  introUnknownText,
  money,
  notEverywhereText,
  PAYMENT_PHRASES,
  shortCardName,
} from '../../src/engine/text.ts'
import {
  bookedThroughAssumptions,
  isTravelSite,
  linesCountSites,
} from '../../src/engine/travel-sites.ts'
import { placedPurchase } from '../../src/engine/recommend.ts'
import { creditName } from '../../src/engine/rule-text.ts'
import {
  findMerchant,
  normalizeMerchantName,
} from '../../src/merchants/resolve.ts'
import type {
  Channel,
  MerchantResolution,
  Purchase,
  RankedCard,
  Recommendation,
} from '../../src/engine/types.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import { noteHash } from '../../src/schema/checks.ts'

const PAYMENT_NOTE = [
  /\b(?:apple pay|google pay|samsung pay|amazon pay|paypal|venmo|cash app)\b/i,
  /\b(?:(?:mobile|digital|contactless|e)[ -]wallets?|tap[ -]to[ -]pay|contactless (?:methods?|payments?)|mobile card readers?)\b/i,
  /\b(?:financing|financed|afterpay|klarna|affirm|extendpay|installments?|equal monthly payments|buy[ -]now[ -]pay[ -]later|pay[ -]later)\b/i,
  /\b(?:pay|paid) (?:with (?:this|the) card )?in full\b|\bin full (?:with|on) (?:this|the) card\b/i,
  /\b(?:third[ -]party (?:payment|bill payment|processor)|charged to (?:the room|those bills)|(?:the part|any part).*paid with|purchases paid with .*credits?|covered by .*credit and earns no)\b/i,
]

// A line longer than this won't fit beside the card on the Lock Screen or
// in a Watch row.
export const PICK_LINE_MAX = 80

// The first line the answer says about what keeps the pick off, when one
// fits; with none, the row opens on iPhone with no reason.
// `first`: the first hold's own line, whole; null when it has none.
export type Blocked = {
  reason: string | null
  first: string | null
}

// The parts of the pick the surface shows itself, so the answer's line
// about them isn't a condition there.
export type Shown = {
  taxNet?: boolean // the net after the IRS fee, as the figure
  bonus?: boolean // "for the welcome bonus" beside a pick that earns the most
  foreignFee?: boolean // the figure is net of a foreign transaction fee
}

export function shortLine(text: string | null | undefined): string | null {
  if (!text) return null
  if (text.length <= PICK_LINE_MAX) return text
  const [first] = text.split(/(?<=[a-z0-9)]\.)\s+(?=[A-Z])/)
  return first && first.length <= PICK_LINE_MAX ? first : null
}

// A credit's terms, when its pick can carry them.
export function creditTerms(
  catalog: Catalog,
  cardId: string,
  creditId: string,
): { terms: string | null; fits: boolean } {
  const terms =
    catalog.cards
      .find((c) => c.id === cardId)
      ?.credits.find((c) => c.id === creditId)?.note ?? null
  return { terms, fits: terms === null || terms.length <= PICK_LINE_MAX }
}

// Where a purchase is paid, for the credits it can use: what the person
// said ("in store", "in app", a web address, a channel given), else at the
// counter (Card for here, the Watch, the Lock Screen, store arrivals), else
// the store's own default. Null when nothing says.
export function paidChannel(
  catalog: Catalog,
  purchase: Pick<Purchase, 'channel' | 'payment'>,
  merchant: MerchantResolution,
  atCounter: boolean,
): Channel | null {
  const checkout = checkoutChannel(catalog, purchase, merchant)
  const said =
    placedPurchase(
      { country: 'US', channel: checkout.channel },
      checkout.merchant,
    ).channel ?? (typedWebAddress(catalog, checkout.merchant) ? 'online' : null)
  return said ?? (atCounter ? 'in_store' : checkout.merchant.channel)
}

// The store's own web address, as typed ("avis.com"), not its name.
function typedWebAddress(
  catalog: Catalog,
  merchant: MerchantResolution,
): boolean {
  if (merchant.channel !== 'online' || merchant.merchantId === null)
    return false
  const typed = normalizeMerchantName(merchant.input)
  return (
    findMerchant(catalog, merchant.merchantId)?.domains.some(
      (d) => normalizeMerchantName(d) === typed,
    ) ?? false
  )
}

// The catalog every answer, comparison and record of a purchase paid there
// is worked out from. In person it has none of the credits that pay only
// online (`online_only_credits` in data/perks.yaml).
export function creditCatalog(
  catalog: Catalog,
  channel: Channel | null,
): Catalog {
  return channel === 'in_store' ? inPersonCatalog(catalog) : catalog
}

// Said when nothing says where a purchase is paid and a credit that pays
// only online counted.
export function onlineCreditAssumptions(
  catalog: Catalog,
  channel: Channel | null,
  credits: readonly { cardId: string; creditId: string }[],
): string[] {
  if (channel !== null) return []
  const online = catalog.perks?.online_only_credits ?? []
  const hit = credits.find((c) =>
    online.some((o) => o.card === c.cardId && o.credit === c.creditId),
  )
  const credit =
    hit &&
    catalog.cards
      .find((card) => card.id === hit.cardId)
      ?.credits.find((c) => c.id === hit.creditId)
  return credit
    ? [
        `Assumes an online purchase: the ${creditName(catalog, credit)} credit pays only online.`,
      ]
    : []
}

const inPerson = new WeakMap<Catalog, Catalog>()
function inPersonCatalog(catalog: Catalog): Catalog {
  const online = catalog.perks?.online_only_credits ?? []
  if (online.length === 0) return catalog
  const known = inPerson.get(catalog)
  if (known) return known
  const next = {
    ...catalog,
    cards: catalog.cards.map((card) =>
      online.some((o) => o.card === card.id)
        ? {
            ...card,
            credits: card.credits.filter(
              (c) =>
                !online.some((o) => o.card === card.id && o.credit === c.id),
            ),
          }
        : card,
    ),
  }
  inPerson.set(catalog, next)
  return next
}

// `counter`: paid in person, at a named store or a kind of place.
export function pickBlocked(input: {
  catalog: Catalog
  rec: Recommendation
  winner: RankedCard
  counter: boolean
  shown?: Shown
  allowRuleNote?: boolean
}): Blocked | null {
  const { catalog, rec, winner, counter } = input
  const shown = input.shown ?? {}
  const { merchant } = rec
  const card = catalog.cards.find((c) => c.id === winner.cardId)
  const rule = card?.rules.find((r) => r.id === winner.matchedRule)
  if (!card || (winner.matchedRule !== null && !rule))
    return { reason: null, first: null }
  const why: (string | null)[] = []
  const block = (...lines: (string | null | undefined | false)[]) => {
    const said = lines.filter((l): l is string => typeof l === 'string' && !!l)
    why.push(...(said.length > 0 ? said : [null]))
  }

  if (rec.taxNet && !shown.taxNet) block(rec.taxNet.note)
  if (rec.categoryNote && !rec.taxNet) block(rec.categoryNote)
  if (rec.balance) block(rec.balance.text)
  if (rec.protections.length > 0)
    block(...rec.protections.map((p) => p.lead ?? p.text))
  // At a rental counter or a phone store, cover on file can decide the
  // pick, and a credit's booking terms can't be checked at the counter.
  if (
    counter &&
    rec.creditLead &&
    protectionFor(protectionCategory(catalog, merchant)) !== null
  ) {
    const { terms } = creditTerms(
      catalog,
      rec.creditLead.cardId,
      rec.creditLead.creditId,
    )
    // Said whole or not at all: a first sentence can leave out what matters.
    block(
      terms && terms.length <= PICK_LINE_MAX ? terms : null,
      winner.credit && creditLeadLine(winner.credit),
    )
  }
  if (rec.perks.length > 0) block(...rec.perks.map((p) => p.text))
  if (rec.ifEnrolled.length > 0) block(...rec.ifEnrolled.map((e) => e.text))
  if (rec.activateFirst) block(rec.activateFirst.text)
  if (rec.pickFirst) block(rec.pickFirst.text)
  if (rec.ifPaying.length > 0)
    block(
      ...rec.ifPaying.map(
        (p) =>
          `${capitalize(PAYMENT_PHRASES[p.payment])}, ${p.cardName} earns ${p.earn} here.`,
      ),
    )
  // A credit leads with no amount whatever the rates (`creditLeads` in
  // recommend.ts), so a higher rate another card may have can't take it.
  const creditLed = rec.creditLead?.cardId === winner.cardId
  const flips = creditLed
    ? []
    : rec.assumptions.filter((line) =>
        rec.ranked.some(
          (r) => r.cardId !== winner.cardId && ifKnown(catalog, r, line),
        ),
      )
  if (flips.length > 0) block(...flips)
  if (merchant.bookedVia.length > 0 || merchant.bookedThrough)
    block(...bookedThroughAssumptions(catalog, merchant))
  // A bonus that takes the pick from a card earning more trades rewards
  // for the bonus, which only the phone's answer weighs.
  const earnsMost = rec.ranked.every(
    (r) => r.effectiveReturnPct <= winner.effectiveReturnPct + EPSILON,
  )
  if (rec.bonus?.cardId === winner.cardId && !(shown.bonus && earnsMost))
    block(rec.notes[0], `${capitalize(FOR_WELCOME_BONUS)}.`)
  // Said of a card on a network fewer places take: the counter decides.
  const acceptance = notEverywhereText('\u0000', null).split('\u0000')[0] ?? ''
  const warned = rec.warnings.filter(
    (w) =>
      !w.startsWith(acceptance) &&
      !(
        merchant.ambiguity !== null &&
        w.endsWith(', and the pick is the same either way.')
      ),
  )
  if (warned.length > 0) block(...warned)

  if (winner.through || winner.reminder) block(winner.reminder)
  else if (isTravelSite(catalog, merchant.merchantId)) block()
  else if (
    !merchant.bookedThrough &&
    linesCountSites(catalog, merchant.category) &&
    (merchant.source === 'category' || winner.siteOption)
  )
    block('Booked direct.')
  const needs = rule?.requires
  if (needs?.membership)
    block(`Requires ${membershipName(catalog, needs.membership)}.`)
  if (needs?.payment) block(`Pay ${PAYMENT_PHRASES[needs.payment]}.`)
  const channel = rule?.channel
  if (
    channel !== undefined &&
    channel !== 'any' &&
    !(counter && channel === 'in_store')
  )
    block(`Only${channelWhere(channel)}.`)
  if (rule?.min_amount !== undefined)
    block(`Spend at least ${money(rule.min_amount)}.`)
  const flagged = winner.warnings.filter((w) => !allowedWarning(w))
  if (flagged.length > 0) block(...flagged)
  if (!input.allowRuleNote && rule?.note && why.length === 0) {
    const payment = catalog.perks?.payment_rule_notes?.find(
      (entry) => entry.card === card.id && entry.rule === rule.id,
    )
    // Rules can update before the app's bundled payment list does, so a
    // payment keyword holds a note the list doesn't know yet.
    if (
      payment?.note_hash === noteHash(rule.note) ||
      PAYMENT_NOTE.some((keyword) => keyword.test(rule.note ?? ''))
    )
      block(rule.note.length <= PICK_LINE_MAX ? rule.note : null)
  }

  if (why.length === 0) return null
  return {
    reason: why.map(shortLine).find((l) => l !== null) ?? null,
    first: why[0] ?? null,
  }

  function allowedWarning(w: string): boolean {
    return (
      (winner.capped && /^Only \$[\d,.]+ left of the /.test(w)) ||
      (shown.foreignFee === true && w.startsWith('Charges a ')) ||
      w.startsWith('Activate its next bonus here')
    )
  }
}

// The answer's line for a card that would earn more than it's ranked at on
// a purchase of at least some amount, or in its account's first days: the
// answer names it only when it would then beat the pick.
function ifKnown(catalog: Catalog, ranked: RankedCard, line: string): boolean {
  const card = catalog.cards.find((c) => c.id === ranked.cardId)
  if (!card) return false
  const name = ranked.checkoutLabel ?? shortCardName(ranked.cardName)
  const amounts = new Set(card.rules.flatMap((r) => r.min_amount ?? []))
  const days = new Set([...card.intro_rates.map((i) => i.days), 365])
  const starts = [
    ...[...amounts].map((a) => amountUnknownText(name, a, '\u0000', '')),
    ...[...days].map((d) => introUnknownText(name, '\u0000', '', d)),
  ].map((text) => text.split('\u0000')[0] ?? text)
  return starts.some((start) => line.startsWith(start))
}
