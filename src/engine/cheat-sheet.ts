import {
  categoryResolution,
  resolveMerchantById,
} from '../merchants/resolve.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet } from '../schema/wallet.ts'
import {
  exploreCards,
  matchesFilters,
  topOf,
  type Exploration,
  type ExploreOptions,
} from './explore.ts'
import {
  effectiveMemberships,
  ifMemberLines,
  membershipsAssumed,
  membershipsThatCount,
  rowMembership,
} from './memberships.ts'
import { namedStore } from './text.ts'
import { bonusStatus } from './bonus.ts'
import { EPSILON, isClose } from './compare.ts'
import { periodKey } from './periods.ts'
import { ABROAD, recommend } from './recommend.ts'
import { checklist } from './checklist.ts'
import { setupNotes } from './setup.ts'
import {
  capitalize,
  CREDITS_LEFT_OUT,
  feeText,
  heldName,
  listed,
  money,
  paymentNote,
  pct,
  pointValuesText,
  shortDate,
  possessive,
} from './text.ts'
import type { RankedCard } from './types.ts'

// `merchant` is a merchant id.
// `phrase` is the label mid-sentence, when lowercasing a category's label or
// keeping a store's name isn't it.
export type CheatSheetItem = { phrase?: string } & (
  { label: string; category: string } | { label: string; merchant: string }
)

const midSentence = (item: CheatSheetItem) =>
  item.phrase ?? ('merchant' in item ? item.label : item.label.toLowerCase())

// The everyday kinds of purchase: the cheat sheet's rows and the site's
// quick picks.
export const EVERYDAY_PURCHASES: CheatSheetItem[] = [
  { label: 'Groceries', category: 'grocery.supermarket' },
  { label: 'Dining', category: 'dining' },
  { label: 'Gas', category: 'gas' },
  { label: 'Amazon', merchant: 'amazon' },
  { label: 'Costco', merchant: 'costco' },
  { label: 'Travel', category: 'travel' },
  {
    label: 'Streaming (Netflix)',
    merchant: 'netflix',
    phrase: 'streaming (Netflix)',
  },
  { label: 'Drugstores', category: 'drugstore' },
  { label: 'Everything else', category: 'other' },
]

// What a quick pick searches for: "Streaming (Netflix)" searches "Netflix",
// since streaming bonuses follow each issuer's list of services.
export const quickPickText = (item: CheatSheetItem) =>
  namedStore(item.label) ?? item.label

export type CheatSheetRow = {
  label: string
  cardId: string | null // null when none of the cards work there
  cardName: string | null // the checkout label when the wallet has one
  effectiveReturnPct: number | null
  matchedRule: string | null
  membership: string | null // the membership its rate needs
  note: string | null // the top card's first warning, e.g. a cap nearly used
}

export type CheatSheet = {
  scope: 'wallet' | 'all cards' // whose cards each row picks from
  quarter: string // "Q4 2026"
  date: string
  rows: CheatSheetRow[]
  notes: string[] // what the wallet still needs: picks, activations, missing quarters
  // From every card: cards that need a membership the person hasn't given,
  // where they'd beat a row's card. "If you have a Sam's Club membership:
  // Sam's Club Mastercard, 5% for gas."
  membersOnly: string[]
  assumptions: string[]
}

// The best card in the wallet for each everyday kind of purchase on `date`,
// with caps, picks and activations as the wallet has them. Memberships the
// caller states itself (`stated`) aren't repeated; point values it names are
// marked as the person's saved ones.
export function cheatSheet(
  catalog: Catalog,
  wallet: Wallet,
  date: string,
  items: CheatSheetItem[] = EVERYDAY_PURCHASES,
  stated: { values?: readonly string[]; memberships?: readonly string[] } = {},
): CheatSheet {
  const held = effectiveMemberships(
    catalog,
    wallet.memberships,
    wallet.cards.map((c) => c.id),
  )
  const ranked: { phrase: string; cards: RankedCard[] }[] = []
  const rows = items.map((item): CheatSheetRow => {
    const merchant =
      'merchant' in item
        ? resolveMerchantById(catalog, item.merchant, null)
        : categoryResolution(catalog, item.category, null)
    if (!merchant)
      throw new Error(
        `unknown merchant '${'merchant' in item ? item.merchant : item.category}' for ${item.label}`,
      )
    const rec = recommend(
      catalog,
      wallet,
      {
        merchant: merchant.input,
        amount: null,
        channel: null,
        date,
        country: 'US',
      },
      merchant,
      { credits: false },
    )
    // The card that earns the most, even when a welcome bonus would take the
    // pick for one purchase: the sheet is for the whole quarter.
    const top = rec.decision ? rec.ranked[0] : undefined
    ranked.push({ phrase: midSentence(item), cards: rec.ranked })
    return {
      label: item.label,
      cardId: top?.cardId ?? null,
      cardName: top ? (top.checkoutLabel ?? top.cardName) : null,
      effectiveReturnPct: top?.effectiveReturnPct ?? null,
      matchedRule: top?.matchedRule ?? null,
      membership: rowMembership(
        catalog,
        top?.cardId ?? null,
        top?.matchedRule ?? null,
      ),
      note: top?.warnings[0] ?? null,
    }
  })
  const abroad = abroadRow(catalog, wallet, date)
  rows.push(abroad.row)
  const bonuses = wallet.cards.flatMap((held) => {
    const status = bonusStatus(catalog, wallet, held, date)
    if (status?.state !== 'open') return []
    const name = heldName(catalog, held)
    // Rows where the bonus card matches the row's card, or is close to it
    // (as single answers mention it).
    const matches: string[] = []
    const near: string[] = []
    for (const { phrase, cards } of ranked) {
      const best = cards[0]?.effectiveReturnPct
      const own = cards.find((c) => c.cardId === held.id)?.effectiveReturnPct
      if (best === undefined || own === undefined) continue
      if (best - own < EPSILON) matches.push(phrase)
      else if (isClose(own, best)) near.push(phrase)
    }
    const where = [
      ...(matches.length > 0
        ? [`matches the listed card on ${listed(matches)}`]
        : []),
      ...(near.length > 0
        ? [`comes within a percentage point on ${listed(near)}`]
        : []),
    ]
    return [
      `Working on ${possessive(name)} welcome bonus: ${money(status.remaining ?? 0)} more by ${shortDate(status.deadline ?? date)}. ${
        where.length > 0
          ? `It ${where.join(' and ')}, so ${matches.length + near.length === 1 ? "that's the place" : 'those are the places'} to use it.`
          : 'It trails the listed cards everywhere, so use it on everyday spending only as needed to reach the bonus.'
      }`,
    ]
  })
  // Picks and activations as the to-do list says them, with dates.
  const todo = checklist(catalog, wallet, date).filter(
    (i) => i.kind === 'pick' || i.kind === 'activate',
  )
  const notes = [
    ...new Set([
      ...bonuses,
      ...todo.map((i) => i.text),
      ...wallet.cards.flatMap((held) =>
        setupNotes(catalog, wallet, held, date)
          .filter((n) => n.kind !== 'pick' && n.kind !== 'activation')
          .map((n) => n.text),
      ),
    ]),
  ]
  const paying = paymentNote(
    wallet.cards.flatMap((held) => {
      const card = catalog.cards.find((c) => c.id === held.id)
      return card ? [{ name: held.checkout_label ?? card.name, card }] : []
    }),
  )
  if (paying !== null) notes.push(paying)
  const [year, q] = (periodKey('quarter', date, null) ?? '').split('-')
  return {
    scope: 'wallet',
    quarter: `${q ?? ''} ${year ?? ''}`,
    date,
    rows,
    notes,
    membersOnly: [],
    assumptions: sheetAssumptions(
      catalog,
      [...ranked.flatMap((r) => r.cards.slice(0, 1)), ...abroad.top],
      membershipsThatCount(
        catalog,
        held,
        rows.flatMap((r) => (r.membership === null ? [] : [r.membership])),
      ),
      true,
      stated,
      held,
    ),
  }
}

// What the rows counted: the memberships, and the point values of the
// cards they pick. From the person's own cards, `memberships` are the ones
// a row needs, of those they have (`held`): when they have some but no row
// needs one, nothing is said.
function sheetAssumptions(
  catalog: Catalog,
  picked: { currency: string; centsPerUnit: number }[],
  memberships: string[],
  own: boolean,
  stated: { values?: readonly string[]; memberships?: readonly string[] } = {},
  held: readonly string[] = [],
): string[] {
  const values = pointValuesText(catalog, picked, stated.values)
  const said = stated.memberships ?? []
  const counted = memberships.filter((m) => !said.includes(m))
  const quiet = own && counted.length === 0 && held.length > 0
  return [
    CREDITS_LEFT_OUT,
    ...(quiet ? [] : [membershipsAssumed(catalog, counted, own)]),
    ...(values === null ? [] : [values]),
  ]
}

const ABROAD_LABEL = 'Abroad'

// Everyday spending outside the U.S., after each card's foreign transaction
// fee.
function abroadRow(
  catalog: Catalog,
  wallet: Wallet,
  date: string,
): { row: CheatSheetRow; top: RankedCard[] } {
  const merchant = categoryResolution(catalog, 'other', null)
  const rec = recommend(
    catalog,
    wallet,
    {
      merchant: merchant.input,
      amount: null,
      channel: null,
      date,
      country: ABROAD,
    },
    merchant,
    { credits: false },
  )
  const top = rec.decision ? rec.ranked[0] : undefined
  const knownFee = (id: string) =>
    catalog.cards.find((c) => c.id === id)?.foreign_transaction_fee ?? 0
  const allCharge =
    rec.ranked.length > 0 && rec.ranked.every((r) => knownFee(r.cardId) > 0)
  return {
    row: {
      label: ABROAD_LABEL,
      cardId: top?.cardId ?? null,
      cardName: top ? (top.checkoutLabel ?? top.cardName) : null,
      effectiveReturnPct: top?.effectiveReturnPct ?? null,
      matchedRule: top?.matchedRule ?? null,
      membership: rowMembership(
        catalog,
        top?.cardId ?? null,
        top?.matchedRule ?? null,
      ),
      note: allCharge
        ? `Every card here charges a foreign transaction fee abroad; this one costs the least. ${top?.warnings[0] ?? ''}`.trim()
        : (top?.warnings[0] ?? null),
    },
    top: top === undefined ? [] : [top],
  }
}

// The best card earnrate knows for each everyday kind of purchase, for
// someone who hasn't named any cards. Each row's note says what the card
// costs or needs.
export function catalogCheatSheet(
  catalog: Catalog,
  date: string,
  options: ExploreOptions,
  items: CheatSheetItem[] = EVERYDAY_PURCHASES,
): CheatSheet {
  const beaten: { phrase: string; r: Exploration }[] = []
  const rows = items.map((item): CheatSheetRow => {
    const explored = exploreCards(
      catalog,
      'merchant' in item
        ? {
            merchant:
              resolveMerchantById(catalog, item.merchant, null)?.resolvedName ??
              item.label,
            category: null,
            amount: null,
            channel: null,
            date,
          }
        : {
            merchant: null,
            category: item.category,
            amount: null,
            channel: null,
            date,
          },
      options,
    )
    beaten.push({ phrase: midSentence(item), r: explored })
    const top = explored.ranked[0]
    const fee = top ? `${capitalize(feeText(top))}.` : null
    return {
      label: item.label,
      cardId: top?.cardId ?? null,
      cardName: top?.cardName ?? null,
      effectiveReturnPct: top?.effectiveReturnPct ?? null,
      matchedRule: top?.matchedRule ?? null,
      membership: top?.requirements.membership ?? null,
      note: top
        ? [fee, ...top.conditions].filter((n) => n !== null).join(' ')
        : null,
    }
  })
  const abroadExplored = exploreCards(
    catalog,
    {
      merchant: null,
      category: 'other',
      amount: null,
      channel: null,
      date,
      country: ABROAD,
    },
    options,
  )
  beaten.push({ phrase: 'spending abroad', r: abroadExplored })
  const abroad = abroadExplored.ranked[0]
  rows.push({
    label: ABROAD_LABEL,
    cardId: abroad?.cardId ?? null,
    cardName: abroad?.cardName ?? null,
    effectiveReturnPct: abroad?.effectiveReturnPct ?? null,
    matchedRule: abroad?.matchedRule ?? null,
    membership: abroad?.requirements.membership ?? null,
    note: abroad
      ? [`${capitalize(feeText(abroad))}.`, ...abroad.conditions].join(' ')
      : null,
  })
  const [year, q] = (periodKey('quarter', date, null) ?? '').split('-')
  return {
    scope: 'all cards',
    quarter: `${q ?? ''} ${year ?? ''}`,
    date,
    rows,
    notes: [
      paymentNote(
        catalog.cards
          .filter((card) => matchesFilters(card, options.filters))
          .map((card) => ({ name: card.name, card })),
      ),
    ].filter((n) => n !== null),
    membersOnly: membersOnlyRows(catalog, beaten),
    assumptions: sheetAssumptions(
      catalog,
      beaten.flatMap(({ r }) => r.ranked.slice(0, 1)),
      options.memberships,
      false,
      { values: options.savedValues ?? [] },
    ),
  }
}

// Each members-only card that beats a row's card, with the rows it beats
// at one rate together: "Verizon Visa Card, 4% for groceries and gas".
function membersOnlyRows(
  catalog: Catalog,
  rows: { phrase: string; r: Exploration }[],
): string[] {
  const found = new Map<
    string,
    { membership: string; card: string; rate: string; phrases: string[] }
  >()
  for (const { phrase, r } of rows) {
    for (const e of topOf(r, 1, true).membersOnly) {
      const rate = pct(e.effectiveReturnPct)
      const key = `${e.cardId} ${rate}`
      const entry = found.get(key) ?? {
        membership: e.needsMembership ?? '',
        card: e.cardName,
        rate,
        phrases: [],
      }
      entry.phrases.push(phrase)
      found.set(key, entry)
    }
  }
  // One card's rates share its line: "Costco Anywhere Visa Card by Citi,
  // 4% for gas and 3% for travel".
  const byCard = new Map<string, { membership: string; parts: string[] }>()
  for (const f of found.values()) {
    const entry = byCard.get(f.card) ?? { membership: f.membership, parts: [] }
    entry.parts.push(`${f.rate} for ${listed(f.phrases)}`)
    byCard.set(f.card, entry)
  }
  return ifMemberLines(
    catalog,
    [...byCard].map(([card, { membership, parts }]) => ({
      membership,
      text: `${card}, ${listed(parts)}`,
    })),
  )
}
